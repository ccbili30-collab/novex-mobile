import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ORDERED_PROVIDER_PRESET_IDS,
  detectProviderProfile,
  getEffectiveThinkingDialect,
  resolveProviderAnthropicUrl,
  resolveProviderChatCompletionsUrl,
  resolveProviderGeminiStreamUrl,
  resolveProviderModelsUrl,
  resolveProviderResponsesUrl,
} from './providerRegistry'
import { inferFlagshipModelLimits, resolveModelCapabilities } from './modelConfigResolver'
import {
  appendTextSegment,
  appendThinkingSegment,
  appendToolSegment,
  shouldContinueToolLoop,
} from './toolLoopPolicy'
import { streamOpenAiCompatible } from '../preview/liveModelClient'
import { createChatStore } from '../state/chatStore'
import { registerNativeBackHandler } from '../bridge/nativeHost'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('providerRegistry URL normalization & provider profiles', () => {
  it('auto-normalizes missing /v1, /api/v1, and /v1beta to eliminate 404s, while honoring trailing # verbatim', () => {
    expect(resolveProviderChatCompletionsUrl('https://api.openai.com')).toBe(
      'https://api.openai.com/v1/chat/completions',
    )
    expect(resolveProviderChatCompletionsUrl('https://openrouter.ai')).toBe(
      'https://openrouter.ai/api/v1/chat/completions',
    )
    expect(resolveProviderChatCompletionsUrl('https://openrouter.ai/api')).toBe(
      'https://openrouter.ai/api/v1/chat/completions',
    )
    expect(resolveProviderChatCompletionsUrl('https://api.deepseek.com')).toBe(
      'https://api.deepseek.com/chat/completions',
    )
    expect(resolveProviderChatCompletionsUrl('https://relay.example.com')).toBe(
      'https://relay.example.com/v1/chat/completions',
    )
    expect(resolveProviderChatCompletionsUrl('https://relay.example.com/custom/endpoint#')).toBe(
      'https://relay.example.com/custom/endpoint',
    )
    expect(resolveProviderResponsesUrl('https://api.openai.com')).toBe(
      'https://api.openai.com/v1/responses',
    )
    expect(resolveProviderAnthropicUrl('https://api.anthropic.com')).toBe(
      'https://api.anthropic.com/v1/messages',
    )
    expect(resolveProviderGeminiStreamUrl('https://generativelanguage.googleapis.com', 'gemini-2.5-flash', 'k')).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse&key=k',
    )
    expect(resolveProviderModelsUrl('https://openrouter.ai', 'openai-chat', 'k')).toBe(
      'https://openrouter.ai/api/v1/models',
    )
  })

  it('detects provider profiles and default thinking dialects accurately', () => {
    expect(detectProviderProfile('https://openrouter.ai/api/v1')).toBe('openrouter')
    expect(getEffectiveThinkingDialect('auto', 'https://openrouter.ai/api/v1')).toBe('openrouter_reasoning')
    expect(getEffectiveThinkingDialect('auto', 'https://dashscope.aliyuncs.com/compatible-mode/v1')).toBe(
      'enable_thinking',
    )
    expect(getEffectiveThinkingDialect('auto', 'https://ark.cn-beijing.volces.com/api/v3')).toBe(
      'thinking_disabled',
    )
    // Explicit dialect always wins over provider default
    expect(getEffectiveThinkingDialect('none', 'https://openrouter.ai/api/v1')).toBe('none')
  })

  it('strips vendor prefixes when detecting always-reasoning models', () => {
    const r1 = resolveModelCapabilities('openai-chat', 'deepseek/deepseek-r1', false, 'https://openrouter.ai/api/v1')
    expect(r1.isAlwaysReasoning).toBe(true)
    expect(r1.thinkingControlMode).toBe('always_on')
    expect(r1.supportsThinkingToggle).toBe(false)
  })
})

