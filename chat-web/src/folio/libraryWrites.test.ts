import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPreviewController } from '../preview/mockHost'
import { clearDatabaseSnapshot, loadDatabaseSnapshotAsync, loadFastSnapshotSync } from '../storage/localDb'
import { createFakeIdb, createFakeNativeVaultBridge } from '../storage/testStorage'
import { stageKvGet, stageKvSet } from '../storage/stageKvStore'
import { newCard, type StoredCard } from './shelf'
import { initialFolio, type Folio } from './model'
import { viewOf } from './placement'

const make = () => newCard({ name: '春寒', kind: 'character', content: 'private', summary: '' }, 'notes')!
function start() {
  const controller = createPreviewController()
  controller.handleAction({ type: 'ready', protocolVersion: 1 })
  return controller
}
beforeEach(async () => {
  vi.stubGlobal('window', {
    setTimeout, clearTimeout, NovenChat: { dispatch: vi.fn() },
    localStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() },
  })
  await clearDatabaseSnapshot()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it.each(['save', 'import', 'delete', 'create'] as const)('does not let a finishing reply capture a failed %s', async action => {
  const { bridge, buckets } = createFakeNativeVaultBridge()
  Object.assign(window, { NovexVaultBridge: bridge })
  const c = start(), original = make(), other = make()
  expect(await c.art.save(original.id, initialFolio(original), undefined, original)).toBe('ok')
  const before = c.art.get(original.id)!
  const after: Folio = { ...before, surface: { ...viewOf(before), tone: 'midnight' } }
  c.setReplyMode('mock')
  c.setStreamSpeed('fast')
  await vi.waitFor(() => expect(buckets.get('cards')!.size).toBe(1))
  await new Promise(resolve => setTimeout(resolve, 5))
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  window.setTimeout = setTimeout as unknown as typeof window.setTimeout
  window.clearTimeout = clearTimeout as unknown as typeof window.clearTimeout
  c.sendUserMessage('Do not drop this turn')
  await vi.advanceTimersByTimeAsync(0)
  const send = bridge.postMessage.bind(bridge)
  let release: (() => void) | undefined
  bridge.postMessage = raw => {
    const { reqId, op, puts, deletes } = JSON.parse(raw)
    if (release || op !== 'commitBatch' || ![...puts, ...deletes].some(v => v.b === 'cards')) return send(raw)
    release = () => bridge.onmessage?.({ data: JSON.stringify({ reqId, ok: false, error: 'SQLITE_FULL' }) })
  }
  const pending = action === 'delete' ? c.deleteCard(original.id) :
    action === 'import' ? c.importCardFile(new File([JSON.stringify({ cards: [other] })], 'one.json')).then(r => r.ok) :
    (action === 'save' ? c.art.save(original.id, after, before)
      : c.art.save(other.id, initialFolio(other), undefined, other)).then(r => r === 'ok')
  await vi.advanceTimersByTimeAsync(0)
  expect(release).toBeDefined()
  await vi.advanceTimersByTimeAsync(7000)
  release!()
  expect(await pending).toBe(false)
  await vi.advanceTimersByTimeAsync(50)
  vi.useRealTimers()
  const saved = await loadDatabaseSnapshotAsync()
  expect(saved?.cards.map(c => c.id)).toEqual([original.id])
  expect((saved!.cards[0] as StoredCard).folio).toEqual(before)
  expect(c.art.get(original.id)).toBe(before)
  expect(c.art.get(other.id)).toBeUndefined()
  expect(saved?.sessions.flatMap(s => s.messages.map(m => m.content))).toContain('Do not drop this turn')
  expect(saved?.sessions.flatMap(s => s.messages).some(m => m.phase === 'done' && m.role === 'assistant')).toBe(true)
})

it.each(['native', 'browser'])('rejects damaged backups before switching the live library and installs a good one once on %s', async host => {
  const native = createFakeNativeVaultBridge()
  const idb = { failWrites: false }
  if (host === 'native') Object.assign(window, { NovexVaultBridge: native.bridge })
  else vi.stubGlobal('indexedDB', createFakeIdb(idb).fakeIndexedDB)
  const old = make(), c = start()
  expect(await c.art.save(old.id, initialFolio(old), undefined, old)).toBe('ok')
  const db = loadFastSnapshotSync()!
  const replacement = make()
  const folio = initialFolio(replacement)
  const next = { snapshot: { ...db, cards: [{ ...replacement, folio }] }, stageKv: { 'story::page': 3 } }
  await stageKvSet('story', 'old', true)
  const invalid = { ...folio, surface: { ...viewOf(folio), items: [
    { id: 'lost', target: { kind: 'page', ref: folio.pages[0].id }, x: 4, y: 0, w: 2, h: 2 },
  ] } }
  for (const delta of [{ cards: [{ ...replacement, folio: invalid }] }, { cards: [old, old] },
    { cards: null }, { sessions: [{}] }, { sessions: [{ ...db.sessions[0], messages: [null] }] }]) {
    expect((await c.importFullBackupJson(JSON.stringify({ ...next, snapshot: { ...next.snapshot, ...delta } }))).ok).toBe(false)
    expect(c.getSnapshot().cards.map(c => c.id)).toEqual([old.id])
  }
  native.ctrl.failCommits = idb.failWrites = true
  expect((await c.importFullBackupJson(JSON.stringify(next))).ok).toBe(false)
  expect(c.getSnapshot().cards.map(c => c.id)).toEqual([old.id])
  expect((await loadDatabaseSnapshotAsync())?.cards.map(c => c.id)).toEqual([old.id])
  expect(await stageKvGet('story', 'old')).toBe(true)
  native.ctrl.failCommits = idb.failWrites = false
  expect((await c.importFullBackupJson(JSON.stringify(next))).ok).toBe(true)
  expect((await loadDatabaseSnapshotAsync())?.cards.map(c => c.id)).toEqual([replacement.id])
  expect(await stageKvGet('story', 'page')).toBe(3)
  expect(await stageKvGet('story', 'old')).toBeUndefined()
  expect(c.art.get(replacement.id)).toEqual(folio)
})

it('keeps both the live and cold-start copy when nested backup fields cannot be used', async () => {
  const { bridge } = createFakeNativeVaultBridge()
  Object.assign(window, { NovexVaultBridge: bridge })
  const c = start(), old = make(), next = make()
  await c.art.save(old.id, initialFolio(old), undefined, old)
  const original = loadFastSnapshotSync()!
  const base = { ...original, cards: [next] }
  for (const settings of [{ userDisplayName: 23 }, { textStylePrompt: 9 }, { assistantAvatarOverride: 42 },
    { perTurnPrompt: {} }, { realityInjection: { injectNetworkIp: 'false' } }]) {
    const snapshot = { ...base, sessions: base.sessions.map(s => ({ ...s, storySettings: settings })) }
    expect((await c.importFullBackupJson(JSON.stringify({ snapshot }))).ok).toBe(false)
  }
  const story = base.sessions[0]
  for (const bad of [
    { snapshot: base, display: { chatBgUrl: 33 } },
    { snapshot: { ...base, globalSoul: { systemPrompt: 2 } } },
    { snapshot: { ...base, sessions: [{ ...story, memoryTreeNodes: [{}] }] } },
    { snapshot: { ...base, cards: [{ ...next, defaults: { textStylePrompt: {} } }] } },
    { snapshot: { ...base, sessions: [{ ...story, messages: [{ id: '1', role: 'user', content: '', attachments: [{ name: [] }] }] }] } },
    { snapshot: { ...base, sessions: [{ ...story, messages: [{ id: '1', role: 'user', content: '', parentId: '1' }] }] } },
    { snapshot: base, stageKv: { junk: 23 } },
  ]) expect((await c.importFullBackupJson(JSON.stringify(bad))).ok).toBe(false)
  expect(c.getSnapshot().cards.map(c => c.id)).toEqual([old.id])
  expect(createPreviewController(await loadDatabaseSnapshotAsync()).getSnapshot().cards.map(c => c.id)).toEqual([old.id])
})

const file = { id: 'file', kind: 'file' as const, name: 'old.txt', mimeType: 'text/plain', sizeBytes: 3 }
const emptyDraft = { text: '', quote: null, files: [] }

it('keeps each unsent draft when starting a new conversation, including files still loading', async () => {
  vi.stubGlobal('indexedDB', createFakeIdb().fakeIndexedDB)
  const c = start()
  const ids: string[] = []
  for (const kind of ['text', 'file', 'quote', 'reading']) {
    const old = c.currentDraft()
    ids.push(c.getSnapshot().activeSessionId)
    if (kind === 'text') old.edit('ink')
    if (kind === 'file') old.add([file])
    if (kind === 'quote') old.quote({ text: 'line', messageId: 'm' })
    const pending = kind === 'reading' ? old.read(Promise.resolve([file])) : undefined
    c.createSession()
    await pending
    expect(c.currentDraft()).not.toBe(old)
    expect(c.currentDraft().get()).toEqual(emptyDraft)
  }
  for (const id of ids) {
    c.selectSession(id)
    expect(c.currentDraft().get()).not.toEqual(emptyDraft)
  }
  expect(c.getSnapshot().sessions).toHaveLength(5)
})

it('removes the actual browser row after an aborted layout save and a later confirmed delete', async () => {
  const opts = { failWrites: false }
  const { fakeIndexedDB, stores } = createFakeIdb(opts)
  vi.stubGlobal('indexedDB', fakeIndexedDB)
  const c = start(), card = make()
  expect(await c.art.save(card.id, initialFolio(card), undefined, card)).toBe('ok')
  const saved = c.art.get(card.id)!
  opts.failWrites = true
  expect(await c.art.save(card.id, { ...saved, surface: { ...viewOf(saved), tone: 'midnight' } }, saved)).not.toBe('ok')
  expect(stores.get('cards')?.size).toBe(1)
  opts.failWrites = false
  expect(await c.deleteCard(card.id)).toBe(true)
  expect(stores.get('cards')?.size).toBe(0)
  expect((await loadDatabaseSnapshotAsync())?.cards).toHaveLength(0)
})

it.each(['native', 'browser'])('commits the story and its progress together and isolates replaced drafts on %s', async host => {
  const native = createFakeNativeVaultBridge(), opts = { failWrites: false }
  const { fakeIndexedDB, stores } = createFakeIdb(opts)
  if (host === 'native') Object.assign(window, { NovexVaultBridge: native.bridge })
  else vi.stubGlobal('indexedDB', fakeIndexedDB)
  const tables = host === 'native' ? native.buckets : stores
  const c = start(), card = make()
  expect(await c.art.save(card.id, initialFolio(card), undefined, card)).toBe('ok')
  const id = c.getSnapshot().activeSessionId
  const old = c.currentDraft()
  old.edit('draft')
  old.add([file])
  old.quote({ text: 'quote', messageId: 'm' })
  const original = old.get()
  const scope = id + '::' + card.id
  const other = id + '2::' + card.id
  await stageKvSet(scope, 'turn', 4)
  await stageKvSet(other, 'turn', 9)
  native.ctrl.failCommits = opts.failWrites = true
  expect(await c.deleteSession(id)).toBe(false)
  expect(c.currentDraft().get()).toEqual(original)
  expect(tables.get('sessions')!.has(id)).toBe(true)
  expect(await stageKvGet(scope, 'turn')).toBe(4)
  native.ctrl.failCommits = opts.failWrites = false
  expect(await c.deleteSession(id)).toBe(true)
  old.add([file])
  expect(c.currentDraft().get()).toEqual(emptyDraft)
  expect(c.getSnapshot().activeSessionId).not.toBe(id)
  expect(tables.get('sessions')!.has(id)).toBe(false)
  expect(await stageKvGet(scope, 'turn')).toBeUndefined()
  expect(await stageKvGet(other, 'turn')).toBe(9)
  const restored = await loadDatabaseSnapshotAsync()
  expect(restored?.sessions.map(s => s.id)).toEqual([c.getSnapshot().activeSessionId])
  expect(restored?.cards[0].id).toBe(card.id)
})

it('deletes inactive stories during a reply with one commit and keeps the active reply', async () => {
  const { bridge, buckets } = createFakeNativeVaultBridge()
  Object.assign(window, { NovexVaultBridge: bridge })
  const c = start(), card = make()
  await c.art.save(card.id, initialFolio(card), undefined, card)
  const first = c.getSnapshot().activeSessionId
  c.startChatWithCard(card.id)
  const second = c.getSnapshot().activeSessionId
  c.startChatWithCard(card.id)
  const active = c.getSnapshot().activeSessionId
  c.setReplyMode('mock')
  c.setStreamSpeed('fast')
  for (const id of [first, second, active]) await stageKvSet(id + '::' + card.id, 'turn', 4)
  await vi.waitFor(() => expect(buckets.get('sessions')!.size).toBe(3))
  const send = vi.spyOn(bridge, 'postMessage')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  window.setTimeout = setTimeout as unknown as typeof window.setTimeout
  window.clearTimeout = clearTimeout as unknown as typeof window.clearTimeout
  c.sendUserMessage('Keep going')
  await vi.advanceTimersByTimeAsync(0)
  const deleted = c.deleteSessions([first, second])
  await vi.advanceTimersByTimeAsync(0)
  expect(await deleted).toBe(true)
  expect(c.getSnapshot().isStreaming).toBe(true)
  expect([...buckets.get('sessions')!.keys()]).toEqual([active])
  expect(buckets.get('stage_kv')!.size).toBe(1)
  const commits = send.mock.calls.map(([raw]) => JSON.parse(raw)).filter(r => r.op === 'commitBatch')
  expect(commits.some(r => r.deletes.filter((d: { b: string }) => d.b === 'stage_kv').length === 2)).toBe(true)
  await vi.advanceTimersByTimeAsync(7000)
  vi.useRealTimers()
  const storage = await loadDatabaseSnapshotAsync()
  expect(storage?.sessions.map(s => s.id)).toEqual([active])
  expect(storage?.sessions[0].messages.some(m => m.role === 'assistant' && m.phase === 'done')).toBe(true)
})

it('reuses empty session instead of spawning duplicate empty sessions and supports pin/archive/batch delete', async () => {
  vi.stubGlobal('indexedDB', createFakeIdb().fakeIndexedDB)
  vi.useFakeTimers()
  const c = start()
  expect(c.getSnapshot().sessions.length).toBe(1)
  c.createSession()
  c.createSession()
  c.createSession()
  expect(c.getSnapshot().sessions.length).toBe(1)

  c.setReplyMode('mock')
  c.setStreamSpeed('fast')
  c.sendUserMessage('First story message')
  await vi.runAllTimersAsync()
  const firstId = c.getSnapshot().activeSessionId

  c.createSession()
  expect(c.getSnapshot().sessions.length).toBe(2)
  const secondId = c.getSnapshot().activeSessionId
  c.createSession()
  expect(c.getSnapshot().sessions.length).toBe(2)

  c.togglePinSessions([firstId], true)
  expect(c.getSnapshot().sessions.find(s => s.id === firstId)?.pinned).toBe(true)

  c.toggleArchiveSessions([firstId], true)
  const archivedItem = c.getSnapshot().sessions.find(s => s.id === firstId)
  expect(archivedItem?.archived).toBe(true)
  expect(archivedItem?.pinned).toBe(false)

  vi.useRealTimers()
  expect(await c.deleteSessions([firstId, secondId])).toBe(true)
  expect(c.getSnapshot().sessions.length).toBe(1)
})

it('stores card settings and new stories before a background reply finishes', async () => {
  const { bridge, buckets } = createFakeNativeVaultBridge()
  Object.assign(window, { NovexVaultBridge: bridge })
  const card = make(), c = start()
  await c.art.save(card.id, initialFolio(card), undefined, card)
  c.setReplyMode('mock')
  c.setStreamSpeed('slow')
  c.startChatWithCard(card.id)
  const first = c.getSnapshot().activeSessionId
  await vi.waitFor(() => expect(buckets.get('sessions')!.has(first)).toBe(true))
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  window.setTimeout = setTimeout as unknown as typeof window.setTimeout
  window.clearTimeout = clearTimeout as unknown as typeof window.clearTimeout
  c.sendUserMessage('最初的信')
  await vi.advanceTimersByTimeAsync(0)
  const cards = () => JSON.parse(buckets.get('cards')!.get(card.id)!)
  const stories = () => buckets.get('sessions')!
  const active = () => JSON.parse([...buckets.get('meta')!.values()][0]).activeSessionId
  c.updateCard(card.id, { modules: [{ id: 'chapter', title: '信', body: '新写的资料', routing: 'always' }] })
  await vi.advanceTimersByTimeAsync(0)
  expect(cards().modules[0].body).toBe('新写的资料')
  // 重开不能恢复网络连接。只在存档标为中断，眼前的输出仍继续。
  const lastReply = () => JSON.parse(stories().get(first)!).messages.at(-1)
  expect(lastReply().phase).toBe('stopped')
  expect(c.getSnapshot().isStreaming).toBe(true)
  await vi.advanceTimersByTimeAsync(31)
  c.startChatWithCard(card.id)
  const second = c.getSnapshot().activeSessionId
  await vi.advanceTimersByTimeAsync(0)
  expect(active()).toBe(second)
  const partial = lastReply()
  expect(partial.phase).toBe('stopped')
  expect(partial.content.length).toBeGreaterThan(0)
  expect(JSON.parse(stories().get(second)!).mountedCardSnapshots[card.id].modules[0].body).toBe('新写的资料')
  expect(c.getSnapshot().sessions.find(s => s.id === first)?.isStreaming).toBe(true)
  // 新故事的第一轮发送和手动停止也不能等另一段故事结束。
  c.sendUserMessage('第二段的开头')
  await vi.advanceTimersByTimeAsync(0)
  const secondMessages = () => JSON.parse(stories().get(second)!).messages
  expect(secondMessages()[0]?.content).toBe('第二段的开头')
  await vi.advanceTimersByTimeAsync(31)
  c.stopActiveRun()
  await vi.advanceTimersByTimeAsync(0)
  expect(secondMessages().at(-1).phase).toBe('stopped')
  expect(secondMessages().at(-1).content.length).toBeGreaterThan(0)
  expect(c.getSnapshot().sessions.find(s => s.id === first)?.isStreaming).toBe(true)
  c.createSession()
  const blank = c.getSnapshot().activeSessionId
  await vi.advanceTimersByTimeAsync(0)
  expect(active()).toBe(blank)
  expect(stories().has(blank)).toBe(true)
  await vi.advanceTimersByTimeAsync(7000)
  vi.useRealTimers()
  const saved = await loadDatabaseSnapshotAsync()
  expect(saved?.activeSessionId).toBe(blank)
  expect(cards().modules[0].body).toBe('新写的资料')
  expect(lastReply().content.startsWith(partial.content)).toBe(true)
  expect(saved?.sessions.find(s => s.id === first)?.messages.some(m => m.role === 'assistant' && m.phase === 'done')).toBe(true)
})
