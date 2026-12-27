import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage, HostToWebEvent, SavedProviderProfile } from '../bridge/protocol'
import { createChatStore, defaultDisplayPreferences, defaultSessionConfig } from '../state/chatStore'
import { computeInContextIds, estimateTokens, resolveActivePath } from '../state/messageTree'
import { clearDatabaseSnapshot, loadDatabaseSnapshotAsync, loadFastSnapshotSync } from '../storage/localDb'
import { createFakeIdb } from '../storage/testStorage'
import { buildRealityContextBlock, defaultRealityInjectionSettings } from '../utils/realityContext'
import {
  assembleSystemAndTurnContext,
  buildHeroGreetingRuntimeNote,
  createPreviewController,
  HIDDEN_NOVA_SYSTEM_PROMPT,
  type TurnContextInput,
} from './mockHost'
import {
  purifySystemPrompt,
  resolveEffectiveModelConfig,
  resolveEffectiveThinkingOptions,
  streamOpenAiCompatible,
  type LiveWireMessage,
} from './liveModelClient'
import { executeStageBuilderTool, validateStageFiles } from '../frontend-cards/stageBuilder'

const events: HostToWebEvent[] = []
const nativePost = vi.fn()
const cache = new Map<string, string>()
const store = createChatStore()
const pendingTimers = new Set<ReturnType<typeof setTimeout>>()
beforeEach(async () => {
  events.length = 0
  cache.clear()
  nativePost.mockClear()
  vi.stubGlobal('window', {
    setTimeout: (...args: Parameters<typeof setTimeout>) => {
      const timer = setTimeout(...args)
      pendingTimers.add(timer)
      return timer
    },
    clearTimeout: (id: number) => clearTimeout(id),
    localStorage: {
      getItem: (k: string) => cache.get(k) ?? null,
      setItem: (k: string, value: string) => cache.set(k, value),
      removeItem: (k: string) => cache.delete(k),
    },
    NovenAndroid: { postMessage: nativePost },
    NovenChat: { dispatch: (event: HostToWebEvent) => { events.push(event); store.applyEvent(event) } },
  })
  await clearDatabaseSnapshot()
})
afterEach(() => {
  // A delayed title request must never reach the next test's provider.
  pendingTimers.forEach(clearTimeout)
  pendingTimers.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function openController() {
  const controller = createPreviewController()
  controller.handleAction({ type: 'ready', protocolVersion: 1 })
  return controller
}

describe('settings engine', () => {
  it('orders prompt layers and leaves history untouched when applying the final reminder', () => {
    const globalInput: TurnContextInput = {
      globalSoul: { assistantName: 'Rain', speakingTone: 'laconic', replyLanguage: 'en', systemPrompt: 'Global opening' },
      sessionPrompt: 'Global opening',
      mountedCards: [
        { id: 'w', kind: 'world', name: 'Low tide', content: 'Fog', summary: '', updatedAtMs: 0 },
      ],
      roles: { userName: 'Reed', assistantName: 'Rain', showRoleHeader: false },
      personaBio: 'Retired sailor',
      storySettings: { textStylePrompt: 'Use close-ups', perTurnPrompt: 'Mention the bell',
        diceInjectionEnabled: true, ledgerInjectionEnabled: true },
      messages: [{ role: 'user', content: 'Start' }, { role: 'assistant', content: 'Wait' }, { role: 'user', content: 'Continue' }],
    }
    const globalResult = assembleSystemAndTurnContext(globalInput)
    expect(globalResult[0].role).toBe('system')
    const globalLayers = ['Global opening', 'Rain', 'laconic', 'Think and reply in English', 'Low tide',
      'Reed', 'Retired sailor', 'Use close-ups', 'tabletop check', 'state ledger']
    let position = -1
    for (const marker of globalLayers) {
      const next = globalResult[0].content.indexOf(marker)
      expect(next, marker).toBeGreaterThan(position)
      position = next
    }
    expect(globalResult.slice(1, -1)).toEqual(globalInput.messages.slice(0, -1))
    expect(globalResult.at(-1)?.content).toMatch(/^Continue[\s\S]*Mention the bell$/)
    expect(globalInput.messages.at(-1)?.content).toBe('Continue')

    // Mounting a character card or setting a custom session prompt suppresses globalSoul persona leakage
    const characterResult = assembleSystemAndTurnContext({
      ...globalInput,
      sessionPrompt: 'Session opening',
      mountedCards: [
        { id: 'w', kind: 'world', name: 'Low tide', content: 'Fog', summary: '', updatedAtMs: 0 },
        { id: 'c', kind: 'character', name: 'Pilot', content: 'Navigator', summary: '', updatedAtMs: 0,
          modules: [{ id: 'watch', title: 'Tool', body: 'Copper watch' }] },
      ],
      roles: { userName: 'Reed', assistantName: 'Captain', showRoleHeader: false },
    })
    expect(characterResult[0].content).not.toContain('Global opening')
    expect(characterResult[0].content).not.toContain('Default assistant: Rain')
    expect(characterResult[0].content).not.toContain('Tone: laconic')
    const characterLayers = ['Think and reply in English', 'Session opening', 'Low tide', 'Copper watch',
      'Reed', 'Captain', 'Retired sailor', 'Use close-ups', 'tabletop check', 'state ledger']
    let charPos = -1
    for (const marker of characterLayers) {
      const next = characterResult[0].content.indexOf(marker)
      expect(next, marker).toBeGreaterThan(charPos)
      charPos = next
    }
  })

  it('preserves settings on reload, resolves session overrides, and clears deleted persona references', () => {
    const controller = openController()
    const sessionId = controller.getSnapshot().activeSessionId
    const persona = controller.savePersona({ name: 'Reed', bio: 'Archivist', avatarUrl: 'https://example.com/avatar' })
    controller.updateSessionStorySettings({ personaId: persona.id, assistantDisplayName: 'Pilot', showRoleHeader: false })
    controller.updateWebSearch({ enabled: true, apiKey: 'brave-key' })
    controller.updateGlobalSoul({ assistantName: 'Rain' })
    controller.setAutoFallbackEnabled(true)
    controller.createSession()
    expect(store.getState().storySettings).toEqual({})
    expect(controller.getSnapshot().resolvedRoleDisplay.assistantName).toBe('Rain')
    controller.selectSession(sessionId)
    expect(store.getState().storySettings.personaId).toBe(persona.id)
    const restored = openController()
    expect(restored.getSnapshot()).toMatchObject({
      resolvedRoleDisplay: { userName: 'Reed', assistantName: 'Pilot', userAvatarUrl: persona.avatarUrl, showRoleHeader: false },
      autoFallbackEnabled: true, webSearch: { apiKey: 'brave-key' },
    })
    restored.updateSessionStorySettings({ userDisplayName: 'Leaf' })
    restored.deletePersona(persona.id)
    expect(store.getState().storySettings.personaId).toBeUndefined()
    expect(restored.getSnapshot().resolvedRoleDisplay.userName).toBe('Leaf')
  })

  it('loads legacy sessions from cold storage and prefers newer database settings over the fast cache', async () => {
    const legacy = {
      activeSessionId: 'old', cards: [], updatedAtMs: 1,
      sessions: [{ id: 'old', title: 'Old session', config: store.getState().config,
        messages: [], activeLeafId: null, preferredChildByParent: {}, updatedAtMs: 1 }],
    }
    cache.set('noven.db.fastSnapshot.v1', JSON.stringify(legacy))
    const old = loadFastSnapshotSync()
    expect(old?.sessions[0].storySettings).toBeUndefined()
    expect(createPreviewController(old).getSnapshot().personas).toEqual([])

    const saved = { ...legacy, updatedAtMs: 2, personas: [], savedProviders: [], autoFallbackEnabled: true,
      sessions: [{ ...legacy.sessions[0], storySettings: { perTurnPrompt: 'remember' } }],
      usageLedger: { totalInputTokens: 12, totalOutputTokens: 8, totalTurns: 1, byProvider: {} },
      backgroundPolicy: { keepAliveEnabled: true, notifyOnReplyDone: false },
      globalSoul: { assistantName: 'Nova', speakingTone: '', replyLanguage: 'en', systemPrompt: '' },
      imageService: { enabled: true, providerName: 'studio', modelId: 'im', baseUrl: '', apiKey: '', defaultStylePrompt: '' },
      webSearch: { enabled: true, provider: 'brave', apiKey: '' } }
    // Exercise the asynchronous database request callbacks, independently of the memory mirror.
    function request<T>(result: T) {
      const req = { result, onsuccess: () => {} }
      queueMicrotask(() => req.onsuccess())
      return req
    }
    vi.stubGlobal('indexedDB', { open: () => request({
      transaction: () => ({ objectStore: () => ({ get: () => request(saved) }) }),
    }) })
    const loaded = await loadDatabaseSnapshotAsync()
    expect(loaded).toEqual(saved)
    expect(createPreviewController(loaded).getSnapshot()).toMatchObject({
      activeStorySettings: saved.sessions[0].storySettings, personas: [], usageLedger: saved.usageLedger,
      resolvedRoleDisplay: { assistantName: 'Nova' },
    })
  })

  it('restores appearance within bounds and keeps the original theme controls working', () => {
    const controller = openController()
    expect(defaultDisplayPreferences().customAccentHex).toBe('#' + '18D6A0')
    controller.updateDisplay({ themePreference: 'system', accentPreset: 'custom', chatBgBlur: 99, chatBgScrim: 0 })
    expect(openController().getSnapshot().display).toMatchObject({
      themePreference: 'system', accentPreset: 'custom', chatBgBlur: 24, chatBgScrim: 0,
    })
    controller.toggleTheme('dark')
    expect(store.getState()).toMatchObject({ theme: 'dark', display: { themePreference: 'dark' } })
  })

  it('records completed mock replies once, decorates output, and releases a pending wake lock on stop', async () => {
    vi.useFakeTimers()
    const release = vi.fn()
    let grant!: (lock: { release: typeof release }) => void
    const request = vi.fn(() => new Promise(resolve => { grant = resolve }))
    vi.stubGlobal('navigator', { wakeLock: { request } })
    vi.stubGlobal('document', { hidden: true })
    const notices = vi.fn()
    vi.stubGlobal('Notification', class {
      static permission = 'granted'
      constructor(...args: unknown[]) { notices(...args) }
    })
    const c = openController()
    c.setReplyMode('mock')
    c.updateBackgroundPolicy({ keepAliveEnabled: true, notifyOnReplyDone: true })
    expect(JSON.parse(nativePost.mock.lastCall![0])).toEqual({ type: 'update_background_policy', policy: c.getSnapshot().backgroundPolicy })
    c.updateSessionStorySettings({ diceInjectionEnabled: true, ledgerInjectionEnabled: true })
    c.setStreamSpeed('fast')
    c.sendUserMessage('Check')
    expect(request).toHaveBeenCalledWith('screen')
    grant({ release })
    await vi.runAllTimersAsync()
    const reply = store.getState().messages.at(-1)!
    expect(reply.content).toMatch(/^> 🎲[\s\S]*📒[^\n]+$/)
    expect(reply.usage?.outputTokens).toBe(estimateTokens(reply.content))
    expect(reply.usage?.inputTokens).toBeGreaterThan(0)
    expect(c.getSnapshot().usageLedger).toMatchObject({ totalTurns: 1, totalOutputTokens: reply.usage!.outputTokens })
    expect(notices).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledTimes(1)
    c.sendUserMessage('Stop')
    c.stopActiveRun()
    grant({ release })
    await vi.runAllTimersAsync()
    expect(release).toHaveBeenCalledTimes(2)
    expect(notices).toHaveBeenCalledTimes(1)
    expect(c.getSnapshot().usageLedger.totalTurns).toBe(1)
    c.resetUsageLedger()
    expect(c.getSnapshot().usageLedger.byProvider).toEqual({})
  })

  it('sends the test notification only after permission is granted', async () => {
    const shown = vi.fn()
    class BrowserNotification {
      static permission = 'default'
      static async requestPermission() { this.permission = 'granted'; return this.permission }
      constructor() { shown() }
    }
    vi.stubGlobal('Notification', BrowserNotification)
    const c = openController()
    expect(c.sendTestNotification()).toBe(true)
    await vi.waitFor(() => expect(shown).toHaveBeenCalledOnce())
    expect(c.getSnapshot().notificationPermission).toBe('granted')
    BrowserNotification.permission = 'denied'
    expect(c.sendTestNotification()).toBe(false)
  })
})

const primary: SavedProviderProfile = {
  id: 'p', name: 'Primary', baseUrl: 'https://first.invalid/v1', modelId: 'first', apiKey: 'test', enabledForFallback: true,
}

function liveController() {
  const c = openController()
  c.saveProviderProfile(primary)
  c.saveProviderProfile({ ...primary, id: 'backup', name: 'Reserve', baseUrl: 'https://second.invalid', modelId: 'second' })
  c.activateProviderProfile(primary.id)
  c.setAutoFallbackEnabled(true)
  return c
}

describe('live provider failover', () => {
  it.each([429, 503, 'network'])('retries %s once with an identical wire prompt and bills the successful provider', async failure => {
    const fetchMock = vi.fn<typeof fetch>()
    if (typeof failure === 'number') fetchMock.mockResolvedValueOnce(new Response(null, { status: failure }))
    else fetchMock.mockRejectedValueOnce(new TypeError('Network failure'))
    fetchMock.mockResolvedValueOnce(new Response('data: {"choices":[{"delta":{"content":"Welcome"}}]}\n\ndata: [DONE]\n'))
    vi.stubGlobal('fetch', fetchMock)
    const c = liveController()
    c.updateSessionStorySettings({ perTurnPrompt: 'Remember the bell' })
    c.sendUserMessage('Hello')
    await vi.waitFor(() => expect(c.getSnapshot().isStreaming).toBe(false))
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['https://first.invalid/v1/chat/completions', 'https://second.invalid/v1/chat/completions'])
    const requests = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).messages as LiveWireMessage[])
    expect(requests[0]).toEqual(requests[1])
    expect(requests[0].at(-1)?.content).toMatch(/Hello[\s\S]*Remember the bell$/)
    expect(events).toContainEqual(expect.objectContaining({ type: 'turn_phase', phase: 'retrying', detail: 'Reserve' }))
    const usage = { inputTokens: requests[0].reduce((n, m) => n + estimateTokens(m.content), 0), outputTokens: estimateTokens('Welcome'), cachedTokens: 0 }
    expect(store.getState().messages.at(-1)).toMatchObject({ phase: 'done', modelName: 'second', usage })
    expect(loadFastSnapshotSync()?.sessions[0].messages.at(-1)?.usage).toEqual(usage)
    expect(c.getSnapshot().usageLedger.byProvider).toEqual({ 'Reserve / second': { label: 'Reserve / second', inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, cachedInputTokens: 0, turns: 1 } })
  })

  it.each(['unauthorized', 'partial', 'disabled'])('does not replay a turn after %s', async kind => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    const c = liveController()
    if (kind === 'partial') {
      let first = true
      fetchMock.mockResolvedValue(new Response(new ReadableStream({
        pull(stream) {
          if (first) stream.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"partial"}}]}\n'))
          else stream.error(new TypeError('connection lost'))
          first = false
        },
      })))
    } else {
      c.setAutoFallbackEnabled(kind !== 'disabled')
      fetchMock.mockResolvedValue(new Response(null, { status: kind === 'disabled' ? 503 : 401 }))
    }
    c.sendUserMessage('Hello')
    await vi.waitFor(() => expect(c.getSnapshot().isStreaming).toBe(false))
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(store.getState().messages.at(-1)?.phase).toBe('error')
    expect(c.getSnapshot().usageLedger.totalTurns).toBe(0)
  })
})

