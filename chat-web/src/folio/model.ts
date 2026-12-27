import { storySummary } from '../runtime/cardVisibility'
import { grainKey } from './landscape'
import type { Binding, Surface } from './placement'
import type { ContextCard } from '../bridge/protocol'

/**
 * [设计意图] 原件和排版独立。所有页面在同一个比例坐标系上编辑、显示和输出。
 * 图片只在素材表存一次。封面、名字可显式引用卡片，改题字不改设定。
 * 仅使用静态图和声明式跳转，避免为看一张画就启动作品脚本。
 * 只有在能保持相同知情边界和离线重开时才扩展交互类型。
 */
export const inks = ['paper', 'ink', 'frost', 'pine', 'mist', 'cinnabar', 'gold', 'night', 'rose', 'indigo'] as const
export type Ink = typeof inks[number]
export type Typeface = 'serif' | 'sans' | 'kai' | 'mono'
export type Alignment = 'left' | 'center' | 'right'
export type Link = { kind: 'page' | 'card' | 'module' | 'story'; id: string }
export const motifs = ['branch', 'seal', 'star', 'rule', 'halo', 'block'] as const
export type Motif = typeof motifs[number]
export type Layer = {
  id: string
  x: number
  y: number
  w: number
  h: number
  angle: number
  opacity: number
  hidden?: boolean
  locked?: boolean
  link?: Link
} & (
  | { kind: 'text'; text: string; bind?: 'name' | 'summary'; font: Typeface; size: number; ink: Ink; autoInk?: boolean; align: Alignment; bold?: boolean; vertical?: boolean }
  | { kind: 'image'; src: string; fit: 'contain' | 'cover'; shade?: boolean; frame?: boolean }
  | { kind: 'mark'; shape: Motif; ink: Ink }
)
export interface Page {
  id: string
  title: string
  ratio: number
  paper: Ink
  layers: Layer[]
  binding?: { style: Binding; seed: number }
}
export interface Folio {
  version: 1
  pages: Page[]
  assets: Record<string, string>
  surface?: Surface
}
export type Style = 'print' | 'mount' | 'poem' | 'plain'
export type Stock = 'falcon' | 'pass'
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
export const uid = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2)
export const stockUrl = (key: Stock, small = false) => './folio/' + key + (small ? '-small' : '') + '.webp'
export const isStock = (key: string): key is Stock => key === 'falcon' || key === 'pass'
export const sourceOf = (key: string, card: ContextCard, book: Folio, small = false) =>
  key === 'cover' ? card.coverUrl : isStock(key) ? stockUrl(key, small) : book.assets[key]

export const layerText = (layer: Layer, card: ContextCard) => layer.kind === 'text' ? (layer.bind === 'summary' ? storySummary(card) : layer.bind ? card[layer.bind] : layer.text) : ''

function frame(x: number, y: number, w: number, h: number) {
  return { id: uid(), x, y, w, h, angle: 0, opacity: 1 }
}
export function lettering(text: string, ink: Ink = 'ink', size = .05): Layer {
  return { ...frame(.5, .5, .82, .14), kind: 'text', text, font: 'serif', ink, size, align: 'center' }
}
export function picture(src: string, w = .8, h = .7): Extract<Layer, {kind: 'image'}> {
  return { ...frame(.5, .5, w, h), kind: 'image', src, fit: 'contain' }
}
export function motif(shape: Motif, ink: Ink = 'gold'): Layer {
  return { ...frame(.5, .5, shape === 'rule' ? .5 : .23, shape === 'rule' ? .06 : .18), kind: 'mark', shape, ink }
}
export function makePage(style: Style, title: string, src?: string, ratio = .75): Page {
  const page: Page = { id: uid(), title, ratio, paper: 'paper', layers: [] }
  const name: Layer = { ...frame(.5, .77, .84, .19), kind: 'text', text: '', bind: 'name', font: 'serif', ink: 'ink', size: .11, align: 'center' }
  const rule: Layer = { ...frame(.5, .89, .35, .04), kind: 'mark', shape: 'rule', ink: 'cinnabar' }
  switch (style) {
    case 'print':
      page.paper = 'night'
      if (src) page.layers.push({ ...frame(.5, .5, 1, 1), kind: 'image', src, fit: 'cover', shade: true })
      page.layers.push({ ...name, y: .83, align: 'left', ink: 'paper', h: .2, size: .12 },
        { ...rule, x: .19, y: .69, w: .22, ink: 'gold' })
      break
    case 'mount':
      if (src) page.layers.push({ ...frame(.5, .37, .89, .65), kind: 'image', src, fit: 'contain' })
      page.layers.push({ ...name, y: .8, size: .086, h: .16 }, { ...rule, y: .917 })
      break
    case 'poem': {
      const wide = ratio >= 1.15
      const stampWidth = wide ? .044 : .066
      page.layers.push({ ...motif('branch', 'pine'), x: wide ? .185 : .3, y: wide ? .56 : .63, w: wide ? .34 : .52, h: .57, opacity: .8 },
        { ...name, x: wide ? .663 : .73, y: wide ? .45 : .4, w: wide ? .55 : .21, h: wide ? .48 : .6,
          vertical: !wide, font: 'kai', size: wide ? .092 : .116 },
        { ...motif('seal', 'cinnabar'), x: wide ? .663 : .73, y: wide ? .787 : .79, w: stampWidth, h: stampWidth * ratio, angle: -3 })
      break
    }
    case 'plain':
      if (src) page.layers.push(picture(src, 1, 1))
  }
  return page
}

