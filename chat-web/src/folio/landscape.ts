import type { Binding } from './placement'

// [设计意图] 没有照片的卡也能有自己的纸面。笔触只由样式和一个固定编号决定，
// 所有入口及导出用同一套笔触，不读正文，不存生成后的大图。每个视图最多缓存一张底纸，
// 只有底纸或画幅变化才重绘。颜色与明暗主题分开，不能因为换设备就让用户的画变色。
type Brush = CanvasRenderingContext2D
const cache = new WeakMap<HTMLCanvasElement, { key: string; bitmap: HTMLCanvasElement }>()
export function grainKey(value: string) {
  let n = 2166136261
  for (const ch of value) n = Math.imul(n ^ ch.codePointAt(0)!, 16777619)
  return n >>> 0
}
function generator(seed: number) {
  let state = seed | 0
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) | 0
    return (state >>> 0) / 4294967296
  }
}

export function drawLandscape(base: Brush, spec: { style: Binding; seed: number }, w: number, h: number, css: CSSStyleDeclaration) {
  const canvas = base.canvas
  const key = [canvas.width, canvas.height, spec.style, spec.seed].join(':')
  let layer = cache.get(canvas)
  if (layer?.key !== key) {
    const bitmap = document.createElement('canvas')
    bitmap.width = canvas.width
    bitmap.height = canvas.height
    const ctx = bitmap.getContext('2d')
    if (!ctx) return
    ctx.scale(bitmap.width / 1000, bitmap.height / 1000)
    const palette = css.getPropertyValue('--nv-cover-' + spec.style).trim().split(/\s+/)
    const foam = css.getPropertyValue('--nv-ink-frost')
    render(ctx, spec, palette, foam, w / h, Math.max(canvas.width, canvas.height) <= 512)
    layer = { key, bitmap }
    if (Math.max(canvas.width, canvas.height) <= 1536) cache.set(canvas, layer)
  }
  base.drawImage(layer.bitmap, 0, 0, w, h)
}