describe('cache estimates across live compactions', () => {
  it('only counts an already-sent identical prefix, and honors a provider hit count of zero', async () => {
    const messages: ChatMessage[] = Array.from({ length: 8 }, (_, i) => ({
      id: String(i), parentId: i ? String(i - 1) : null, role: i % 2 ? 'assistant' : 'user',
      content: `History ${i}`, createdAtMs: i,
    }))
    const session = { id: 'loaded', title: 'Saved history', messages, activeLeafId: '7',
      preferredChildByParent: {}, config: defaultSessionConfig(), updatedAtMs: 0 }
    const c = createPreviewController({ sessions: [session], activeSessionId: session.id, cards: [], updatedAtMs: 0 })
    c.handleAction({ type: 'ready', protocolVersion: 1 })
    c.setReplyMode('live')
    c.setLiveEndpoint(primary)
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (_, init) => {
      const request = JSON.parse(String(init?.body)).messages as LiveWireMessage[]
      const usage = request.at(-1)?.content === 'Last question' ? { prompt_cache_hit_tokens: 0 } : undefined
      const frame = { choices: [{ delta: { content: 'A model response.' } }], usage }
      return new Response(`data: ${JSON.stringify(frame)}\n`)
    })
    vi.stubGlobal('fetch', fetchMock)
    const send = async (question: string) => {
      await new Promise<void>(resolve => {
        const unsubscribe = c.subscribe(() => {
          if (!c.getSnapshot().isStreaming && store.getState().messages.at(-1)?.phase === 'done') {
            unsubscribe()
            resolve()
          }
        })
        c.sendUserMessage(question)
      })
      const requests = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).messages as LiveWireMessage[])
      return requests.find(request => request.at(-1)?.content === question)!
    }

    await c.compactCurrentSession(2)
    expect(c.getSnapshot().contextTelemetry).toMatchObject({ cacheState: 'cold', cachedTokens: 0 })
    const before = await send('First question')
    await c.compactCurrentSession(2)
    const sharedTokens = before.slice(0, 2).reduce((sum, m) => sum + estimateTokens(m.content), 0)
    expect(c.getSnapshot().contextTelemetry).toMatchObject({ compactedAnchorCount: 2, cachedTokens: sharedTokens })
    const after = await send('Last question')
    expect(after.slice(0, 2)).toEqual(before.slice(0, 2))
    expect(after[2]).not.toEqual(before[2])
    expect(store.getState().messages.at(-1)?.usage?.cachedTokens).toBe(0)
    expect(c.getSnapshot().usageLedger.totalCachedInputTokens).toBe(0)
    expect(c.getSnapshot().contextTelemetry.cachedTokens).toBe(0)
  })
})

