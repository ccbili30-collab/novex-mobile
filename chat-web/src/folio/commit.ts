import type { ContextCard } from '../bridge/protocol'
import type { PersistedSessionRecord as Story, StorageWriteResult } from '../storage/localDb'
import { cloneCardSnapshot } from '../runtime/memoryRouter'
import { revised, wouldRevealExcerpt, type CardChange, type Revision } from './revision'
import { changedInStory, dropEdition, preserveArt, storyBook } from './editions'
import { releaseUnusedAssets } from './removal'
import type { ArtShelf, StoredCard } from './shelf'
import { remapCards } from './placement'
import { uid } from './model'

type Source = { original: ContextCard }
export type CardOperation =
  | (Source & { action: 'edit'; change: CardChange })
  | (Source & { action: 'stage'; stage: ContextCard['immersiveStage'] })
  | { action: 'create'; card: ContextCard; mount: boolean }
  | { action: 'mount' | 'unmount' | 'pull' | 'push'; id: string }
  | { action: 'copy'; id: string; suffix: string }
export type Receipt = { status: Revision; card?: ContextCard }
export type Commit = (operation: CardOperation, story?: Story, allowed?: () => boolean) => Promise<Receipt>
interface Library {
  cards: () => ContextCard[]
  art: ArtShelf
  stories: Story[]
  save: (cards: StoredCard[], stories: Story[]) => Promise<StorageWriteResult>
  publish: (cards: ContextCard[]) => void
}

/**
 * [设计意图] 手写、助手修改、同步和另存都只在手机确认写入后发布。旧故事保留各自的卡。
 * 先核对原件，分开准备原卡与所选故事的变化，用一次既有的存档操作写入。
 * 后台仍可继续答话，只合并卡片有关的字段，不拿落盘前的整段故事覆盖刚来的回复。
 * 保存失败、原稿变化、可能泄露旧摘录时一律不发布，互动素材也要等最后一次引用消失才回收。
 */
export async function commitCard(lib: Library, op: CardOperation, story?: Story): Promise<Receipt> {
  const { cards, art, stories } = lib
  const changed: Receipt = { status: 'changed' }
  if (story && !stories.includes(story)) return changed
  const id = 'original' in op ? op.original.id : op.action === 'create' ? op.card.id : op.id
  const original = cards().find(c => c.id === id)
  const snap = story?.mountedCardSnapshots?.[id]
  const mounted = !!story?.mountedCardIds?.includes(id)
  if (op.action === 'create' && original) return changed
  if (op.action === 'edit' && original !== op.original) return changed
  if (op.action === 'stage' && (!mounted || op.original !== (snap ?? original))) return changed
  const writeBack = op.action === 'stage' && !!story?.storySettings?.autoSyncCardToLibrary
  if (writeBack && (!original || !story || changedInStory(story, original, art.get))) return changed
  if (op.action !== 'create' && !original && !(snap && ['unmount', 'push', 'copy', 'stage'].includes(op.action))) return changed
  if (op.action !== 'create' && op.action !== 'edit' && !story) return changed
  if ((op.action === 'copy' || op.action === 'push' || op.action === 'pull') && !mounted) return changed
  // 图片附件可以只留在这段故事的互动页。改正文时保留两边各自的互动页，不互相覆盖。
  const keepStage = op.action === 'edit' && !!snap && mounted && !('immersiveStage' in op.change)
  if (op.action === 'edit' && mounted && story && changedInStory(story,
    keepStage ? { ...op.original, immersiveStage: snap.immersiveStage } : op.original, art.get)) return changed

  const oldBook = art.get(id)
  const previous = snap ?? original
  const adding = op.action === 'create' || op.action === 'copy'
  const publishing = adding || op.action === 'push' || op.action === 'edit' || writeBack
  const next = op.action === 'create' ? op.card
    : op.action === 'edit' ? revised(op.original, op.change)
    : op.action === 'stage' ? revised(op.original, { immersiveStage: op.stage })
    : op.action === 'copy' ? { ...cloneCardSnapshot(previous!), id: 'card-' + uid(), name: previous!.name + op.suffix, updatedAtMs: Date.now() }
    : op.action === 'push' ? { ...cloneCardSnapshot(previous!), updatedAtMs: Date.now() }
    : original ?? snap!
  if (op.action === 'edit' && wouldRevealExcerpt(op.original, next)) return { status: 'excerpt' }
  const book = story && (op.action === 'copy' || op.action === 'push') ? storyBook(story, id, art.get) : oldBook
  const newBook = op.action === 'copy' && book ? remapCards(book, new Map([[id, next.id]])) : book
  const replaceArt = op.action === 'push' && newBook !== oldBook
  const nextCards = () => !publishing ? cards() : adding || !original ? [next, ...cards()] :
    cards().map(c => c === original ? next : c)
  const attach = op.action === 'create' ? op.mount : op.action === 'edit' ? mounted :
    op.action !== 'unmount' && (op.action !== 'mount' || !mounted)
  const refresh = (s: Story) => {
    if (s !== story) {
      if (replaceArt) return preserveArt(s, id, oldBook)
      if (original && publishing && !adding && s.mountedCardIds?.includes(id) && !s.mountedCardSnapshots?.[id])
        return { ...s, mountedCardSnapshots: { ...s.mountedCardSnapshots, [id]: cloneCardSnapshot(original) } }
      return s
    }
    if (!attach && op.action !== 'unmount') return s
    const update = { ...s, updatedAtMs: Date.now(), mountedCardSnapshots: { ...s.mountedCardSnapshots } }
    if (op.action === 'unmount' || op.action === 'copy') {
      update.mountedCardIds = (s.mountedCardIds ?? []).filter(k => k !== id)
      delete update.mountedCardSnapshots[id]
      if (op.action === 'copy' && s.editingCardId === id) update.editingCardId = next.id
    }
    if (attach) {
      // 移除正在改的卡后保留原选择，直到用户主动选中另一张。不要把旧对话指向同名卡。
      if (op.action === 'mount' && s.editingCardId && !s.mountedCardIds?.includes(s.editingCardId))
        update.editingCardId = next.id
      if (!update.mountedCardIds?.includes(next.id)) update.mountedCardIds = [...(update.mountedCardIds ?? []), next.id]
      update.mountedCardSnapshots[next.id] = cloneCardSnapshot(keepStage ? { ...next, immersiveStage: snap.immersiveStage } : next)
    }
    if (op.action !== 'stage') dropEdition(update, id)
    return update
  }
  const saved = art.store(nextCards()).map(c =>
    c.id === next.id && (replaceArt || op.action === 'copy') ? { ...c, folio: newBook } : c)
  try {
    if (!(await lib.save(saved, stories.map(refresh))).ok) return { status: 'failed' }
  } catch { return { status: 'failed' } }
  if (original && !cards().includes(original)) return changed
  if (replaceArt || op.action === 'copy') art.replaceBook(next.id, newBook)
  for (const current of stories) {
    const updated = refresh(current)
    if (updated !== current) Object.assign(current, updated)
  }
  lib.publish(nextCards())
  const removed = [snap, original].filter((c): c is ContextCard => !!c?.immersiveStage)
  if (removed.length) releaseUnusedAssets(removed, cards(), stories)
  return { status: 'ok', card: next }
}