function render(ctx: Brush, spec: { style: Binding; seed: number }, colors: string[], white: string, ratio: number, small: boolean) {
  const r = generator(spec.seed)
  const [sky, light, sun, far, mid, sea, near, ink] = colors
  const night = spec.style === 'night'
  const snowy = spec.style === 'mist'
  const coast = spec.style === 'tide' || night
  const sunX = 646 + r() * 158
  const sunY = 343 + r() * 88
  const radius = (night ? 68 : 74) / Math.max(1, ratio * .9)
  const horizon = 643
  function fade(from: number, to: number, ...stops: string[]) {
    const g = ctx.createLinearGradient(0, from, 0, to)
    stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c))
    return g
  }
  const circle = (x: number, y: number, rad: number) => {
    ctx.beginPath()
    ctx.ellipse(x, y, rad, rad * ratio, 0, 0, Math.PI * 2)
  }
  ctx.fillStyle = fade(0, horizon, sky, light)
  ctx.fillRect(0, 0, 1000, 1000)
  const glow = ctx.createRadialGradient(sunX, sunY, 50, sunX, sunY, 300)
  glow.addColorStop(0, sun)
  glow.addColorStop(1, light)
  ctx.globalAlpha = .14
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, 1000, horizon)
  ctx.globalAlpha = 1
  if (night) {
    for (let i = 0; i < 390; i++) {
      ctx.fillStyle = i % 6 ? white : sun
      const x = r() * 1000, y = r() * 535, a = r()
      ctx.globalAlpha = .15 + r() * .85
      circle(x, y, .4 + a * 1.8)
      ctx.fill()
      if (a > .974) {
        ctx.fillRect(x - 1, y - 8 * ratio, 2, 16 * ratio)
        ctx.fillRect(x - 6, y - .7, 12, 1.4)
      }
    }
  }
  ctx.globalAlpha = 1
  circle(sunX, sunY, radius)
  ctx.fillStyle = sun
  ctx.fill()
  ctx.lineWidth = 1.4
  ctx.globalAlpha = .6
  ctx.strokeStyle = sun
  circle(sunX, sunY, radius * 1.12)
  ctx.stroke()
  ctx.globalAlpha = 1
  for (let i = 0; i < 13; ++i) {
    const x = r() * 1250 - 150, y = 250 + r() * 250, w = 96 + 290 * r()
    ctx.fillStyle = night ? far : white
    for (let j = 0; j < 13; j++) {
      ctx.globalAlpha = (.04 + r() * .13) * (night ? .64 : 1)
      const a = r()
      ctx.fillRect(x + w * a * .6, y + r() * (8 + w * .036), w * (.19 + r() * .66), 1 + r() * 4)
    }
  }
  ctx.globalAlpha = 1
  function ridge(j: number, level: number, sway: number, color: string, base: string, trees = false) {
    const r = generator(spec.seed ^ Math.imul(7919, j + 1))
    const wave = r() * 9, notch = r() * 5
    const points: number[] = []
    let fine = 0
    for (let x = 0; x <= 1000; x += 2) {
      fine = .8 * fine + (r() - .5) * 7
      const height = .57 * Math.sin(x / 163 + wave) + .32 * Math.cos(x / 87 + notch) +
        .105 * Math.sin(x / 28 + wave) + .047 * Math.sin(x / 9) + .024 * Math.cos(x / 4)
      const edge = (j % 2 ? x : 1000 - x) / 1000
      points.push(level - sway * (height + (edge ** 2) * 1.14) + fine)
    }
    ctx.beginPath()
    ctx.moveTo(0, 1100)
    points.forEach((y, i) => ctx.lineTo(i * 2, y))
    ctx.lineTo(1000, 1100)
    ctx.fillStyle = fade(level - sway * 1.3, level + sway * 1.15, color, base)
    ctx.fill()
    ctx.fillStyle = color
    ctx.globalAlpha = .8
    if (trees) {
      ctx.beginPath()
      for (let i = 0; i < points.length; i += 2) {
        const ht = (.3 + r() ** 2) * (j > 4 ? 65 : 17)
        const x = i * 2, y = points[i] + 5
        const thick = Math.min(16, ht * .19 / ratio)
        ctx.moveTo(x - thick, y)
        for (let side = 1; side >= -1; side -= 2) {
          for (let n = 0; n < 4; n++) {
            const f = side > 0 ? (4 - n) / 4 : (n + 1) / 4
            ctx.lineTo(x - side * thick * f, y - ht * (1 - f))
            ctx.lineTo(x - side * thick * f * .36, y - ht * (1 - f + .08))
          }
          if (side === 1) ctx.lineTo(x, y - ht)
        }
      }
      ctx.fill()
    }
    ctx.globalAlpha = 1
  }
  ridge(0, 542, 80, far, light)
  ridge(1, 584, 80, mid, far)
  ridge(2, 644, 86, sea, far, true)
  if (coast) {
    ctx.fillStyle = fade(horizon, 950, light, mid, sea)
    ctx.fillRect(0, horizon, 1000, 400)
    for (let i = 0; i < 840; i++) {
      const x = r() * 1000, y = horizon + r() * 290
      if (small && i % 3 === 0) { r(); r(); r(); continue }
      ctx.fillStyle = i % 2 ? white : sea
      ctx.globalAlpha = r() * .44
      ctx.fillRect(x, y, 2 + r() * 55, .6 + r() * 1.6)
    }
    for (let i = 0; i < 120; i++) {
      const x = (r() - r()) * 108
      ctx.globalAlpha = .38 + r() * .5
      ctx.fillStyle = i % 2 ? sun : white
      ctx.fillRect(sunX + x, horizon + r() * 221, 8 + r() * 50, 1 + r() * 3)
    }
    ctx.globalAlpha = 1
  } else ridge(3, 756, 117, near, snowy ? light : far, true)
  ridge(4, 941, 144, near, sea, true)
  ridge(5, 1052, 146, ink, near, true)
  ctx.lineCap = 'round'
  ctx.strokeStyle = night ? white : ink
  const flock = generator(spec.seed ^ 9983)
  const bx = 370 + flock() * 145, by = 382 + flock() * 40
  for (let i = 0; i < 8; ++i) {
    const x = bx + Math.cos(i) * (22 + flock() * 142), y = by + Math.sin(i * 2) * (20 + flock() * 32)
    const sz = 6 + flock() * 12
    ctx.lineWidth = 1.2 + sz * .11
    ctx.beginPath()
    ctx.moveTo(x - sz, y - 6)
    ctx.quadraticCurveTo(x - 3, y - 5, x, y)
    ctx.quadraticCurveTo(x + 1, y - 7, x + sz, y - 11)
    ctx.stroke()
  }
  // A small fixed tile gives print grain without reading back the device-sized bitmap.
  const tile = document.createElement('canvas')
  tile.width = tile.height = 113
  const g = tile.getContext('2d')!
  const noise = generator(740)
  for (let i = 0; i < 3100; i++) {
    g.fillStyle = i % 2 ? ink : white
    g.globalAlpha = noise() * .19
    g.fillRect(Math.floor(noise() * 113), Math.floor(noise() * 113), 1, 1)
  }
  const pattern = ctx.createPattern(tile, 'repeat')
  if (pattern) { ctx.fillStyle = pattern; ctx.fillRect(0, 0, 1000, 1000) }
}
