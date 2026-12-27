import { drawLandscape } from './landscape'
import { nativeSaveExportFile, isAndroidNativeHost } from '../bridge/nativeHost'
import type { ContextCard } from '../bridge/protocol'
import { isSafeImageUrl } from '../utils/attachments'
import { isStock, layerText, sourceOf, type Folio, type Layer, type Page, type Motif } from './model'

type Brush = CanvasRenderingContext2D
export type Images = Map<string, HTMLImageElement>
const designWidth = 1000

function drawPhoto(ctx: Brush, image: HTMLImageElement, l: Extract<Layer, { kind: 'image' }>, w: number, h: number) {
  const fit = l.fit === 'cover' ? Math.max : Math.min
  const factor = fit(w / image.naturalWidth, h / image.naturalHeight)
  const width = image.naturalWidth * factor
  const height = image.naturalHeight * factor
  ctx.beginPath()
  ctx.rect(-w / 2, -h / 2, w, h)
  ctx.clip()
  ctx.drawImage(image, -width / 2, -height / 2, width, height)
  if (l.shade) {
    const gradient = ctx.createLinearGradient(0, 0, 0, h * .5)
    const css = getComputedStyle(document.documentElement)
    gradient.addColorStop(0, css.getPropertyValue('--nv-ink-clear'))
    gradient.addColorStop(1, css.getPropertyValue('--nv-ink-shade'))
    ctx.fillStyle = gradient
    ctx.fillRect(-w / 2, 0, w, h / 2)
  }
  if (l.frame) {
    ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--nv-ink-paper')
    ctx.lineWidth = Math.max(3, Math.min(w, h) * .022)
    ctx.strokeRect(-w / 2, -h / 2, w, h)
  }
}

function drawMark(ctx: Brush, shape: Motif, w: number, h: number) {
  ctx.strokeStyle = ctx.fillStyle
  if (shape === 'block') return ctx.fillRect(-w / 2, -h / 2, w, h)
  if (shape === 'rule') {
    ctx.lineWidth = Math.max(1, w / 155)
    ctx.beginPath()
    for (const side of [-1, 1]) {
      ctx.moveTo(w * .5 * side, 0)
      ctx.lineTo(w * .08 * side, 0)
    }
    ctx.stroke()
    w = Math.min(w * .095, h)
    h = w
  }
  const scale = Math.min(w, h) / 100
  ctx.scale(scale, scale)
  if (shape === 'halo') {
    for (const r of [47, 43]) {
      ctx.beginPath()
      ctx.lineWidth = r === 47 ? .55 : 1.55
      ctx.arc(0, 0, r, 0, Math.PI * 2)
      ctx.stroke()
    }
  } else if (shape === 'seal') {
    ctx.lineJoin = 'round'
    ctx.lineWidth = 7
    ctx.stroke(new Path2D('M-46 -45L-9 -46L45 -45L46 45L-44 46Z'))
    ctx.lineWidth = 8
    ctx.stroke(new Path2D('M-30 -28H-10V-8H-28V10H-10V28H-32M7 -30V28H29V7H18M6 -15H30V-32'))
  } else if (shape === 'branch') {
    // An asymmetrical ink sprig for an unillustrated page, drawn at export resolution.
    ctx.fill(new Path2D('M-26 49 Q-3 1 26 -43 Q1 -3 -23 49Z'))
    const leaf = new Path2D('M0 0 C4 -15 11 -20 20 -27 Q17 -8 0 0')
    for (const [x, y, angle, scale] of [[-19, 35, -1.12, .94], [-16, 29, .53, 1.32], [-12, 22, -1.27, 1.29], [-6, 9, -.7, 1.24], [-1, 1, .52, 1.4], [2, -3, -1.05, 1.25], [8, -13, .2, 1.06], [13, -22, -.77, .85], [18, -29, .16, .82]]) {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(angle)
      ctx.scale(scale, scale)
      ctx.globalAlpha *= .45 + Math.abs(y) / 80
      ctx.fill(leaf)
      ctx.restore()
    }
  } else {
    ctx.fill(new Path2D('M0 -49 Q4 -5 43 0 Q4 5 0 49 Q-4 5 -43 0 Q-4 -5 0 -49'))
  }
}

