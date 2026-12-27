import type { RestoreReceipt } from './preferences'
import { countTotalMessages, isPristineEmptySnapshot, pickRichestSnapshot } from './recovery'
import type {
  BackgroundPolicySettings,
  ChatMessage,
  ContextCard,
  GlobalSoulPreset,
  MemoryTreeNode,
  PersonaProfile,
  SavedProviderProfile,
  SessionConfig,
  SessionStorySettings,
  TokenUsageLedger,
  WebSearchSettings,
} from '../bridge/protocol'
import { hasNativeVault, isAndroidNativeHost, nativeVaultRequest } from '../bridge/nativeHost'
import {
  STATE_KEY,
  STORE_CARDS,
  STORE_LEGACY,
  STORE_META,
  STORE_SESSIONS,
  STORE_STAGE_KV,
  hasV2Stores,
  idbGet,
  idbGetAllKeys,
  openManagedIdb,
  readLegacyIdbSnapshot,
  readV2IdbSnapshot,
  sanitizeLoadedSnapshot,
  writeToIdbV2,
} from './idbBackend'
import {
  clearNativeVaultAllAsync,
  commitNativeVaultBatchAsync,
  loadNativeVaultSnapshotAsync,
  type NativeMetaEnvelope,
} from './nativeVaultSync'
import { clearStageKvMemoryFallback, restoreWithProgress, withRemovedProgress } from './stageKvStore'

export { STORE_STAGE_KV, hasV2Stores, idbGet, idbGetAllKeys }

export interface PersistedSessionRecord {
  editingCardId?: string
  retainedArt?: import('../folio/editions').StoryArt
  id: string
  title: string
  config: SessionConfig
  messages: ChatMessage[]
  activeLeafId: string | null
  preferredChildByParent: Record<string, string>
  storySettings?: SessionStorySettings
  mountedCardIds?: string[]
  mountedCardSnapshots?: Record<string, ContextCard>
  memoryTreeNodes?: MemoryTreeNode[]
  stageState?: Record<string, unknown>
  pinned?: boolean
  pinnedAtMs?: number
  archived?: boolean
  updatedAtMs: number
}

export interface PersistedDatabaseSnapshot {
  // 仅手动恢复成功才有。即使没有卡和外观，也能与初次启动的空库区分。
  restoreReceipt?: RestoreReceipt
  personas?: PersonaProfile[]
  savedProviders?: SavedProviderProfile[]
  autoFallbackEnabled?: boolean
  usageLedger?: TokenUsageLedger
  webSearch?: WebSearchSettings
  globalSoul?: GlobalSoulPreset
  backgroundPolicy?: BackgroundPolicySettings
  sessions: PersistedSessionRecord[]
  activeSessionId: string
  cards: ContextCard[]
  updatedAtMs: number
}

export interface StorageWriteResult {
  ok: boolean
  error?: string
  unconfirmed?: boolean
  writtenSessions?: number
  writtenCards?: number
}

type StorageErrorListener = (message: string) => void

function resolveProjectNamespace(): string {
  if (typeof window === 'undefined') return ''
  try {
    const raw = new URLSearchParams(window.location.search).get('project') ?? ''
    const clean = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)
    return clean ? `__${clean}` : ''
  } catch {
    return ''
  }
}

const PROJECT_NS = resolveProjectNamespace()
const DB_NAME = `noven_mobile_db_v1${PROJECT_NS}`
const META_KEY = `meta${PROJECT_NS}`
const FAST_CACHE_KEY = `noven.db.fastSnapshot.v1${PROJECT_NS}`

let memoryMirror: PersistedDatabaseSnapshot | null = null
let mirrorRevision = 0
let committedSessionJsons = new Map<string, string>()
let committedSessionRecords = new Map<string, PersistedSessionRecord>()
let committedCardJsons = new Map<string, string>()
let committedCardRecords = new Map<string, ContextCard>()
let lastStorageError: string | null = null
let storageReadDegraded = false
let forceReplaceNextCommit = false
let writeQueue: Promise<unknown> = Promise.resolve()
const errorListeners = new Set<StorageErrorListener>()

export function restoreDatabaseSnapshot(snapshot: PersistedDatabaseSnapshot, entries?: Record<string, unknown>) {
  return restoreWithProgress(entries, stage => persistSnapshot(snapshot, true, { stage }))
}

export function saveWithoutStories(snapshot: PersistedDatabaseSnapshot, ids: string[]) {
  return withRemovedProgress(ids, keys => persistSnapshot(snapshot, true, undefined, keys))
}

