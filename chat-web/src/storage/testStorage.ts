import type { PersistedDatabaseSnapshot } from './localDb'

export function createFakeIdb(options?: { failOpen?: boolean; failWrites?: boolean; legacySeed?: PersistedDatabaseSnapshot }) {
  const stores = new Map<string, Map<string, unknown>>([
    ['app_state', new Map()],
    ['app_meta', new Map()],
    ['sessions', new Map()],
    ['cards', new Map()],
    ['stage_kv', new Map()],
  ])
  if (options?.legacySeed) {
    stores.get('app_state')!.set('primary', structuredClone(options.legacySeed))
  }

  function makeReq<T>(result: T) {
    const req = { result, error: null as Error | null, onsuccess: null as (() => void) | null, onerror: null as (() => void) | null }
    queueMicrotask(() => req.onsuccess?.())
    return req
  }

  const fakeDb = {
    onversionchange: null as (() => void) | null,
    close: () => {},
    objectStoreNames: { contains: (name: string) => stores.has(name) },
    transaction: (_names: string | string[], mode?: string) => {
      const tx = {
        error: null as Error | null,
        oncomplete: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onabort: null as (() => void) | null,
        objectStore: (name: string) => {
          const map = stores.get(name)!
          return {
            get: (key: string) => makeReq(map.get(key)),
            getAll: () => makeReq(Array.from(map.values())),
            getAllKeys: () => makeReq(Array.from(map.keys())),
            put: (val: unknown, key: string) => {
              if (!options?.failWrites) map.set(key, structuredClone(val))
              return makeReq(key)
            },
            delete: (key: string) => {
              if (!options?.failWrites) map.delete(key)
              return makeReq(undefined)
            },
            clear: () => {
              if (!options?.failWrites) map.clear()
              return makeReq(undefined)
            },
          }
        },
      }
      if (mode === 'readwrite') {
        queueMicrotask(() => {
          if (options?.failWrites) {
            tx.error = new Error('QuotaExceededError')
            tx.onabort?.()
          } else {
            tx.oncomplete?.()
          }
        })
      }
      return tx
    },
  }

  const fakeIndexedDB = {
    open: () => {
      const req = {
        result: fakeDb,
        error: options?.failOpen ? new Error('IDBOpenBlocked') : null,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      }
      queueMicrotask(() => {
        if (options?.failOpen) {
          req.onerror?.()
        } else {
          req.onupgradeneeded?.()
          req.onsuccess?.()
        }
      })
      return req
    },
  }

  return { fakeIndexedDB, stores }
}

