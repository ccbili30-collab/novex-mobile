import { useRef, useState, type PointerEvent } from 'react'
import type { ContextCard } from '../bridge/protocol'
import type { ArtCopy } from '../i18n/folio'
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon, DownloadIcon, SearchIcon } from '../components/Icons'
import { NvButton } from '../ui/Primitives'
import { NvOverlay } from '../ui/Overlay'
import { Print } from './Print'
import { clamp, type Folio, type Link, type Page } from './model'
import { exportPrint } from './paint'

export function Pager({ book, page, t, go }: { book: Folio; page: Page; t: ArtCopy; go: (id: string) => void }) {
  const i = book.pages.indexOf(page)
  if (book.pages.length < 2) return null
  return <div className="nv-page-switch">
    <NvButton variant="icon" disabled={!i} aria-label={t.pagePrev} onClick={() => go(book.pages[i - 1].id)}><ChevronLeftIcon size={16} /></NvButton>
    <span>{page.title ? page.title + '　' : ''}{i + 1} / {book.pages.length}</span>
    <NvButton variant="icon" disabled={i === book.pages.length - 1} aria-label={t.pageNext} onClick={() => go(book.pages[i + 1].id)}><ChevronRightIcon size={16} /></NvButton>
  </div>
}

type Touch = { x: number; y: number }
const span = (a: Touch, b: Touch) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
const center = { x: 0, y: 0, scale: 1 }

export function Viewer({ book, page, card, t, close, jump }: {
  book: Folio; card: ContextCard; page: Page; t: ArtCopy; close: () => void; jump?: (link: Link) => void
}) {
  const [id, setId] = useState(page.id)
  const active = book.pages.find(p => p.id === id) ?? page
  const [move, setMove] = useState(center)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [show, setShow] = useState(false)
  const points = useRef(new Map<number, Touch>())
  const start = useRef<{ a: Touch; b?: Touch; move: typeof center }>()
  const dragged = useRef(false)
  const go = (target: string) => {
    setId(target)
    setMessage('')
    setMove(center)
    setShow(false)
  }
  const onLink = (link: Link) => {
    if (link.kind === 'page') {
      if (book.pages.some(p => p.id === link.id)) go(link.id)
      else setMessage(t.missingLink)
    } else if (jump) jump(link)
  }
  const hasLinks = active.layers.some(l => !l.hidden && l.link && (jump || l.link.kind === 'page'))
  function grab(e: PointerEvent<HTMLDivElement>) {
    const pts = points.current
    if (pts.size >= 2) return
    if (!pts.size) dragged.current = false
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const [a, b] = pts.values()
    start.current = { a, b, move }
    if (!(e.target as Element).closest('button')) e.currentTarget.setPointerCapture(e.pointerId)
  }
  function pan(e: PointerEvent<HTMLDivElement>) {
    const s = start.current
    if (!s || !points.current.has(e.pointerId)) return
    points.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const [a, b] = points.current.values()
    if (span(a, s.a) > 6 || b) dragged.current = true
    const scale = s.b && b ? clamp(s.move.scale * span(a, b) / span(s.a, s.b), 1, 5) : s.move.scale
    const maxX = e.currentTarget.offsetWidth * (scale - 1) / 2
    const maxY = e.currentTarget.offsetHeight * (scale - 1) / 2
    setMove({ x: clamp(s.move.x + a.x - s.a.x, -maxX, maxX), y: clamp(s.move.y + a.y - s.a.y, -maxY, maxY), scale })
  }
  function end(e: PointerEvent<HTMLDivElement>) {
    const s = start.current
    if (!s || !points.current.delete(e.pointerId)) return
    const [a] = points.current.values()
    if (a) start.current = { a, move }
    else {
      start.current = undefined
      const dx = e.clientX - s.a.x
      if (move.scale === 1 && s.move.scale === 1 && Math.abs(dx) > 55 && Math.abs(e.clientY - s.a.y) < Math.abs(dx) && e.type === 'pointerup') {
        const p = book.pages[book.pages.indexOf(active) + (dx > 0 ? -1 : 1)]
        if (p) go(p.id)
      }
    }
  }
  return <NvOverlay label={t.full} onBack={close} level={65}>
    <div className="nv-print-viewer">
      <div className="nv-print-viewer-head">
        <NvButton variant="icon" aria-label={t.close} onClick={close}><CloseIcon size={22} /></NvButton>
        <strong>{active.title || card.name}</strong>
        <NvButton variant="icon" aria-label={t.export} disabled={saving} onClick={async () => {
          setMessage('')
          setSaving(true)
          try { await exportPrint(card, book, active) } catch { setMessage(t.exportError) }
          finally { setSaving(false) }
        }}><DownloadIcon size={20} /></NvButton>
      </div>
      <div className="nv-print-viewer-zoom" onPointerDown={grab} onPointerMove={pan} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
        onClickCapture={e => { if (dragged.current && e.detail) e.stopPropagation() }}
        onDoubleClick={() => setMove(move.scale > 1 ? center : { ...center, scale: 2 })}>
        <div className="nv-print-wrap" style={zoomStyle(move)}>
          <Print page={active} book={book} card={card} labels={t} link={hasLinks ? onLink : undefined} pagesOnly={!jump} reveal={show} />
        </div>
      </div>
      {(saving || message) && <p role="status">{saving ? t.exporting : message}</p>}
      <div className="nv-print-viewer-foot">
        <NvButton variant="icon" aria-label={move.scale > 1 ? t.reset : t.enlarge} onClick={() => setMove(move.scale > 1 ? center : { ...center, scale: 2 })}><SearchIcon size={19} /></NvButton>
        <Pager page={active} book={book} t={t} go={go} />
        {hasLinks && <NvButton variant="ghost" onClick={() => setShow(v => !v)}>{t.links}</NvButton>}
      </div>
    </div>
  </NvOverlay>
}
const zoomStyle = (move: typeof center) => ({ transform: 'translate(' + move.x + 'px,' + move.y + 'px) scale(' + move.scale + ')' })