export const darkPaper = (paper: Ink) => ['night', 'ink', 'pine', 'indigo', 'cinnabar'].includes(paper)

function titleInk(paper: Ink, style?: Binding): Ink {
  if (style === 'mist') return 'indigo'
  if (style === 'tide') return 'pine'
  return darkPaper(paper) ? 'frost' : 'ink'
}

// 只有随默认纸面创建且还没有手选颜色的题字随纸变色。锁定和旧稿保持原样。
export function applyPaper(page: Page, paper: Ink, binding?: Page['binding']): Page {
  const ink = titleInk(paper, binding?.style)
  return { ...page, paper, binding, layers: page.layers.map(l =>
    l.kind === 'text' && l.autoInk && !l.locked ? { ...l, ink } : l) }
}

export function titlePage(style: Binding, seed: number, ratio: number): Page {
  const page = makePage('plain', '', undefined, ratio)
  page.binding = { style, seed }
  page.paper = style === 'night' ? 'night' : 'paper'
  const ink = titleInk(page.paper, style)
  page.layers = [{ ...frame(.392, .239, .617, .201), kind: 'text', text: '', bind: 'name', font: 'serif',
    size: ratio > 1 ? .086 : .113, ink, autoInk: true, align: 'left' }]
  return page
}
export const defaultRatio = (kind: ContextCard['kind']) => kind === 'world' ? 1.5 : .75

export function initialFolio(card: ContextCard): Folio {
  // Never infer public text from module bodies. A hidden detail can be in the first line.
  const ratio = defaultRatio(card.kind)
  const page = card.coverUrl ? makePage('plain', '', 'cover', ratio)
    : titlePage(card.kind === 'world' ? 'tide' : 'mist', grainKey(card.id), ratio)
  return { version: 1, assets: {}, pages: [page] }
}

// 分享图和章节配图沿用同一画页。搭配章节的草稿取消时，整页和临时图片一起丢弃。
export function imagePage(book: Folio, src: string, ratio: number, data?: string) {
  const id = data ? uid() : src
  const page = makePage('plain', '', id, clamp(ratio, .25, 4))
  const assets = data ? { ...book.assets, [id]: data } : book.assets
  return { page, book: { ...book, assets, pages: [...book.pages, page] } }
}

/**
 * [设计意图] 选主图和叠加图片是两个动作，前者保持整张卡的尺寸和链接。
 * 只替换底部未锁定、没有变形的整幅图。其余排版保留在上方，不挪动手排的标题。
 * 初始山水题字移到图下沿，并配暗底。作者改过位置、颜色或已锁定的题字不动。
 * 主图和题字只产生一次撤销记录，原图在确认保存前仍可复原。
 */
export function mainIllustration(page: Page, src: string) {
  const [first] = page.layers
  const existing = first?.kind === 'image' && !first.locked && !first.hidden && !first.angle &&
    first.w === 1 && first.h === 1 && first.x === .5 && first.y === .5
  let title = false
  const foreground: Layer[] = page.layers.slice(existing ? 1 : 0).map(layer => {
    if (layer.kind !== 'text' || !layer.autoInk || layer.bind !== 'name' || layer.locked || layer.hidden ||
        layer.angle || layer.x !== .392 || layer.y !== .239 || layer.w !== .617 || layer.h !== .201) return layer
    title = true
    return { ...layer, y: .82, ink: 'frost', autoInk: false }
  })
  const background = existing ? first : picture(src, 1, 1)
  const image: Layer = { ...background, src, fit: 'cover', shade: title || background.shade }
  return { ...page, layers: [image, ...foreground] }
}

export function updateLayer(page: Page, id: string, patch: Partial<Layer>): Page {
  return { ...page, layers: page.layers.map(item => item.id === id ? { ...item, ...patch } as Layer : item) }
}
export function swap<T>(list: T[], index: number, delta: number) {
  const to = index + delta
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return list
  const next = list.slice()
  ;[next[to], next[index]] = [next[index], next[to]]
  return next
}
export function duplicatePage(page: Page): Page {
  const id = uid()
  return { ...page, id, layers: page.layers.map(l => ({
    ...l, id: uid(), link: l.link?.kind === 'page' && l.link.id === page.id ? { ...l.link, id } : l.link,
  })) }
}
export function compact(book: Folio): Folio {
  const used = new Set(book.pages.flatMap(p => p.layers.flatMap(l => l.kind === 'image' ? [l.src] : [])))
  return { ...book, assets: Object.fromEntries(Object.entries(book.assets).filter(([id]) => used.has(id))) }
}
export function bounded(layer: Layer, scale: number, x: number, y: number, degrees: number): Layer {
  const factor = clamp(scale, Math.max(.018 / layer.w, .014 / layer.h), Math.min(4 / layer.w, 4 / layer.h))
  const item = { ...layer, x: clamp(x, 0, 1), y: clamp(y, 0, 1), w: layer.w * factor, h: layer.h * factor,
    angle: ((degrees % 360) + 540) % 360 - 180 }
  if (item.kind === 'text') item.size = clamp(item.size * factor, .012, .45)
  return item
}
export function cardLayerName(layer: Layer, card: ContextCard, labels: Record<'image' | 'text' | 'mark', string>) {
  return layerText(layer, card).slice(0, 24) || labels[layer.kind]
}
