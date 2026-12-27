import type { ContextCard } from '../bridge/protocol'
import { hasNativeVault, nativeVaultRequest } from '../bridge/nativeHost'
import type { PersistedDatabaseSnapshot, PersistedSessionRecord } from './localDb'

export interface NativeMetaEnvelope extends Omit<PersistedDatabaseSnapshot, 'sessions' | 'cards'> {
  sessionOrder: string[]
  cardOrder: string[]
  schemaVersion: 2
}

export function normalizeSessionRecord(v: unknown): PersistedSessionRecord | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const s = v as Partial<PersistedSessionRecord>
  if (typeof s.id !== 'string' || s.id.length === 0 || !Array.isArray(s.messages)) return null
  const normalizedMessages = (s.messages as unknown[])
    .filter((m): m is Record<string, unknown> => Boolean(m) && typeof m === 'object' && !Array.isArray(m))
    .map((m, idx) => ({
      ...m,
      id: typeof m.id === 'string' && m.id.length > 0 ? m.id : `m-recovered-${idx}`,
      role: m.role === 'user' || m.role === 'assistant' ? m.role : 'assistant',
      content: typeof m.content === 'string' ? m.content : '',
      createdAtMs: typeof m.createdAtMs === 'number' ? m.createdAtMs : Date.now(),
    }))
  const rawConfig = s.config && typeof s.config === 'object' && !Array.isArray(s.config) ? s.config : null
  const preferred =
    s.preferredChildByParent && typeof s.preferredChildByParent === 'object' && !Array.isArray(s.preferredChildByParent)
      ? s.preferredChildByParent
      : {}
  return {
    ...s,
    id: s.id,
    title: typeof s.title === 'string' && s.title.trim() ? s.title : '未命名对话',
    config: rawConfig ?? {
      modelName: 'deepseek-chat',
      systemPrompt: '',
      temperature: 0.7,
      maxContextMessages: 0,
      showUsageMeta: true,
    },
    messages: normalizedMessages as PersistedSessionRecord['messages'],
    activeLeafId: typeof s.activeLeafId === 'string' ? s.activeLeafId : null,
    preferredChildByParent: preferred,
    updatedAtMs: typeof s.updatedAtMs === 'number' ? s.updatedAtMs : Date.now(),
  }
}

export function isValidSessionRecord(v: unknown): v is PersistedSessionRecord {
  return normalizeSessionRecord(v) !== null
}

export function normalizeCardRecord(v: unknown): ContextCard | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const c = v as Partial<ContextCard>
  if (typeof c.id !== 'string' || c.id.length === 0 || typeof c.name !== 'string') return null
  return {
    ...c,
    id: c.id,
    kind: c.kind === 'character' ? 'character' : 'world',
    name: c.name,
    summary: typeof c.summary === 'string' ? c.summary : '',
    content: typeof c.content === 'string' ? c.content : '',
    updatedAtMs: typeof c.updatedAtMs === 'number' ? c.updatedAtMs : Date.now(),
  }
}

export function isValidCardRecord(v: unknown): v is ContextCard {
  return normalizeCardRecord(v) !== null
}

