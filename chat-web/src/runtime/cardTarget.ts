import type { ContextCard } from '../bridge/protocol'
import type { Commit } from '../folio/commit'
import type { PersistedSessionRecord } from '../storage/localDb'

type Target = { status: 'found'; card: ContextCard } | { status: 'ambiguous' | 'not_found'; card?: undefined }

/** 故事里已经放入的卡按故事版本认名和查阅，其余卡照常从卡册查找。 */
export function workLibrary(story: PersistedSessionRecord, cards: readonly ContextCard[]) {
  const mounted = new Set(story.mountedCardIds)
  if (!mounted.size || !story.mountedCardSnapshots) return cards
  const pool = cards.map(card => mounted.delete(card.id) ? story.mountedCardSnapshots?.[card.id] ?? card : card)
  for (const id of mounted) {
    const old = story.mountedCardSnapshots[id]
    if (old) pool.push(old)
  }
  return pool
}

/** 改名后仍按编号追踪编辑对象。同名时只认明确选择，绝不拿排序当选择。 */
export function selectCard(
  cards: readonly ContextCard[], mounted: readonly string[], name: string, selected?: string,
): Target {
  const key = name.trim().toLowerCase()
  const chosen = cards.find(c => c.id === selected && mounted.includes(c.id))
  const matchesKey = (c: ContextCard) => c.id.toLowerCase() === key || c.name.trim().toLowerCase() === key
  if (chosen && (!key || matchesKey(chosen))) return { status: 'found', card: chosen }
  if (selected && !chosen) return { status: 'not_found' }
  const matches = key ? cards.filter(matchesKey) : cards.filter(c => mounted.includes(c.id))
  const attached = matches.filter(c => mounted.includes(c.id))
  if (attached.length === 1) return { status: 'found', card: attached[0] }
  if (matches.length === 1) return { status: 'found', card: matches[0] }
  return { status: matches.length ? 'ambiguous' : 'not_found' }
}

/**
 * [设计意图] 等助手时用户可能移除原卡、换卡、手改或重新导入同名卡。
 * 按发出消息时的选择和原件核对，轮到实际写入时再核一次，不向另一张卡转移操作。
 * 只有本轮已存好的改动能接着编辑。手动重新选卡后，在下一轮采用新的选择。
 * 不锁定整个卡册，让其他故事和无关的手写工作照常保存。
 */
export function watchCardTurn(story: PersistedSessionRecord, library: () => readonly ContextCard[],
  commit: Commit, running: () => boolean) {
  const selected = story.editingCardId
  const sources = new Map(library().map(c => [c.id, c]))
  let ids = [...(story.mountedCardIds ?? [])]
  let snapshots = story.mountedCardSnapshots
  function valid() {
    const active = story.mountedCardIds ?? []
    if (!running() || story.editingCardId !== selected || active.length !== ids.length ||
        !ids.every((id, i) => active[i] === id && snapshots?.[id] === story.mountedCardSnapshots?.[id])) return false
    return !selected || (ids.includes(selected) && !!sources.get(selected) &&
      library().find(c => c.id === selected) === sources.get(selected))
  }
  const guarded: Commit = async (op, session) => {
    const allowed = () => {
      if (!valid()) return false
      if (op.action === 'create') return true
      const id = 'original' in op ? op.original.id : op.id
      return library().find(c => c.id === id) === sources.get(id)
    }
    if (!allowed()) return { status: 'changed' }
    const receipt = await commit(op, session, allowed)
    if (receipt.status === 'ok' && receipt.card) {
      const id = receipt.card.id
      const live = library().find(c => c.id === id)
      if (live) sources.set(id, live)
      ids = [...(story.mountedCardIds ?? [])]
      snapshots = story.mountedCardSnapshots
    }
    return receipt
  }
  return { valid, commit: guarded }
}
