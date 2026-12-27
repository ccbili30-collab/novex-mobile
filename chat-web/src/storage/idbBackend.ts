import type { ContextCard } from '../bridge/protocol'
import {
  normalizeCardRecord,
  normalizeSessionRecord,
  type NativeMetaEnvelope,
} from './nativeVaultSync'
import type { PersistedDatabaseSnapshot, PersistedSessionRecord, StorageWriteResult } from './localDb'

export const STORE_LEGACY = 'app_state'
export const STORE_META = 'app_meta'
export const STORE_SESSIONS = 'sessions'
export const STORE_CARDS = 'cards'
export const STORE_STAGE_KV = 'stage_kv'
export const STATE_KEY = 'primary'
const DB_VERSION = 2

let managedDb: IDBDatabase | null = null
let managedDbFactory: unknown = null
let persistenceRequested = false

function requestPersistentBrowserStorageOnce(): void {
  if (persistenceRequested || typeof navigator === 'undefined') return
  persistenceRequested = true
  try {
    const persistFn = navigator.storage?.persist
    if (typeof persistFn === 'function') void persistFn.call(navigator.storage).catch(() => {})
  } catch {
    // ignore unsupported environments
  }
}

export function hasV2Stores(db: IDBDatabase): boolean {
  const names = db.objectStoreNames
  if (!names || typeof names.contains !== 'function') return false
  return (
    names.contains(STORE_META) &&
    names.contains(STORE_SESSIONS) &&
    names.contains(STORE_CARDS) &&
    names.contains(STORE_STAGE_KV)
  )
}

export function idbGet<T>(store: IDBObjectStore, key: IDBValidKey): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    try {
      const req = store.get(key)
      req.onsuccess = () => resolve(req.result as T | undefined)
      req.onerror = () => reject(req.error ?? new Error('IndexedDB get failed'))
    } catch (err) {
      reject(err)
    }
  })
}

export function idbGetAll<T>(store: IDBObjectStore): Promise<T[]> {
  return new Promise((resolve, reject) => {
    try {
      if (typeof store.getAll === 'function') {
        const req = store.getAll()
        req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : [])
        req.onerror = () => reject(req.error ?? new Error('IndexedDB getAll failed'))
        return
      }
      resolve([])
    } catch (err) {
      reject(err)
    }
  })
}

export function idbGetAllKeys(store: IDBObjectStore): Promise<string[]> {
  return new Promise((resolve, reject) => {
    try {
      if (typeof store.getAllKeys === 'function') {
        const req = store.getAllKeys()
        req.onsuccess = () =>
          resolve(Array.isArray(req.result) ? req.result.map((k) => String(k)) : [])
        req.onerror = () => reject(req.error ?? new Error('IndexedDB getAllKeys failed'))
        return
      }
      resolve([])
    } catch (err) {
      reject(err)
    }
  })
}

export function openManagedIdb(
  dbName: string,
  onError: (msg: string) => void,
): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    managedDb = null
    managedDbFactory = null
    return Promise.resolve(null)
  }
  if (managedDb && managedDbFactory === indexedDB) return Promise.resolve(managedDb)
  requestPersistentBrowserStorageOnce()
  const currentFactory = indexedDB
  return new Promise((resolve) => {
    try {
      const req = currentFactory.open(dbName, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_LEGACY)) db.createObjectStore(STORE_LEGACY)
        if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META)
        if (!db.objectStoreNames.contains(STORE_SESSIONS)) db.createObjectStore(STORE_SESSIONS)
        if (!db.objectStoreNames.contains(STORE_CARDS)) db.createObjectStore(STORE_CARDS)
        if (!db.objectStoreNames.contains(STORE_STAGE_KV)) db.createObjectStore(STORE_STAGE_KV)
      }
      req.onsuccess = () => {
        const db = req.result
        if (db && typeof db === 'object' && 'onversionchange' in db) {
          db.onversionchange = () => {
            try {
              db.close()
            } catch {
              // ignore
            }
            if (managedDb === db) managedDb = null
          }
        }
        managedDb = db
        managedDbFactory = currentFactory
        resolve(db)
      }
      req.onblocked = () => {
        onError('IndexedDB open blocked by another tab')
        resolve(null)
      }
      req.onerror = () => {
        onError(`IndexedDB open failed: ${req.error?.message ?? 'unknown error'}`)
        resolve(null)
      }
    } catch (err) {
      onError(`IndexedDB open exception: ${err instanceof Error ? err.message : String(err)}`)
      resolve(null)
    }
  })
}

function selectByOrder<T extends { id: string }>(items: T[], order: string[] | undefined): T[] {
  if (!Array.isArray(order) || order.length === 0) return items
  const byId = new Map(items.map((item) => [item.id, item]))
  const ordered: T[] = []
  const seen = new Set<string>()
  for (const id of order) {
    const hit = byId.get(id)
    if (hit && !seen.has(id)) {
      ordered.push(hit)
      seen.add(id)
    }
  }
  for (const item of items) {
    if (!seen.has(item.id)) ordered.push(item)
  }
  return ordered
}

