import { bindings, destinations, remapCards, validSurface } from './placement'
import { fillMissingFields } from './cardFile'
import type { CardModule, ContextCard } from '../bridge/protocol'
import type { StorageWriteResult } from '../storage/localDb'
import { compact, motifs, inks, isStock, uid, type Folio, type Layer } from './model'

/**
 * [设计意图] 一张卡的所有排版跟随卡册备份，还原时身份仍由卡编号决定。
 * 只在读写卡册记录的边界合并排版，模型和会话快照永远只持有设定。
 * 沿用已有的原生库和浏览器事务，避免单独的素材库出现半次保存。
 * 未来抽出大图存储时，仍要保证整卡提交、备份和原件删除一致。
 */
export type StoredCard = ContextCard & { folio?: Folio; savedEditions?: import('./editions').SavedEdition[] }
type SaveResult = 'ok' | 'changed' | 'failed'
export interface ArtAccess {
  get: (id: string) => Folio | undefined
  save: (id: string, book: Folio, previous?: Folio, draftCard?: ContextCard) => Promise<SaveResult>
}
const inRange = (v: number, min: number, max: number) => Number.isFinite(v) && v >= min && v <= max
// [设计意图] 作品入口只查本机已有作品。只展示封面，不切故事、不挂卡、不执行互动程序。
// 仅识别启动时的单个卡片编号。安全恢复、失效链接与常规启动保持原来的对话入口。
export function coverDestination(hash: string, cards: readonly Pick<ContextCard, 'id' | 'kind'>[]) {
  if (!hash.startsWith('#card=') || hash.includes('&')) return
  const id = new URLSearchParams(hash.slice(1)).get('card')
  if (!id || reserved.includes(id)) return
  const match = cards.find(c => c.id === id)
  if (match) return { id, kind: match.kind }
}

// Avoid hidden internal ids, previous releases' reserved sample ids and inherited object keys.
const reserved = ['__session_memory_tree__', 'card-world-mist', 'card-world-changning', 'card-char-shen', 'card-char-zhixia', 'card-char-luli']
const str = (v: unknown): v is string => typeof v === 'string'
function checkLayer(l: Layer, book: Folio) {
  if (!l || !str(l.id) || !inRange(l.x, 0, 1) || !inRange(l.y, 0, 1) || !inRange(l.angle, -360, 360) ||
      !inRange(l.w, .001, 4.01) || !inRange(l.h, .001, 4.01) || !inRange(l.opacity, 0, 1)) return false
  if (l.link && (!['page', 'module', 'card', 'story'].includes(l.link.kind) || !str(l.link.id))) return false
  if (l.kind === 'image') return str(l.src) && (isStock(l.src) || l.src === 'cover' || Object.hasOwn(book.assets, l.src)) &&
    ['contain', 'cover'].includes(l.fit)
  if (!inks.includes(l.ink)) return false
  if (l.kind === 'mark') return motifs.includes(l.shape)
  return l.kind === 'text' && (l.autoInk === undefined || typeof l.autoInk === 'boolean') && str(l.text) && l.text.length <= 2000 && ['left', 'center', 'right'].includes(l.align) &&
    (l.bind === undefined || l.bind === 'name' || l.bind === 'summary') && inRange(l.size, .01, .46) &&
    ['serif', 'sans', 'kai', 'mono'].includes(l.font)
}

export function validFolio(book: Folio) {
  return book && book.version === 1 && Array.isArray(book.pages) && book.pages.length > 0 &&
    (book.surface === undefined || validSurface(book.surface)) &&
    book.assets && typeof book.assets === 'object' && !Array.isArray(book.assets) &&
    Object.values(book.assets).every(src => str(src) && /^data:image\/(?:webp|png|jpeg);base64,[a-zA-Z0-9+/=]+$/.test(src)) &&
    book.pages.every(p => p && str(p.id) && str(p.title) && inRange(p.ratio, .25, 4) && inks.includes(p.paper) &&
      (p.binding === undefined || (!!p.binding && bindings.includes(p.binding.style) && Number.isSafeInteger(p.binding.seed))) &&
      Array.isArray(p.layers) && p.layers.every(l => checkLayer(l, book)) &&
      new Set(p.layers.map(l => l.id)).size === p.layers.length) &&
    new Set(book.pages.map(p => p.id)).size === book.pages.length
}

export class ArtShelf {
  private books = new Map<string, Folio>()
  private unreadable = new Set<string>()

