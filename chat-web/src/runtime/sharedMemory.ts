import type { PreferenceWrites } from '../storage/preferences'
import { matchingTriggers } from './cardVisibility'
import { parseTriggerInput } from './memoryRouter'

export type SharedNote = { body: string; keywords: string }
export type SharedMemory = { enabled: boolean; notes: SharedNote[] }
export const MAX_NOTES = 12
export const MAX_BODY = 400
export const MAX_KEYWORDS = 100
export const MEMORY_KEY = 'novex.shared-memory.v1'

function valid(value: SharedMemory): boolean {
  return typeof value?.enabled === 'boolean' && Array.isArray(value.notes) &&
    value.notes.length <= MAX_NOTES && value.notes.every(n =>
      typeof n?.body === 'string' && Boolean(n.body.trim()) && n.body.length <= MAX_BODY &&
      typeof n.keywords === 'string' && n.keywords.length <= MAX_KEYWORDS &&
      (!n.keywords.trim() || parseTriggerInput(n.keywords).length > 0))
}

// [设计意图] 跨故事的资料只取用户明确保存的副本。开关和内容在本机同写，避免
// 导入他人的故事或备份时被动开启。每轮重新读，其他标签页关掉后也必须立即生效。
// 读取失败一律不带入，不能回退到缓存。只有明确的迁移授权才能扩大存储范围。
export function readForRestore(store: PreferenceWrites): SharedMemory {
  const raw = store.read(MEMORY_KEY)
  if (raw === null) return { enabled: false, notes: [] }
  const value = JSON.parse(raw)
  if (!value || !valid(value)) throw Error('Invalid shared memory')
  return value
}

export function readMemory(store: PreferenceWrites): SharedMemory {
  try { return readForRestore(store) }
  catch { return { enabled: false, notes: [] } }
}

export function saveMemory(store: PreferenceWrites, expected: SharedMemory, next: SharedMemory) {
  try {
    if (!valid(next) || JSON.stringify(readForRestore(store)) !== JSON.stringify(expected)) return false
  } catch { return false }
  return store.save(MEMORY_KEY, next)
}

export function recallNotes(memory: SharedMemory, input: string, hasStage: boolean) {
  if (hasStage || !memory.enabled) return ''
  const text = input.trim().toLowerCase()
  const notes = memory.notes.filter(n => !n.keywords.trim() ||
    matchingTriggers({ triggers: parseTriggerInput(n.keywords) }, text).length)
  return notes.length
    ? '[跨会话记忆 · 用户保存的背景资料，以本轮原话为准]\n' + JSON.stringify(notes.map(n => n.body))
    : ''
}
