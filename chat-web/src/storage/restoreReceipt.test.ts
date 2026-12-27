import { afterEach, expect, it, vi } from 'vitest'
import { initialFolio } from '../folio/model'
import { newCard } from '../folio/shelf'
import { createPreviewController } from '../preview/mockHost'
import { defaultSessionConfig } from '../state/chatStore'
import { clearDatabaseSnapshot, loadDatabaseSnapshotAsync } from './localDb'
import { createFakeIdb, createFakeNativeVaultBridge } from './testStorage'

const card = (name: string) => newCard({ kind: 'character', name, content: '', summary: '' }, 'notes')!
const story = {
  id: 'story', title: '新故事', messages: [], activeLeafId: null, preferredChildByParent: {},
  config: defaultSessionConfig('zh'), updatedAtMs: 1,
}
const empty = { cards: [], sessions: [story], activeSessionId: story.id, updatedAtMs: 1 }
const backup = (name: string, visualStyle: string) => JSON.stringify({
  snapshot: { ...empty, cards: name ? [card(name)] : [] },
  display: { visualStyle },
})

async function setup() {
  const items = new Map<string, string>()
  const native = createFakeNativeVaultBridge()
  vi.stubGlobal('fetch', () => { throw Error('offline') })
  vi.stubGlobal('window', {
    setTimeout, clearTimeout, location: { search: '' }, NovenChat: { dispatch: vi.fn() },
    NovexVaultBridge: native.bridge,
    localStorage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    },
  })
  await clearDatabaseSnapshot()
  const controller = createPreviewController(null)
  controller.handleAction({ type: 'ready', protocolVersion: 1 })
  return { ...native, controller }
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it.each([true, false])('主动还原的空白备份不从浏览器捞回旧卡和旧背景，有外观 %s', async withDisplay => {
  const { controller } = await setup()
  const oldStory = {
    ...story, storySettings: { sessionBgUrl: 'data:image/png;base64,AAAA' },
    messages: [{ id: 'm', parentId: null, role: 'user' as const, content: '过期', createdAtMs: 1 }],
  }
  const legacySeed = { ...empty, cards: [card('旧库角色')], sessions: [oldStory] }
  vi.stubGlobal('indexedDB', createFakeIdb({ legacySeed }).fakeIndexedDB)
  const raw = withDisplay ? backup('', 'warm-paper') : JSON.stringify({ snapshot: empty })
  expect(await controller.importFullBackupJson(raw)).toMatchObject({ ok: true })
  const reopened = createPreviewController(await loadDatabaseSnapshotAsync())
  expect(reopened.getSnapshot().cards).toEqual([])
  expect(reopened.getSnapshot().activeStorySettings.sessionBgUrl).toBeUndefined()
  expect(reopened.getSnapshot().display.visualStyle).toBe(withDisplay ? 'warm-paper' : 'pure-modern')
  const added = card('临时')
  expect(await reopened.art.save(added.id, initialFolio(added), undefined, added)).toBe('ok')
  expect(await reopened.deleteCard(added.id)).toBe(true)
  expect((await loadDatabaseSnapshotAsync())?.cards).toEqual([])
})

it.each(['lost', 'unreadable', 'rejected'] as const)('安卓还原后没有收到写入回执，按原生保存结果恢复 %s', async mode => {
  const { controller, bridge, ctrl } = await setup()
  expect((await controller.importFullBackupJson(backup('原卡', 'pure-modern'))).ok).toBe(true)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const send = bridge.onmessage!
  let dropped = false
  ctrl.failCommits = mode === 'rejected'
  bridge.onmessage = event => {
    const res = JSON.parse(event.data)
    if (!dropped && (res.data?.committed || !res.ok)) {
      dropped = true
      return
    }
    if (mode === 'unreadable' && res.data?.found) return
    send(event)
  }
  const pending = controller.importFullBackupJson(backup('新卡', 'warm-paper'))
  await vi.advanceTimersByTimeAsync(96_000)
  const outcome = await pending
  bridge.onmessage = send
  vi.useRealTimers()
  expect(dropped).toBe(true)
  if (mode === 'unreadable') expect(outcome).toMatchObject({ ok: false, preferencesError: 'unconfirmed' })
  else expect(outcome.ok).toBe(mode === 'lost')
  const reopened = createPreviewController(await loadDatabaseSnapshotAsync()).getSnapshot()
  expect(reopened.cards.map(c => c.name)).toEqual([mode === 'rejected' ? '原卡' : '新卡'])
  expect(reopened.display.visualStyle).toBe(mode === 'rejected' ? 'pure-modern' : 'warm-paper')
})