  read(cards: StoredCard[]): ContextCard[] {
    this.books.clear()
    this.unreadable.clear()
    return cards.map(({ folio, savedEditions: _private, ...card }) => {
      if (folio !== undefined) {
        this.books.set(card.id, folio)
        if (!validFolio(folio)) this.unreadable.add(card.id)
      }
      return fillMissingFields(card)
    })
  }
  store(cards: ContextCard[]): StoredCard[] {
    return cards.map(card => this.books.has(card.id) ? { ...card, folio: this.books.get(card.id) } : card)
  }
  /** Import copies with fresh identities on collision. Keep links inside a copied set connected. */
  prepareImport(existing: ContextCard[], incoming: StoredCard[], mountedIds: string[] = []): StoredCard[] {
    const ids = new Map<string, string>()
    const taken = new Set([...reserved, ...mountedIds, ...existing.map(c => c.id)])
    for (const c of existing) {
      const book = this.get(c.id)
      if (book) for (const id of destinations(book)) taken.add(id)
    }
    const normalized = incoming.map(card => {
      if (card.id && ids.has(card.id)) throw new Error('Duplicate card id')
      if (card.savedEditions !== undefined) throw new Error('Private editions belong to full backups only')
      if (card.folio !== undefined && !validFolio(card.folio)) throw new Error('Invalid folio')
      const id = card.id && !taken.has(card.id) && !Object.hasOwn(Object.prototype, card.id) ? card.id : 'card-' + uid()
      taken.add(id)
      if (card.id) ids.set(card.id, id)
      return { ...card, id }
    })
    return normalized.map(card => card.folio ? { ...card, folio: remapCards(card.folio, ids) } : card)
  }
  attach(incoming: StoredCard[]) {
    return incoming.map(({ folio, savedEditions: _private, ...card }) => {
      if (folio) this.books.set(card.id, folio)
      return card
    })
  }
  importInto(existing: ContextCard[], incoming: StoredCard[], mountedIds: string[] = []) {
    return [...existing, ...this.attach(this.prepareImport(existing, incoming, mountedIds))]
  }
  replaceBook(id: string, book?: Folio) {
    if (book) this.books.set(id, book)
    else this.books.delete(id)
  }
  copy(from: string, to: string) {
    const current = this.books.get(from)
    if (!current) return
    // Immutable pages, copy-on-write. Later saves replace only one card's entry.
    this.books.set(to, current)
    if (this.unreadable.has(from)) this.unreadable.add(to)
  }
  remove(id: string) {
    this.books.delete(id)
    this.unreadable.delete(id)
  }
  get = (id: string) => this.unreadable.has(id) ? undefined : this.books.get(id)

  // The proposed book lives only in the storage request. No rollback or unconfirmed gallery item.
  async save(cards: () => ContextCard[], write: (next: StoredCard[]) => Promise<StorageWriteResult>,
    publish: (draft?: ContextCard) => void, id: string, draft: Folio, previous?: Folio, draftCard?: ContextCard): Promise<SaveResult> {
    if ((draftCard && draftCard.id !== id) || cards().some(card => card.id === id) === !!draftCard ||
      this.unreadable.has(id) || this.books.get(id) !== previous) return 'changed'
    const book = compact(draft)
    if (!validFolio(book)) return 'failed'
    const updated = this.store(cards()).map(c => c.id === id ? { ...c, folio: book } : c)
    if (draftCard) updated.unshift({ ...draftCard, folio: book })
    try {
      if (!(await write(updated)).ok) return 'failed'
    } catch { return 'failed' }
    this.books.set(id, book)
    publish(draftCard)
    return 'ok'
  }
}

export type CardDraft = Pick<ContextCard, 'kind' | 'name' | 'summary' | 'content' | 'coverUrl' | 'tags' | 'modules' | 'defaults'>
export function newCard(draft: CardDraft, defaultModule: string): ContextCard | null {
  const name = draft.name.trim()
  if (!name) return null
  const modules = draft.modules?.map((m): CardModule => ({
    ...m, id: m.id, title: m.title.trim() || defaultModule, body: m.body.trim(),
  }))
  const content = draft.content.trim() || modules?.filter(m => m.body).map(m => '【' + m.title + '】\n' + m.body).join('\n\n') || ''
  return {
    id: 'card-' + uid(), kind: draft.kind, name,
    summary: draft.summary.trim(),
    content, coverUrl: draft.coverUrl, accentTone: draft.kind === 'world' ? 'mint' : 'mist',
    tags: draft.tags?.length ? draft.tags : undefined, defaults: draft.defaults,
    modules: modules?.length ? modules : [{ id: 'mod-' + uid(), title: defaultModule, body: content }],
    updatedAtMs: Date.now(),
  }
}
