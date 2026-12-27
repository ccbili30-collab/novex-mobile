import type { ContextCard } from '../bridge/protocol'
import type { PersistedSessionRecord as Story } from '../storage/localDb'
import { cloneCardSnapshot } from '../runtime/memoryRouter'
import type { Folio } from './model'
import type { StoredCard } from './shelf'

/**
 * [设计意图] 故事里的卡使用开局或上一次同步时的版本。是否改变模型的固定开头不决定版本。
 * 文字直接使用故事原有的副本。画面相同时共用卡册里的画，第一次改画才为旧故事留下原稿。
 * 存盘把仍用同一版的故事编号归在一起，单卡分享和发给模型的内容不含这些旧画。
 * 旧存档没有副本时只能沿用现有原件。后续修改必须保护这份原稿，不能反推或重写旧经历。
 */
export type SavedEdition = { storyIds: string[]; book: Folio | null }
export type StoryArt = Record<string, Folio | null>

export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>
  return Object.keys(left).every(key => same(left[key], right[key])) &&
    Object.keys(right).every(key => right[key] === undefined || Object.hasOwn(left, key))
}

export function changedInStory(story: Story, live: ContextCard | undefined, get: (id: string) => Folio | undefined) {
  if (!live) return false
  const id = live.id
  const old = story.mountedCardSnapshots?.[id]
  if (story.retainedArt && Object.hasOwn(story.retainedArt, id) && !same(story.retainedArt[id], get(id) ?? null)) return true
  if (!old || old === live) return false
  const { updatedAtMs: _oldTime, ...before } = old
  const { updatedAtMs: _newTime, ...after } = live
  return !same(before, after)
}

export function storyBook(story: Pick<Story, 'retainedArt'>, id: string, get: (id: string) => Folio | undefined) {
  if (story.retainedArt && Object.hasOwn(story.retainedArt, id)) return story.retainedArt[id] ?? undefined
  return get(id)
}

export function dropEdition(s: Story, id: string) {
  if (s.retainedArt && Object.hasOwn(s.retainedArt, id)) {
    const { [id]: _old, ...others } = s.retainedArt
    s.retainedArt = Object.keys(others).length ? others : undefined
  }
}

export function preserveArt(story: Story, id: string, previous?: Folio): Story {
  if (!story.mountedCardIds?.includes(id) || (story.retainedArt && Object.hasOwn(story.retainedArt, id))) return story
  return { ...story, retainedArt: { ...story.retainedArt, [id]: previous ?? null } }
}

export function rememberArt(stories: Story[], id: string, previous?: Folio) {
  for (const story of stories) {
    const next = preserveArt(story, id, previous)
    if (next !== story) story.retainedArt = next.retainedArt
  }
}

export function unpackEditions(cards: StoredCard[], stories: Story[]) {
  const byStory = new Map(stories.map(s => [s.id, s]))
  for (const card of cards) {
    for (const entry of card.savedEditions ?? []) {
      for (const id of entry.storyIds) {
        const s = byStory.get(id)
        if (s?.mountedCardIds?.includes(card.id)) s.retainedArt = { ...s.retainedArt, [card.id]: entry.book }
      }
    }
  }
  const library = new Map(cards.map(({ folio: _art, savedEditions: _previous, ...c }) => [c.id, c]))
  for (const s of stories) for (const id of s.mountedCardIds ?? []) {
    const card = library.get(id)
    if (card && !s.mountedCardSnapshots?.[id]) {
      s.mountedCardSnapshots = { ...s.mountedCardSnapshots, [id]: cloneCardSnapshot(card) }
    }
  }
}

// Keep the editor's working objects immutable. Deleting or syncing the last reference drops the archive.
export function packEditions(cards: StoredCard[], stories: Story[]) {
  const archives = new Map<string, Map<Folio | null, string[]>>()
  const ids = new Set(cards.map(c => c.id))
  const sessions = stories.map(s => {
    if (!s.retainedArt) return s
    const { retainedArt, ...story } = s
    const orphan: StoryArt = {}
    for (const [id, book] of Object.entries(retainedArt)) {
      if (!s.mountedCardIds?.includes(id)) continue
      if (!ids.has(id)) { orphan[id] = book; continue }
      const editions = archives.get(id) ?? new Map<Folio | null, string[]>()
      const group = editions.get(book) ?? []
      group.push(s.id)
      editions.set(book, group)
      archives.set(id, editions)
    }
    return Object.keys(orphan).length ? { ...story, retainedArt: orphan } : story
  })
  return { sessions, cards: cards.map(card => {
    const editions = archives.get(card.id)
    return !editions ? card : { ...card, savedEditions: Array.from(editions, ([book, storyIds]) => ({ book, storyIds })) }
  }) }
}
