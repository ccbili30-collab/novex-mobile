import type { ContextCard } from '../bridge/protocol'
import type { ArtCopy } from '../i18n/folio'
import { getCardModules } from './cardFile'
import { initialFolio, type Folio, type Page } from './model'
import type { Placed } from './placement'
import type { ArtAccess } from './shelf'

export const signed = (page: Page) => page.layers.some(l => l.kind === 'text' && l.bind === 'name' && !l.hidden && l.opacity > 0)

// [设计意图] 屏幕和长图只取得这里列出的可见内容。链接只取对方的封面，不展开下一层。
// 显示名、显示比例归每个位置独有，不改原对象。章节只取标题和作者指定的画页，不取正文。
export function resolvePiece(item: Placed, card: ContextCard, book: Folio, cards: ContextCard[], art: ArtAccess, t: ArtCopy) {
  const { target, label } = item
  if (target.kind === 'note') return { kind: 'note' as const, name: target.text, tone: target.tone }
  if (target.kind === 'module') {
    const entry = getCardModules(card).find(m => m.id === target.ref)
    if (entry) {
      const name = label || entry.title || t.module
      const page = target.art && book.pages.find(p => p.id === target.art)
      if (page) return { kind: 'module' as const, id: entry.id, name, owner: card, book, page,
        caption: name, fit: item.fit ?? 'cover' }
      return { kind: 'module' as const, id: entry.id, name }
    }
  }
  if (target.kind === 'page' || target.kind === 'card') {
    const owner = target.kind === 'card' ? cards.find(c => c.id === target.ref) : card
    if (owner) {
      const source = target.kind === 'page' ? book : art.get(owner.id) ?? initialFolio(owner)
      const page = target.kind === 'page' ? source.pages.find(p => p.id === target.ref) : source.pages[0]
      if (page) {
        const hasType = page.layers.some(l => l.kind === 'text' && !l.hidden && l.opacity > 0)
        const title = target.kind === 'card' ? owner.name : page.title || t.page
        return { kind: target.kind, name: label || title, id: target.ref, owner, book: source, page,
          fit: item.fit ?? (hasType ? 'contain' : 'cover'),
          caption: label || (target.kind === 'card' && !signed(page) ? owner.name : undefined) }
      }
    }
  }
  return { kind: 'missing' as const, name: t.missingPin }
}