export function createFakeNativeVaultBridge(options?: { failCommits?: boolean; failLoadAll?: boolean }) {
  const buckets = new Map<string, Map<string, string>>([
    ['meta', new Map()],
    ['sessions', new Map()],
    ['cards', new Map()],
    ['stage_kv', new Map()],
  ])
  const ctrl = { failCommits: Boolean(options?.failCommits), failLoadAll: Boolean(options?.failLoadAll) }

  const bridge = {
    onmessage: null as ((ev: { data: string }) => void) | null,
    postMessage(raw: string) {
      const req = JSON.parse(raw) as Record<string, unknown>
      const reqId = String(req.reqId ?? '')
      const op = String(req.op ?? '')
      const reply = (ok: boolean, data?: Record<string, unknown>, error?: string) => {
        queueMicrotask(() => {
          bridge.onmessage?.({ data: JSON.stringify({ reqId, ok, data, error }) })
        })
      }
      if (op === 'loadManifest') {
        if (ctrl.failLoadAll) return reply(false, undefined, 'SQLITE_CORRUPT')
        const meta = buckets.get('meta')!.get(String(req.metaKey ?? 'meta'))
        if (!meta && buckets.get('cards')!.size) return reply(false, undefined, 'Missing metadata for saved cards')
        if (!meta) return reply(true, { found: false })
        const sessionKeys = Array.from(buckets.get('sessions')!.keys()).sort()
        const cardKeys = Array.from(buckets.get('cards')!.keys()).sort()
        return reply(true, { found: true, meta, sessionKeys, cardKeys })
      }
      if (op === 'loadAll') {
        if (ctrl.failLoadAll) return reply(false, undefined, 'SQLITE_CORRUPT')
        const meta = buckets.get('meta')!.get(String(req.metaKey ?? 'meta'))
        if (!meta && buckets.get('cards')!.size) return reply(false, undefined, 'Missing metadata for saved cards')
        if (!meta) return reply(true, { found: false })
        const sessions = Array.from(buckets.get('sessions')!.entries()).map(([k, v]) => ({ k, v }))
        const cards = Array.from(buckets.get('cards')!.entries()).map(([k, v]) => ({ k, v }))
        return reply(true, { found: true, meta, sessions, cards })
      }
      if (op === 'commitBatch') {
        if (ctrl.failCommits) return reply(false, undefined, 'SQLITE_FULL')
        if ((req.onlyIfNoCards || req.onlyIfEmpty) && buckets.get('cards')!.size) {
          return reply(true, { committed: false, skipped: true })
        }
        const original = buckets.get('meta')!.get(String(req.metaKey ?? 'meta'))
        if (original && (req.onlyIfEmpty || (req.onlyIfNoCards && JSON.parse(original).restoreReceipt))) {
          return reply(true, { committed: false, skipped: true })
        }
        if (req.replaceAll) {
          buckets.get('meta')!.clear()
          buckets.get('sessions')!.clear()
          buckets.get('cards')!.clear()
          if (req.replaceStage) buckets.get('stage_kv')!.clear()
        }
        const puts = (req.puts as Array<{ b: string; k: string; v: string }>) ?? []
        const deletes = (req.deletes as Array<{ b: string; k: string }>) ?? []
        for (const p of puts) buckets.get(p.b)?.set(p.k, p.v)
        for (const d of deletes) buckets.get(d.b)?.delete(d.k)
        return reply(true, { committed: true })
      }
      if (op === 'kvGet') {
        const val = buckets.get(String(req.bucket))?.get(String(req.key))
        return reply(true, val !== undefined ? { found: true, value: val } : { found: false })
      }
      if (op === 'kvSet') {
        if (ctrl.failCommits) return reply(false, undefined, 'SQLITE_FULL')
        buckets.get(String(req.bucket))?.set(String(req.key), String(req.val))
        return reply(true, { committed: true })
      }
      if (op === 'kvReplaceAll') {
        if (ctrl.failCommits) return reply(false, undefined, 'SQLITE_FULL')
        const map = buckets.get(String(req.bucket))!
        map.clear()
        for (const item of (req.entries as Array<{ k: string; v: string }>) ?? []) {
          map.set(item.k, item.v)
        }
        return reply(true, { replaced: true })
      }
      if (op === 'kvDelete') {
        buckets.get(String(req.bucket))?.delete(String(req.key))
        return reply(true, { deleted: true })
      }
      if (op === 'kvListKeys') {
        const prefix = String(req.prefix ?? '')
        const keys = Array.from(buckets.get(String(req.bucket))?.keys() ?? [])
          .filter((k) => !prefix || k.startsWith(prefix))
          .sort()
        return reply(true, { keys })
      }
      if (op === 'kvClearPrefix') {
        const prefix = String(req.prefix ?? '')
        const map = buckets.get(String(req.bucket))!
        for (const k of Array.from(map.keys())) {
          if (!prefix || k.startsWith(prefix)) map.delete(k)
        }
        return reply(true, { cleared: true })
      }
      if (op === 'clearAll') {
        for (const m of buckets.values()) m.clear()
        return reply(true, { cleared: true })
      }
      return reply(false, undefined, `unsupported:${op}`)
    },
  }
  return { bridge, buckets, ctrl }
}
