import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPreviewController } from '../preview/mockHost'
import { defaultSessionConfig } from '../state/chatStore'
import { clearDatabaseSnapshot, loadDatabaseSnapshotAsync, loadFastSnapshotSync, saveDatabaseSnapshot } from '../storage/localDb'
import { createFakeIdb, createFakeNativeVaultBridge } from '../storage/testStorage'
import { stageKvGet, stageKvSet } from '../storage/stageKvStore'
import { initialFolio } from './model'
import { quoteFolio } from './reading'
import { newCard, type StoredCard } from './shelf'

const make = (kind: 'character' | 'world' = 'character') =>
  newCard({ name: '连翘', kind, content: '送信', summary: '' }, '档案')!
const start = () => {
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
afterEach(() => { vi.unstubAllGlobals() })

describe('artwork commits through the application controller', () => {
  it.each(['character', 'world'] as const)('opens a %s as artwork only and reloads a truly empty story', async kind => {
    const { fakeIndexedDB } = createFakeIdb()
    vi.stubGlobal('indexedDB', fakeIndexedDB)
    const c = start()
    const card = make(kind)
    const book = quoteFolio(initialFolio(card), '仅供欣赏', card, '画页')
    expect(await c.art.save(card.id, book, undefined, card)).toBe('ok')
    c.startChatWithCard(card.id)
    const id = c.getSnapshot().activeSessionId
    expect(c.getSnapshot().sessions[0]).toMatchObject({ messageCount: 0, preview: '' })
    const snapshot = loadFastSnapshotSync()!
    const active = snapshot.sessions.find(s => s.id === id)!
    expect(active).toMatchObject({ activeLeafId: null, messages: [], mountedCardIds: [card.id] })
    expect(JSON.stringify(active)).not.toContain('仅供欣赏')
    expect(JSON.stringify(snapshot.cards)).toContain('仅供欣赏')
    const reloaded = start()
    expect(reloaded.getSnapshot().activeSessionId).toBe(id)
    expect(reloaded.art.get(card.id)).toEqual(book)
    expect(reloaded.getSnapshot().activeSessionCards[0]).not.toHaveProperty('folio')
  })
  it('does not rewrite an existing story, even if its first message was added by an older release', async () => {
    vi.stubGlobal('indexedDB', createFakeIdb().fakeIndexedDB)
    const card = make()
    const intro = { id: 'card-intro-12', parentId: null, role: 'assistant' as const, content: '保留这行旧开场。', phase: 'done' as const, createdAtMs: 9 }
    const later = { ...intro, id: 'u-13', parentId: intro.id, role: 'user' as const, content: '好久不见。' }
    const old = { id: 'old', config: defaultSessionConfig('zh'), title: '旧故事', mountedCardIds: [card.id],
      activeLeafId: later.id, preferredChildByParent: {}, messages: [intro, later], updatedAtMs: 10 }
    expect((await saveDatabaseSnapshot({ sessions: [old], cards: [card], activeSessionId: old.id, updatedAtMs: 11 })).ok).toBe(true)
    const c = start()
    c.startChatWithCard(card.id)
    const all = loadFastSnapshotSync()!.sessions
    expect(all.find(s => s.id === old.id)?.messages).toEqual([intro, later])
    expect(all[0].messages).toEqual([])
  })
  it('does not claim to import a card on quota failure and can retry the same artwork', async () => {
    const ctrl = { failWrites: true }
    const { fakeIndexedDB, stores } = createFakeIdb(ctrl)
    vi.stubGlobal('indexedDB', fakeIndexedDB)
    const c = start()
    const card = make(), book = initialFolio(card)
    const file = new File([JSON.stringify({ cards: [{ ...card, folio: book }] })], 'a.json')
    expect(await c.importCardFile(file)).toMatchObject({ ok: false, count: 0 })
    expect(await c.art.save(card.id, book, undefined, card)).toBe('failed')
    expect(c.getSnapshot().cards).toEqual([])
    expect(c.art.get(card.id)).toBeUndefined()
    expect(loadFastSnapshotSync()?.cards ?? []).toEqual([])
    ctrl.failWrites = false
    expect(await c.importCardFile(file)).toMatchObject({ ok: true, count: 1, firstId: card.id })
    expect((stores.get('cards')?.get(card.id) as StoredCard).folio).toEqual(book)
  })
  it('persists the exact pages via the Android bridge and does not overwrite a newer edit', async () => {
    const { ctrl, bridge, buckets } = createFakeNativeVaultBridge()
    Object.assign(window, { NovexVaultBridge: bridge })
    const c = start()
    const card = make(), book = initialFolio(card)
    expect(await c.art.save(card.id, book, undefined, card)).toEqual('ok')
    const before = c.art.get(card.id)!
    const other = quoteFolio(before, '另一封信', card, '信纸')
    ctrl.failCommits = true
    expect(await c.art.save(card.id, other, before)).toBe('failed')
    expect(c.art.get(card.id)).toBe(before)
    expect(JSON.parse(buckets.get('cards')!.get(card.id)!).folio).toEqual(book)
    expect(loadFastSnapshotSync()!.cards[0]).toMatchObject({ folio: book })
    ctrl.failCommits = false
    expect(await c.art.save(card.id, other, before)).toBe('ok')
    expect(await c.art.save(card.id, book, before)).toBe('changed')
    expect(JSON.parse(buckets.get('cards')!.get(card.id)!).folio).toEqual(other)
    const reloaded = await loadDatabaseSnapshotAsync()
    expect(reloaded!.cards[0]).toMatchObject({ folio: other })
  })
  it('makes a distinct copy, keeps its art and removes just the chosen original', async () => {
    vi.stubGlobal('indexedDB', createFakeIdb().fakeIndexedDB)
    const c = start()
    const card = make()
    await c.art.save(card.id, initialFolio(card), undefined, card)
    c.startChatWithCard(card.id)
    const other = (await c.saveSessionCardAsNew(card.id))!
    expect(other.id).not.toBe(card.id)
    const first = c.art.get(other.id)!
    expect(await c.art.save(other.id, quoteFolio(first, '雪', other, '一'), first)).toBe('ok')
    expect(c.art.get(card.id)?.pages).toHaveLength(1)
    expect(await c.deleteCard(card.id)).toBe(true)
    expect(c.art.get(card.id)).toBeUndefined()
    expect(c.art.get(other.id)?.pages).toHaveLength(2)
  })
})

describe('interactive card references', () => {
  it('retains a shared bundle and only cleans it after the last copy is durably removed', async () => {
    const { bridge, ctrl } = createFakeNativeVaultBridge()
    const calls = vi.spyOn(bridge, 'postMessage')
    const deletions = () => calls.mock.calls.map(([request]) => JSON.parse(request)).filter(r => r.op === 'bundleDelete')
    Object.assign(window, { NovexVaultBridge: bridge })
    const card = { ...make(), immersiveStage: { html: 'bundle', bundleId: 'story-12345678' } }
    const c = start()
    expect(await c.art.save(card.id, initialFolio(card), undefined, card)).toBe('ok')
    c.startChatWithCard(card.id)
    const other = (await c.saveSessionCardAsNew(card.id))!
    expect(other.immersiveStage?.bundleId).toBe(card.immersiveStage.bundleId)
    expect(await c.deleteCard(card.id)).toBe(true)
    expect(deletions()).toHaveLength(0)
    ctrl.failCommits = true
    expect(await c.deleteCard(other.id)).toBe(false)
    expect(c.getSnapshot().activeMountedCardIds).toContain(other.id)
    expect(c.art.get(other.id)?.pages).toHaveLength(1)
    expect(deletions()).toHaveLength(0)
    ctrl.failCommits = false
    await c.toggleSessionCard(other.id)
    expect(await c.deleteCard(other.id)).toBe(true)
    expect(deletions().map(d => d.bundleId)).toEqual([card.immersiveStage.bundleId])
  })
  it('keeps the first story playable when a second story copies the card and the library original is removed', async () => {
    const { bridge } = createFakeNativeVaultBridge()
    const calls = vi.spyOn(bridge, 'postMessage')
    const deletions = () => calls.mock.calls.map(([request]) => JSON.parse(request)).filter(r => r.op === 'bundleDelete')
    Object.assign(window, { NovexVaultBridge: bridge })
    const card = { ...make(), immersiveStage: { html: 'bundle', bundleId: 'used-12345678' } }
    const c = start()
    expect(await c.art.save(card.id, initialFolio(card), undefined, card)).toBe('ok')
    c.startChatWithCard(card.id)
    const first = c.getSnapshot().activeSessionId
    const scope = first + '::' + card.id
    expect((await stageKvSet(scope, 'chapter', 17)).ok).toBe(true)
    c.startChatWithCard(card.id)
    const second = c.getSnapshot().activeSessionId
    const other = (await c.saveSessionCardAsNew(card.id))!
    expect(await c.deleteCard(card.id)).toBe(true)
    const reload = createPreviewController(await loadDatabaseSnapshotAsync())
    expect(reload.getSnapshot().cards.map(c => c.id)).toEqual([other.id])
    reload.selectSession(first)
    expect(reload.getSnapshot().activeSessionCards[0]).toMatchObject({ id: card.id, immersiveStage: card.immersiveStage })
    expect(await stageKvGet(scope, 'chapter')).toBe(17)
    const restored = await reload.importCardFile(new File([JSON.stringify({ cards: [{ ...card, name: '导回的卡' }] })], 'again.json'))
    expect(restored.ok).toBe(true)
    expect(restored.firstId).not.toBe(card.id)
    reload.selectSession(second)
    expect(reload.getSnapshot().activeSessionCards[0]?.id).toBe(other.id)
    await reload.toggleSessionCard(other.id)
    expect(await reload.deleteCard(other.id)).toBe(true)
    expect(deletions()).toHaveLength(0)
    await reload.toggleSessionCard(card.id, first)
    await vi.waitFor(() => expect(deletions().map(d => d.bundleId)).toEqual([card.immersiveStage.bundleId]))
    expect(await stageKvGet(scope, 'chapter')).toBeUndefined()
  })
  it('protects a package used by an older version of a card still mounted in a story', async () => {
    const { bridge } = createFakeNativeVaultBridge()
    const calls = vi.spyOn(bridge, 'postMessage')
    Object.assign(window, { NovexVaultBridge: bridge })
    const card = { ...make(), immersiveStage: { html: 'bundle', bundleId: 'old-12345678' } }
    const c = start()
    await c.art.save(card.id, initialFolio(card), undefined, card)
    c.startChatWithCard(card.id)
    const other = (await c.saveSessionCardAsNew(card.id))!
    await c.updateCard(other.id, { immersiveStage: { html: 'next', bundleId: 'new-12345678' } })
    expect(await c.deleteCard(card.id)).toBe(true)
    expect(calls.mock.calls.some(([request]) => JSON.parse(request).op === 'bundleDelete')).toBe(false)
  })
})

describe('imports with older ids and shapes', () => {
  it('keeps artwork and links with old example ids through a full reload', async () => {
    const { bridge, buckets } = createFakeNativeVaultBridge()
    Object.assign(window, { NovexVaultBridge: bridge })
    const a = { ...make('world'), id: 'card-world-mist' }
    const b = { ...make('world'), id: '__session_memory_tree__' }
    const book = initialFolio(a)
    book.pages[0].layers[0].link = { kind: 'card', id: b.id }
    const c = start()
    const file = new File([JSON.stringify({ cards: [{ ...a, folio: book }, b] })], 'works.json')
    const res = await c.importCardFile(file)
    expect(res.ok).toBe(true)
    expect(res.firstId).not.toBe(a.id)
    const reload = createPreviewController(await loadDatabaseSnapshotAsync())
    const ids = reload.getSnapshot().cards.map(x => x.id)
    expect(ids).toHaveLength(2)
    expect(ids).not.toContain(b.id)
    expect(reload.art.get(ids[0])?.pages[0].layers[0].link?.id).toBe(ids[1])
    expect(buckets.get('cards')!.size).toBe(2)
    const raw = loadFastSnapshotSync()!
    const preserved = createPreviewController({ ...raw, cards: [a] })
    expect(preserved.getSnapshot().cards[0]?.id).toBe(a.id)
  })
  it('handles missing bodies in existing story snapshots at startup and from backups', async () => {
    const { bridge } = createFakeNativeVaultBridge()
    Object.assign(window, { NovexVaultBridge: bridge })
    const card = { ...make(), modules: [{ id: 'one', title: '未写完' }] } as StoredCard
    const old = { id: 'old', config: defaultSessionConfig('zh'), title: '旧故事', mountedCardIds: [card.id],
      mountedCardSnapshots: { [card.id]: card }, activeLeafId: null, preferredChildByParent: {}, messages: [], updatedAtMs: 10 }
    const source = { sessions: [old], cards: [card], activeSessionId: old.id, updatedAtMs: 11 }
    expect((await saveDatabaseSnapshot(source)).ok).toBe(true)
    const c = createPreviewController(await loadDatabaseSnapshotAsync())
    expect(c.getSnapshot().activeSessionCards[0].modules?.[0]).toMatchObject({ title: '未写完', body: '' })
    expect((await c.importFullBackupJson(JSON.stringify({ snapshot: source }))).ok).toBe(true)
    expect(c.getSnapshot().activeSessionCards[0].modules?.[0]?.body).toBe('')
  })
  it('keeps inline assets, tags and incomplete tools after a portable card is imported and opened', async () => {
    const { bridge } = createFakeNativeVaultBridge()
    Object.assign(window, { NovexVaultBridge: bridge })
    const path = 'assets/snow.png'
    const assets = { [path]: { path, mimeType: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' } }
    const card = { ...make(), tags: ['北关'], immersiveStage: { html: '<main>山</main>', assets, tools: [{ name: 'show' }] } }
    const c = start()
    const json = JSON.stringify({ cards: [card] })
    expect((await c.importCardFile(new File([json], 'snow.json'))).ok).toBe(true)
    c.startChatWithCard(card.id)
    expect(c.getSnapshot().activeSessionCards[0]).toMatchObject({ tags: card.tags, immersiveStage: {
      assets, tools: [{ name: 'show', description: '', parameters: {} }],
    } })
    for (const fields of [{ compatRenderRules: [{}] }, { immersiveStage: { html: 'x', tools: [{ name: 'a', parameters: 3 }] } },
      { immersiveStage: { html: 'x', assets: { [path]: { path, dataUrl: 'invalid' } } } }]) {
      const bad = JSON.stringify({ cards: [make(), { ...card, ...fields }] })
      const res = await c.importCardFile(new File([bad], 'unrecognized.json'))
      expect(res.ok).toBe(false)
    }
    expect(c.getSnapshot().cards).toHaveLength(1)
  })
  it('refuses unrelated JSON and invalid entries without creating a placeholder card', async () => {
    vi.stubGlobal('indexedDB', createFakeIdb().fakeIndexedDB)
    const c = start()
    for (const payload of [{ name: '单位信息', data: { address: '测试' } }, { name: '新闻', description: 11 }, { name: '世界', entries: [false] }]) {
      const res = await c.importCardFile(new File([JSON.stringify(payload)], 'file.json'))
      expect(res.ok).toBe(false)
      expect(res.error).toBeTruthy()
    }
    expect(c.getSnapshot().cards).toHaveLength(0)
  })
})

it.each([0, 1])('routes the original words across continuations with a %i message history limit', async limit => {
  vi.stubGlobal('indexedDB', createFakeIdb().fakeIndexedDB)
  const fetchMock = vi.fn<typeof fetch>(async () => new Response(
    'data: {"choices":[{"delta":{"content":"信号灯亮了。"}}]}\n\ndata: [DONE]\n\n',
  ))
  vi.stubGlobal('fetch', fetchMock)
  const c = start(), card = make()
  card.modules = [
    { id: 'a', title: '北关/归期', body: '第七根木梁上的信', routing: 'triggered', triggers: ['杏花'] },
    { id: 'b', title: '北关/桥', body: '埋在桥下的琵琶', routing: 'triggered', triggers: ['继续', '信号灯'] },
  ]
  await c.art.save(card.id, initialFolio(card), undefined, card)
  c.startChatWithCard(card.id)
  c.updateConfig({ maxContextMessages: limit })
  c.setLiveEndpoint({ baseUrl: 'https://model.invalid/v1', apiKey: 'offline', modelId: 'test' })
  const wire = async (count: number) => {
    await vi.waitFor(() => expect(c.getSnapshot().isStreaming).toBe(false))
    expect(fetchMock).toHaveBeenCalledTimes(count)
    return JSON.stringify(JSON.parse(String(fetchMock.mock.calls[count - 1][1]?.body)).messages)
  }
  c.sendUserMessage('杏花开了')
  expect(await wire(1)).toContain('第七根木梁')
  const lastReply = () => loadFastSnapshotSync()!.sessions.find(s => s.id === c.getSnapshot().activeSessionId)!.messages.at(-1)!
  const first = lastReply()
  c.handleAction({ type: 'continue_generation', messageId: first.id })
  const continued = await wire(2)
  expect(continued).toContain('第七根木梁')
  expect(continued).not.toContain('桥下的琵琶')
  expect(lastReply().content).toBe('信号灯亮了。信号灯亮了。')
  c.handleAction({ type: 'quote_message', messageId: first.id, text: first.content })
  c.sendUserMessage('看附件', undefined, [
    { id: 'letter', kind: 'file', name: 'letter.txt', mimeType: 'text/plain', extractedText: '杏花', sizeBytes: 6 },
  ])
  const next = await wire(3)
  expect(next).toContain('杏花')
  expect(next).toContain('> 信号灯')
  expect(next).not.toContain('第七根木梁')
  expect(next).not.toContain('桥下的琵琶')
})