describe('session prompt injections', () => {
  it('puts only the current session greeting and enabled reality fields on the wire', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n'))
    vi.stubGlobal('fetch', fetchMock)
    const c = liveController()
    const original = store.getState().config.systemPrompt
    const first = c.getSnapshot().activeSessionId
    c.syncHeroGreeting(first, 'sleepy~', 'Morning!', true)
    const listener = vi.fn()
    const unsubscribe = c.subscribe(listener)
    c.syncHeroGreeting(first, 'sleepy~', 'Morning!', true)
    expect(listener).not.toHaveBeenCalled()
    unsubscribe()
    const reality = { ...defaultRealityInjectionSettings(), enabled: true, injectTimezoneLocale: false, injectDeviceScreen: false }
    c.updateSessionStorySettings({ realityInjection: reality, textStylePrompt: 'Close-up',
      perTurnPrompt: 'Listen', diceInjectionEnabled: true, ledgerInjectionEnabled: true })
    expect(c.getSnapshot().activeInjectionCount).toBe(5)
    const send = async () => {
      c.sendUserMessage('Hello')
      await vi.waitFor(() => expect(c.getSnapshot().isStreaming).toBe(false))
      return JSON.parse(String(fetchMock.mock.lastCall![1]?.body)).messages as LiveWireMessage[]
    }
    const firstWire = await send()
    expect(firstWire[0].content).toMatch(/sleepy~[\s\S]*Morning!/)
    expect(firstWire[0].content).not.toMatch(/\[Real-World Environment Context\]/)
    expect(firstWire.at(-1)?.content).toMatch(/\[Real-World Environment Context\]\n\d{4}-\d{2}-\d{2}[\s\S]*Listen$/)
    c.updateConfig({ systemPrompt: 'Analyze carefully' })
    expect(c.getSnapshot().activeInjectionCount).toBe(6)
    const customWire = await send()
    expect(customWire[0].content).toContain('Analyze carefully')
    expect(customWire[0].content).not.toMatch(/Opening screen state|我现在和用户在 Chat 模式中/)
    c.createSession()
    expect(c.getSnapshot()).toMatchObject({ realityPreviewLine: '', activeInjectionCount: 0 })
    expect(store.getState().config.systemPrompt).toBe(original)
    const secondWire = await send()
    expect(secondWire.map(m => m.content).join('\n')).not.toMatch(/Opening screen state|Real-World Environment Context/)
    expect(JSON.stringify(loadFastSnapshotSync()?.sessions)).not.toContain('sleepy~')
    expect(buildHeroGreetingRuntimeNote()).toBe('')
    expect(buildHeroGreetingRuntimeNote({ slackingText: 'Quiet', properText: 'Hello', caught: false }))
      .toBe('Opening screen state: your floating greeting shown to the user on the blank page was "Quiet". Only reference this naturally if the user brings it up.')
  })

  it('only previews selected data and ignores late battery results after disabling', async () => {
    let resolveBattery!: (value: { level: number; charging: boolean }) => void
    const getBattery = vi.fn(() => new Promise(resolve => { resolveBattery = resolve }))
    vi.stubGlobal('navigator', { onLine: true, connection: { effectiveType: '4g' }, getBattery })
    const c = openController()
    const settings = { ...defaultRealityInjectionSettings(), injectTime: false, injectTimezoneLocale: false, injectDeviceScreen: false,
      injectBatteryNetwork: true }
    c.updateSessionStorySettings({ realityInjection: settings })
    expect(getBattery).not.toHaveBeenCalled()
    c.updateSessionStorySettings({ realityInjection: { ...settings, enabled: true } })
    expect(c.getSnapshot().realityPreviewLine).toBe('在线 4g')
    c.updateSessionStorySettings({ realityInjection: settings })
    resolveBattery({ level: 0.81, charging: false })
    await Promise.resolve()
    expect(c.getSnapshot().realityPreviewLine).toBe('')
    c.updateSessionStorySettings({ realityInjection: { ...settings, enabled: true } })
    await vi.waitFor(() => expect(c.getSnapshot().realityPreviewLine).toContain('81% (unplugged)'))
    const opts = { now: new Date(2025, 0, 6, 9, 3), ipSummary: 'private address', batterySummary: 'private level' }
    const timeOnly = { ...settings, enabled: true, injectTime: true, injectBatteryNetwork: false }
    expect(buildRealityContextBlock(timeOnly, opts)).toEqual({
      block: '[Real-World Environment Context]\n2025-01-06 星期一 09:03 上午', previewLine: '2025-01-06 星期一 09:03 上午',
    })
    expect(buildRealityContextBlock(undefined, opts)).toEqual({ block: '', previewLine: '' })
  })
})

describe('prefix cache telemetry and runtime-free anchor compaction', () => {
  function openHistory(size: number) {
    const messages: ChatMessage[] = Array.from({ length: size }, (_, i) => ({
      id: `history-${i}`, parentId: i ? `history-${i - 1}` : null,
      createdAtMs: i, role: i % 2 ? 'assistant' : 'user', content: `  message ${i}\n`,
      ...(i % 2 ? { thinking: `reasoning ${i}` } : { quotedText: `quote ${i}` }),
    }))
    const session = { id: 'history', title: 'History', messages, activeLeafId: messages.at(-1)!.id,
      preferredChildByParent: {}, updatedAtMs: 0, config: defaultSessionConfig() }
    const c = createPreviewController({ sessions: [session], activeSessionId: session.id, cards: [], updatedAtMs: 0 })
    c.handleAction({ type: 'ready', protocolVersion: 1 })
    c.setReplyMode('mock')
    c.setStreamSpeed('fast')
    return c
  }

  function inContext() {
    const db = loadFastSnapshotSync()!
    const { messages, activeLeafId, preferredChildByParent, config } = db.sessions.find(s => s.id === db.activeSessionId)!
    const path = resolveActivePath(messages, activeLeafId, preferredChildByParent)
    const ids = computeInContextIds(path, config.maxContextMessages)
    return path.filter(m => ids.has(m.id))
  }

  it('shares the first three anchors across branches, then consolidates their memory and preserves the original tree', async () => {
    vi.useFakeTimers()
    const c = openHistory(20)
    const original = structuredClone(inContext())
    const payload = ({ id: _id, parentId: _parentId, ...message }: ChatMessage) => message
    let priorAnchors: ChatMessage[] = []
    for (const expectedAnchors of [1, 2, 3, 1]) {
      if (priorAnchors.length) {
        c.sendUserMessage(`Next event ${priorAnchors.length}`)
        await vi.runAllTimersAsync()
      }
      const tail = inContext().slice(-16).map(payload)
      await c.compactCurrentSession()
      const active = inContext()
      const anchors = active.slice(0, -16)
      expect(anchors).toHaveLength(expectedAnchors)
      expect(anchors.every(m => m.isCompactionAnchor)).toBe(true)
      expect(c.getSnapshot().contextTelemetry.compactedAnchorCount).toBe(expectedAnchors)
      expect(active.slice(-16).map(payload)).toEqual(tail)
      if (priorAnchors.length === 3) {
        expect(anchors[0].compactedTurnCount).toBe(10)
        for (const number of [0, 4, 6, 8]) expect(anchors[0].content).toContain(`message ${number}`)
      } else {
        expect(anchors.slice(0, -1)).toEqual(priorAnchors)
      }
      priorAnchors = anchors
    }
    c.handleAction({ type: 'switch_branch', messageId: store.getState().messages.find(m => m.isContextDivider)!.id, targetSiblingId: original[4].id })
    expect(inContext()).toEqual(original)
  })

  it('uses the session setting or a one-time override and recommends compaction at 80% usage', async () => {
    const c = openHistory(30)
    const initial = c.getSnapshot().contextTelemetry
    expect(initial).toMatchObject({ keepRecentMessages: 16, compactionRecommended: false })
    // ASCII text costs one token per four characters, keeping the boundary exact.
    const nearLimit = initial.windowLimitTokens * 0.8 - initial.totalUsedTokens
    c.updateSessionStorySettings({ perTurnPrompt: 'x'.repeat((nearLimit - 1) * 4) })
    expect(c.getSnapshot().contextTelemetry.compactionRecommended).toBe(false)
    c.updateSessionStorySettings({ perTurnPrompt: 'x'.repeat(nearLimit * 4), compactionKeepRecent: 24 })
    expect(c.getSnapshot().contextTelemetry).toMatchObject({ usageRatio: 0.8, compactionRecommended: true, keepRecentMessages: 24 })
    await c.compactCurrentSession()
    expect(inContext()).toHaveLength(1 + 24)
    await c.compactCurrentSession(10)
    expect(inContext()).toHaveLength(2 + 10)
    expect(c.getSnapshot().activeStorySettings.compactionKeepRecent).toBe(24)
  })

  it('tracks cache warm/invalidated transitions and compacts older turns losslessly', async () => {
    vi.useFakeTimers()
    const c = openController()
    c.createSession()
    c.setReplyMode('mock')
    c.setStreamSpeed('fast')
    expect(c.getSnapshot().contextTelemetry.cacheState).toBe('cold')

    c.sendUserMessage('Turn 1 question about Mist Harbor')
    await vi.runAllTimersAsync()
    expect(c.getSnapshot().contextTelemetry.cacheState).toBe('warm')
    expect(c.getSnapshot().contextTelemetry.invalidatedReasons).toEqual([])

    c.updateConfig({ systemPrompt: 'Changed system prompt' })
    expect(c.getSnapshot().contextTelemetry.cacheState).toBe('invalidated')
    expect(c.getSnapshot().contextTelemetry.invalidatedReasons).toContain('system_prompt')

    c.sendUserMessage('Turn 2 follow-up')
    await vi.runAllTimersAsync()
    expect(c.getSnapshot().contextTelemetry.cacheState).toBe('warm')
    expect(c.getSnapshot().contextTelemetry.canCompactNow).toBe(true)

    await c.compactCurrentSession()
    const postSnap = c.getSnapshot()
    expect(postSnap.contextTelemetry.compactedAnchorCount).toBe(1)
    expect(store.getState().messages.some(m => m.isCompactionAnchor)).toBe(true)
  })
})

