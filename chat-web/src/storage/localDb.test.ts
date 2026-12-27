import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearDatabaseSnapshot,
  getLastStorageError,
  loadDatabaseSnapshotAsync,
  loadFastSnapshotSync,
  saveDatabaseSnapshot,
  stageKvClearScope,
  stageKvGet,
  stageKvKeys,
  stageKvRemove,
  stageKvSet,
  subscribeStorageErrors,
  type PersistedDatabaseSnapshot,
} from './localDb'
import {
  exportAllStageKv,
  importAllStageKv,
  stageKvClearByCard,
  stageKvClearBySession,
} from './stageKvStore'
import { buildStageSrcDoc } from '../frontend-cards/stageProtocol'
import { createFakeIdb, createFakeNativeVaultBridge } from './testStorage'

function makeSample(updatedAtMs = 1700000000000): PersistedDatabaseSnapshot {
  return {
    activeSessionId: 's-test-1',
    updatedAtMs,
    sessions: [
      {
        id: 's-test-1',
        title: '持久化测试会话',
        config: {
          modelName: 'DeepSeek-V3',
          systemPrompt: '你是一个热情的助手',
          temperature: 0.7,
          maxContextMessages: 20,
          showUsageMeta: true,
        },
        messages: [
          {
            id: 'u-1',
            parentId: null,
            role: 'user',
            content: '测试刷新后会话保留',
            createdAtMs: updatedAtMs,
          },
        ],
        activeLeafId: 'u-1',
        preferredChildByParent: { __root__: 'u-1' },
        updatedAtMs,
      },
      {
        id: 's-test-2',
        title: '第二会话',
        config: {
          modelName: 'DeepSeek-V3',
          systemPrompt: '你是一个热情的助手',
          temperature: 0.7,
          maxContextMessages: 20,
          showUsageMeta: true,
        },
        messages: [],
        activeLeafId: null,
        preferredChildByParent: {},
        updatedAtMs,
      },
    ],
    cards: [
      {
        id: 'card-1',
        kind: 'world',
        name: '雾港世界卡',
        summary: '蒸汽与海雾交织的港口都市',
        content: '常年被灰白海雾笼罩的群岛港口。',
        enabled: true,
        updatedAtMs,
      },
    ],
  }
}

