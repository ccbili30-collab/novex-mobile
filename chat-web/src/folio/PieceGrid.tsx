import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import type { ContextCard } from '../bridge/protocol'
import type { ArtCopy } from '../i18n/folio'
import { BookOpenIcon, ChevronRightIcon, ExpandIcon, ForkIcon, TableIcon } from '../components/Icons'
import { clamp, type Link } from './model'
import { bottom, columns, maxRows, movePiece, type Placed, type Rect } from './placement'
import type { Arrangement } from './useArrangement'
import { Print } from './Print'
import { resolvePiece } from './piece'
import type { ArtAccess } from './shelf'

type Props = {
  a: Arrangement; readOnly: boolean; card: ContextCard; cards: ContextCard[]; t: ArtCopy; art: ArtAccess
  jump: (link: Link) => void; view: (id: string) => void
}
type Grab = {
  pointer: number; x: number; y: number; scroll: number; resize: boolean; item: Placed; step: number; owner: HTMLElement
}
type Motion = { item: Placed; dx: number; dy: number; spot: Rect; valid: boolean; resize: boolean }

function cell({ x, y, w, h }: Rect): CSSProperties {
  return { gridColumn: x + 1 + ' / span ' + w, gridRow: y + 1 + ' / span ' + h }
}
function shift(item: Placed, dx: number, dy: number, resize: boolean): Rect {
  const { x, y, w, h } = item
  return resize
    ? { x, y, w: clamp(w + dx, 1, columns - x), h: clamp(h + dy, 1, Math.min(6, maxRows - y)) }
    : { x: clamp(x + dx, 0, columns - w), y: clamp(y + dy, 0, maxRows - h), w, h }
}