describe('multi-provider, session lifecycle, batch ops, and card/backup import', () => {
  it('prepends imported sessions, persists the selected branch and leaves existing sessions and global settings intact', async () => {
    vi.stubGlobal('indexedDB', createFakeIdb().fakeIndexedDB)
    const c = openController()
    c.renameSession(c.getSnapshot().activeSessionId, 'Existing chat')
    const before = structuredClone(loadFastSnapshotSync()!.sessions)
    const backup = new File([JSON.stringify({
      type: 'noven-full-backup', snapshot: {
        sessions: ['First import', 'Second import'].map(title => ({
          ...before[0], title, config: { ...defaultSessionConfig(), systemPrompt: 'Keep the rules', temperature: 0.3 },
          messages: title === 'First import' ? [{ id: 'intro', parentId: null, role: 'user', content: 'hello', createdAtMs: 0 }] : [],
          activeLeafId: title === 'First import' ? 'intro' : null,
        })),
        cards: [{ id: 'foreign-card' }], savedProviders: [],
      },
    })], 'backup.json')
    const expected = { ok: true, count: 2, titles: ['First import', 'Second import'] }
    expect(await c.importLegacyConversationFile(backup)).toEqual(expected)
    const first = c.getSnapshot().activeSessionId
    expect(store.getState()).toMatchObject({ sessionId: first, activeLeafId: 'intro', config: { temperature: 0.3, systemPrompt: 'Keep the rules' } })
    expect(await c.importLegacyConversationFile(backup)).toEqual(expected)
    const saved = await loadDatabaseSnapshotAsync()
    expect(saved?.sessions.map(s => s.title)).toEqual([...expected.titles, ...expected.titles, 'Existing chat'])
    expect(new Set(saved?.sessions.map(s => s.id)).size).toBe(5)
    expect(saved?.sessions.slice(-1)).toEqual(before)
    expect(saved?.activeSessionId).toBe(saved?.sessions[0].id)
    expect(saved?.cards).toEqual([])
    expect(saved?.savedProviders?.length).toBeGreaterThan(0)
    expect(await c.importLegacyConversationFile(new File(['{broken'], 'broken.json'))).toEqual({ ok: false, count: 0, titles: [] })
    expect(c.getSnapshot().activeSessionId).toBe(saved?.activeSessionId)
    expect(c.getSnapshot().sessions).toHaveLength(5)
    expect(createPreviewController(saved).getSnapshot().sessions.map(s => s.id)).toEqual(saved?.sessions.map(s => s.id))
  })

  it('seeds built-in DeepSeek provider and supports multi-provider model selection', () => {
    const c = openController()
    const providers = c.getSnapshot().savedProviders
    const ds = providers.find(p => p.id === 'provider-deepseek')
    expect(ds?.builtin).toBe(true)
    expect(ds?.enabledModels).toContain('deepseek-chat')
    expect(ds?.enabledModels).toContain('deepseek-reasoner')

    c.deleteProviderProfile('provider-deepseek')
    expect(c.getSnapshot().savedProviders.some(p => p.id === 'provider-deepseek')).toBe(true)

    const custom = c.saveProviderProfile({
      name: 'Anthropic Relay',
      protocol: 'anthropic',
      baseUrl: 'https://relay.example.com/v1',
      apiKey: 'sk-ant-test',
      modelId: 'claude-sonnet-4',
      enabledModels: ['claude-sonnet-4', 'claude-opus-4'],
      enabledForFallback: true,
    })
    c.selectProviderModel(custom.id, 'claude-opus-4')
    expect(c.getSnapshot().liveEndpoint.modelId).toBe('claude-opus-4')
    expect(c.getSnapshot().liveEndpoint.protocol).toBe('anthropic')
  })

  it('imports cards and full backup JSON payloads cleanly', async () => {
    vi.stubGlobal('indexedDB', createFakeIdb().fakeIndexedDB)
    const c = openController()
    const cardImport = await c.importCardFile(new File([JSON.stringify({
      version: 1,
      type: 'noven-cards',
      cards: [{ id: 'card-w1', kind: 'world', name: '雾港', summary: '海雾之城', content: '常年大雾', updatedAtMs: 1 }],
    })], 'book.json'))
    expect(cardImport).toMatchObject({ ok: true, count: 1, firstId: 'card-w1' })
    expect(c.getSnapshot().cards.some(card => card.id === 'card-w1')).toBe(true)

    const bad = await c.importFullBackupJson('{not valid')
    expect(bad.ok).toBe(false)
  })

  it('deduplicates leftover pristine empty sessions on boot and honors per-model context window config', () => {
    const emptyA = {
      id: 'e1',
      title: '新对话 1',
      config: { modelName: 'deepseek-chat', systemPrompt: '', temperature: 0.7, maxContextMessages: 0, showUsageMeta: true },
      messages: [],
      activeLeafId: null,
      preferredChildByParent: {},
      updatedAtMs: 100,
    }
    const emptyB = { ...emptyA, id: 'e2', title: '新对话 2', updatedAtMs: 200 }
    const emptyC = { ...emptyA, id: 'e3', title: '新对话 3', updatedAtMs: 300 }
    const c = createPreviewController({
      sessions: [emptyA, emptyB, emptyC],
      activeSessionId: 'e1',
      cards: [],
      updatedAtMs: 300,
    })
    expect(c.getSnapshot().sessions.length).toBe(1)

    const ds = c.getSnapshot().savedProviders.find(p => p.id === 'provider-deepseek')!
    c.selectProviderModel(ds.id, 'deepseek-chat')
    expect(c.getSnapshot().contextTelemetry.windowLimitTokens).toBe(64_000)

    c.updateSessionStorySettings({ chatLayout: 'bubble', sessionBgMaskEnabled: true, sessionBgScrim: 0.6 })
    expect(c.getSnapshot().activeStorySettings.chatLayout).toBe('bubble')
    expect(c.getSnapshot().activeStorySettings.sessionBgScrim).toBe(0.6)

    c.setReplyMode('mock')
    c.setStreamSpeed('fast')
    c.sendUserMessage('帮我设计一座建立在巨鲸遗骨上的海港城市')
    expect(c.getSnapshot().sessions[0].title).toBe('帮我设计一座建立在巨鲸遗骨上的海港城')
  })

  it('activates hidden Nova prompt by default, omits placeholder identities, and erases Nova once edited or on character cards', () => {
    const base: TurnContextInput = {
      globalSoul: {
        assistantName: '诺文助手',
        speakingTone: '',
        replyLanguage: 'auto',
        systemPrompt: 'You are a helpful assistant.',
      },
      sessionPrompt: 'You are a helpful assistant.',
      mountedCards: [],
      roles: { userName: '诺文创作者', assistantName: '诺文助手', showRoleHeader: true },
      storySettings: {},
      messages: [{ role: 'user', content: '你好' }],
    }
    const defaultWire = assembleSystemAndTurnContext(base)
    expect(defaultWire[0].content).toContain(HIDDEN_NOVA_SYSTEM_PROMPT)
    expect(defaultWire[0].content).toContain('我现在和用户在 Chat 模式中')
    expect(defaultWire[0].content).not.toContain('诺文创作者')
    expect(defaultWire[0].content).not.toContain('Session roles')

    const editedWire = assembleSystemAndTurnContext({
      ...base,
      sessionPrompt: 'You are a strict compiler.',
      heroGreetingNote: 'Opening screen state: slacking',
    })
    expect(editedWire[0].content).not.toContain('Nova')
    expect(editedWire[0].content).not.toContain('我现在和用户在 Chat 模式中')
    expect(editedWire[0].content).not.toContain('Opening screen state')
    expect(editedWire[0].content).toContain('You are a strict compiler.')
    expect(editedWire[0].content).toContain("Think and reply in the user's language.")

    const editedWorkWire = assembleSystemAndTurnContext({
      ...base,
      sessionPrompt: 'You are a strict compiler.',
      storySettings: { sessionMode: 'work' },
    })
    expect(editedWorkWire[0].content).toContain('You are a strict compiler.')
    expect(editedWorkWire[0].content).toContain('我现在和用户在 Work 模式中')

    const clearedWire = assembleSystemAndTurnContext({ ...base, sessionPrompt: '' })
    expect(clearedWire[0].content).not.toContain('Nova')

    const cardWire = assembleSystemAndTurnContext({
      ...base,
      globalSoul: {
        assistantName: '小晴',
        speakingTone: '活泼元气',
        replyLanguage: 'auto',
        systemPrompt: '你是用户的日常元气秘书小晴。',
      },
      sessionPrompt: '你是用户的日常元气秘书小晴。',
      mountedCards: [{ id: 'c1', kind: 'character', name: '林夜', summary: '冷峻侦探', content: '寡言', updatedAtMs: 1 }],
      roles: { userName: '诺文创作者', assistantName: '林夜', showRoleHeader: true },
    })
    expect(cardWire[0].content).not.toContain('Nova')
    expect(cardWire[0].content).not.toContain('小晴')
    expect(cardWire[0].content).not.toContain('活泼元气')
    expect(cardWire[0].content).toContain('Assistant: 林夜')
    expect(cardWire[0].content).not.toContain('诺文创作者')

    const customSessionWire = assembleSystemAndTurnContext({
      ...base,
      globalSoul: {
        assistantName: '小晴',
        speakingTone: '活泼元气',
        replyLanguage: 'auto',
        systemPrompt: '你是用户的日常元气秘书小晴。',
      },
      sessionPrompt: 'You are a strict compiler.',
    })
    expect(customSessionWire[0].content).not.toContain('小晴')
    expect(customSessionWire[0].content).not.toContain('活泼元气')
    expect(customSessionWire[0].content).toContain('You are a strict compiler.')
  })

  it('physically isolates multi-character channel history and memory nodes end-to-end in mockHost', () => {
    vi.useFakeTimers()
    try {
      const c = openController()
      c.createSession()
      c.setReplyMode('mock')
      c.upsertSessionMemoryNode({
        title: '公共/雾港钟楼',
        body: '钟楼每逢午夜敲响。',
        routing: 'triggered',
        triggers: ['钟楼'],
      })
      c.upsertSessionMemoryNode({
        title: '林夜私密/真钥匙',
        body: '林夜知道真钥匙藏在钟楼顶层。',
        routing: 'triggered',
        triggers: ['钟楼', '钥匙'],
        channelId: 'char:linye',
      })
      c.upsertSessionMemoryNode({
        title: '苏珊私密/密信',
        body: '苏珊把密信缝进了钟楼幕布。',
        routing: 'triggered',
        triggers: ['钟楼', '密信'],
        channelId: 'char:susan',
      })

      // 1. Public event
      c.sendUserMessage('公共剧情：雾港钟楼响了。')
      vi.runAllTimers()

      // 2. Private chat with Character A (char:linye)
      c.sendUserMessage(
        '林夜，我把真钥匙藏在钟楼顶层了，千万别告诉苏珊。',
        undefined,
        undefined,
        undefined,
        true,
        { channelId: 'char:linye' },
      )
      const traceA = c.getSnapshot().debugInspector.lastTurn!
      const wireTextA = traceA.wireMessages.map((m) => m.content).join('\n')
      expect(wireTextA).toContain('公共剧情：雾港钟楼响了。')
      expect(wireTextA).toContain('林夜知道真钥匙藏在钟楼顶层')
      expect(wireTextA).not.toContain('苏珊把密信缝进了钟楼幕布')
      vi.runAllTimers()

      // Assistant reply to char:linye is stamped with char:linye in live store immediately
      expect(store.getState().messages.at(-1)?.role).toBe('assistant')
      expect(store.getState().messages.at(-1)?.channelId).toBe('char:linye')

      // 3. Private chat with Character B (char:susan) -> MUST physically exclude ALL char:linye turns & memories!
      c.sendUserMessage(
        '苏珊，钟楼里有什么秘密吗？',
        undefined,
        undefined,
        undefined,
        true,
        { channelId: 'char:susan' },
      )
      const traceB = c.getSnapshot().debugInspector.lastTurn!
      const wireTextB = traceB.wireMessages.map((m) => m.content).join('\n')
      expect(wireTextB).toContain('公共剧情：雾港钟楼响了。')
      expect(wireTextB).toContain('苏珊把密信缝进了钟楼幕布')
      expect(wireTextB).not.toContain('林夜，我把真钥匙藏在钟楼顶层了')
      expect(wireTextB).not.toContain('林夜知道真钥匙藏在钟楼顶层')
      // Only 1 public user + 1 public assistant + 1 current char:susan user (3 non-system messages, NOT 5!)
      expect(traceB.wireMessages.filter((m) => m.role !== 'system')).toHaveLength(3)
      vi.runAllTimers()

      // 4. Omniscient GM turn sees all channels
      c.sendUserMessage(
        '导演视角总结全场钟楼线索',
        undefined,
        undefined,
        undefined,
        true,
        { channelId: 'gm', visibleChannels: ['*'] },
      )
      const traceGm = c.getSnapshot().debugInspector.lastTurn!
      const wireTextGm = traceGm.wireMessages.map((m) => m.content).join('\n')
      expect(wireTextGm).toContain('林夜，我把真钥匙藏在钟楼顶层了')
      expect(wireTextGm).toContain('苏珊，钟楼里有什么秘密吗？')
      expect(wireTextGm).toContain('林夜知道真钥匙藏在钟楼顶层')
      expect(wireTextGm).toContain('苏珊把密信缝进了钟楼幕布')
      vi.runAllTimers()
    } finally {
      vi.useRealTimers()
    }
  })

  it('injects clean Chat and Work mode positioning in system prompt without legacy 6-tool English text or user-message pollution', () => {
    const base: TurnContextInput = {
      globalSoul: { assistantName: '诺文助手', speakingTone: '', replyLanguage: 'auto', systemPrompt: 'You are a helpful assistant.' },
      sessionPrompt: 'You are a helpful assistant.',
      mountedCards: [],
      roles: { userName: '诺文创作者', assistantName: '诺文助手', showRoleHeader: true },
      storySettings: { sessionMode: 'chat' },
      messages: [{ role: 'user', content: '你好' }],
    }
    const chatWire = assembleSystemAndTurnContext(base)
    const workWire = assembleSystemAndTurnContext({ ...base, storySettings: { sessionMode: 'work' } })
    expect(workWire[0].content).not.toContain('[Work Mode active]')
    expect(chatWire[0].content).toContain('我现在和用户在 Chat 模式中')
    expect(workWire[0].content).toContain('我现在和用户在 Work 模式中')
    expect(chatWire.at(-1)?.content).toBe('你好')
    expect(workWire.at(-1)?.content).toBe('你好')
  })

  it('honors probedSnapshot when smartConfig is true and validates stage JS without eval', () => {
    const eff = resolveEffectiveModelConfig({
      smartConfig: true,
      contextWindow: 1_000_000,
      probedSnapshot: {
        probedAtMs: 1,
        contextWindow: 131_072,
        maxOutputTokens: 16_384,
        temperature: 0.7,
        inputModalities: ['text', 'image'],
        supportsNativeWebSearch: true,
        supportsTools: true,
        thinkingDialect: 'enable_thinking',
        reasoningLevels: [],
      },
    })
    expect(eff.contextWindow).toBe(131_072)
    expect(eff.maxOutputTokens).toBe(16_384)
    expect(eff.supportsVision).toBe(true)
    expect(eff.supportsTools).toBe(true)
    expect(eff.supportsNativeWebSearch).toBe(true)
    expect(eff.thinkingDialect).toBe('enable_thinking')

    // CSP-safe static JS validator catches unclosed braces & accepts valid scripts
    const bad = validateStageFiles({
      html: '<script>window.NovexStage.onUpdate(() => { const s = "}"; if (true) {</script>',
      updatedAtMs: 1,
    })
    expect(bad.ok).toBe(false)
    const good = validateStageFiles({
      html: '<style>:root{padding:var(--nv-safe-top)}</style><script>window.NovexStage.onUpdate(() => { const s = "{"; /* } */ return `ok ${1 + 2}`; });</script>',
      updatedAtMs: 1,
    })
    expect(good.ok).toBe(true)

    // stage_read_file strips massive base64 payloads and caps size
    const hugeB64 = 'A'.repeat(20_000)
    const readRes = executeStageBuilderTool(
      'stage_read_file',
      { path: 'stage/index.html', startLine: 1, endLine: 10 },
      { html: `<img src="data:image/png;base64,${hugeB64}" />`, updatedAtMs: 1 },
      () => {},
      'zh',
    )
    expect(readRes.resultJson).toContain('base64 omitted')
    expect(readRes.resultJson.length).toBeLessThan(1000)
  })

  it('normalizes empty tool arguments, preserves reasoning_content on OpenAI wire, and merges parallel Anthropic tool_results', async () => {
    const capturedBodies: Record<string, unknown>[] = []
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n')
    })
    vi.stubGlobal('fetch', fetchMock)

    await streamOpenAiCompatible({
      endpoint: { protocol: 'openai-chat', baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test', modelId: 'deepseek-chat' },
      messages: [
        { role: 'user', content: 'hi' },
        {
          role: 'assistant',
          content: '',
          reasoning_content: 'let me check files',
          tool_calls: [{ id: 'tc1', type: 'function', function: { name: 'stage_validate', arguments: '' } }],
        },
        { role: 'tool', tool_call_id: 'tc1', content: '{"ok":true}' },
      ],
      temperature: 0.7,
      signal: new AbortController().signal,
      onThinkingDelta: () => {},
      onTextDelta: () => {},
    })
    const openAiMsgs = capturedBodies[0].messages as Array<Record<string, unknown>>
    const assistantTurn = openAiMsgs[1]
    expect(assistantTurn.reasoning_content).toBe('let me check files')
    expect((assistantTurn.tool_calls as Array<{ function: { arguments: string } }>)[0].function.arguments).toBe('{}')

    await streamOpenAiCompatible({
      endpoint: { protocol: 'anthropic', baseUrl: 'https://api.anthropic.com', apiKey: 'sk-ant', modelId: 'claude-sonnet-4-5' },
      messages: [
        { role: 'user', content: 'check' },
        {
          role: 'assistant',
          content: '',
          tool_calls: [
            { id: 't1', type: 'function', function: { name: 'a', arguments: '' } },
            { id: 't2', type: 'function', function: { name: 'b', arguments: '' } },
          ],
        },
        { role: 'tool', tool_call_id: 't1', content: 'r1' },
        { role: 'tool', tool_call_id: 't2', content: 'r2' },
      ],
      temperature: 0.7,
      signal: new AbortController().signal,
      onThinkingDelta: () => {},
      onTextDelta: () => {},
    })
    const antMsgs = capturedBodies[1].messages as Array<{ role: string; content: unknown }>
    expect(antMsgs).toHaveLength(3)
    expect(antMsgs[2].role).toBe('user')
    expect(Array.isArray(antMsgs[2].content)).toBe(true)
    expect((antMsgs[2].content as unknown[]).length).toBe(2)

    // Cross-model switch (e.g. Gemini history without thinking -> deepseek-flash in thinking mode):
    // EVERY historical assistant message MUST include reasoning_content ('' fallback when absent).
    await streamOpenAiCompatible({
      endpoint: { protocol: 'openai-chat', baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test', modelId: 'deepseek-flash' },
      messages: [
        { role: 'user', content: '上一轮' },
        { role: 'assistant', content: '来自 gemini 的历史回复（没有 thinking）' },
        { role: 'user', content: '继续' },
      ],
      temperature: 1.0,
      thinkingEnabled: true,
      signal: new AbortController().signal,
      onThinkingDelta: () => {},
      onTextDelta: () => {},
    })
    const dsMsgs = capturedBodies[2].messages as Array<Record<string, unknown>>
    expect(dsMsgs[1]).toHaveProperty('reasoning_content', '')
  })

  it('never swallows thinkingDialect or off-thinking params on deepseek-* relay models, and preserves Claude/Gemini thinking signatures', async () => {
    const capturedBodies: Record<string, unknown>[] = []
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n')
    })
    vi.stubGlobal('fetch', fetchMock)

    // 1. deepseek-flash on relay with thinkingEnabled=false + thinking_disabled -> MUST send thinking: { type: 'disabled' }
    await streamOpenAiCompatible({
      endpoint: { protocol: 'openai-chat', baseUrl: 'https://relay.example.com/v1', apiKey: 'sk', modelId: 'deepseek-flash' },
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 1.0,
      thinkingEnabled: false,
      thinkingDialect: 'thinking_disabled',
      signal: new AbortController().signal,
      onThinkingDelta: () => {},
      onTextDelta: () => {},
    })
    expect(capturedBodies[0].thinking).toEqual({ type: 'disabled' })

    // 2. deepseek-flash with thinkingEnabled=false + enable_thinking -> MUST send enable_thinking: false
    await streamOpenAiCompatible({
      endpoint: { protocol: 'openai-chat', baseUrl: 'https://relay.example.com/v1', apiKey: 'sk', modelId: 'deepseek-flash' },
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 1.0,
      thinkingEnabled: false,
      thinkingDialect: 'enable_thinking',
      signal: new AbortController().signal,
      onThinkingDelta: () => {},
      onTextDelta: () => {},
    })
    expect(capturedBodies[1].enable_thinking).toBe(false)

    // 3. deepseek-flash with thinkingEnabled=false + auto on custom relay -> infers DeepSeek off-thinking `{ type: 'disabled' }`
    await streamOpenAiCompatible({
      endpoint: { protocol: 'openai-chat', baseUrl: 'https://relay.example.com/v1', apiKey: 'sk', modelId: 'deepseek-flash' },
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 1.0,
      thinkingEnabled: false,
      thinkingDialect: 'auto',
      signal: new AbortController().signal,
      onThinkingDelta: () => {},
      onTextDelta: () => {},
    })
    expect(capturedBodies[2].thinking).toEqual({ type: 'disabled' })

    // 4. Anthropic preserves thinking + signature block on tool-use assistant turn
    await streamOpenAiCompatible({
      endpoint: { protocol: 'anthropic', baseUrl: 'https://api.anthropic.com', apiKey: 'sk', modelId: 'claude-sonnet-4-5' },
      messages: [
        { role: 'user', content: 'run' },
        {
          role: 'assistant',
          content: '',
          reasoning_content: 'step 1',
          thinking_signature: 'sig_abc123',
          tool_calls: [{ id: 't1', type: 'function', function: { name: 'ping', arguments: '{}' } }],
        },
        { role: 'tool', tool_call_id: 't1', content: 'ok' },
      ],
      temperature: 1.0,
      thinkingEnabled: true,
      signal: new AbortController().signal,
      onThinkingDelta: () => {},
      onTextDelta: () => {},
    })
    const antAssistant = (capturedBodies[3].messages as Array<{ content: Array<Record<string, unknown>> }>)[1]
    expect(antAssistant.content[0]).toEqual({ type: 'thinking', thinking: 'step 1', signature: 'sig_abc123' })

    // 5. Gemini preserves thoughtSignature on functionCall part
    await streamOpenAiCompatible({
      endpoint: { protocol: 'google-gemini', baseUrl: 'https://generativelanguage.googleapis.com', apiKey: 'sk', modelId: 'gemini-2.5-pro' },
      messages: [
        { role: 'user', content: 'run' },
        {
          role: 'assistant',
          content: '',
          thinking_signature: 'gem_sig_999',
          tool_calls: [{ id: 'g1', type: 'function', function: { name: 'ping', arguments: '{}' } }],
        },
        { role: 'tool', tool_call_id: 'g1', content: 'ok' },
      ],
      temperature: 1.0,
      thinkingEnabled: true,
      signal: new AbortController().signal,
      onThinkingDelta: () => {},
      onTextDelta: () => {},
    })
    const gemModel = (capturedBodies[4].contents as Array<{ parts: Array<Record<string, unknown>> }>)[1]
    expect(gemModel.parts[0].thoughtSignature).toBe('gem_sig_999')

    // 6. resolveEffectiveThinkingOptions honors probedSnapshot.reasoningLevels when smartConfig is true
    const opts = resolveEffectiveThinkingOptions('openai-chat', 'custom-x', 'https://relay.example.com/v1', false, {
      smartConfig: true,
      reasoningLevels: ['old'],
      probedSnapshot: {
        probedAtMs: 1,
        contextWindow: 128_000,
        maxOutputTokens: 8192,
        temperature: 0.7,
        inputModalities: ['text'],
        supportsNativeWebSearch: false,
        supportsTools: true,
        thinkingDialect: 'enable_thinking',
        reasoningLevels: ['low', 'high'],
      },
    })
    expect(opts.effortOptions).toEqual(['low', 'high'])
  })

  it('preserves channelId and attachments across edit_and_resend and user regenerate', () => {
    vi.useFakeTimers()
    try {
      const c = openController()
      c.createSession()
      c.setReplyMode('mock')
      const sampleAtt = [{ id: 'att-1', kind: 'file' as const, name: 'clue.txt', mimeType: 'text/plain', sizeBytes: 12, textContent: 'secret clue' }]
      c.sendUserMessage('林夜私聊原文', undefined, sampleAtt, undefined, true, { channelId: 'char:linye', visibleChannels: ['public', 'char:linye'] })
      vi.runAllTimers()
      const origUser = store.getState().messages.find((m) => m.role === 'user')!
      expect(origUser.channelId).toBe('char:linye')

      c.handleAction({ type: 'edit_and_resend', messageId: origUser.id, text: '林夜私聊修改后' })
      vi.runAllTimers()
      const editedUser = store.getState().messages.find((m) => m.role === 'user' && m.content === '林夜私聊修改后')!
      expect(editedUser.channelId).toBe('char:linye')
      expect(editedUser.attachments?.[0]?.name).toBe('clue.txt')
      expect(store.getState().messages.at(-1)?.channelId).toBe('char:linye')

      c.handleAction({ type: 'regenerate', messageId: editedUser.id })
      vi.runAllTimers()
      expect(store.getState().messages.at(-1)?.channelId).toBe('char:linye')

      // Retrying Turn 1 after Turn 2 exists MUST NOT leak Turn 1's old reply or Turn 2 into wireMessages
      c.createSession()
      c.sendUserMessage('第一问')
      vi.runAllTimers()
      const firstUser = store.getState().messages.find((m) => m.role === 'user' && m.content === '第一问')!
      c.sendUserMessage('第二问')
      vi.runAllTimers()
      c.handleAction({ type: 'regenerate', messageId: firstUser.id })
      const retryWire = c.getSnapshot().debugInspector.lastTurn!.wireMessages
      const retryText = retryWire.map((m) => m.content).join('\n')
      expect(retryText).toContain('第一问')
      expect(retryText).not.toContain('第二问')
      vi.runAllTimers()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('imported prompt purification', () => {
  const options = {
    endpoint: primary,
    rawSystemPrompt: 'Current date: 2026-11-24\nThe captain never leaves the harbor.\n<tools>weather()</tools>',
    sampleMessages: [{ role: 'assistant', content: 'Fog again. Wait here.' }] satisfies LiveWireMessage[],
    locale: 'en' as const,
  }
  const fallback = { purifiedPrompt: 'The captain never leaves the harbor.', extractedStyle: '' }

  it('cleans locally without sending imported content when offline', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await purifySystemPrompt(options)).toEqual(fallback)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each(['network failure', 'malformed JSON', 'missing field'])('recovers from %s with the local result', async failure => {
    const fetchMock = vi.fn<typeof fetch>()
    if (failure === 'network failure') fetchMock.mockRejectedValue(new TypeError('offline'))
    else {
      const content = failure === 'malformed JSON' ? '{oops' : '{"purifiedPrompt":"partial"}'
      fetchMock.mockResolvedValue(new Response(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n`))
    }
    vi.stubGlobal('fetch', fetchMock)
    expect(await purifySystemPrompt(options)).toEqual(fallback)
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it.each(['openai-chat', 'openai-responses', 'anthropic', 'google-gemini'] as const)(
    'extracts settings and style from streamed %s text', async protocol => {
      const result = { purifiedPrompt: 'Keep the captain in the harbor.', extractedStyle: 'Short sentences.' }
      const frame = (chunk: string) => {
        switch (protocol) {
          case 'openai-chat': return { choices: [{ delta: { content: chunk } }] }
          case 'openai-responses': return { type: 'response.output_text.delta', delta: chunk }
          case 'anthropic': return { type: 'content_block_delta', delta: { type: 'text_delta', text: chunk } }
          case 'google-gemini': return { candidates: [{ content: { parts: [{ text: chunk }] } }] }
        }
      }
      const json = JSON.stringify(result)
      const frames = [json.slice(0, 10), json.slice(10)].map(chunk => `data: ${JSON.stringify(frame(chunk))}\n\n`)
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(frames.join('')))
      vi.stubGlobal('fetch', fetchMock)
      expect(await purifySystemPrompt({ ...options, endpoint: { ...primary, protocol } })).toEqual(result)
      const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body))
      const userData = protocol === 'google-gemini'
        ? body.contents[0].parts[0].text
        : (body.input ?? body.messages).at(-1).content
      expect(JSON.parse(userData)).toEqual({ rawSystemPrompt: options.rawSystemPrompt, sampleMessages: options.sampleMessages })
    },
  )

  it('returns a proposed edit while preserving the session prompt, style, and stored history', async () => {
    const c = liveController()
    c.setReplyMode('live')
    c.updateConfig({ systemPrompt: 'You are the captain.' })
    c.updateSessionStorySettings({ textStylePrompt: 'Keep the existing style.' })
    const before = structuredClone(loadFastSnapshotSync())
    const candidate = { purifiedPrompt: 'Act as the captain.', extractedStyle: 'Brief nautical prose.' }
    const frame = { choices: [{ delta: { content: JSON.stringify(candidate) } }] }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(`data: ${JSON.stringify(frame)}\n`)))
    expect(await c.purifyCurrentSessionPrompt()).toEqual({ ok: true, ...candidate })
    expect(store.getState().config.systemPrompt).toBe('You are the captain.')
    expect(c.getSnapshot().activeStorySettings.textStylePrompt).toBe('Keep the existing style.')
    expect(loadFastSnapshotSync()).toEqual(before)
  })

  it('runs multiple sessions concurrently without aborting on session switch or leaking deltas', async () => {
    const encoder = new TextEncoder()
    const streams: Array<{ push: (text: string) => void; close: () => void; aborted: boolean }> = []
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((_url, init) => {
      const entry = { push: (_t: string) => {}, close: () => {}, aborted: false }
      const body = new ReadableStream<Uint8Array>({
        start(ctrl) {
          entry.push = (text: string) => {
            ctrl.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`))
          }
          entry.close = () => {
            ctrl.enqueue(encoder.encode('data: [DONE]\n\n'))
            ctrl.close()
          }
          init?.signal?.addEventListener('abort', () => {
            entry.aborted = true
            try { ctrl.error(new DOMException('Aborted', 'AbortError')) } catch { /* ignore */ }
          })
        },
      })
      streams.push(entry)
      return Promise.resolve(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }))
    })
    vi.stubGlobal('fetch', fetchMock)

    const c = liveController()
    c.setReplyMode('live')
    const sessionA = c.getSnapshot().activeSessionId

    // 1. Start stream in Session A
    c.sendUserMessage('Prompt A')
    await vi.waitFor(() => expect(streams).toHaveLength(1))
    expect(c.getSnapshot().isStreaming).toBe(true)

    // 2. Create & switch to Session B — Session A MUST keep running in the background
    c.createSession()
    const sessionB = c.getSnapshot().activeSessionId
    expect(sessionB).not.toBe(sessionA)
    expect(streams[0].aborted).toBe(false)
    expect(c.getSnapshot().isStreaming).toBe(false)
    expect(c.getSnapshot().sessions.find((s) => s.id === sessionA)?.isStreaming).toBe(true)

    // 3. Start stream in Session B simultaneously
    c.sendUserMessage('Prompt B')
    await vi.waitFor(() => expect(streams).toHaveLength(2))
    expect(c.getSnapshot().isStreaming).toBe(true)

    // 4. Emit deltas to BOTH A and B — B's foreground store must NOT receive A's text
    streams[0].push('Alpha-1 ')
    streams[1].push('Beta-1 ')
    await vi.waitFor(() => {
      store.flush()
      expect(store.getState().messages.at(-1)?.content).toBe('Beta-1 ')
    })
    expect(store.getState().messages.at(-1)?.content).not.toContain('Alpha')

    // 5. Switch back to A mid-stream — sees Alpha-1 immediately and receives Alpha-2 live
    c.selectSession(sessionA)
    expect(c.getSnapshot().isStreaming).toBe(true)
    expect(store.getState().messages.at(-1)?.content).toBe('Alpha-1 ')
    streams[0].push('Alpha-2')
    await vi.waitFor(() => {
      store.flush()
      expect(store.getState().messages.at(-1)?.content).toBe('Alpha-1 Alpha-2')
    })

    // 6. Stop A only — B must continue running and finish cleanly in the background
    c.stopActiveRun()
    expect(streams[0].aborted).toBe(true)
    expect(streams[1].aborted).toBe(false)
    expect(c.getSnapshot().isStreaming).toBe(false)
    expect(c.getSnapshot().sessions.find((s) => s.id === sessionB)?.isStreaming).toBe(true)

    streams[1].push('Beta-2')
    streams[1].close()
    await vi.waitFor(() => expect(c.getSnapshot().sessions.find((s) => s.id === sessionB)?.isStreaming).toBe(false))

    c.selectSession(sessionB)
    expect(store.getState().messages.at(-1)?.content).toBe('Beta-1 Beta-2')
    expect(store.getState().messages.at(-1)?.phase).toBe('done')
  })
})