function selectByOrder<T extends { id: string }>(
  items: T[],
  order: string[] | undefined,
): T[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  if (!Array.isArray(order)) return items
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

export async function loadNativeVaultSnapshotAsync(
  metaKey: string,
): Promise<{ status: 'found'; snapshot: PersistedDatabaseSnapshot } | { status: 'empty' } | { status: 'error'; error: string }> {
  if (!hasNativeVault()) return { status: 'empty' }

  let rawMeta: string | undefined
  let sessionRows: Array<{ k: string; v: string }> = []
  let cardRows: Array<{ k: string; v: string }> = []

  const manifestResp = await nativeVaultRequest<{
    found?: boolean
    meta?: string
    sessionKeys?: string[]
    cardKeys?: string[]
  }>({ op: 'loadManifest', metaKey })

  if (manifestResp.ok) {
    if (!manifestResp.data?.found || typeof manifestResp.data.meta !== 'string') {
      return { status: 'empty' }
    }
    rawMeta = manifestResp.data.meta
    const sessionKeys = Array.isArray(manifestResp.data.sessionKeys) ? manifestResp.data.sessionKeys : []
    const cardKeys = Array.isArray(manifestResp.data.cardKeys) ? manifestResp.data.cardKeys : []
    for (const k of sessionKeys) {
      const r = await nativeVaultRequest<{ found?: boolean; value?: string }>({ op: 'kvGet', bucket: 'sessions', key: k })
      if (!r.ok) return { status: 'error', error: r.error ?? `kvGet session ${k} failed` }
      if (r.data?.found && typeof r.data.value === 'string') sessionRows.push({ k, v: r.data.value })
    }
    for (const k of cardKeys) {
      const r = await nativeVaultRequest<{ found?: boolean; value?: string }>({ op: 'kvGet', bucket: 'cards', key: k })
      if (!r.ok) return { status: 'error', error: r.error ?? `kvGet card ${k} failed` }
      if (r.data?.found && typeof r.data.value === 'string') cardRows.push({ k, v: r.data.value })
    }
  } else if (manifestResp.error?.startsWith('unsupported')) {
    const resp = await nativeVaultRequest<{
      found?: boolean
      meta?: string
      sessions?: Array<{ k: string; v: string }>
      cards?: Array<{ k: string; v: string }>
    }>({ op: 'loadAll', metaKey })
    if (!resp.ok) return { status: 'error', error: resp.error ?? 'loadAll failed' }
    if (!resp.data?.found || typeof resp.data.meta !== 'string') return { status: 'empty' }
    rawMeta = resp.data.meta
    sessionRows = resp.data.sessions ?? []
    cardRows = resp.data.cards ?? []
  } else {
    return { status: 'error', error: manifestResp.error ?? 'loadManifest failed' }
  }

  try {
    const meta = JSON.parse(rawMeta) as Partial<NativeMetaEnvelope>
    if (!meta || typeof meta.activeSessionId !== 'string') {
      return { status: 'error', error: 'Corrupt meta record in NativeVault' }
    }
    const presentSessionIds = new Set(sessionRows.map((row) => row.k))
    if (
      Array.isArray(meta.sessionOrder) &&
      meta.sessionOrder.some((id) => typeof id === 'string' && !presentSessionIds.has(id))
    ) {
      return {
        status: 'error',
        error: 'NativeVault manifest references missing session rows (truncated snapshot)',
      }
    }
    const presentCardIds = new Set(cardRows.map((row) => row.k))
    if (
      Array.isArray(meta.cardOrder) &&
      meta.cardOrder.some((id) => typeof id === 'string' && !presentCardIds.has(id))
    ) {
      return {
        status: 'error',
        error: 'NativeVault manifest references missing card rows (truncated snapshot)',
      }
    }
    const sessionsValid: PersistedSessionRecord[] = []
    for (const row of sessionRows) {
      try {
        const parsed = normalizeSessionRecord(JSON.parse(row.v) as unknown)
        if (parsed) sessionsValid.push(parsed)
      } catch {
        // isolate corrupt record
      }
    }
    const cardsValid: ContextCard[] = []
    for (const row of cardRows) {
      try {
        const parsed = normalizeCardRecord(JSON.parse(row.v) as unknown)
        if (parsed) cardsValid.push(parsed)
      } catch {
        // isolate corrupt record
      }
    }
    if (cardsValid.length !== cardRows.length) return { status: 'error', error: 'Unreadable native card record' }
    const orderedSessions = selectByOrder(sessionsValid, meta.sessionOrder)
    if (orderedSessions.length === 0) {
      return { status: 'error', error: 'NativeVault manifest references no valid sessions' }
    }
    const orderedCards = selectByOrder(cardsValid, meta.cardOrder)
    const { sessionOrder: _so, cardOrder: _co, schemaVersion: _sv, ...restMeta } = meta
    return {
      status: 'found',
      snapshot: {
        ...restMeta,
        sessions: orderedSessions,
        cards: orderedCards,
        activeSessionId: meta.activeSessionId,
        updatedAtMs: typeof meta.updatedAtMs === 'number' ? meta.updatedAtMs : Date.now(),
      },
    }
  } catch (err) {
    return { status: 'error', error: err instanceof Error ? err.message : String(err) }
  }
}

export async function commitNativeVaultBatchAsync(
  metaKey: string,
  metaRecord: NativeMetaEnvelope,
  sessionsToWrite: Array<{ id: string; json: string }>,
  sessionsToDelete: string[],
  cardsToWrite: Array<{ id: string; json: string }>,
  cardsToDelete: string[],
  mode: 'changes' | 'replace' | 'restore' | 'migrate' | 'rescue' = 'changes',
  stage?: Array<{ k: string; v: string }>,
  deleteProgress: string[] = [],
): Promise<{ ok: boolean; skipped?: boolean; unconfirmed?: boolean; error?: string }> {
  if (!hasNativeVault()) return { ok: false, error: 'NativeVaultBridge unavailable' }
  const puts: Array<{ b: string; k: string; v: string }> = [
    { b: 'meta', k: metaKey, v: JSON.stringify(metaRecord) },
    ...sessionsToWrite.map((s) => ({ b: 'sessions', k: s.id, v: s.json })),
    ...cardsToWrite.map((c) => ({ b: 'cards', k: c.id, v: c.json })),
    ...(stage ?? []).map(entry => ({ b: 'stage_kv', ...entry })),
  ]
  const deletes: Array<{ b: string; k: string }> = [
    ...sessionsToDelete.map((id) => ({ b: 'sessions', k: id })),
    ...cardsToDelete.map((id) => ({ b: 'cards', k: id })),
    ...deleteProgress.map(k => ({ b: 'stage_kv', k })),
  ]
  const resp = await nativeVaultRequest<{ committed?: boolean; skipped?: boolean }>({
    op: 'commitBatch',
    metaKey,
    replaceAll: mode !== 'changes',
    replaceStage: stage !== undefined,
    onlyIfEmpty: mode === 'migrate',
    onlyIfNoCards: mode === 'migrate' || mode === 'rescue',
    puts,
    deletes,
  })
  // [设计意图] 还原写入与后续读取在同一条原生队列中。回执超时不能当作拒写。
  // 只读取本机确认编号，既不重复提交，也不重新装载整个卡册。
  if (mode === 'restore' && (resp.unconfirmed || (resp.ok && !resp.data?.committed))) {
    const check = await nativeVaultRequest<{ found: boolean; value?: string }>({
      op: 'kvGet', bucket: 'meta', key: metaKey,
    }, 5_000)
    if (check.ok && check.data?.found === false) return { ok: false, error: 'Restore not committed' }
    if (check.ok && check.data?.value && metaRecord.restoreReceipt) {
      try {
        const stored = JSON.parse(check.data.value) as NativeMetaEnvelope
        if (stored.restoreReceipt?.id === metaRecord.restoreReceipt.id) return { ok: true }
        return { ok: false, error: 'Restore not committed' }
      } catch { /* 无法核实，保留前后两份偏好。 */ }
    }
    return { ok: false, unconfirmed: true, error: 'Restore not confirmed' }
  }
  return resp.ok ? { ok: true, skipped: Boolean(resp.data?.skipped) } : { ok: false, error: resp.error ?? 'commitBatch failed' }
}

export async function clearNativeVaultAllAsync(): Promise<{ ok: boolean; error?: string }> {
  if (!hasNativeVault()) return { ok: true }
  const resp = await nativeVaultRequest({ op: 'clearAll' })
  return resp.ok ? { ok: true } : { ok: false, error: resp.error ?? 'clearAll failed' }
}
