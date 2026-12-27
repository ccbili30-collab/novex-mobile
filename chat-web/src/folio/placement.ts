import type { Folio, Page } from './model'

/**
 * [设计意图] 用户在一张卡上安排已经存在的东西。内容引用按编号解析，摘句和便笺只属于这一面。
 * 位置用四列方格和显式行号保存，屏幕变窄仅缩放。没有布置记录的旧卡依画页顺序展示，读取不写库。
 * 手机的空白也有含义。拖放只交换可容纳彼此的两个位置，不能替用户挤走其余作品。
 * 失效引用保留原位，只有明确选择新对象才能改挂。卡面不向故事附加任何上下文。
 */
export const columns = 4
export const maxRows = 2048
export const bindings = ['tide', 'dusk', 'night', 'mist'] as const
export type Binding = typeof bindings[number]
export type PaperTone = 'snow' | 'linen' | 'lake' | 'midnight'
export type Target =
  | { kind: 'page' | 'card'; ref: string }
  | { kind: 'module'; ref: string; art?: string }
  | { kind: 'note'; text: string; tone: PaperTone }
export type Rect = { x: number; y: number; w: number; h: number }
export type Placed = Rect & { id: string; target: Target; label?: string; fit?: 'cover' | 'contain' }
export type Surface = { items: Placed[]; tone: PaperTone; cover: 'full' | 'framed' | 'small' }
export const tones: PaperTone[] = ['snow', 'linen', 'lake', 'midnight']
const integer = (v: number) => Number.isSafeInteger(v)
export const inside = (box: Rect) => [box.x, box.y, box.w, box.h].every(integer) &&
  box.x >= 0 && box.y >= 0 && box.w > 0 && box.h > 0 && box.x + box.w <= columns &&
  box.h <= 6 && box.y + box.h <= maxRows
export const bottom = (items: Rect[]) => items.reduce((n, p) => Math.max(n, p.y + p.h), 0)
export const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && a.y < b.y + b.h && a.x + a.w > b.x && a.y + a.h > b.y

export function validSurface(face: Surface) {
  if (!face || !tones.includes(face.tone) || !['full', 'framed', 'small'].includes(face.cover) ||
      !Array.isArray(face.items) || face.items.length > maxRows * columns) return false
  const ids = new Set<string>(), slots = new Set<number>()
  return face.items.every(item => {
    if (!item || typeof item.id !== 'string' || !item.id || ids.has(item.id) || !inside(item)) return false
    if (item.label !== undefined && (typeof item.label !== 'string' || item.label.length > 120)) return false
    if (item.fit !== undefined && item.fit !== 'cover' && item.fit !== 'contain') return false
    ids.add(item.id)
    for (let y = item.y; y < item.y + item.h; y++) for (let x = item.x; x < item.x + item.w; x++) {
      const slot = y * columns + x
      if (slots.has(slot)) return false
      slots.add(slot)
    }
    const t = item.target
    return !!t && (t.kind === 'note'
      ? typeof t.text === 'string' && !!t.text.trim() && t.text.length <= 2000 && tones.includes(t.tone)
      : ['page', 'card', 'module'].includes(t.kind) && typeof t.ref === 'string' && !!t.ref &&
        (t.kind !== 'module' || t.art === undefined || (typeof t.art === 'string' && !!t.art)))
  })
}

export function movePiece(items: Placed[], id: string, point: Rect) {
  const original = items.find(p => p.id === id)
  if (!original || !inside(point)) return
  const { x, y, w, h } = point
  const next: Placed = { ...original, x, y, w, h }
  const stacked = items.filter(p => p !== original && overlaps(next, p))
  if (!stacked.length) return items.map(p => p === original ? next : p)
  if (stacked.length > 1 || w !== original.w || h !== original.h) return
  const displaced = { ...stacked[0], x: original.x, y: original.y }
  if (!inside(displaced) || overlaps(next, displaced) ||
      items.some(p => p !== original && p !== stacked[0] && overlaps(displaced, p))) return
  return items.map(p => p === original ? next : p === stacked[0] ? displaced : p)
}

export function sizeOfPage(page: Page) {
  return page.ratio > 1.1 ? { w: 4, h: 2 } : { w: 2, h: page.ratio < .87 ? 3 : 2 }
}

export function place(items: Placed[], id: string, target: Target, size: Pick<Rect, 'w' | 'h'>) {
  // Append beside the last item or on fresh rows. Never re-use holes left higher up by the owner.
  const nextLine = bottom(items)
  const start = items.reduce((n, p) => Math.max(p.y, n), 0)
  for (let y = start; y <= nextLine; y++) for (let x = 0; x <= columns - size.w; x++) {
    const box = { ...size, x, y }
    if (inside(box) && !items.some(p => overlaps(box, p))) return { ...box, id, target }
  }
}

export function viewOf(book: Folio): Surface {
  if (book.surface) return book.surface
  const items: Placed[] = []
  let y = 0
  let x = 0
  let edge = 0
  for (const page of book.pages.slice(1)) {
    if (!page.id) continue
    const size = sizeOfPage(page)
    if (x + size.w > columns) { x = 0; y = edge }
    if (y + size.h > maxRows) break
    items.push({ id: 'leaf-' + page.id, target: { kind: 'page', ref: page.id }, ...size, x, y })
    x += size.w
    edge = Math.max(edge, y + size.h)
  }
  return { tone: 'snow', cover: 'full', items }
}

// An explicit excerpt is new display material. Preserve the original layout even when the sheet is full.
export function withExcerpt(book: Folio, page: Page, id: string): Folio {
  const next = { ...book, pages: [...book.pages, page] }
  if (book.surface && book.pages.length > 0) {
    const p = place(book.surface.items, id, { kind: 'page', ref: page.id }, sizeOfPage(page))
    if (p) next.surface = { ...book.surface, items: [...book.surface.items, p] }
  }
  return next
}

export function destinations(book: Folio) {
  const ids = new Set<string>()
  for (const p of book.pages) for (const layer of p.layers) {
    if (layer.link?.kind === 'card') ids.add(layer.link.id)
  }
  for (const item of book.surface?.items ?? []) if (item.target.kind === 'card') ids.add(item.target.ref)
  return ids
}

export function remapCards(book: Folio, ids: ReadonlyMap<string, string>): Folio {
  if (!ids.size) return book
  const pages = book.pages.map(page => ({ ...page, layers: page.layers.map(l => l.link?.kind === 'card' && ids.has(l.link.id)
    ? { ...l, link: { ...l.link, id: ids.get(l.link.id)! } } : l) }))
  if (!book.surface) return { ...book, pages }
  const items = book.surface.items.map(p => p.target.kind === 'card' && ids.has(p.target.ref)
    ? { ...p, target: { ...p.target, ref: ids.get(p.target.ref)! } } : p)
  return { ...book, pages, surface: { ...book.surface, items } }
}