describe('cross-chat memory on the wire', () => {
  it('only sends chosen notes, across stories and restarts, with no transcript or keyword spill', async () => {
    const calls = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n'))
    vi.stubGlobal('fetch', calls)
    let c = liveController()
    const send = async (text: string) => {
      const before = calls.mock.calls.length
      c.sendUserMessage(text)
      await vi.waitFor(() => expect(c.getSnapshot().isStreaming).toBe(false))
      const messages = JSON.parse(String(calls.mock.calls[before][1]?.body)).messages as LiveWireMessage[]
      expect(messages.slice(0, -1).map(m => m.content).join('')).not.toContain('copper-map')
      return messages.at(-1)?.content
    }
    const notes = [{ body: 'copper-map', keywords: 'Wharf、码头' }, { body: 'blue-hat', keywords: '' }]
    const save = (enabled: boolean, list = notes) =>
      c.saveSharedMemory(c.getSnapshot().sharedMemory, { enabled, notes: list })
    expect(c.getSnapshot().sharedMemory).toEqual({ enabled: false, notes: [] })
    c.upsertSessionMemoryNode({ title: 'Other', body: 'private story', triggers: ['码头'] })
    expect(save(false)).toBe(true)
    expect(await send('WHARF')).toBe('WHARF')
    expect(save(true)).toBe(true)
    expect(await send('WHARF')).toContain('copper-map')
    c.createSession()
    c.updateSessionStorySettings({ perTurnPrompt: '码头' })
    const missed = await send('Hello')
    expect(missed).toContain('blue-hat')
    expect(missed).not.toContain('copper-map')
    expect(missed).not.toContain('private story')
    const hit = await send('去码头')
    expect(hit).toContain('copper-map')
    expect(hit).not.toContain('private story')
    expect(JSON.stringify(loadFastSnapshotSync())).not.toContain('copper-map')
    c = openController()
    c.setLiveEndpoint(primary)
    expect(c.getSnapshot().sharedMemory.enabled).toBe(true)
    expect(await send('WHARF')).toContain('copper-map')
    expect(save(true, [{ body: 'new-hat', keywords: '' }])).toBe(true)
    const updated = await send('WHARF')
    expect(updated).toContain('new-hat')
    expect(updated).not.toContain('copper-map')
    expect(save(false)).toBe(true)
    expect(await send('WHARF')).not.toContain('copper-map')
    expect(save(true, [])).toBe(true)
    expect(await send('WHARF')).not.toContain('blue-hat')
  })

  it('does not publish failed saves or let an older window revert a change', () => {
    const c = openController()
    const before = c.getSnapshot().sharedMemory
    const next = { enabled: true, notes: [{ body: 'hello', keywords: '' }] }
    const other = openController()
    expect(other.saveSharedMemory(before, next)).toBe(true)
    expect(c.saveSharedMemory(before, { ...next, notes: [] })).toBe(false)
    const write = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw Error('full') })
    expect(c.saveSharedMemory(next, before)).toBe(false)
    expect(c.getSnapshot().sharedMemory).toEqual(next)
    write.mockRestore()
  })
})