function drawType(ctx: Brush, text: string, l: Extract<Layer, { kind: 'text' }>, w: number, h: number, family: string) {
  if (!text) return
  const rows = text.slice(0, 2000).split('\n')
  let size = l.size * designWidth
  ctx.textAlign = l.vertical ? 'center' : l.align
  ctx.textBaseline = 'middle'
  let lines: string[] = []
  const breadth = l.vertical ? h : w
  const depth = l.vertical ? w : h
  // Wrap verbatim; if the frame is small, shrink until the last line also fits.
  for (let attempt = 0; attempt < 18; attempt++) {
    ctx.font = (l.bold ? '700 ' : '400 ') + size + 'px ' + family
    lines = []
    for (const row of rows) {
      let line = ''
      let advance = 0
      for (const ch of row) {
        const step = l.vertical ? size * 1.14 : ctx.measureText(ch).width
        if (advance + step > breadth && line) {
          lines.push(line)
          line = ''
          advance = 0
        }
        advance += step
        line += ch
      }
      lines.push(line)
    }
    const total = ((lines.length - 1) * 1.38 + 1) * size
    if (total <= depth && (l.vertical ? size * 1.14 : size) <= breadth) break
    size *= Math.max(.2, Math.min(.92, Math.sqrt(depth / total), breadth / (size * 1.14)))
  }
  lines.forEach((row, index) => {
    const shift = (index - (lines.length - 1) / 2) * size * 1.38
    if (!l.vertical) {
      ctx.fillText(row, l.align === 'center' ? 0 : l.align === 'left' ? -w / 2 : w / 2, shift, w)
      return
    }
    const chars = Array.from(row)
    const start = l.align === 'center' ? 0 : (l.align === 'left' ? -1 : 1) * (h - chars.length * size * 1.14) / 2
    chars.forEach((ch, i) => ctx.fillText(ch, -shift, start + (i - (chars.length - 1) / 2) * size * 1.14))
  })
}

export function paint(canvas: HTMLCanvasElement, card: ContextCard, page: Page, photos: Images, maxSide: number) {
  const width = Math.round(maxSide * Math.min(page.ratio, 1))
  const height = Math.round(maxSide / Math.max(1, page.ratio))
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Missing canvas context')
  const sheetHeight = designWidth / page.ratio
  const css = getComputedStyle(document.documentElement)
  ctx.setTransform(width / designWidth, 0, 0, height / sheetHeight, 0, 0)
  ctx.fillStyle = css.getPropertyValue('--nv-ink-' + page.paper)
  ctx.fillRect(0, 0, designWidth, sheetHeight)
  ctx.imageSmoothingQuality = 'high'
  if (page.binding) drawLandscape(ctx, page.binding, designWidth, sheetHeight, css)
  for (const l of page.layers) {
    if (l.hidden) continue
    ctx.save()
    const w = designWidth * l.w
    const h = sheetHeight * l.h
    ctx.translate(l.x * designWidth, l.y * sheetHeight)
    ctx.rotate(l.angle * Math.PI / 180)
    ctx.globalAlpha = l.opacity
    if (l.kind === 'image') {
      const photo = photos.get(l.src)
      if (photo) drawPhoto(ctx, photo, l, w, h)
    } else {
      ctx.fillStyle = css.getPropertyValue('--nv-ink-' + l.ink)
      if (l.kind === 'mark') drawMark(ctx, l.shape, w, h)
      else drawType(ctx, layerText(l, card), l, w, h, css.getPropertyValue('--nv-font-' + l.font))
    }
    ctx.restore()
  }
}

export function imageKeys(page: Page) {
  return [...new Set(page.layers.flatMap(l => l.kind === 'image' && !l.hidden ? [l.src] : []))].sort()
}
export async function photosFor(keys: string[], card: ContextCard, book: Folio, small = false) {
  const photos: Images = new Map()
  await Promise.all(keys.map(async key => {
    const src = sourceOf(key, card, book, small)
    if (!src || (!isStock(key) && !isSafeImageUrl(src))) return
    const img = new Image()
    img.referrerPolicy = 'no-referrer'
    img.src = src
    try {
      await img.decode()
      photos.set(key, img)
    } catch { /* One missing image must not take down the other layers. */ }
  }))
  return photos
}
export async function renderPage(card: ContextCard, book: Folio, page: Page, resolution: number) {
  const el = document.createElement('canvas')
  const keys = imageKeys(page)
  const photos = await photosFor(keys, card, book)
  if (photos.size !== keys.length) throw new Error('Incomplete picture')
  paint(el, card, page, photos, resolution)
  return el
}

export async function exportPrint(card: ContextCard, book: Folio, page: Page) {
  const el = await renderPage(card, book, page, 2400)
  await savePicture(el, card.name + (page.title ? ' - ' + page.title : ''))
}

export async function savePicture(el: HTMLCanvasElement, title: string) {
  const filename = title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 85) + '.png'
  if (isAndroidNativeHost()) {
    const data = el.toDataURL('image/png')
    if (!data.startsWith('data:image/png;base64,') || !nativeSaveExportFile(filename, 'image/png', data)) throw new Error('Export unavailable')
    return
  }
  const blob = await new Promise<Blob>((resolve, reject) => el.toBlob(b => b ? resolve(b) : reject(), 'image/png'))
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