describe('localDb single-authority persistence & Codex P0 regressions', () => {
  afterEach(async () => {
    vi.unstubAllGlobals()
    await clearDatabaseSnapshot()
  })

  it('detects pin/archive/systemPrompt edits even without updatedAtMs change and prevents add->delete resurrection', async () => {
    const { fakeIndexedDB, stores } = createFakeIdb()
    vi.stubGlobal('indexedDB', fakeIndexedDB)
    await clearDatabaseSnapshot()

    const sample = makeSample()
    expect(await saveDatabaseSnapshot(sample)).toEqual({ ok: true, writtenSessions: 2, writtenCards: 1 })

    // P0 #6 regression: pin + systemPrompt edit WITHOUT bumping updatedAtMs MUST still write
    const pinnedSample: PersistedDatabaseSnapshot = {
      ...sample,
      sessions: [
        { ...sample.sessions[0], pinned: true, config: { ...sample.sessions[0].config, systemPrompt: '新提示词' } },
        sample.sessions[1],
      ],
    }
    expect(await saveDatabaseSnapshot(pinnedSample)).toEqual({ ok: true, writtenSessions: 1, writtenCards: 0 })

    // P0 #5 regression: overlapping add then immediate delete MUST NOT resurrect the deleted session
    const withExtra: PersistedDatabaseSnapshot = {
      ...pinnedSample,
      sessions: [
        ...pinnedSample.sessions,
        { ...pinnedSample.sessions[1], id: 's-extra', title: '临时会话' },
      ],
    }
    const [addRes, delRes] = await Promise.all([
      saveDatabaseSnapshot(withExtra),
      saveDatabaseSnapshot(pinnedSample),
    ])
    expect(addRes.ok).toBe(true)
    expect(delRes.ok).toBe(true)
    expect(stores.get('sessions')!.has('s-extra')).toBe(false)
    const loaded = await loadDatabaseSnapshotAsync()
    expect(loaded?.sessions.map((s) => s.id)).toEqual(['s-test-1', 's-test-2'])
    expect(loaded?.sessions[0]?.pinned).toBe(true)
  })

  it('never fakes success when no durable backend is available and surfaces quota failures', async () => {
    const { fakeIndexedDB } = createFakeIdb({ failOpen: true })
    vi.stubGlobal('indexedDB', fakeIndexedDB)
    vi.stubGlobal('window', { localStorage: undefined })

    const seen: string[] = []
    const unsub = subscribeStorageErrors((msg) => seen.push(msg))
    const res = await saveDatabaseSnapshot(makeSample())
    unsub()

    expect(res.ok).toBe(false)
    expect(getLastStorageError()).toBeTruthy()
    expect(seen.length).toBeGreaterThan(0)
  })

  it('uses Android SQLite WAL NativeVault as sole authority even if WebView IndexedDB fails, and never overwrites newer NativeVault during migration', async () => {
    const { bridge, buckets } = createFakeNativeVaultBridge()
    // Simulate older legacy v1 data in IndexedDB while NativeVault is empty -> one-way migration
    const legacyOld = makeSample(1700000001000)
    const idbLegacy = createFakeIdb({ legacySeed: legacyOld })
    vi.stubGlobal('indexedDB', idbLegacy.fakeIndexedDB)
    vi.stubGlobal('window', { NovexVaultBridge: bridge })

    const firstBoot = await loadDatabaseSnapshotAsync()
    expect(firstBoot?.sessions[0]?.title).toBe('持久化测试会话')
    expect(buckets.get('sessions')!.size).toBe(2)

    // Now update title in NativeVault (even while WebView IndexedDB fails to open!)
    const idbBroken = createFakeIdb({ failOpen: true })
    vi.stubGlobal('indexedDB', idbBroken.fakeIndexedDB)
    const updated: PersistedDatabaseSnapshot = {
      ...legacyOld,
      updatedAtMs: 1700000099000,
      sessions: [{ ...legacyOld.sessions[0], title: '原生最新标题' }, legacyOld.sessions[1]],
    }
    const saveRes = await saveDatabaseSnapshot(updated)
    expect(saveRes).toEqual({ ok: true, writtenSessions: 1, writtenCards: 0 })

    // Re-attach old legacy IndexedDB and simulate TWO cold boots: newer NativeVault MUST win both times
    vi.stubGlobal('indexedDB', idbLegacy.fakeIndexedDB)
    const cold1 = await loadDatabaseSnapshotAsync()
    const cold2 = await loadDatabaseSnapshotAsync()
    expect(cold1?.sessions[0]?.title).toBe('原生最新标题')
    expect(cold2?.sessions[0]?.title).toBe('原生最新标题')
    expect(loadFastSnapshotSync()?.sessions[0]?.title).toBe('原生最新标题')
  })

  it('rejects non-JSON Blob in stageKvSet, isolates scopes, and keeps clear+set serialized', async () => {
    const { bridge } = createFakeNativeVaultBridge()
    vi.stubGlobal('window', { NovexVaultBridge: bridge })

    // P0 #8 regression: Blob must be explicitly rejected instead of silently serialized to {}
    const blobRes = await stageKvSet('s1::phone', 'bad', new Blob(['hello']))
    expect(blobRes.ok).toBe(false)
    expect(blobRes.error).toContain('Unsupported non-JSON object')

    expect((await stageKvSet('s1::phone', 'albums', [{ id: 'p1' }])).ok).toBe(true)
    expect((await stageKvSet('s2::phone', 'albums', [{ id: 'p2' }])).ok).toBe(true)

    // P1 #4 regression: overlapping clearScope then set must preserve the newly written key
    const [cRes, sRes] = await Promise.all([
      stageKvClearScope('s1::phone'),
      stageKvSet('s1::phone', 'fresh', 'new-value'),
    ])
    expect(cRes.ok).toBe(true)
    expect(sRes.ok).toBe(true)
    expect(await stageKvGet('s1::phone', 'fresh')).toBe('new-value')
    expect(await stageKvKeys('s1::phone')).toEqual(['fresh'])
    expect(await stageKvGet('s2::phone', 'albums')).toEqual([{ id: 'p2' }])

    await stageKvRemove('s1::phone', 'fresh')
    expect(await stageKvGet('s1::phone', 'fresh')).toBeUndefined()

    const doc = buildStageSrcDoc('<div>phone</div>', 'n-test', {})
    expect(doc).toContain('Object.create(null)')
    expect(doc).toContain('ev.source !== window.parent')
  })

  it('isolates corrupt records without crashing cold start', async () => {
    const { bridge, buckets } = createFakeNativeVaultBridge()
    const sample = makeSample()
    buckets.get('meta')!.set(
      'meta',
      JSON.stringify({ activeSessionId: 's-test-1', sessionOrder: ['s-corrupt', 's-test-1'], cardOrder: [], schemaVersion: 2, updatedAtMs: 1700000000000 }),
    )
    buckets.get('sessions')!.set('s-corrupt', JSON.stringify({ id: 's-corrupt', title: '坏记录' })) // missing messages array
    buckets.get('sessions')!.set('s-test-1', JSON.stringify(sample.sessions[0]))
    vi.stubGlobal('window', { NovexVaultBridge: bridge })

    const loaded = await loadDatabaseSnapshotAsync()
    expect(loaded?.sessions.map((s) => s.id)).toEqual(['s-test-1'])
  })

  it('exports/imports stage_kv for full backup and cascades delete on session/card removal', async () => {
    const { bridge } = createFakeNativeVaultBridge()
    vi.stubGlobal('window', { NovexVaultBridge: bridge })

    await stageKvSet('s1::cardA', 'notes', ['a'])
    await stageKvSet('s1::cardB', 'notes', ['b'])
    await stageKvSet('s2::cardA', 'notes', ['c'])
    await stageKvSet('s1_2::cardA', 'notes', ['d'])

    const exported = await exportAllStageKv()
    expect(Object.keys(exported).sort()).toEqual(['s1_2~cardA::notes', 's1~cardA::notes', 's1~cardB::notes', 's2~cardA::notes'])

    // Cascade delete by session s1 removes s1::cardA and s1::cardB, keeps s2::cardA and s1_2::cardA
    await stageKvClearBySession('s1')
    expect(await stageKvGet('s1::cardA', 'notes')).toBeUndefined()
    expect(await stageKvGet('s1::cardB', 'notes')).toBeUndefined()
    expect(await stageKvGet('s2::cardA', 'notes')).toEqual(['c'])
    expect(await stageKvGet('s1_2::cardA', 'notes')).toEqual(['d'])

    // Restore from backup brings all back
    expect((await importAllStageKv(exported)).ok).toBe(true)
    expect(await stageKvGet('s1::cardA', 'notes')).toEqual(['a'])

    // Cascade delete by cardA removes s1::cardA, s1_2::cardA and s2::cardA, keeps s1::cardB
    await stageKvClearByCard('cardA')
    expect(await stageKvGet('s1::cardA', 'notes')).toBeUndefined()
    expect(await stageKvGet('s1_2::cardA', 'notes')).toBeUndefined()
    expect(await stageKvGet('s2::cardA', 'notes')).toBeUndefined()
    expect(await stageKvGet('s1::cardB', 'notes')).toEqual(['b'])
  })

  it('pauses writes after boot read failure, invalidates fingerprint on commit failure, and rejects oversized UTF-8 stage_kv', async () => {
    const { bridge, buckets, ctrl } = createFakeNativeVaultBridge({ failLoadAll: true })
    const existing = makeSample()
    buckets.get('meta')!.set('meta', JSON.stringify({ activeSessionId: 's-test-1', sessionOrder: ['s-test-1', 's-test-2'], cardOrder: [], schemaVersion: 2, updatedAtMs: 1700000000000 }))
    buckets.get('sessions')!.set('s-test-1', JSON.stringify(existing.sessions[0]))
    buckets.get('sessions')!.set('s-test-2', JSON.stringify(existing.sessions[1]))
    vi.stubGlobal('window', { NovexVaultBridge: bridge })

    // Boot read error MUST pause writes so starter session cannot overwrite existing manifest
    expect(await loadDatabaseSnapshotAsync()).toBeNull()
    const blockedSave = await saveDatabaseSnapshot(makeSample(1700000999000))
    expect(blockedSave.ok).toBe(false)
    expect(blockedSave.error).toContain('writes paused')

    // Once boot read succeeds, writes resume; commit failure invalidates fingerprints
    ctrl.failLoadAll = false
    expect((await loadDatabaseSnapshotAsync())?.sessions.length).toBe(2)
    ctrl.failCommits = true
    expect((await saveDatabaseSnapshot({ ...existing, sessions: [{ ...existing.sessions[0], title: 'B' }, existing.sessions[1]] })).ok).toBe(false)
    ctrl.failCommits = false
    const revertSave = await saveDatabaseSnapshot(existing)
    expect(revertSave.ok).toBe(true)
    expect(revertSave.writtenSessions).toBe(2)

    // UTF-8 byte cap rejects >1.5MB Chinese string even though JS .length < 1.5M
    const bigZh = '中'.repeat(600_000) // 1.8MB UTF-8
    const bigRes = await stageKvSet('s1::phone', 'big', bigZh)
    expect(bigRes.ok).toBe(false)
    expect(bigRes.error).toContain('UTF-8 bytes')

    // Atomic kvReplaceAll preserves old data when commit fails
    expect((await stageKvSet('s1::phone', 'keep', 'old')).ok).toBe(true)
    ctrl.failCommits = true
    expect((await importAllStageKv({ 's1_phone::keep': 'new' })).ok).toBe(false)
    ctrl.failCommits = false
    expect(await stageKvGet('s1::phone', 'keep')).toBe('old')
  })

  it('keeps an Android card and its artwork on two boots when a browser has more messages', async () => {
    const { bridge, buckets } = createFakeNativeVaultBridge()
    vi.stubGlobal('window', { NovexVaultBridge: bridge })
    const current = makeSample(1700000000000)
    const art = { version: 1, assets: {}, pages: [{ id: 'p', title: '北关', ratio: 1, paper: 'night', layers: [] }] }
    const card = { ...current.cards[0], id: 'original-art', folio: art }
    const empty = { ...current.sessions[0], messages: [], activeLeafId: null, mountedCardIds: [] }
    const saved = await saveDatabaseSnapshot({ ...current, cards: [card], sessions: [empty] })
    expect(saved.ok).toBe(true)
    const legacy = makeSample(1700000900000)
    vi.stubGlobal('indexedDB', createFakeIdb({ legacySeed: legacy }).fakeIndexedDB)
    for (let i = 0; i < 2; ++i) {
      const loaded = await loadDatabaseSnapshotAsync()
      expect(loaded?.cards).toEqual([card])
      expect(loaded?.sessions[0].messages).toEqual([])
      expect(JSON.parse(buckets.get('cards')!.get(card.id)!)).toEqual(card)
    }
  })

  it('does not migrate over an Android card whose manifest is missing', async () => {
    const { bridge, buckets } = createFakeNativeVaultBridge()
    const value = JSON.stringify(makeSample().cards[0])
    buckets.get('cards')!.set('card-1', value)
    vi.stubGlobal('window', { NovexVaultBridge: bridge })
    vi.stubGlobal('indexedDB', createFakeIdb({ legacySeed: makeSample() }).fakeIndexedDB)
    expect(await loadDatabaseSnapshotAsync()).toBeNull()
    expect((await saveDatabaseSnapshot(makeSample())).ok).toBe(false)
    expect(buckets.get('cards')!.get('card-1')).toBe(value)
    expect(buckets.get('meta')!.size).toBe(0)
  })

  it('normalizes legacy sessions missing preferredChildByParent/content and auto-rescues them if NativeVault only has an empty starter session', async () => {
    const legacySeed = {
      activeSessionId: 's-old-1',
      updatedAtMs: 1700000000000,
      cards: [{ id: 'c-old', name: '旧世界卡' }],
      sessions: [
        {
          id: 's-old-1',
          title: '老版本长对话',
          messages: [
            { id: 'u1', role: 'user', content: '我之前聊了好久', createdAtMs: 1 },
            { id: 'a1', role: 'assistant', createdAtMs: 2 }, // missing content
          ],
          // missing preferredChildByParent and config
          activeLeafId: 'a1',
          updatedAtMs: 1700000000000,
        },
      ],
    } as unknown as PersistedDatabaseSnapshot

    const { fakeIndexedDB } = createFakeIdb({ legacySeed })
    const { bridge, buckets } = createFakeNativeVaultBridge()
    // Simulate a user who already booted v0.3.32-v0.3.35 and got a single empty starter session in NativeVault
    buckets.get('meta')!.set(
      'meta',
      JSON.stringify({ activeSessionId: 's-empty', sessionOrder: ['s-empty'], cardOrder: [], schemaVersion: 2, updatedAtMs: 1700000500000 }),
    )
    buckets.get('sessions')!.set(
      's-empty',
      JSON.stringify({
        id: 's-empty',
        title: '新对话',
        config: { modelName: 'deepseek-chat', systemPrompt: '', temperature: 0.7, maxContextMessages: 0, showUsageMeta: true },
        messages: [],
        activeLeafId: null,
        preferredChildByParent: {},
        updatedAtMs: 1700000500000,
      }),
    )
    vi.stubGlobal('indexedDB', fakeIndexedDB)
    vi.stubGlobal('window', { NovexVaultBridge: bridge })

    const rescued = await loadDatabaseSnapshotAsync()
    expect(rescued?.sessions.map((s) => s.id)).toEqual(['s-old-1'])
    expect(rescued?.sessions[0]?.messages).toHaveLength(2)
    expect(rescued?.sessions[0]?.messages[1]?.content).toBe('')
    expect(rescued?.cards.map((c) => c.id)).toEqual(['c-old'])
    // Verify NativeVault itself was repaired so next cold start loads the rescued sessions directly
    expect(buckets.get('sessions')!.has('s-old-1')).toBe(true)
    expect(buckets.get('sessions')!.has('s-empty')).toBe(false)
  })
})
