import { hasNativeVault, nativeVaultRequest } from '../bridge/nativeHost'
import {
  STORE_STAGE_KV,
  hasV2Stores,
  idbGet,
  idbGetAllKeys,
  openIndexedDb,
  reportStorageError,
  type StorageWriteResult,
} from './localDb'

const MAX_STAGE_KV_KEY_LEN = 160
// 1.5 MB UTF-8 byte cap keeps every single row safely under Android SQLite CursorWindow's ~2MB limit.
const MAX_STAGE_KV_VALUE_BYTES = 1_500_000
const scopeQueues = new Map<string, Promise<unknown>>()
let globalBarrier: Promise<unknown> = Promise.resolve()

function enqueueAllScopes<T>(fn: () => Promise<T>): Promise<T> {
  const waitScopes = Promise.all([globalBarrier, ...Array.from(scopeQueues.values())])
  const next = waitScopes.then(fn, fn)
  globalBarrier = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

function shortHash(text: string): string {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36)
}

function normalizeScope(scope: string): string {
  const trimmed = scope.trim()
  if (!trimmed) return 'default'
  // 用 ~ 隔离 sessionId 与 cardId，避免 trip 与 trip_2 在前缀匹配时误删
  const encoded = trimmed.replace(/~/g, '_').replace(/::/g, '~')
  if (encoded.length <= 120) return encoded
  return `${encoded.slice(0, 108)}~${shortHash(encoded)}`
}

function makeStageKvKey(scope: string, key: string): string {
  return `${normalizeScope(scope)}::${key.trim()}`
}

function enqueueScope<T>(scope: string, fn: () => Promise<T>): Promise<T> {
  const norm = normalizeScope(scope)
  const prev = Promise.all([globalBarrier, scopeQueues.get(norm) ?? Promise.resolve()])
  const next = prev.then(fn, fn)
  scopeQueues.set(
    norm,
    next.then(
      () => undefined,
      () => undefined,
    ),
  )
  return next
}

