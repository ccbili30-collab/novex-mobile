import type { ContextCard } from '../bridge/protocol'
import type { ArtCopy } from '../i18n/folio'
import type { Folio } from './model'
import { renderPage, savePicture } from './paint'
import { resolvePiece } from './piece'
import { viewOf } from './placement'
import type { ArtAccess } from './shelf'

type Bounds = { x: number; y: number; w: number; h: number }
type Brush = CanvasRenderingContext2D
function paper(ctx: Brush, box: Bounds, fill: string, radius = 7) {
  ctx.beginPath()
  if (ctx.roundRect) ctx.roundRect(box.x, box.y, box.w, box.h, radius)
  else ctx.rect(box.x, box.y, box.w, box.h)
  ctx.fillStyle = fill
  ctx.fill()
  ctx.clip()
}
function draw(ctx: Brush, box: Bounds, image: HTMLCanvasElement, fit: 'contain' | 'cover') {
  const factor = (fit === 'contain' ? Math.min : Math.max)(box.w / image.width, box.h / image.height)
  const w = image.width * factor, h = image.height * factor
  ctx.drawImage(image, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h)
  image.width = image.height = 1
}

// 直接读取便笺的可见行。溢出区域的文字不应出现在导出的画面中。
function visibleLines(el: HTMLElement, box: Bounds) {
  const text = el.firstChild
  if (!text || text.nodeType !== Node.TEXT_NODE) return []
  const frame = el.getBoundingClientRect()
  const container = el.parentElement!.getBoundingClientRect()
  const r = new Range()
  const lines: { x: number; y: number; value: string }[] = []
  let i = 0
  for (const letter of Array.from(text.textContent ?? '')) {
    r.setStart(text, i)
    i += letter.length
    r.setEnd(text, i)
    const rect = r.getBoundingClientRect()
    if (rect.top >= frame.bottom) break
    if (letter === '\n' || !rect.width) continue
    const y = box.y + rect.top - container.top + rect.height / 2
    const current = lines.at(-1)
    if (current && Math.abs(current.y - y) < 2) current.value += letter
    else lines.push({ x: box.x + rect.left - container.left, y, value: letter })
  }
  return lines
}
function printLabel(ctx: Brush, text: string, x: number, y: number, width: number) {
  let value = ''
  for (const letter of text) {
    if (ctx.measureText(value + letter).width > width) {
      value = Array.from(value).slice(0, -1).join('') + '…'
      break
    }
    value += letter
  }
  ctx.fillText(value, x, y, width)
}

// [设计意图] 只把作品导出，保留用户选择的纸、图块大小和留白。按实际显示位置重新出图，
// 不截取屏幕、不复制按钮或折叠的设定、不执行互动卡，也不递归进入别的卡。
// 逐页释放大图。对超长画面先降分辨率，不能在手机承受范围内导出时给出明确提示。
export async function exportFace(root: HTMLElement, card: ContextCard, book: Folio, cards: ContextCard[], art: ArtAccess, t: ArtCopy) {
  const face = viewOf(book)
  const cover = book.pages[0]
  const viewport = root.querySelector<HTMLElement>('.nv-face-page')!
  const header = viewport.querySelector<HTMLElement>('.nv-jacket')!
  const grid = viewport.querySelector<HTMLElement>('.nv-grid')!
  const base = viewport.getBoundingClientRect()
  const width = base.width
  const rect = header.getBoundingClientRect()
  const first = { x: rect.left - base.left, y: rect.top - base.top, w: rect.width, h: rect.width / cover.ratio }
  const gridBox = grid.getBoundingClientRect()
  const offset = first.y + first.h + Math.max(14, first.y * .6)
  const height = offset + gridBox.height + 18
  const scale = Math.min(1440 / width, 8192 / height, Math.sqrt(9_000_000 / (width * height)))
  if (!Number.isFinite(scale) || scale * width < 320) throw new Error(t.tooHigh)
  const sheet = document.createElement('canvas')
  sheet.width = Math.round(width * scale)
  sheet.height = Math.round(height * scale)
  const ctx = sheet.getContext('2d')
  if (!ctx) throw new Error(t.exportError)
  const css = getComputedStyle(document.documentElement)
  const shade = css.getPropertyValue('--nv-ink-shade')
  const ink = css.getPropertyValue('--nv-ink-frost')
  const family = css.getPropertyValue('--nv-font-serif')
  const ground = getComputedStyle(root).backgroundColor
  const tiles = new Map(Array.from(grid.querySelectorAll<HTMLElement>('[data-piece]')).map(el => [el.dataset.piece, el]))
  const contents = face.items.map(item => {
    const piece = resolvePiece(item, card, book, cards, art, t)
    if (piece.kind === 'missing') throw new Error(t.exportMissing)
    const tile = tiles.get(item.id)!
    const content = tile.querySelector<HTMLElement>('.nv-piece-content')!
    const pos = tile.getBoundingClientRect()
    const box = { x: pos.left - base.left, y: pos.top - gridBox.top + offset, w: pos.width, h: pos.height }
    const style = getComputedStyle(content)
    const note = tile.querySelector<HTMLElement>('.nv-piece-text')
    const label = note && getComputedStyle(note)
    return { box, piece, fg: style.color, bg: style.backgroundColor, lines: note ? visibleLines(note, box) : [],
      font: label ? label.fontWeight + ' ' + label.fontSize + ' ' + label.fontFamily : '' }
  })
  ctx.scale(scale, scale)
  ctx.fillStyle = ground
  ctx.fillRect(0, 0, width, height)
  ctx.imageSmoothingQuality = 'high'
  ctx.textBaseline = 'middle'
  ctx.save()
  paper(ctx, first, ground, first.x ? 5 : 0)
  draw(ctx, first, await renderPage(card, book, cover, Math.min(2400, Math.ceil(scale * Math.max(first.w, first.h)))), 'cover')
  ctx.restore()
  for (const { box, piece, bg, fg, lines, font } of contents) {
    ctx.save()
    paper(ctx, box, bg)
    if (piece.page) {
      const max = Math.min(2000, Math.ceil(scale * Math.max(box.w, box.h) * 1.2))
      draw(ctx, box, await renderPage(piece.owner, piece.book, piece.page, max), piece.fit)
      if (piece.caption) {
        const baseline = box.y + box.h
        const fade = ctx.createLinearGradient(0, baseline - 68, 0, baseline)
        fade.addColorStop(0, 'transparent')
        fade.addColorStop(1, shade)
        ctx.fillStyle = fade
        ctx.fillRect(box.x, baseline - 68, box.w, 68)
        ctx.fillStyle = ink
        ctx.font = '600 16px ' + family
        printLabel(ctx, piece.caption, box.x + 12, baseline - 21, box.w - 24)
      }
    } else if (piece.kind === 'note') {
      ctx.fillStyle = fg
      ctx.font = font
      for (const line of lines) ctx.fillText(line.value, line.x, line.y, box.w - 26)
    } else {
      ctx.fillStyle = fg
      ctx.globalAlpha = .06
      ctx.fillRect(box.x, box.y, box.w, box.h)
      ctx.globalAlpha = 1
      ctx.font = '600 15px ' + family
      printLabel(ctx, piece.name, box.x + 14, box.y + box.h / 2, box.w - 28)
    }
    ctx.restore()
  }
  await savePicture(sheet, card.name + ' - ' + t.work)
}
