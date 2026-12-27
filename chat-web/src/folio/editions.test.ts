import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPreviewController } from '../preview/mockHost'
import { clearDatabaseSnapshot, loadDatabaseSnapshotAsync } from '../storage/localDb'
import { createFakeNativeVaultBridge } from '../storage/testStorage'
import { parseFullBackup } from '../storage/fullBackup'
import { getCardModules } from './cardFile'
import { initialFolio, titlePage } from './model'
import { newCard, type StoredCard } from './shelf'
import { withChapter } from './revision'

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
afterEach(() => vi.unstubAllGlobals())

const create = () => newCard({
  kind: 'character', name: '旧名', summary: '', content: '',
  modules: [{ id: 'a', title: '信', body: '甲', routing: 'triggered', triggers: ['归来'] },
    { id: 'b', title: '天色', body: '青', routing: 'manual' }],
}, '设定')!
it('holds art only once across older stories, including after restart, and syncs a single chosen story', async () => {
  const { bridge } = createFakeNativeVaultBridge()
  Object.assign(window, { NovexVaultBridge: bridge })
  const c = start(), card = create(), id = card.id
  expect(await c.art.save(id, initialFolio(card), undefined, card)).toBe('ok')
  c.startChatWithCard(id)
  const one = c.getSnapshot().activeSessionId
  c.startChatWithCard(id)
  const two = c.getSnapshot().activeSessionId
  const original = c.art.get(id)!
  expect(c.getSnapshot().staleMountedCardIds).toEqual([])
  const next = { ...original, pages: [titlePage('night', 512, .75)] }
  expect(await c.art.save(id, next, original)).toBe('ok')
  expect(c.getSnapshot().staleMountedCardIds).toEqual([id])
  expect(c.storyBook(id)).toEqual(original)
  expect(await c.updateCard(id, { modules: card.modules!.map(m => ({ ...m, body: m.body + '-2' })) })).toBe('ok')
  expect(c.getSnapshot().activeSessionCards[0].modules![0].body).toBe('甲')
  expect(await c.updateCard(id, { name: '新名' })).toBe('ok')
  expect(c.getSnapshot().activeSessionCards[0].name).toBe('旧名')
  c.startChatWithCard(id)
  expect(c.storyBook(id)).toEqual(next)
  expect(c.getSnapshot().activeSessionCards[0].modules![0].body).toBe('甲-2')
  expect(c.getSnapshot().staleMountedCardIds).toEqual([])
  const db = (await loadDatabaseSnapshotAsync())!
  const record = db.cards[0] as StoredCard
  expect(record.savedEditions?.length).toBe(1)
  expect(new Set(record.savedEditions?.[0].storyIds)).toEqual(new Set([one, two]))
  expect(db.sessions.every(s => !s.retainedArt)).toBe(true)
  expect(() => parseFullBackup(JSON.stringify({ snapshot: db }))).not.toThrow()
  const damaged = structuredClone(db)
  ;(damaged.cards[0] as StoredCard).savedEditions![0].book!.pages = []
  expect(() => parseFullBackup(JSON.stringify({ snapshot: damaged }))).toThrow()
  const reloaded = start()
  reloaded.selectSession(one)
  expect(reloaded.storyBook(id)).toEqual(original)
  expect(reloaded.getSnapshot().sessions.find(s => s.id === one)?.mountedCards[0].name).toBe('旧名')
  expect(reloaded.getSnapshot().activeSessionCards[0]).not.toHaveProperty('savedEditions')
  expect(reloaded.getSnapshot().cards[0]).not.toHaveProperty('savedEditions')
  await reloaded.syncSessionCardSnapshot(id)
  expect(reloaded.getSnapshot().activeSessionCards[0].modules![0].body).toBe('甲-2')
  expect(reloaded.storyBook(id)).toEqual(next)
  reloaded.selectSession(two)
  expect(reloaded.getSnapshot().activeSessionCards[0].modules![1].body).toBe('青')
  expect(reloaded.storyBook(id)).toEqual(original)
  await reloaded.syncSessionCardSnapshot(id)
  expect((await loadDatabaseSnapshotAsync())!.cards[0]).not.toHaveProperty('savedEditions')
})

it('does not lose drafts to stale commits, incomplete writes or a hidden old introduction', async () => {
  const { bridge, ctrl } = createFakeNativeVaultBridge()
  Object.assign(window, { NovexVaultBridge: bridge })
  const c = start(), card = { ...create(), summary: '甲' }, id = card.id
  await c.art.save(id, initialFolio(card), undefined, card)
  expect(await c.updateCard(id, withChapter(card, 'a'))).toBe('excerpt')
  expect(c.getSnapshot().cards[0].modules).toHaveLength(2)
  const next = { ...withChapter(card, 'a'), summary: '' }
  ctrl.failCommits = true
  expect(await c.updateCard(id, next)).toBe('failed')
  expect(c.getSnapshot().cards[0].modules).toHaveLength(2)
  ctrl.failCommits = false
  expect(await c.updateCard(id, next)).toBe('ok')
  expect(await c.updateCard(id, { name: 'wrong' }, card)).toBe('changed')
  const last = c.getSnapshot().cards[0]
  expect(await c.updateCard(id, withChapter(last, 'b'))).toBe('ok')
  const db = (await loadDatabaseSnapshotAsync())!
  expect(db.cards[0].name).toBe('旧名')
  expect(getCardModules(db.cards[0])[0].body).toBe('')
  expect(db.cards[0].content).toBe('')
})


it('keeps an old story’s cover and notes after deleting the original and can restore a separate copy', async () => {
  const { bridge, ctrl } = createFakeNativeVaultBridge()
  Object.assign(window, { NovexVaultBridge: bridge })
  const c = start(), card = create(), id = card.id
  const book = initialFolio(card)
  await c.art.save(id, book, undefined, card)
  c.startChatWithCard(id)
  const storyId = c.getSnapshot().activeSessionId
  await c.updateCard(id, { name: '新名' })
  ctrl.failCommits = true
  expect(await c.deleteCard(id)).toBe(false)
  expect(c.getSnapshot().cards[0].name).toBe('新名')
  expect(c.storyBook(id)).toEqual(book)
  ctrl.failCommits = false
  expect(await c.deleteCard(id)).toBe(true)
  expect(c.getSnapshot().cards).toEqual([])
  const db = (await loadDatabaseSnapshotAsync())!
  expect(() => parseFullBackup(JSON.stringify({ snapshot: db }))).not.toThrow()
  const reloaded = start()
  reloaded.selectSession(storyId)
  expect(reloaded.storyBook(id)).toEqual(book)
  expect(reloaded.getSnapshot().activeSessionCards[0].name).toBe('旧名')
  const restored = await reloaded.saveSessionCardAsNew(id)
  expect(restored?.id).not.toBe(id)
  expect(reloaded.art.get(restored!.id)).toEqual(book)
  expect(restored?.modules).toEqual(card.modules)
  expect((await loadDatabaseSnapshotAsync())!.sessions.find(s => s.id === storyId)?.retainedArt).toBeUndefined()
})