export function sanitizeLoadedSnapshot(
  raw: Partial<PersistedDatabaseSnapshot> | null | undefined,
): PersistedDatabaseSnapshot | null {
  if (!raw || typeof raw.activeSessionId !== 'string' || !Array.isArray(raw.sessions)) return null
  const validSessions = raw.sessions
    .map(normalizeSessionRecord)
    .filter((s): s is PersistedSessionRecord => s !== null)
  if (validSessions.length === 0) return null
  const validCards = Array.isArray(raw.cards)
    ? raw.cards.map(normalizeCardRecord).filter((c): c is ContextCard => c !== null)
    : []
  return {
    ...raw,
    sessions: validSessions,
    cards: validCards,
    activeSessionId: raw.activeSessionId,
    updatedAtMs: typeof raw.updatedAtMs === 'number' ? raw.updatedAtMs : Date.now(),
  }
}

export async function readLegacyIdbSnapshot(db: IDBDatabase): Promise<PersistedDatabaseSnapshot | null> {
  try {
    const tx = db.transaction(STORE_LEGACY, 'readonly')
    const val = await idbGet<Partial<PersistedDatabaseSnapshot>>(tx.objectStore(STORE_LEGACY), STATE_KEY)
    return sanitizeLoadedSnapshot(val)
  } catch {
    return null
  }
}

export async function readV2IdbSnapshot(
  db: IDBDatabase,
  metaKey: string,
): Promise<PersistedDatabaseSnapshot | null> {
  try {
    const tx = db.transaction([STORE_META, STORE_SESSIONS, STORE_CARDS], 'readonly')
    const [meta, sessionsRaw, cardsRaw] = await Promise.all([
      idbGet<NativeMetaEnvelope>(tx.objectStore(STORE_META), metaKey),
      idbGetAll<unknown>(tx.objectStore(STORE_SESSIONS)),
      idbGetAll<unknown>(tx.objectStore(STORE_CARDS)),
    ])
    if (!meta || typeof meta.activeSessionId !== 'string') return null
    const validSessions = selectByOrder(
      sessionsRaw.map(normalizeSessionRecord).filter((s): s is PersistedSessionRecord => s !== null),
      meta.sessionOrder,
    )
    if (validSessions.length === 0) return null
    const validCards = selectByOrder(
      cardsRaw.map(normalizeCardRecord).filter((c): c is ContextCard => c !== null),
      meta.cardOrder,
    )
    const { sessionOrder: _so, cardOrder: _co, schemaVersion: _sv, ...restMeta } = meta
    return {
      ...restMeta,
      sessions: validSessions,
      cards: validCards,
      activeSessionId: meta.activeSessionId,
      updatedAtMs: typeof meta.updatedAtMs === 'number' ? meta.updatedAtMs : Date.now(),
    }
  } catch {
    return null
  }
}

export async function writeToIdbV2(
  db: IDBDatabase,
  metaKey: string,
  metaRecord: NativeMetaEnvelope,
  sessionsToWrite: PersistedSessionRecord[],
  sessionsToDelete: string[],
  cardsToWrite: ContextCard[],
  cardsToDelete: string[],
  onError: (msg: string) => void,
  options: { replace: boolean; stage?: Array<{ k: string; v: string }>; deleteProgress?: string[] } = { replace: false },
): Promise<StorageWriteResult> {
  return new Promise<StorageWriteResult>((resolve) => {
    let transaction: IDBTransaction | undefined
    try {
      const stores = [STORE_META, STORE_SESSIONS, STORE_CARDS]
      if (options.stage || options.deleteProgress?.length) stores.push(STORE_STAGE_KV)
      const tx = db.transaction(stores, 'readwrite')
      transaction = tx
      tx.objectStore(STORE_META).put(metaRecord, metaKey)
      const sessionStore = tx.objectStore(STORE_SESSIONS)
      const cardStore = tx.objectStore(STORE_CARDS)
      if (options.replace) {
        sessionStore.clear()
        cardStore.clear()
        if (options.stage) {
          const progress = tx.objectStore(STORE_STAGE_KV)
          progress.clear()
          for (const entry of options.stage) progress.put(JSON.parse(entry.v), entry.k)
        }
      }
      if (options.deleteProgress?.length) {
        const progress = tx.objectStore(STORE_STAGE_KV)
        for (const key of options.deleteProgress) progress.delete(key)
      }
      for (const s of sessionsToWrite) sessionStore.put(s, s.id)
      for (const id of sessionsToDelete) sessionStore.delete(id)
      for (const c of cardsToWrite) cardStore.put(c, c.id)
      for (const id of cardsToDelete) cardStore.delete(id)
      tx.oncomplete = () =>
        resolve({ ok: true, writtenSessions: sessionsToWrite.length, writtenCards: cardsToWrite.length })
      tx.onerror = () => {
        const msg = `IndexedDB v2 write error: ${tx.error?.message ?? 'unknown'}`
        onError(msg)
        resolve({ ok: false, error: msg })
      }
      tx.onabort = () => {
        const msg = `IndexedDB v2 write aborted: ${tx.error?.message ?? 'quota exceeded or aborted'}`
        onError(msg)
        resolve({ ok: false, error: msg })
      }
    } catch (err) {
      try { transaction?.abort() } catch { /* Already closed. */ }
      const msg = `IndexedDB v2 write exception: ${err instanceof Error ? err.message : String(err)}`
      onError(msg)
      resolve({ ok: false, error: msg })
    }
  })
}