it('keeps unsent quoted text in the composer when a card initiates a turn', async () => {
  const calls = vi.fn<typeof fetch>().mockImplementation(async () =>
    new Response('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n'))
  vi.stubGlobal('fetch', calls)
  const c = liveController()
  c.handleAction({ type: 'quote_message', messageId: 'draft', text: 'private-draft' })
  c.sendUserMessage('Card event', undefined, undefined, undefined, true, { channelId: 'card-only' })
  await vi.waitFor(() => expect(c.getSnapshot().isStreaming).toBe(false))
  expect(calls.mock.calls[0][1]?.body).toContain('Card event')
  expect(calls.mock.calls[0][1]?.body).not.toContain('private-draft')
  expect(c.currentDraft().get().quote?.text).toBe('private-draft')
})

it('does not remember a failed conversation import when a turn reminder is later saved', async () => {
  const options = { failWrites: false }
  vi.stubGlobal('indexedDB', createFakeIdb(options).fakeIndexedDB)
  const c = openController()
  const original = c.getSnapshot().activeSessionId
  const input = new File([JSON.stringify({ messages: [{role:'user',content:'Imported text'}] })], 'old.json')
  const parsed = await c.parseLegacyConversationFile(input)
  expect(parsed.ok).toBe(true)
  options.failWrites = true
  expect((await c.commitImportedConversations(parsed.conversations)).ok).toBe(false)
  expect(c.getSnapshot().activeSessionId).toBe(original)
  expect(c.getSnapshot().sessions).toHaveLength(1)
  options.failWrites = false
  c.updateSessionStorySettings({ perTurnPrompt: 'test' })
  expect(loadFastSnapshotSync()?.sessions.map(s => s.id)).toEqual([original])
})

