import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '../bridge/protocol'
import { routeCardModules } from '../runtime/memoryRouter'
import { parseImportedCardsJson } from '../utils/chatImporter'
import { bounded, compact, duplicatePage, initialFolio, layerText, lettering, makePage, picture, swap, updateLayer, type Folio } from './model'
import { readingStart, bodyOf, quoteFolio, readable } from './reading'
import { ArtShelf, coverDestination, newCard, validFolio } from './shelf'

const make = () => newCard({
  name: ' 棠 ', kind: 'character', summary: '', content: '',
  modules: [{ id: 'secret', title: '遗物', body: '月下的碧玉', triggers: ['木鱼'], routing: 'triggered' }],
}, '卷一')!
const design = (): Folio => ({
  version: 1, assets: {}, pages: [makePage('print', '题签', 'falcon'), makePage('plain', '旧城', 'pass', 1.5)],
})
const text = '给小隼的信'
const data = 'data:image/webp;base64,UklGRg=='

describe('cards, artwork and story transcripts', () => {
  it('opens just the requested local cover by id, never a lookalike or the internal memory tree', () => {
    const a = { ...make(), id: '信&笺' }
    const cards = [make(), a, { ...make(), id: '__session_memory_tree__' }]
    expect(coverDestination('#card=' + encodeURIComponent(a.id), cards)).toEqual({ id: a.id, kind: a.kind })
    for (const h of ['', '#card=', '#card=棠', '#card=__session_memory_tree__', '#safe=1', '#card=信%26笺&safe=1']) {
      expect(coverDestination(h, cards)).toBeUndefined()
    }
  })
  it('a name alone makes a usable card without invented notes or a placeholder opening', () => {
    const card = newCard({ name: ' 棠 ', kind: 'character', summary: '', content: '' }, '档案')!
    expect(card).toMatchObject({ name: '棠', content: '', summary: '' })
    expect(initialFolio(card).pages[0].layers.map(l => layerText(l, card)).join('')).toEqual('棠')
    expect(newCard({ ...card, name: '  ' }, '档案')).toBeNull()
  })
  it('does not infer a public line from hidden modules, even on legacy cards', () => {
    const card = make()
    expect(card.content).toContain('月下的碧玉')
    expect(card.summary).toBe('')
    expect(JSON.stringify(initialFolio(card))).not.toContain('月下的碧玉')
    const shelf = new ArtShelf()
    const cards = shelf.read([{ ...card, folio: quoteFolio(design(), text, card, '名句') }])
    expect(cards[0]).not.toHaveProperty('folio')
    expect(JSON.stringify(routeCardModules(cards, '一起去吗'))).not.toMatch(/给小隼|月下的碧玉/)
    expect(routeCardModules(cards, '木鱼响了').triggeredTailBlock).toContain('月下的碧玉')
    expect(JSON.stringify(shelf.store(cards))).toContain(text)
  })
  it('keeps the original cover when writing new pages or a copied page', () => {
    const book = design()
    const a = quoteFolio(book, text, make(), '摘录')
    const b = quoteFolio(a, '另一封信', make(), '摘录')
    expect([book.pages.length, a.pages.length, b.pages.length]).toEqual([2, 3, 4])
    expect(b.pages[0]).toBe(book.pages[0])
    const p = book.pages[1]
    p.layers[0].link = { kind: 'page', id: p.id }
    const copy = duplicatePage(p)
    expect(copy.id).not.toBe(p.id)
    expect(copy.layers[0].link?.id).toBe(copy.id)
    expect(copy.layers[0].id).not.toBe(p.layers[0].id)
    expect(p.layers[0].link?.id).toBe(p.id)
    expect(swap(book.pages, 0, -1)).toBe(book.pages)
    expect(swap(book.pages, 1, -1)[0]).toBe(p)
  })
  it('enforces transform limits and edits just one placement of an image', () => {
    const p = makePage('plain', '画')
    const a = picture('a')
    const b = picture('a')
    p.layers = [a, b]
    const next = updateLayer(p, a.id, bounded(a, 40, -3, 1.25, 455))
    expect(next.layers[0]).toMatchObject({ x: 0, y: 1, angle: 95, w: 4 })
    expect(next.layers[1]).toBe(b)
    expect(p.layers[0].x).toBe(.5)
    const slim = compact({ version: 1, pages: [p], assets: { a: data, unused: data } })
    expect(Object.keys(slim.assets)).toEqual(['a'])
    expect(validFolio(slim)).toBe(true)
  })
  it('validates imported pages together and does not silently discard unknown data', () => {
    const book = design()
    const card = make()
    const invalid = { ...book, pages: [book.pages[0], book.pages[0]] }
    const shelf = new ArtShelf()
    expect(() => shelf.importInto([], [{ ...card, folio: book }, { ...make(), folio: invalid }])).toThrow()
    expect(shelf.get(card.id)).toBeUndefined()
    const raw = [{ ...card, folio: invalid }]
    const read = shelf.read(raw)
    expect(shelf.get(card.id)).toBeUndefined()
    expect(shelf.store(read)).toEqual(raw)
    expect(validFolio({ ...book, assets: { a: 'https://example.org/a.png' } })).toBe(false)
    expect(validFolio({ ...book, pages: [{ ...book.pages[0], layers: [picture('missing')] }] })).toBe(false)
    expect(validFolio({ ...book, pages: [{ ...book.pages[0], ratio: Number.NaN }] })).toBe(false)
  })
  it('retains intra-set links across JSON import when an existing id collides', () => {
    const a = make(), b = make(), book = design()
    const shelf = new ArtShelf()
    book.pages[0].layers.push({ ...lettering(text), link: { kind: 'card', id: b.id } })
    const imported = parseImportedCardsJson(JSON.stringify({ cards: [{ ...a, folio: book }, b] }))
    const result = shelf.importInto([a, b], imported)
    expect(new Set(result.map(c => c.id)).size).toBe(4)
    expect(shelf.get(result[2].id)?.pages[0].layers.at(-1)?.link?.id).toEqual(result[3].id)
    expect(shelf.get(a.id)).toBeUndefined()
    expect(result[2].modules?.[0].routing).toBe('triggered')
  })
  it('reopens the right passage by id and falls back to the active ending on a different branch', () => {
    const messages = Array.from({ length: 40 }, (_, i) => ({ id: 'chapter-' + i }))
    expect(readingStart(messages, 'chapter-7', 16)).toEqual({ first: 7, current: 7, seek: 7 })
    expect(readingStart(messages.slice(1), 'chapter-7', 16).current).toBe(6)
    expect(readingStart(messages.slice(8), 'chapter-7', 16)).toEqual({ first: 16, current: 31, seek: 31 })
    expect(readingStart([], 'missing', 16)).toEqual({ first: 0, current: -1, seek: undefined })
  })
  it('reads story text without changing the archived document or displaying tool bookkeeping', () => {
    const m: ChatMessage = { id: 'card-intro-6', parentId: null, role: 'assistant', content: '旧开场', phase: 'done', createdAtMs: 2 }
    expect(readable(m)).toBe(false)
    expect(bodyOf(m)).toBe('旧开场')
    expect(readable({ ...m, edited: true })).toBe(true)
    expect(readable({ ...m, id: 'a', sessionMode: 'work' })).toBe(false)
    expect(readable({ ...m, id: 'a', isCompactionAnchor: true })).toBe(false)
    expect(readable({ ...m, id: 'a', role: 'user' })).toBe(true)
    expect(m.content).toBe('旧开场')
  })
})