export function reportStorageError(message: string): void {
  lastStorageError = message
  for (const fn of errorListeners) {
    try {
      fn(message)
    } catch {
      // ignore listener errors
    }
  }
}

export function getLastStorageError(): string | null {
  return lastStorageError
}

export function subscribeStorageErrors(listener: StorageErrorListener): () => void {
  errorListeners.add(listener)
  return () => {
    errorListeners.delete(listener)
  }
}

export function openIndexedDb(): Promise<IDBDatabase | null> {
  return openManagedIdb(DB_NAME, reportStorageError)
}

function enqueueDbOp<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(fn, fn)
  writeQueue = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

export function loadFastSnapshotSync(): PersistedDatabaseSnapshot | null {
  if (memoryMirror) return memoryMirror
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null
    const raw = window.localStorage.getItem(FAST_CACHE_KEY)
    if (!raw) return null
    const snap = sanitizeLoadedSnapshot(JSON.parse(raw) as Partial<PersistedDatabaseSnapshot>)
    if (!snap) return null
    memoryMirror = snap
    return snap
  } catch {
    return null
  }
}

function hydrateCommittedMaps(snap: PersistedDatabaseSnapshot): void {
  committedSessionJsons = new Map(snap.sessions.map((s) => [s.id, JSON.stringify(s)]))
  committedSessionRecords = new Map()
  committedCardJsons = new Map(snap.cards.map((c) => [c.id, JSON.stringify(c)]))
  committedCardRecords = new Map()
}

function buildMetaEnvelope(snapshot: PersistedDatabaseSnapshot): NativeMetaEnvelope {
  const { sessions, cards, ...restMeta } = snapshot
  return {
    ...restMeta,
    sessionOrder: sessions.map((s) => s.id),
    cardOrder: cards.map((c) => c.id),
    schemaVersion: 2,
  }
}

async function readLegacyBrowserSnapshot(db: IDBDatabase | null): Promise<PersistedDatabaseSnapshot | null> {
  const fast = loadFastSnapshotSync()
  const v2 = db && hasV2Stores(db) ? await readV2IdbSnapshot(db, META_KEY) : null
  const legacy = db ? await readLegacyIdbSnapshot(db) : null
  return pickRichestSnapshot([v2, legacy, fast])
}

async function readAfterSkippedRecovery() {
  const fresh = await loadNativeVaultSnapshotAsync(META_KEY)
  if (fresh.status === 'found') {
    storageReadDegraded = false
    memoryMirror = fresh.snapshot
    hydrateCommittedMaps(fresh.snapshot)
    return fresh.snapshot
  }
  storageReadDegraded = true
  reportStorageError(`NativeVault re-read after skipped migration failed: ${fresh.status === 'error' ? fresh.error : 'empty'}`)
  return null
}

