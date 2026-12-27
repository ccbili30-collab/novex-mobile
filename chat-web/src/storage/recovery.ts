import { getCopy } from '../i18n/locales'
import type { PersistedDatabaseSnapshot, PersistedSessionRecord } from './localDb'

// 应用启动、创建新故事和原生库恢复使用同一个判断，尚未发言也可能已有本局资料。
export function isPristineStory(s: PersistedSessionRecord): boolean {
  const prompt = s.config?.systemPrompt?.trim()
  return !s.archived && !s.pinned && !s.editingCardId && !s.retainedArt &&
    !s.id.startsWith('session-import-') && !s.messages.length &&
    !s.mountedCardIds?.length && !s.memoryTreeNodes?.length &&
    !Object.keys(s.mountedCardSnapshots ?? {}).length &&
    !Object.keys(s.stageState ?? {}).length && !Object.keys(s.storySettings ?? {}).length &&
    (!prompt || prompt === getCopy('zh').defaultSystemPrompt || prompt === getCopy('en').defaultSystemPrompt)
}

export function countTotalMessages(snap: PersistedDatabaseSnapshot): number {
  return snap.sessions.reduce((sum, s) => sum + s.messages.length, 0)
}

// [设计意图] 用户可以只创作画页，从未发过消息。原生库已有任意卡时禁止自动替换。
// 这里判断可否恢复，实际写入再在原生事务内核对卡表，防止读取后新增的作品被覆盖。
// 主动恢复的空白备份也属于用户的作品，禁止用旧资料替换。只有真正无内容的初始库可救援。
export function isPristineEmptySnapshot(snap: PersistedDatabaseSnapshot): boolean {
  return (
    !snap.restoreReceipt && snap.cards.length === 0 &&
    snap.sessions.length <= 1 &&
    snap.sessions.every(isPristineStory)
  )
}

export function pickRichestSnapshot(
  candidates: Array<PersistedDatabaseSnapshot | null | undefined>,
): PersistedDatabaseSnapshot | null {
  let best: PersistedDatabaseSnapshot | null = null
  for (const c of candidates) {
    if (!c) continue
    if (c.restoreReceipt) return c
    if (!best) {
      best = c
      continue
    }
    const cMsgs = countTotalMessages(c)
    const bMsgs = countTotalMessages(best)
    if (
      cMsgs > bMsgs ||
      (cMsgs === bMsgs && c.sessions.length > best.sessions.length) ||
      (cMsgs === bMsgs && c.sessions.length === best.sessions.length && c.updatedAtMs > best.updatedAtMs)
    ) {
      best = c
    }
  }
  return best
}