describe('import boundaries and the opening turn', () => {
  it('does not turn an imported world entry or a manual greeting into a summary', () => {
    const world = parseImportedCardsJson(JSON.stringify({
      name: '北关', entries: [{ keys: ['旧关'], content: '朱印的位置' }],
    }))[0]
    const person = parseImportedCardsJson(JSON.stringify({ name: '故人', first_mes: '他没有来过。' }))[0]
    expect(world.summary).toBe('')
    expect(person.summary).toBe('')
    expect(routeCardModules([world, person], '你好').staticBlocks.join('')).not.toMatch(/朱印|没有来过/)
    expect(routeCardModules([world], '旧关').triggeredTailBlock).toContain('朱印')
  })
  it('keeps explicit summaries and omits old hidden excerpt prefixes only for the request', () => {
    const card = make()
    const body = '旧王的名字\n只有风记得'
    const priv = { ...card, content: body, modules: [{ ...card.modules![0], body }] }
    for (const summary of [body, '旧王的名字', '旧王的名字 只有风记得', '【遗物】\n' + body]) {
      const saved = { ...priv, summary }
      expect(routeCardModules([saved], '你好').staticBlocks.join('')).not.toContain('旧王')
      expect(saved.summary).toBe(summary)
    }
    expect(routeCardModules([{ ...priv, summary: '总是准时的信使' }], '你好').staticBlocks.join('')).toContain('总是准时')
  })
  it('normalizes incomplete modules and rejects ambiguous and unreadable imports atomically', () => {
    const a = { name: '北关', kind: 'world', modules: [{ title: '待补', id: 'm' }, { body: '风' }] }
    const parsed = parseImportedCardsJson(JSON.stringify({ cards: [a] }))
    expect(parseImportedCardsJson(JSON.stringify(a))[0].modules).toEqual(parsed[0].modules)
    expect(parseImportedCardsJson(JSON.stringify({ name: '工程', description: '安装文件', version: '3.4' }))).toEqual([])
    expect(parseImportedCardsJson(JSON.stringify({ spec: 'chara_card_v2', data: { name: '连翘' } }), 'world')[0].kind).toBe('character')
    expect(parsed[0].modules?.[0]).toEqual({ id: 'm', title: '待补', body: '' })
    expect(parsed[0].modules?.[1].title).toBe('')
    expect(() => routeCardModules(parsed, '你好')).not.toThrow()
    for (const bad of [null, {}, { body: ['x'] }, { title: 'a', triggers: [1] }, { body: 'x', routing: 'off' }]) {
      expect(() => parseImportedCardsJson(JSON.stringify([a, { ...a, modules: [bad] }]))).toThrow()
    }
    expect(() => parseImportedCardsJson(JSON.stringify([a, { kind: 'unknown' }]))).toThrow()
  })
})
