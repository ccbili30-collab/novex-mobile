import { describe, expect, it } from 'vitest'
import { createChatStore } from './chatStore'
import { resolveActivePath } from './messageTree'

describe('createChatStore', () => {
  it('coalesces deltas per frame and flushes pending deltas before turn_finish(stopped)', () => {
    const queue: Array<() => void> = []
    let now = 1000
    const store = createChatStore({
      scheduleFrame: (cb) => queue.push(cb),
      now: () => now,
    })

    store.applyEvent({
      type: 'init',
      theme: 'light',
      locale: 'zh',
      sessionId: 's1',
      sessionTitle: 'Test',
      systemPrompt: '你是一个热情的助手',
      messages: [],
    })

    const vInit = store.getState().treeVersion
    store.applyEvent({ type: 'assistant_start', messageId: 'a1', createdAtMs: 1000 })
    const vStart = store.getState().treeVersion
    expect(vStart).toBeGreaterThan(vInit)
    store.applyEvent({ type: 'text_delta', messageId: 'a1', delta: '你好，' })
    store.applyEvent({ type: 'text_delta', messageId: 'a1', delta: '世界' })

    expect(store.getState().messages[0].content).toBe('')
    expect(queue.length).toBe(1)

    now = 1200
    queue.shift()?.()
    expect(store.getState().messages[0].content).toBe('你好，世界')
    expect(store.getState().messages[0].phase).toBe('streaming')
    expect(store.getState().treeVersion).toBe(vStart)

    store.applyEvent({ type: 'text_delta', messageId: 'a1', delta: '（已截断）' })
    now = 1500
    store.applyEvent({ type: 'turn_finish', messageId: 'a1', status: 'stopped' })
    expect(store.getState().treeVersion).toBe(vStart)

    const finalMsg = store.getState().messages[0]
    expect(finalMsg.content).toBe('你好，世界（已截断）')
    expect(finalMsg.phase).toBe('stopped')
    expect(finalMsg.durationMs).toBe(500)
  })

  it('tracks thinking duration and transitions cleanly to streaming', () => {
    const queue: Array<() => void> = []
    let now = 2000
    const store = createChatStore({
      scheduleFrame: (cb) => queue.push(cb),
      now: () => now,
    })

    store.applyEvent({ type: 'assistant_start', messageId: 'a1', createdAtMs: 2000 })
    now = 2100
    store.applyEvent({ type: 'thinking_delta', messageId: 'a1', delta: '先想一下' })
    queue.shift()?.()

    expect(store.getState().messages[0].phase).toBe('thinking')
    expect(store.getState().messages[0].thinking).toBe('先想一下')

    now = 3600
    store.applyEvent({ type: 'text_delta', messageId: 'a1', delta: '正文开始' })
    queue.shift()?.()

    const msg = store.getState().messages[0]
    expect(msg.phase).toBe('streaming')
    expect(msg.thinkingDurationMs).toBe(1500)
    expect(msg.content).toBe('正文开始')
  })

  it('drops stale deltas when session_replace switches sessions', () => {
    const queue: Array<() => void> = []
    const store = createChatStore({
      scheduleFrame: (cb) => queue.push(cb),
    })

    store.applyEvent({ type: 'assistant_start', messageId: 'old-a1' })
    store.applyEvent({ type: 'text_delta', messageId: 'old-a1', delta: '旧会话残留' })

    store.applyEvent({
      type: 'session_replace',
      sessionId: 's2',
      sessionTitle: 'Session 2',
      systemPrompt: '你是一个热情的助手',
      messages: [],
    })

    while (queue.length > 0) queue.shift()?.()

    expect(store.getState().sessionId).toBe('s2')
    expect(store.getState().messages).toEqual([])
  })

  it('upserts tool steps in place and preserves error message on failure', () => {
    const store = createChatStore({ scheduleFrame: (cb) => cb() })
    store.applyEvent({ type: 'assistant_start', messageId: 'a1' })

    store.applyEvent({
      type: 'tool_event',
      messageId: 'a1',
      step: { id: 't1', name: 'read_card', label: '读取卡片', status: 'running' },
    })
    expect(store.getState().messages[0].phase).toBe('tool_running')

    store.applyEvent({
      type: 'tool_event',
      messageId: 'a1',
      step: {
        id: 't1',
        name: 'read_card',
        label: '读取卡片',
        status: 'awaiting_approval',
        summary: '等待确认',
      },
    })
    expect(store.getState().messages[0].tools).toHaveLength(1)
    expect(store.getState().messages[0].phase).toBe('awaiting_approval')

    store.applyEvent({
      type: 'turn_finish',
      messageId: 'a1',
      status: 'error',
      errorMessage: '网络中断',
    })
    expect(store.getState().messages[0].phase).toBe('error')
    expect(store.getState().messages[0].errorMessage).toBe('网络中断')
  })

  it('handles tree branching, inline message updates, and continue generation', () => {
    const store = createChatStore({ scheduleFrame: (cb) => cb() })
    store.applyEvent({
      type: 'init',
      theme: 'light',
      locale: 'zh',
      sessionId: 's1',
      sessionTitle: 'Tree',
      systemPrompt: '你是一个热情的助手',
      messages: [
        { id: 'u1', parentId: null, role: 'user', content: '你好', createdAtMs: 1 },
        { id: 'a1', parentId: 'u1', role: 'assistant', content: '第一版', phase: 'done', createdAtMs: 2 },
        { id: 'a2', parentId: 'u1', role: 'assistant', content: '第二版', phase: 'done', createdAtMs: 3 },
      ],
      activeLeafId: 'a2',
      preferredChildByParent: { u1: 'a2' },
    })

    // Switch branch to a1
    store.applyEvent({
      type: 'branch_switched',
      activeLeafId: 'a1',
      preferredChildByParent: { u1: 'a1' },
    })
    expect(
      resolveActivePath(
        store.getState().messages,
        store.getState().activeLeafId,
        store.getState().preferredChildByParent,
      ).map((m) => m.id),
    ).toEqual(['u1', 'a1'])

    // Continue generation appends to existing content
    store.applyEvent({ type: 'assistant_start', messageId: 'a1', appendToMessageId: 'a1' })
    store.applyEvent({ type: 'text_delta', messageId: 'a1', delta: '（续写）' })
    store.applyEvent({ type: 'turn_finish', messageId: 'a1', status: 'done' })
    expect(store.getState().messages.find((m) => m.id === 'a1')?.content).toBe('第一版（续写）')

    // Inline message edit
    store.applyEvent({ type: 'message_updated', messageId: 'u1', content: '改过的你好', edited: true })
    expect(store.getState().messages.find((m) => m.id === 'u1')?.edited).toBe(true)
    expect(store.getState().messages.find((m) => m.id === 'u1')?.content).toBe('改过的你好')
  })

  it('initializes and updates display craft preferences cleanly', () => {
    const store = createChatStore({ scheduleFrame: (cb) => cb() })
    store.applyEvent({
      type: 'init',
      theme: 'dark',
      locale: 'zh',
      sessionId: 's-craft',
      sessionTitle: 'Craft',
      systemPrompt: '你是一个热情的助手',
      display: { visualStyle: 'pure-modern' },
      messages: [],
    })

    expect(store.getState().display).toEqual({
      visualStyle: 'pure-modern',
      fontFamily: 'sans',
      fontSize: 'md',
      chatLayout: 'editorial',
    })

    store.applyEvent({
      type: 'display_updated',
      display: { fontFamily: 'kai', fontSize: 'lg', chatLayout: 'editorial' },
    })

    expect(store.getState().display).toEqual({
      visualStyle: 'pure-modern',
      fontFamily: 'kai',
      fontSize: 'lg',
      chatLayout: 'editorial',
    })
  })
})