it.each(['disable', 'delete', 'edit', 'switch provider', 'keep'])('rechecks shared notes before failover (%s)', async action => {
  const c = liveController()
  const notes = [{ body: 'private-note', keywords: '' }]
  c.saveSharedMemory(c.getSnapshot().sharedMemory, { enabled: true, notes })
  const calls = vi.fn<typeof fetch>().mockImplementationOnce(async () => {
    const other = createPreviewController()
    if (action === 'switch provider') c.activateProviderProfile('backup')
    else if (action !== 'keep') {
      const next = action === 'delete' ? [] : action === 'edit' ? [{body:'new-note',keywords:''}] : notes
      other.saveSharedMemory(other.getSnapshot().sharedMemory, { enabled: action !== 'disable', notes: next })
    }
    return new Response(null, { status: 503 })
  }).mockImplementation(async () => new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n'))
  vi.stubGlobal('fetch', calls)
  c.sendUserMessage('Hello')
  await vi.waitFor(() => expect(c.getSnapshot().isStreaming).toBe(false))
  expect(calls.mock.calls[0][1]?.body).toContain('private-note')
  expect(calls).toHaveBeenCalledTimes(action === 'keep' ? 2 : 1)
  if (action === 'keep') expect(calls.mock.calls[1][1]?.body).toContain('private-note')
  else expect(store.getState().messages.at(-1)?.errorMessage).toMatch(/跨会话记忆|Cross-chat memory/)
})

it('checks permission before retrying an unsupported provider request without thinking fields', async () => {
  const calls = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 400 }))
  vi.stubGlobal('fetch', calls)
  const beforeRequest = vi.fn().mockImplementationOnce(() => {}).mockImplementation(() => { throw Error('revoked') })
  await expect(streamOpenAiCompatible({
    endpoint: { ...primary, baseUrl: 'https://openrouter.ai/api/v1', modelId: 'test' },
    messages: [{role:'user', content:'Note'}], temperature: 0.4, signal: new AbortController().signal,
    thinkingEnabled: true, thinkingDialect: 'auto', beforeRequest, onTextDelta() {}, onThinkingDelta() {},
  })).rejects.toThrow('revoked')
  expect(calls).toHaveBeenCalledTimes(1)
})

