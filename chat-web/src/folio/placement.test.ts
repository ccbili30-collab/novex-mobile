import { describe, expect, it } from 'vitest'
import { initialFolio, makePage, type Folio } from './model'
import { ArtShelf, newCard, validFolio } from './shelf'
import { quoteFolio } from './reading'
import { movePiece, place, viewOf, destinations, validSurface, type Placed, type Surface } from './placement'

const card = (id = 'a') => ({ ...newCard({ name: id, kind: 'character', summary: '', content: 'private' }, 'notes')!, id })
const one: Placed = { id: 'link', target: { kind: 'card', ref: 'b' }, x: 0, y: 0, w: 2, h: 2 }
const two: Placed = { id: 'label', target: { kind: 'note', text: 'handwritten', tone: 'linen' }, x: 2, y: 0, w: 2, h: 2 }
const face: Surface = { items: [one, two], cover: 'full', tone: 'lake' }
const book: Folio = { ...initialFolio(card()), surface: face }

describe('the surface belongs to its owner, links retain their targets', () => {
  it('a legacy album opens without mutation, explicit emptiness stays empty', () => {
    const p = makePage('plain', 'a second page')
    const legacy = { ...initialFolio(card()), pages: [...book.pages, p] }
    const asStored = JSON.stringify(legacy)
    expect(viewOf(legacy).items[0].target).toEqual({ kind: 'page', ref: p.id })
    expect(viewOf({ ...legacy, surface: { ...face, items: [] } }).items).toEqual([])
    expect(JSON.stringify(legacy)).toBe(asStored)
  })
  it('moves a single display, swaps only if it fits, and keeps the intended whitespace', () => {
    const swapped = movePiece(face.items, 'link', two)!
    expect(swapped[0]).toMatchObject({ id: 'link', x: 2, target: one.target })
    expect(swapped[1]).toMatchObject({ x: 0, id: 'label' })
    expect(movePiece(face.items, 'link', { ...one, w: 3 })).toBeUndefined()
    expect(movePiece(face.items, 'label', { ...two, x: 3 })).toBeUndefined()
    const moved = movePiece(face.items, 'label', { ...two, y: 5, h: 3 })!
    const appended = place(moved, 'third', two.target, { w: 2, h: 2 })
    expect(appended).toMatchObject({ x: 0, y: 5 })
    expect(two.y).toBe(0)
    expect(face.items[0].target).toBe(one.target)
  })
  it('only stores a reference to a second card, copy/import remaps the set without changing the original', () => {
    const shelf = new ArtShelf()
    const originals = [{ ...card(), folio: book }, card('b')]
    const regular = shelf.read(originals)
    expect(JSON.stringify(regular)).not.toContain('handwritten')
    const all = shelf.importInto(regular, originals)
    expect(destinations(shelf.get(all[2].id)!)).toEqual(new Set([all[3].id]))
    expect(destinations(book)).toEqual(new Set(['b']))
    expect(shelf.store(regular)[0].folio?.surface).toEqual(face)
    expect(JSON.stringify(shelf.get('a'))).not.toContain('private')
    shelf.remove('b')
    const reread = shelf.importInto([card()], [card('b')])
    expect(reread[1].id).not.toEqual('b')
    expect(shelf.get('a')!.surface!.items[0].target).toEqual(one.target)
  })
  it('rejects damaged or overlapping items rather than claiming to have imported them', () => {
    for (const part of [{ w: 0 }, { x: -1 }, { y: Infinity }, { x: .5 }, { id: 'label' }, { x: 2 }, { target: {kind: 'module'} }]) {
      expect(validSurface({ ...face, items: [{ ...one, ...part } as Placed, two] })).toBe(false)
    }
    expect(validFolio(book)).toBe(true)
    expect(validFolio({ ...book, surface: { ...face, tone: 'unknown' } as unknown as Surface })).toBe(false)
  })
  it('keeps a deliberate gap and adds the excerpt as a link to its actual new page', () => {
    const updated = quoteFolio(book, 'A passage', card(), 'chapter')
    expect(updated.surface!.items[2]).toMatchObject({ y: 2, target: { kind: 'page', ref: updated.pages[1].id } })
    expect(book.surface!.items.length).toBe(2)
    expect(validFolio(updated)).toBe(true)
  })
})