function validateJsonValue(value: unknown): { ok: true; json: string } | { ok: false; error: string } {
  if (value === undefined) return { ok: false, error: 'Unsupported value: undefined' }
  const seen = new Set<unknown>()
  const check = (v: unknown): string | null => {
    if (v === null || typeof v === 'boolean' || typeof v === 'string') return null
    if (typeof v === 'number') return Number.isFinite(v) ? null : 'Unsupported non-finite number'
    if (typeof v !== 'object') return `Unsupported type: ${typeof v}`
    if (
      (typeof Blob !== 'undefined' && v instanceof Blob) ||
      v instanceof ArrayBuffer ||
      ArrayBuffer.isView(v) ||
      v instanceof Map ||
      v instanceof Set ||
      v instanceof Date ||
      v instanceof RegExp
    ) {
      return `Unsupported non-JSON object: ${Object.prototype.toString.call(v)} (use base64 dataUrl string for binary media)`
    }
    if (seen.has(v)) return 'Circular reference is not allowed'
    seen.add(v)
    if (Array.isArray(v)) {
      for (const item of v) {
        const err = check(item)
        if (err) return err
      }
      return null
    }
    const proto = Object.getPrototypeOf(v)
    if (proto !== Object.prototype && proto !== null) {
      return `Unsupported class instance: ${Object.prototype.toString.call(v)}`
    }
    for (const val of Object.values(v as Record<string, unknown>)) {
      if (val === undefined) return 'Unsupported nested undefined value'
      const err = check(val)
      if (err) return err
    }
    return null
  }
  const typeErr = check(value)
  if (typeErr) return { ok: false, error: typeErr }
  try {
    const json = JSON.stringify(value)
    const byteLen =
      typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(json).length : json.length * 3
    if (byteLen > MAX_STAGE_KV_VALUE_BYTES) {
      return { ok: false, error: `Stage KV value exceeds ${MAX_STAGE_KV_VALUE_BYTES} UTF-8 bytes limit` }
    }
    return { ok: true, json }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export function clearStageKvMemoryFallback(): void {
  scopeQueues.clear()
}

export function stageKvGet(scope: string, key: string): Promise<unknown> {
  return enqueueScope(scope, async () => {
    const cleanKey = key.trim()
    if (!cleanKey || cleanKey.length > MAX_STAGE_KV_KEY_LEN) return undefined
    const fullKey = makeStageKvKey(scope, cleanKey)

    if (hasNativeVault()) {
      const resp = await nativeVaultRequest<{ found?: boolean; value?: string }>({
        op: 'kvGet',
        bucket: 'stage_kv',
        key: fullKey,
      })
      if (!resp.ok) {
        throw new Error(resp.error ?? 'NativeVault kvGet failed')
      }
      if (!resp.data?.found || typeof resp.data.value !== 'string') return undefined
      return JSON.parse(resp.data.value) as unknown
    }

    const db = await openIndexedDb()
    if (!db || !hasV2Stores(db)) {
      throw new Error('Stage KV durable storage unavailable')
    }
    const tx = db.transaction(STORE_STAGE_KV, 'readonly')
    return idbGet<unknown>(tx.objectStore(STORE_STAGE_KV), fullKey)
  })
}

export function stageKvSet(scope: string, key: string, value: unknown): Promise<StorageWriteResult> {
  return enqueueScope(scope, async () => {
    const cleanKey = key.trim()
    if (!cleanKey) return { ok: false, error: 'Empty storage key' }
    if (cleanKey.length > MAX_STAGE_KV_KEY_LEN) {
      return { ok: false, error: `Storage key exceeds ${MAX_STAGE_KV_KEY_LEN} chars` }
    }
    const checked = validateJsonValue(value)
    if (!checked.ok) return { ok: false, error: checked.error }

    const fullKey = makeStageKvKey(scope, cleanKey)
    if (hasNativeVault()) {
      const resp = await nativeVaultRequest({
        op: 'kvSet',
        bucket: 'stage_kv',
        key: fullKey,
        val: checked.json,
      })
      if (!resp.ok) {
        const msg = `NativeVault kvSet failed: ${resp.error ?? 'unknown'}`
        reportStorageError(msg)
        return { ok: false, error: msg }
      }
      return { ok: true }
    }

    const db = await openIndexedDb()
    if (!db || !hasV2Stores(db)) {
      const msg = 'Stage KV durable storage unavailable'
      reportStorageError(msg)
      return { ok: false, error: msg }
    }
    const cloned = JSON.parse(checked.json) as unknown
    return new Promise<StorageWriteResult>((resolve) => {
      try {
        const tx = db.transaction(STORE_STAGE_KV, 'readwrite')
        tx.objectStore(STORE_STAGE_KV).put(cloned, fullKey)
        tx.oncomplete = () => resolve({ ok: true })
        tx.onerror = () => {
          const msg = `Stage KV write failed: ${tx.error?.message ?? 'unknown'}`
          reportStorageError(msg)
          resolve({ ok: false, error: msg })
        }
        tx.onabort = () => {
          const msg = `Stage KV write aborted: ${tx.error?.message ?? 'quota exceeded'}`
          reportStorageError(msg)
          resolve({ ok: false, error: msg })
        }
      } catch (err) {
        const msg = `Stage KV write exception: ${err instanceof Error ? err.message : String(err)}`
        reportStorageError(msg)
        resolve({ ok: false, error: msg })
      }
    })
  })
}

export function stageKvRemove(scope: string, key: string): Promise<StorageWriteResult> {
  return enqueueScope(scope, async () => {
    const cleanKey = key.trim()
    if (!cleanKey) return { ok: true }
    const fullKey = makeStageKvKey(scope, cleanKey)

    if (hasNativeVault()) {
      const resp = await nativeVaultRequest({
        op: 'kvDelete',
        bucket: 'stage_kv',
        key: fullKey,
      })
      return resp.ok ? { ok: true } : { ok: false, error: resp.error ?? 'kvDelete failed' }
    }

    const db = await openIndexedDb()
    if (!db || !hasV2Stores(db)) {
      return { ok: false, error: 'Stage KV durable storage unavailable' }
    }
    return new Promise<StorageWriteResult>((resolve) => {
      try {
        const tx = db.transaction(STORE_STAGE_KV, 'readwrite')
        tx.objectStore(STORE_STAGE_KV).delete(fullKey)
        tx.oncomplete = () => resolve({ ok: true })
        tx.onerror = () => resolve({ ok: false, error: tx.error?.message ?? 'delete failed' })
        tx.onabort = () => resolve({ ok: false, error: tx.error?.message ?? 'delete aborted' })
      } catch (err) {
        resolve({ ok: false, error: err instanceof Error ? err.message : String(err) })
      }
    })
  })
}

export function stageKvKeys(scope: string, prefix = ''): Promise<string[]> {
  return enqueueScope(scope, async () => {
    const scopePrefix = `${normalizeScope(scope)}::`
    const fullPrefix = `${scopePrefix}${prefix}`

    if (hasNativeVault()) {
      const resp = await nativeVaultRequest<{ keys?: string[] }>({
        op: 'kvListKeys',
        bucket: 'stage_kv',
        prefix: fullPrefix,
      })
      if (!resp.ok) throw new Error(resp.error ?? 'NativeVault kvListKeys failed')
      return (resp.data?.keys ?? [])
        .filter((k) => k.startsWith(scopePrefix))
        .map((k) => k.slice(scopePrefix.length))
    }

    const db = await openIndexedDb()
    if (!db || !hasV2Stores(db)) {
      throw new Error('Stage KV durable storage unavailable')
    }
    const tx = db.transaction(STORE_STAGE_KV, 'readonly')
    const allKeys = await idbGetAllKeys(tx.objectStore(STORE_STAGE_KV))
    return allKeys
      .filter((k) => k.startsWith(fullPrefix))
      .map((k) => k.slice(scopePrefix.length))
      .sort()
  })
}

export function stageKvClearScope(scope: string): Promise<StorageWriteResult> {
  return enqueueScope(scope, async () => {
    const scopePrefix = `${normalizeScope(scope)}::`

    if (hasNativeVault()) {
      const resp = await nativeVaultRequest({
        op: 'kvClearPrefix',
        bucket: 'stage_kv',
        prefix: scopePrefix,
      })
      return resp.ok ? { ok: true } : { ok: false, error: resp.error ?? 'kvClearPrefix failed' }
    }

    const db = await openIndexedDb()
    if (!db || !hasV2Stores(db)) {
      return { ok: false, error: 'Stage KV durable storage unavailable' }
    }
    return new Promise<StorageWriteResult>((resolve) => {
      try {
        const tx = db.transaction(STORE_STAGE_KV, 'readwrite')
        const store = tx.objectStore(STORE_STAGE_KV)
        const req = store.getAllKeys()
        req.onsuccess = () => {
          const allKeys = Array.isArray(req.result) ? req.result.map((k) => String(k)) : []
          for (const k of allKeys) {
            if (k.startsWith(scopePrefix)) store.delete(k)
          }
        }
        tx.oncomplete = () => resolve({ ok: true })
        tx.onerror = () => resolve({ ok: false, error: tx.error?.message ?? 'clear failed' })
        tx.onabort = () => resolve({ ok: false, error: tx.error?.message ?? 'clear aborted' })
      } catch (err) {
        resolve({ ok: false, error: err instanceof Error ? err.message : String(err) })
      }
    })
  })
}

async function deleteMatchingStageKvKeys(predicate: (fullKey: string) => boolean): Promise<StorageWriteResult> {
  if (hasNativeVault()) {
    const listResp = await nativeVaultRequest<{ keys?: string[] }>({
      op: 'kvListKeys',
      bucket: 'stage_kv',
      prefix: '',
    })
    if (!listResp.ok) return { ok: false, error: listResp.error ?? 'kvListKeys failed' }
    for (const fullKey of listResp.data?.keys ?? []) {
      if (!predicate(fullKey)) continue
      const del = await nativeVaultRequest({ op: 'kvDelete', bucket: 'stage_kv', key: fullKey })
      if (!del.ok) return { ok: false, error: del.error ?? 'kvDelete failed' }
    }
    return { ok: true }
  }

  const db = await openIndexedDb()
  if (!db || !hasV2Stores(db)) return { ok: false, error: 'Stage KV durable storage unavailable' }
  return new Promise<StorageWriteResult>((resolve) => {
    try {
      const tx = db.transaction(STORE_STAGE_KV, 'readwrite')
      const store = tx.objectStore(STORE_STAGE_KV)
      const req = store.getAllKeys()
      req.onsuccess = () => {
        const allKeys = Array.isArray(req.result) ? req.result.map((k) => String(k)) : []
        for (const k of allKeys) {
          if (predicate(k)) store.delete(k)
        }
      }
      tx.oncomplete = () => resolve({ ok: true })
      tx.onerror = () => resolve({ ok: false, error: tx.error?.message ?? 'cascade clear failed' })
      tx.onabort = () => resolve({ ok: false, error: tx.error?.message ?? 'cascade clear aborted' })
    } catch (err) {
      resolve({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}

function inStories(sessionIds: string[]) {
  const ids = new Set(sessionIds.map(normalizeScope))
  return (fullKey: string) => {
    const scope = fullKey.split('::', 1)[0]
    return ids.has(scope) || ids.has(scope.split('~', 1)[0])
  }
}

export function stageKvClearBySession(sessionId: string): Promise<StorageWriteResult> {
  if (!sessionId.trim()) return Promise.resolve({ ok: true })
  return enqueueAllScopes(() => deleteMatchingStageKvKeys(inStories([sessionId])))
}

// [设计意图] 列出要删除的进度，不先清除。与完整恢复共用互动写入队列，
// 等故事、进度在同一笔存档中一起成功或一起撤销后，才开放后续写入。
export function withRemovedProgress(ids: string[], save: (keys: string[]) => Promise<StorageWriteResult>) {
  return enqueueAllScopes(async () => {
    let keys: string[]
    if (hasNativeVault()) {
      const resp = await nativeVaultRequest<{ keys?: string[] }>({ op: 'kvListKeys', bucket: 'stage_kv', prefix: '' })
      if (!resp.ok || !Array.isArray(resp.data?.keys)) return { ok: false, error: 'Cannot read stage keys' }
      keys = resp.data.keys
    } else {
      const db = await openIndexedDb()
      if (!db || !hasV2Stores(db)) return { ok: false, error: 'Stage storage is unavailable' }
      const store = db.transaction(STORE_STAGE_KV, 'readonly').objectStore(STORE_STAGE_KV)
      keys = await idbGetAllKeys(store)
    }
    return save(keys.filter(inStories(ids)))
  })
}

export function stageKvClearByCard(cardId: string): Promise<StorageWriteResult> {
  const cleanId = cardId.trim().replace(/~/g, '_').replace(/::/g, '~')
  if (!cleanId) return Promise.resolve({ ok: true })
  return enqueueAllScopes(() =>
    deleteMatchingStageKvKeys((fullKey) => {
      const scope = fullKey.split('::', 1)[0] ?? ''
      return scope === cleanId || scope.endsWith(`~${cleanId}`)
    }),
  )
}

export function exportAllStageKv(): Promise<Record<string, unknown>> {
  return enqueueAllScopes(async () => {
    const out: Record<string, unknown> = {}
    if (hasNativeVault()) {
      const listResp = await nativeVaultRequest<{ keys?: string[] }>({
        op: 'kvListKeys',
        bucket: 'stage_kv',
        prefix: '',
      })
      if (!listResp.ok) throw new Error(listResp.error ?? 'NativeVault kvListKeys failed during export')
      for (const fullKey of listResp.data?.keys ?? []) {
        const valResp = await nativeVaultRequest<{ found?: boolean; value?: string }>({
          op: 'kvGet',
          bucket: 'stage_kv',
          key: fullKey,
        })
        if (!valResp.ok) throw new Error(valResp.error ?? `NativeVault kvGet failed for ${fullKey}`)
        if (valResp.data?.found && typeof valResp.data.value === 'string') {
          out[fullKey] = JSON.parse(valResp.data.value) as unknown
        }
      }
      return out
    }

    const db = await openIndexedDb()
    if (!db || !hasV2Stores(db)) {
      throw new Error('Stage KV durable storage unavailable during export')
    }
    const tx = db.transaction(STORE_STAGE_KV, 'readonly')
    const store = tx.objectStore(STORE_STAGE_KV)
    const keys = await idbGetAllKeys(store)
    for (const fullKey of keys) {
      const val = await idbGet<unknown>(store, fullKey)
      if (val !== undefined) out[fullKey] = val
    }
    return out
  })
}

type Entries = Array<{ k: string; v: string }>
function validateEntries(entries: Record<string, unknown>): Entries {
  return Object.entries(entries).map(([k, value]) => {
    const checked = validateJsonValue(value)
    const separator = k.indexOf('::')
    if (!checked.ok || separator <= 0 || !k.slice(separator + 2).trim()) throw new Error('Invalid stage entry')
    return { k, v: checked.json }
  })
}

// 将完整恢复排在当前互动写入之后，恢复期间新来的互动写入必须等待同一事务结束。
export function restoreWithProgress(entries: Record<string, unknown> | undefined, restore: (next?: Entries) => Promise<StorageWriteResult>) {
  const validated = entries && validateEntries(entries)
  return enqueueAllScopes(() => restore(validated))
}

export function importAllStageKv(entries: Record<string, unknown>): Promise<StorageWriteResult> {
  return enqueueAllScopes(async () => {
    let validated: Entries
    try { validated = validateEntries(entries) } catch { return { ok: false, error: 'Invalid stage entries' } }

    if (hasNativeVault()) {
      const resp = await nativeVaultRequest({
        op: 'kvReplaceAll',
        bucket: 'stage_kv',
        entries: validated,
      })
      return resp.ok ? { ok: true } : { ok: false, error: resp.error ?? 'kvReplaceAll failed' }
    }

    const db = await openIndexedDb()
    if (!db || !hasV2Stores(db)) return { ok: false, error: 'Stage KV durable storage unavailable' }
    return new Promise<StorageWriteResult>((resolve) => {
      try {
        const tx = db.transaction(STORE_STAGE_KV, 'readwrite')
        const store = tx.objectStore(STORE_STAGE_KV)
        store.clear()
        for (const { k, v } of validated) {
          store.put(JSON.parse(v) as unknown, k)
        }
        tx.oncomplete = () => resolve({ ok: true })
        tx.onerror = () => resolve({ ok: false, error: tx.error?.message ?? 'stageKv import failed' })
        tx.onabort = () => resolve({ ok: false, error: tx.error?.message ?? 'stageKv import aborted' })
      } catch (err) {
        resolve({ ok: false, error: err instanceof Error ? err.message : String(err) })
      }
    })
  })
}