it.each(['memory', 'prompt'])('does not reuse a story containing only local %s, even on restart', async kind => {
  const { isPristineEmptySnapshot } = await import('../storage/recovery')
  const calls = vi.fn<typeof fetch>().mockImplementation(async () =>
    new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n'))
  vi.stubGlobal('fetch', calls)
  const c = liveController()
  const first = c.getSnapshot().activeSessionId
  if (kind === 'memory') c.upsertSessionMemoryNode({ title: 'Hint', body: 'private-local', triggers: ['tower'] })
  else c.updateConfig({ systemPrompt: 'private-local' })
  expect(isPristineEmptySnapshot(loadFastSnapshotSync()!)).toBe(false)
  c.createSession()
  expect(c.getSnapshot().activeSessionId).not.toBe(first)
  const reopened = createPreviewController(loadFastSnapshotSync())
  expect(reopened.getSnapshot().sessions).toHaveLength(2)
  expect(reopened.getSnapshot().activeSessionId).not.toBe(first)
  expect(reopened.getSnapshot().sharedMemory.enabled).toBe(false)
  c.sendUserMessage('tower')
  await vi.waitFor(() => expect(c.getSnapshot().isStreaming).toBe(false))
  expect(calls.mock.calls[0][1]?.body).not.toContain('private-local')
  c.selectSession(first)
  c.sendUserMessage('tower')
  await vi.waitFor(() => expect(c.getSnapshot().isStreaming).toBe(false))
  expect(calls.mock.calls[1][1]?.body).toContain('private-local')
})