describe('OpenRouter wire payload, anti-buffer headers & non-SSE JSON fallback', () => {
  it('sends OpenRouter reasoning:{enabled:false} and anti-buffer headers, and parses non-SSE JSON fallback', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '你好，已关闭思考。' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    let text = ''
    await streamOpenAiCompatible({
      endpoint: {
        protocol: 'openai-chat',
        baseUrl: 'https://openrouter.ai',
        apiKey: 'or-key',
        modelId: 'anthropic/claude-sonnet-4',
      },
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0.7,
      thinkingEnabled: false,
      signal: new AbortController().signal,
      onThinkingDelta: () => {},
      onTextDelta: (d) => {
        text += d
      },
    })

    expect(text).toBe('你好，已关闭思考。')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions')
    const headers = init?.headers as Record<string, string>
    expect(headers.Accept).toBe('text/event-stream')
    expect(headers['Accept-Encoding']).toBe('identity')
    expect(headers['Cache-Control']).toBe('no-cache')
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    expect(body.reasoning).toEqual({ enabled: false, exclude: true })
  })

  it('extracts inline <think>...</think> tags when thinking is enabled, hides thinking when disabled, and ignores SSE tail message echoes', async () => {
    const sse = [
      'data: {"choices":[{"delta":{"content":"<thi"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"nk>内部推理</thi"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"nk>真正正文"}}]}\n\n',
      'data: {"choices":[{"message":{"content":"真正正文"},"finish_reason":"stop"}]}\n\n',
      'data: [DONE]\n\n',
    ].join('')
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
    )
    let thinkingOn = ''
    let textOn = ''
    await streamOpenAiCompatible({
      endpoint: { protocol: 'openai-chat', baseUrl: 'https://relay.example.com/v1', apiKey: 'k', modelId: 'm1' },
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0.7,
      thinkingEnabled: true,
      signal: new AbortController().signal,
      onThinkingDelta: (d) => { thinkingOn += d },
      onTextDelta: (d) => { textOn += d },
    })
    expect(thinkingOn).toBe('内部推理')
    expect(textOn).toBe('真正正文')

    const sseWithReasoning = [
      'data: {"choices":[{"delta":{"reasoning":"隐藏思考"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"<think>标签思考</think>最终正文"}}]}\n\n',
      'data: {"choices":[{"message":{"content":"最终正文"},"finish_reason":"stop"}]}\n\n',
      'data: [DONE]\n\n',
    ].join('')
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(sseWithReasoning, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
    )
    let thinkingOff = ''
    let textOff = ''
    await streamOpenAiCompatible({
      endpoint: { protocol: 'openai-chat', baseUrl: 'https://relay.example.com/v1', apiKey: 'k', modelId: 'm1' },
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0.7,
      thinkingEnabled: false,
      signal: new AbortController().signal,
      onThinkingDelta: (d) => { thinkingOff += d },
      onTextDelta: (d) => { textOff += d },
    })
    expect(thinkingOff).toBe('')
    expect(textOff).toBe('最终正文')
  })
})

