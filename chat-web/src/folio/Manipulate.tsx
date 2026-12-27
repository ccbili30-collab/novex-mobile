import { useRef, useState, type PointerEvent } from 'react'
import { bounded, type Layer, type Page } from './model'
import { placement } from './Print'

interface Point { x: number; y: number }
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const angle = (a: Point, b: Point) => Math.atan2(a.y - b.y, a.x - b.x) * 180 / Math.PI
const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

export function hitTest(l: Layer, p: Point, width: number, height: number) {
  const theta = -l.angle * Math.PI / 180
  const x = p.x - l.x * width
  const y = p.y - l.y * height
  return Math.abs(x * Math.cos(theta) - y * Math.sin(theta)) <= Math.max(12, l.w * width / 2) &&
    Math.abs(x * Math.sin(theta) + y * Math.cos(theta)) <= Math.max(12, l.h * height / 2)
}

interface Start {
  item: Layer
  a: Point
  b?: Point
  resize: boolean
  width: number
  height: number
}

/** Each pointer sequence contributes one undo step, including a switch to a two-finger grip. */
export function Manipulate({ page, layer, onPick, onMove, onEnd }: {
  page: Page; layer?: Layer; onPick: (id?: string) => void; onMove: (item: Layer) => void; onEnd: () => void
}) {
  const points = useRef(new Map<number, Point>())
  const start = useRef<Start>()
  const latest = useRef<Layer>()
  const [axis, setAxis] = useState('')
  function point(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || points.current.size >= 2) return
    const el = e.currentTarget
    const p = point(e)
    const { width, height } = el.getBoundingClientRect()
    const resize = (e.target as HTMLElement).classList.contains('nv-grip')
    const item = points.current.size ? latest.current :
      resize ? layer : [...page.layers].reverse().find(l => !l.hidden && !l.locked && hitTest(l, p, width, height))
    if (!item || item.locked) { onPick(); return }
    points.current.set(e.pointerId, p)
    el.setPointerCapture(e.pointerId)
    const [a, b] = points.current.values()
    latest.current = item
    start.current = { item, a, b, resize, width, height }
    onPick(item.id)
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const s = start.current
    if (!s || !points.current.has(e.pointerId)) return
    points.current.set(e.pointerId, point(e))
    const [a, b] = points.current.values()
    const { item, width, height } = s
    const center = { x: item.x * width, y: item.y * height }
    let x = item.x
    let y = item.y
    let scale = 1
    let rotation = item.angle
    if (s.b && b) {
      const before = mid(s.a, s.b)
      const now = mid(a, b)
      scale = distance(a, b) / Math.max(1, distance(s.a, s.b))
      const delta = angle(a, b) - angle(s.a, s.b)
      rotation += delta
      const rad = delta * Math.PI / 180
      const dx = center.x - before.x
      const dy = center.y - before.y
      x = (now.x + (dx * Math.cos(rad) - dy * Math.sin(rad)) * scale) / width
      y = (now.y + (dx * Math.sin(rad) + dy * Math.cos(rad)) * scale) / height
    } else if (s.resize) {
      scale = distance(a, center) / Math.max(1, distance(s.a, center))
      rotation += angle(a, center) - angle(s.a, center)
    } else {
      if (distance(a, s.a) < 2) return
      x += (a.x - s.a.x) / width
      y += (a.y - s.a.y) / height
    }
    if (Math.abs(rotation % 90) < 2 || Math.abs(rotation % 90) > 88) rotation = Math.round(rotation / 90) * 90
    const cx = Math.abs(x - .5) * width < 4
    const cy = Math.abs(y - .5) * height < 4
    setAxis((cx ? 'x' : '') + (cy ? 'y' : ''))
    latest.current = bounded(item, scale, cx ? .5 : x, cy ? .5 : y, rotation)
    onMove(latest.current)
  }
  function up(e: PointerEvent<HTMLDivElement>) {
    if (!points.current.delete(e.pointerId)) return
    setAxis('')
    if (points.current.size && start.current && latest.current) {
      const [a] = points.current.values()
      start.current = { ...start.current, item: latest.current, a, b: undefined, resize: false }
    } else {
      start.current = undefined
      latest.current = undefined
      onEnd()
    }
  }
  return (
    <div className="nv-grab-area" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onLostPointerCapture={up} onContextMenu={e => e.preventDefault()}>
      {axis.includes('x') && <i className="nv-guide-x" />}
      {axis.includes('y') && <i className="nv-guide-y" />}
      {layer && !layer.hidden && <div style={placement(layer)} className="nv-transform">
        {!layer.locked && <span className="nv-grip" />}
      </div>}
    </div>
  )
}