export async function loadDatabaseSnapshotAsync(): Promise<PersistedDatabaseSnapshot | null> {
  if (hasNativeVault()) {
    const nativeRes = await loadNativeVaultSnapshotAsync(META_KEY)
    if (nativeRes.status === 'found') {
      // Auto-rescue: if a previous upgrade wrote a single pristine empty starter session into NativeVault
      // while legacy IndexedDB/localStorage still holds real user sessions, recover them automatically.
      if (isPristineEmptySnapshot(nativeRes.snapshot)) {
        const hasIdb = typeof indexedDB !== 'undefined'
        const db = hasIdb ? await openIndexedDb() : null
        const legacySnap = await readLegacyBrowserSnapshot(db)
        if (
          legacySnap &&
          (countTotalMessages(legacySnap) > 0 ||
            legacySnap.sessions.length > 1 ||
            legacySnap.cards.length > nativeRes.snapshot.cards.length)
        ) {
          const rescued: PersistedDatabaseSnapshot = {
            ...nativeRes.snapshot,
            ...legacySnap,
            savedProviders:
              legacySnap.savedProviders && legacySnap.savedProviders.length > 0
                ? legacySnap.savedProviders
                : nativeRes.snapshot.savedProviders,
            personas:
              legacySnap.personas && legacySnap.personas.length > 0
                ? legacySnap.personas
                : nativeRes.snapshot.personas,
            updatedAtMs: Math.max(legacySnap.updatedAtMs, nativeRes.snapshot.updatedAtMs, Date.now()),
          }
          const meta = buildMetaEnvelope(rescued)
          const sList = rescued.sessions.map((s) => ({ id: s.id, json: JSON.stringify(s) }))
          const cList = rescued.cards.map((c) => ({ id: c.id, json: JSON.stringify(c) }))
          const committed = await commitNativeVaultBatchAsync(META_KEY, meta, sList, [], cList, [], 'rescue')
          if (committed.ok && committed.skipped) return readAfterSkippedRecovery()
          if (committed.ok) {
            storageReadDegraded = false
            memoryMirror = rescued
            hydrateCommittedMaps(rescued)
            return rescued
          }
        }
      }
      storageReadDegraded = false
      memoryMirror = nativeRes.snapshot
      hydrateCommittedMaps(nativeRes.snapshot)
      return nativeRes.snapshot
    }
    if (nativeRes.status === 'error') {
      storageReadDegraded = true
      reportStorageError(`NativeVault load error: ${nativeRes.error}`)
      return null
    }
    // One-way read-only migration from legacy WebView IndexedDB + localStorage ONLY when NativeVault is genuinely empty
    const hasIdb = typeof indexedDB !== 'undefined'
    const db = hasIdb ? await openIndexedDb() : null
    if (hasIdb && !db) {
      const fastFallback = loadFastSnapshotSync()
      if (!fastFallback) {
        storageReadDegraded = true
        reportStorageError('Legacy IndexedDB open failed during NativeVault migration; writes paused')
        return null
      }
    }
    const legacySnap = await readLegacyBrowserSnapshot(db)
    if (legacySnap) {
      const meta = buildMetaEnvelope(legacySnap)
      const sList = legacySnap.sessions.map((s) => ({ id: s.id, json: JSON.stringify(s) }))
      const cList = legacySnap.cards.map((c) => ({ id: c.id, json: JSON.stringify(c) }))
      const migrated = await commitNativeVaultBatchAsync(META_KEY, meta, sList, [], cList, [], 'migrate')
      if (migrated.ok && migrated.skipped) return readAfterSkippedRecovery()
      if (migrated.ok) {
        if (db && hasV2Stores(db)) {
          try {
            const tx = db.transaction(STORE_STAGE_KV, 'readonly')
            const st = tx.objectStore(STORE_STAGE_KV)
            const keys = await idbGetAllKeys(st)
            const kvEntries: Array<{ k: string; v: string }> = []
            for (const k of keys) {
              const val = await idbGet<unknown>(st, k)
              if (val !== undefined) kvEntries.push({ k, v: JSON.stringify(val) })
            }
            if (kvEntries.length > 0) {
              await nativeVaultRequest({ op: 'kvReplaceAll', bucket: 'stage_kv', entries: kvEntries })
            }
          } catch {
            // Legacy stage_kv migration best-effort when store absent/unreadable
          }
        }
        storageReadDegraded = false
        memoryMirror = legacySnap
        hydrateCommittedMaps(legacySnap)
      } else {
        storageReadDegraded = true
        reportStorageError(`NativeVault migration failed: ${migrated.error ?? 'unknown'}`)
        memoryMirror = legacySnap
      }
      return legacySnap
    }
    storageReadDegraded = false
    return null
  }

  const fast = loadFastSnapshotSync()
  const hasIdb = typeof indexedDB !== 'undefined'
  const db = hasIdb ? await openIndexedDb() : null
  if (!db) {
    if (hasIdb) {
      storageReadDegraded = true
      reportStorageError('IndexedDB open failed on boot; writes paused to protect existing data')
    }
    return fast
  }

  let loaded: PersistedDatabaseSnapshot | null = null
  if (hasV2Stores(db)) {
    loaded = await readV2IdbSnapshot(db, META_KEY)
    if (!loaded) {
      const legacy = await readLegacyIdbSnapshot(db)
      if (legacy) {
        loaded = legacy
        await writeToIdbV2(db, META_KEY, buildMetaEnvelope(legacy), legacy.sessions, [], legacy.cards, [], reportStorageError)
      }
    }
  } else {
    loaded = await readLegacyIdbSnapshot(db)
  }

  storageReadDegraded = false
  const best = loaded && (loaded.restoreReceipt || !fast || loaded.updatedAtMs >= fast.updatedAtMs) ? loaded : fast
  if (best) {
    memoryMirror = best
    if (best === loaded) {
      hydrateCommittedMaps(best)
    } else {
      committedSessionJsons = new Map()
      committedSessionRecords = new Map()
      committedCardJsons = new Map()
      committedCardRecords = new Map()
    }
    return best
  }
  return null
}

export function saveDatabaseSnapshot(snapshot: PersistedDatabaseSnapshot, requireCommit = false): Promise<StorageWriteResult> {
  return persistSnapshot(snapshot, requireCommit)
}

