import type { Folio } from './model'
import { dropEdition, preserveArt } from './editions'
import type { ContextCard } from '../bridge/protocol'
import type { PersistedSessionRecord, StorageWriteResult } from '../storage/localDb'
import { getStageBundleHost } from '../frontend-cards/stageBundleHost'
import { stageKvClearByCard } from '../storage/stageKvStore'

type Session = PersistedSessionRecord

/** [设计意图] 副本有自己的进度，但可能共享程序包。两种引用分别检查，且必须先保存成功。 */
export function releaseUnusedAssets(removed: ContextCard[], cards: ContextCard[], sessions: Session[]) {
  const retained = [...cards, ...sessions.flatMap(s => Object.values(s.mountedCardSnapshots ?? {}))]
  const cardIds = new Set([...retained.map(c => c.id), ...sessions.flatMap(s => s.mountedCardIds ?? [])])
  const bundles = new Set(retained.map(c => c.immersiveStage?.bundleId))
  for (const id of new Set(removed.map(c => c.id))) {
    if (!cardIds.has(id)) void stageKvClearByCard(id).catch(() => {})
  }
  for (const bundle of new Set(removed.map(c => c.immersiveStage?.bundleId))) {
    if (bundle && !bundles.has(bundle)) void getStageBundleHost().deleteBundle(bundle).catch(() => {})
  }
}

/**
 * [设计意图] 卡册和故事分开管理。删除原件时，已在玩的故事保留自己的文字、画面和互动进度。
 * 旧存档可能只有编号，此时先补一份。只有明确移出对应故事才释放那份副本。
 * 正在请助手修改的普通原件失效时，不让迟到的修改落到另一张卡，旧对话照留。
 * 卡册里连向原件的链接只标为失效，不能沿着链接找回一段私有故事。
 */
function dismount(card: ContextCard, sessions: Session[], book?: Folio) {
  const removed = [card]
  for (const s of sessions) {
    const ids = s.mountedCardIds ?? []
    const saved = s.mountedCardSnapshots?.[card.id]
    const mounted = ids.includes(card.id)
    if (!mounted && !saved) continue
    if (mounted && (s.editingCardId !== card.id || (saved ?? card).immersiveStage)) {
      if (book) s.retainedArt = preserveArt(s, card.id, book).retainedArt
      if (!saved) s.mountedCardSnapshots = { ...s.mountedCardSnapshots, [card.id]: card }
      continue
    }
    dropEdition(s, card.id)
    if (mounted) s.mountedCardIds = ids.filter(id => id !== card.id)
    if (saved) {
      removed.push(saved)
      s.mountedCardSnapshots = { ...s.mountedCardSnapshots }
      delete s.mountedCardSnapshots[card.id]
    }
  }
  return removed
}

export async function removeFromLibrary(card: ContextCard, cards: () => ContextCard[], sessions: Session[],
  update: (cards: ContextCard[]) => void, save: (next: ContextCard[], stories: Session[]) => Promise<StorageWriteResult>, book?: Folio) {
  const without = () => cards().filter(c => c.id !== card.id)
  const stories = sessions.map(s => ({ ...s }))
  dismount(card, stories, book)
  try {
    if (!(await save(without(), stories)).ok) return false
  } catch { return false }
  // Apply only the deletion to today's live sessions. A background reply may have finished in the interim.
  update(without())
  releaseUnusedAssets(dismount(card, sessions, book), cards(), sessions)
  return true
}