describe('Chat & Work tool loop policy and chronological segments', () => {
  it('stops after terminal stage tools when prose was already written, and prevents Chat double-story continuation', () => {
    const stageTools = new Set(['send_wechat'])
    // Prose + update_stage_state -> STOP (never wake model up for a 2nd story)
    expect(
      shouldContinueToolLoop({
        sessionMode: 'chat',
        toolNames: ['update_stage_state'],
        stageToolNames: stageTools,
        roundText: '他推开了钟楼的大门。',
        stopForAskQuestion: false,
      }),
    ).toBe(false)

    // No prose yet + update_stage_state -> CONTINUE so model writes the reply
    expect(
      shouldContinueToolLoop({
        sessionMode: 'chat',
        toolNames: ['update_stage_state'],
        stageToolNames: stageTools,
        roundText: '',
        stopForAskQuestion: false,
      }),
    ).toBe(true)

    // Chat mode: multi-round read_module BEFORE prose -> CONTINUE
    expect(
      shouldContinueToolLoop({
        sessionMode: 'chat',
        toolNames: ['read_module'],
        stageToolNames: stageTools,
        roundText: '',
        stopForAskQuestion: false,
      }),
    ).toBe(true)

    // Chat mode: non-terminal read_module continues cleanly per standard tool-use protocol
    expect(
      shouldContinueToolLoop({
        sessionMode: 'chat',
        toolNames: ['read_module'],
        stageToolNames: stageTools,
        roundText: '我先翻一下雾港钟楼的设定档案和林野的线索记录，马上继续推进剧情。',
        stopForAskQuestion: false,
      }),
    ).toBe(true)

    // Work mode: prose + write_module -> CONTINUE (multi-step work)
    expect(
      shouldContinueToolLoop({
        sessionMode: 'work',
        toolNames: ['write_module'],
        stageToolNames: stageTools,
        roundText: '我先更新角色卡的世界观模块，接下来检查触发词。',
        stopForAskQuestion: false,
      }),
    ).toBe(true)
  })

  it('records interleaved thinking -> text -> tool -> text segments in chatStore in chronological order', () => {
    const store = createChatStore({ scheduleFrame: (fn) => fn() })
    store.applyEvent({
      type: 'user_message',
      message: { id: 'u1', parentId: null, role: 'user', content: '改一下卡片', createdAtMs: 1 },
    })
    store.applyEvent({
      type: 'assistant_start',
      messageId: 'a1',
      parentId: 'u1',
      createdAtMs: 2,
    })
    store.applyEvent({ type: 'thinking_delta', messageId: 'a1', delta: '先看结构' })
    store.applyEvent({ type: 'text_delta', messageId: 'a1', delta: '我先读取卡片。' })
    store.applyEvent({
      type: 'tool_event',
      messageId: 'a1',
      step: { id: 'st-1', name: 'read_card', label: '查看卡片', status: 'done' },
    })
    store.applyEvent({ type: 'text_delta', messageId: 'a1', delta: '\n\n已读取完成。' })

    const msg = store.getState().messages.find((m) => m.id === 'a1')
    expect(msg?.segments).toEqual([
      { type: 'thinking', text: '先看结构' },
      { type: 'text', text: '我先读取卡片。' },
      { type: 'tool', stepId: 'st-1' },
      { type: 'text', text: '\n\n已读取完成。' },
    ])

    // Pure helper sanity check
    let segs = appendThinkingSegment(undefined, 'a')
    segs = appendTextSegment(segs, 'b')
    segs = appendToolSegment(segs, 't1')
    segs = appendToolSegment(segs, 't1') // deduped
    expect(segs).toEqual([
      { type: 'thinking', text: 'a' },
      { type: 'text', text: 'b' },
      { type: 'tool', stepId: 't1' },
    ])
  })

  it('orders provider presets with OpenAI compatible first, includes MiMo, and infers relay model-family off-thinking dialect', () => {
    expect(ORDERED_PROVIDER_PRESET_IDS[0]).toBe('custom')
    expect(ORDERED_PROVIDER_PRESET_IDS).toContain('mimo')
    expect(detectProviderProfile('https://api.xiaomimimo.com/v1')).toBe('mimo')
    expect(getEffectiveThinkingDialect('auto', 'https://relay.example.com/v1', 'openai-chat', 'qwen3-235b')).toBe(
      'enable_thinking',
    )
    expect(getEffectiveThinkingDialect('auto', 'https://relay.example.com/v1', 'openai-chat', 'deepseek-v3.2')).toBe(
      'thinking_disabled',
    )
  })

  it('smoothly paces large upstream text bursts across multiple animation frames without dropping characters', () => {
    const frames: Array<() => void> = []
    const store = createChatStore({
      scheduleFrame: (fn) => frames.push(fn),
      paceStreaming: true,
    })
    store.applyEvent({
      type: 'user_message',
      message: { id: 'u1', parentId: null, role: 'user', content: 'hi', createdAtMs: 1 },
    })
    store.applyEvent({ type: 'assistant_start', messageId: 'a1', parentId: 'u1', createdAtMs: 2 })
    const burst = '这是一段中转站一次性塞过来的超长剧情回复内容，用来验证前端平滑逐帧吐字队列不会一股脑把整段文字在一帧里全砸到屏幕上。'
    store.applyEvent({ type: 'text_delta', messageId: 'a1', delta: burst })
    store.applyEvent({ type: 'turn_finish', messageId: 'a1', status: 'done' })

    // First frame emits only a smooth slice, NOT the entire burst
    frames.shift()?.()
    const afterFirst = store.getState().messages.find((m) => m.id === 'a1')
    expect(afterFirst?.content.length).toBeGreaterThan(0)
    expect(afterFirst?.content.length).toBeLessThan(burst.length)
    expect(afterFirst?.phase).toBe('streaming')

    // Drain remaining frames until finished
    let guard = 0
    while (frames.length > 0 && guard++ < 60) {
      frames.shift()?.()
    }
    const finalMsg = store.getState().messages.find((m) => m.id === 'a1')
    expect(finalMsg?.content).toBe(burst)
    expect(finalMsg?.phase).toBe('done')
  })

  it('infers official Nov 2026 flagship context and max output limits accurately', () => {
    expect(inferFlagshipModelLimits('deepseek/deepseek-v4.1-flash')).toEqual({ contextWindow: 1_000_000, maxOutputTokens: 384_000 })
    expect(inferFlagshipModelLimits('openai/gpt-6.2-astra')).toEqual({ contextWindow: 1_050_000, maxOutputTokens: 128_000 })
    expect(inferFlagshipModelLimits('anthropic/claude-opus-5-5')).toEqual({ contextWindow: 1_000_000, maxOutputTokens: 128_000 })
    expect(inferFlagshipModelLimits('google/gemini-3.1-pro')).toEqual({ contextWindow: 1_048_576, maxOutputTokens: 65_536 })
    expect(inferFlagshipModelLimits('mimo-v2.6-pro')).toEqual({ contextWindow: 1_048_576, maxOutputTokens: 128_000 })
    expect(inferFlagshipModelLimits('qwen/qwen3.5-plus')).toEqual({ contextWindow: 1_000_000, maxOutputTokens: 65_536 })
  })

  it('respects deterministic back-handler priority regardless of registration order', () => {
    const prevWindow = (globalThis as { window?: unknown }).window
    const mockWin: { __novexHandleBack?: () => boolean } = {}
    ;(globalThis as { window?: unknown }).window = mockWin
    try {
      const order: string[] = []
      const unregSub = registerNativeBackHandler(() => {
        order.push('subpage')
        return true
      }, 20)
      // Tab handler re-registers LATER (like PreviewShell after tab switch) with lower priority 0
      const unregTab = registerNativeBackHandler(() => {
        order.push('tab')
        return true
      }, 0)

      const handled = mockWin.__novexHandleBack?.()
      expect(handled).toBe(true)
      expect(order).toEqual(['subpage'])

      unregSub()
      unregTab()
    } finally {
      if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window
      else (globalThis as { window?: unknown }).window = prevWindow
    }
  })
})