function persistSnapshot(snapshot: PersistedDatabaseSnapshot, requireCommit: boolean,
  restore?: { stage?: Array<{ k: string; v: string }> }, deleteProgress?: string[]): Promise<StorageWriteResult> {
  const frozenMeta = buildMetaEnvelope(snapshot)
  let approxTotalChars = 0
  const frozenSessions = snapshot.sessions.map((s) => {
    const json = JSON.stringify(s)
    approxTotalChars += json.length
    const cachedRecord =
      committedSessionJsons.get(s.id) === json ? committedSessionRecords.get(s.id) : undefined
    const record = cachedRecord ?? (JSON.parse(json) as PersistedSessionRecord)
    return { id: s.id, json, record }
  })
  const frozenCards = snapshot.cards.map((c) => {
    const json = JSON.stringify(c)
    approxTotalChars += json.length
    const cachedRecord =
      committedCardJsons.get(c.id) === json ? committedCardRecords.get(c.id) : undefined
    const record = cachedRecord ?? (JSON.parse(json) as ContextCard)
    return { id: c.id, json, record }
  })
  const frozenSnapshot: PersistedDatabaseSnapshot = {
    ...snapshot,
    sessions: frozenSessions.map((s) => s.record),
    cards: frozenCards.map((c) => c.record),
  }
  // Explicit imports and artwork saves may be retried after failure. Never publish
  // an uncommitted edit to the fast reload path or replace a newer edit on completion.
  const revision = ++mirrorRevision
  if (!requireCommit) memoryMirror = frozenSnapshot

  return enqueueDbOp(async (): Promise<StorageWriteResult> => {
    if (storageReadDegraded && !restore) {
      const msg = 'Storage read failed on boot; writes paused to protect existing data'
      reportStorageError(msg)
      return { ok: false, error: msg }
    }
    // 上次失败后已无法用编号差集推断要删哪些行。两种存储都要在同一事务内重建整份卡册和故事。
    const replace = !!restore || forceReplaceNextCommit
    const nextSessionJsons = new Map<string, string>()
    const nextSessionRecords = new Map<string, PersistedSessionRecord>()
    const sessionsToWrite: typeof frozenSessions = []
    for (const s of frozenSessions) {
      nextSessionJsons.set(s.id, s.json)
      nextSessionRecords.set(s.id, s.record)
      if (replace || committedSessionJsons.get(s.id) !== s.json) sessionsToWrite.push(s)
    }
    const sessionsToDelete: string[] = []
    for (const prevId of committedSessionJsons.keys()) {
      if (!nextSessionJsons.has(prevId)) sessionsToDelete.push(prevId)
    }

    const nextCardJsons = new Map<string, string>()
    const nextCardRecords = new Map<string, ContextCard>()
    const cardsToWrite: typeof frozenCards = []
    for (const c of frozenCards) {
      nextCardJsons.set(c.id, c.json)
      nextCardRecords.set(c.id, c.record)
      if (replace || committedCardJsons.get(c.id) !== c.json) cardsToWrite.push(c)
    }
    const cardsToDelete: string[] = []
    for (const prevId of committedCardJsons.keys()) {
      if (!nextCardJsons.has(prevId)) cardsToDelete.push(prevId)
    }

    if (hasNativeVault()) {
      const res = await commitNativeVaultBatchAsync(
        META_KEY,
        frozenMeta,
        sessionsToWrite.map((s) => ({ id: s.id, json: s.json })),
        sessionsToDelete,
        cardsToWrite.map((c) => ({ id: c.id, json: c.json })),
        cardsToDelete,
        restore ? 'restore' : replace ? 'replace' : 'changes',
        restore?.stage,
        deleteProgress,
      )
      if (!res.ok) {
        // Invalidate fingerprints & force full replace on next commit so deleted rows cannot resurrect.
        committedSessionJsons = new Map()
        committedSessionRecords = new Map()
        committedCardJsons = new Map()
        committedCardRecords = new Map()
        forceReplaceNextCommit = true
        const msg = `NativeVault commit failed: ${res.error ?? 'unknown'}`
        reportStorageError(msg)
        if (res.unconfirmed) storageReadDegraded = true
        return { ok: false, error: msg, unconfirmed: res.unconfirmed }
      }
      committedSessionJsons = nextSessionJsons
      committedSessionRecords = nextSessionRecords
      committedCardJsons = nextCardJsons
      committedCardRecords = nextCardRecords
      forceReplaceNextCommit = false
      lastStorageError = null
      return { ok: true, writtenSessions: sessionsToWrite.length, writtenCards: cardsToWrite.length }
    }

    const db = await openIndexedDb()
    if (!db) {
      const msg = 'No durable storage backend available (IndexedDB open failed)'
      reportStorageError(msg)
      return { ok: false, error: msg }
    }

    if ((restore?.stage || deleteProgress?.length) && !hasV2Stores(db)) return { ok: false, error: 'Stage storage is unavailable' }
    const res = hasV2Stores(db)
      ? await writeToIdbV2(
          db,
          META_KEY,
          frozenMeta,
          sessionsToWrite.map((s) => s.record),
          sessionsToDelete,
          cardsToWrite.map((c) => c.record),
          cardsToDelete,
          reportStorageError,
          { replace, stage: restore?.stage, deleteProgress },
        )
      : await new Promise<StorageWriteResult>((resolve) => {
          try {
            const tx = db.transaction(STORE_LEGACY, 'readwrite')
            tx.objectStore(STORE_LEGACY).put(frozenSnapshot, STATE_KEY)
            tx.oncomplete = () =>
              resolve({ ok: true, writtenSessions: frozenSessions.length, writtenCards: frozenCards.length })
            tx.onerror = () => resolve({ ok: false, error: tx.error?.message ?? 'legacy write error' })
            tx.onabort = () => resolve({ ok: false, error: tx.error?.message ?? 'legacy write abort' })
          } catch (err) {
            resolve({ ok: false, error: err instanceof Error ? err.message : String(err) })
          }
        })

    if (res.ok) {
      committedSessionJsons = nextSessionJsons
      committedSessionRecords = nextSessionRecords
      committedCardJsons = nextCardJsons
      committedCardRecords = nextCardRecords
      forceReplaceNextCommit = false
      lastStorageError = null
      if (!isAndroidNativeHost() && approxTotalChars <= 2_000_000) {
        try {
          if (typeof window !== 'undefined' && window.localStorage) {
            window.localStorage.setItem(FAST_CACHE_KEY, JSON.stringify(frozenSnapshot))
          }
        } catch {
          // IndexedDB handles large payloads beyond 5MB
        }
      }
    } else {
      committedSessionJsons = new Map()
      committedSessionRecords = new Map()
      committedCardJsons = new Map()
      committedCardRecords = new Map()
      forceReplaceNextCommit = true
    }
    return res
  }).then(result => {
    if (restore && result.ok) storageReadDegraded = false
    if (requireCommit && result.ok && revision === mirrorRevision) memoryMirror = frozenSnapshot
    return result
  })
}