// [设计意图] 浏览时滑动永远是翻看卡面。进入布置才捕获拖动。预览不写历史，松手只产生一次修改。
// 格距由当前容器计算，滚动偏移也算入位移。取消、切后台和丢失指针都只撤去预览。
export function PieceGrid({ a, readOnly, card, cards, t, art, jump, view }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const grab = useRef<Grab>()
  const [motion, draw] = useState<Motion>()
  const live = useRef<Motion>()
  const timer = useRef<number>()
  const press = useRef<{ x: number; y: number; take: () => void }>()
  const held = useRef(false)
  const frame = useRef(0)
  const { items } = a.surface
  const pieces = useMemo(() => items.map(item => resolvePiece(item, card, a.book, cards, art, t)),
    [items, card, a.book, cards, art, t])
  const rows = Math.max(bottom(items), motion ? motion.spot.y + motion.spot.h : 0) + (a.editing ? 3 : 0)
  const gridStyle = { '--rows': rows } as CSSProperties

  useLayoutEffect(() => {
    if (!a.focus) return
    const child = Array.from(root.current?.children ?? []).find(c => (c as HTMLElement).dataset.piece === a.focus)
    child?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
    a.bring(undefined)
  }, [a.focus])
  function stopPress() {
    window.clearTimeout(timer.current)
    press.current = undefined
  }
  function cancel() {
    stopPress()
    cancelAnimationFrame(frame.current)
    grab.current = undefined
    live.current = undefined
    draw(undefined)
  }
  useEffect(() => { cancel() }, [items, a.waiting, readOnly])
  useEffect(() => {
    const grid = root.current
    // A normal swipe scrolls natively, including across wide tiles. Only a grip or a held finger owns a move.
    const lock = (e: TouchEvent) => { if (grab.current && e.cancelable) e.preventDefault() }
    grid?.addEventListener('touchmove', lock, { passive: false })
    window.addEventListener('blur', cancel)
    return () => {
      grid?.removeEventListener('touchmove', lock)
      window.removeEventListener('blur', cancel)
      cancelAnimationFrame(frame.current)
      stopPress()
    }
  }, [!!rows])
  function start(e: PointerEvent<HTMLDivElement>, item: Placed) {
    if (readOnly || !e.isPrimary || e.button !== 0 || a.waiting || grab.current) return
    held.current = false
    const node = e.currentTarget, pointer = e.pointerId
    const x = e.clientX, y = e.clientY
    const grip = (e.target as HTMLElement).closest<HTMLElement>('[data-grip]')
    const take = () => {
      stopPress()
      if (!node.isConnected || !root.current) return
      const el = root.current
      const owner = el.closest<HTMLElement>('.nv-face-scroll')!
      const step = (el.clientWidth + parseFloat(getComputedStyle(el).columnGap)) / columns
      try { node.setPointerCapture(pointer) } catch { return }
      if (!a.editing) a.begin(item.id)
      else a.select(item.id)
      a.hint('')
      held.current = true
      grab.current = { pointer, x, y, scroll: owner.scrollTop, step, resize: grip?.dataset.grip === 'resize', item, owner }
    }
    if (a.editing && (grip || e.pointerType !== 'touch')) take()
    else {
      press.current = { x, y, take }
      timer.current = window.setTimeout(take, a.editing ? 280 : 420)
    }
  }
  function track(x: number, y: number) {
    const g = grab.current
    if (!g) return
    const dx = x - g.x, dy = y - g.y + g.owner.scrollTop - g.scroll
    if (Math.hypot(dx, dy) < 4 && !live.current) return
    const spot = shift(g.item, Math.round(dx / g.step), Math.round(dy / g.step), g.resize)
    live.current = { dx, dy, item: g.item, spot, resize: g.resize, valid: !!movePiece(items, g.item.id, spot) }
    draw(live.current)
    cancelAnimationFrame(frame.current)
    const bounds = g.owner.getBoundingClientRect()
    const speed = y > bounds.bottom - 36 ? 8 : y < bounds.top + 36 ? -8 : 0
    if (speed) frame.current = requestAnimationFrame(() => {
      if (!grab.current) return
      const last = g.owner.scrollTop
      g.owner.scrollTop += speed
      if (last !== g.owner.scrollTop) track(x, y)
    })
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const p = press.current
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) {
      if (a.editing && Math.abs(e.clientX - p.x) > Math.abs(e.clientY - p.y) * 1.6) p.take()
      else stopPress()
    }
    if (grab.current?.pointer === e.pointerId) track(e.clientX, e.clientY)
  }
  function commit(item: Placed, spot: Rect) {
    if (spot.x === item.x && spot.y === item.y && spot.w === item.w && spot.h === item.h) return
    const next = movePiece(items, item.id, spot)
    if (next) a.change({ ...a.surface, items: next })
    else a.hint(t.collision)
  }
  function finish(e: PointerEvent<HTMLDivElement>) {
    stopPress()
    if (grab.current?.pointer !== e.pointerId) return
    const last = live.current
    if (last) commit(last.item, last.spot)
    cancel()
  }
  function key(e: KeyboardEvent, item: Placed, resize = false) {
    const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
    if (!a.editing || (!dx && !dy)) return
    e.preventDefault()
    e.stopPropagation()
    a.select(item.id)
    commit(item, shift(item, dx, dy, resize || e.shiftKey))
  }
  if (!rows) return null
  return <div className="nv-slots" data-layout={a.editing} onClick={e => {
    if (a.editing && !(e.target as Element).closest('[data-piece]')) a.select(undefined)
  }}>
    <div ref={root} className="nv-grid" style={gridStyle}>
      {motion && <div className="nv-drop" data-valid={motion.valid} style={cell(motion.spot)} />}
      {items.map((item, i) => {
        const { id, target } = item
        const piece = pieces[i]
        const illustrated = piece.page !== undefined
        const selected = a.editing && id === a.chosen?.id
        const drag = motion?.item.id === id ? motion : undefined
        const style = drag?.resize ? cell(drag.spot) : cell(item)
        if (drag && !drag.resize) style.transform = 'translate(' + drag.dx + 'px,' + drag.dy + 'px)'
        const label = piece.name
        return <div className="nv-piece" key={id} data-piece={id} style={style} data-selected={selected} data-active={!!drag}
          onPointerDown={e => start(e, item)} onPointerUp={finish} onPointerMove={move}
          onPointerCancel={cancel} onLostPointerCapture={e => { if (e.target === e.currentTarget) cancel() }}
          onPointerLeave={e => { if (!grab.current && e.pointerType === 'mouse') stopPress() }} onContextMenu={e => e.preventDefault()}>
          <button className="nv-piece-content" type="button" aria-label={label} disabled={a.waiting || (readOnly && piece.kind === 'missing')}
            data-type={target.kind} data-tone={piece.kind === 'note' ? piece.tone : undefined}
            data-fit={illustrated ? piece.fit : undefined} onKeyDown={e => key(e, item)}
            onClick={() => {
              if (held.current && !readOnly) { held.current = false; return }
              if (a.editing) { a.select(id); return }
              if (piece.kind === 'page') view(piece.id)
              else if (piece.kind === 'card' || piece.kind === 'module') jump({ kind: piece.kind, id: piece.id })
              else { a.select(id); a.show(piece.kind === 'note' ? 'read' : 'missing') }
            }}>
            {illustrated ? <>
              <Print small card={piece.owner} book={piece.book} page={piece.page} labels={t} />
              {piece.caption && <span className="nv-piece-label"><b>{piece.caption}</b><ChevronRightIcon size={13} /></span>}
              {!piece.caption && piece.kind === 'card' && <span className="nv-shortcut"><ChevronRightIcon size={14} /></span>}
            </> : piece.kind === 'module' ? <span className="nv-piece-module"><BookOpenIcon size={18} /><b>{label}</b><ChevronRightIcon size={14} /></span>
              : piece.kind === 'note' ? <span className="nv-piece-text">{label}</span>
              : <span className="nv-piece-lost"><ForkIcon size={20} />{t.missingPin}</span>}
          </button>
          {selected && <>
            <button type="button" aria-label={t.move} data-grip="move" onKeyDown={e => key(e, item)}><TableIcon size={15} /></button>
            <button type="button" aria-label={t.resize} data-grip="resize" onKeyDown={e => key(e, item, true)}><ExpandIcon size={14} /></button>
          </>}
        </div>
      })}
    </div>
  </div>
}