export function clearDatabaseSnapshot(): Promise<void> {
  return enqueueDbOp(async () => {
    storageReadDegraded = false
    forceReplaceNextCommit = false
    memoryMirror = null
    committedSessionJsons = new Map()
    committedSessionRecords = new Map()
    committedCardJsons = new Map()
    committedCardRecords = new Map()
    lastStorageError = null
    clearStageKvMemoryFallback()
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(FAST_CACHE_KEY)
      }
    } catch {
      // ignore
    }

    if (hasNativeVault()) {
      const res = await clearNativeVaultAllAsync()
      if (!res.ok && res.error) reportStorageError(`NativeVault clear failed: ${res.error}`)
    }

    const db = await openIndexedDb()
    if (!db) return

    const stores = hasV2Stores(db)
      ? [STORE_LEGACY, STORE_META, STORE_SESSIONS, STORE_CARDS, STORE_STAGE_KV]
      : [STORE_LEGACY]

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(stores, 'readwrite')
        for (const name of stores) {
          const st = tx.objectStore(name)
          if (typeof st.clear === 'function') st.clear()
          else if (name === STORE_LEGACY) st.delete(STATE_KEY)
        }
        tx.oncomplete = () => resolve()
        tx.onerror = () => {
          reportStorageError(`IndexedDB clear error: ${tx.error?.message ?? 'unknown'}`)
          resolve()
        }
        tx.onabort = () => {
          reportStorageError(`IndexedDB clear aborted: ${tx.error?.message ?? 'unknown'}`)
          resolve()
        }
      } catch (err) {
        reportStorageError(`IndexedDB clear exception: ${err instanceof Error ? err.message : String(err)}`)
        resolve()
      }
    })
  })
}

export {
  stageKvClearScope,
  stageKvGet,
  stageKvKeys,
  stageKvRemove,
  stageKvSet,
} from './stageKvStore'
