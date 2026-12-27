import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { ContextCard } from '../bridge/protocol'
import type { ArtCopy } from '../i18n/folio'
import { cardLayerName, type Folio, type Layer, type Link, type Page } from './model'
import { imageKeys, paint, photosFor, type Images } from './paint'
import '../styles/print.css'

export function placement(item: Layer): CSSProperties {
  return {
    left: item.x * 100 + '%', top: item.y * 100 + '%',
    width: item.w * 100 + '%', height: item.h * 100 + '%',
    transform: 'translate(-50%, -50%) rotate(' + item.angle + 'deg)',
  }
}

export function Print({ card, book, page, labels, small = false, children, link, reveal, pagesOnly = false, editor = false }: {
  card: ContextCard; page: Page; book: Folio; labels: ArtCopy; small?: boolean; children?: ReactNode
  link?: (link: Link) => void; reveal?: boolean; pagesOnly?: boolean; editor?: boolean
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [loaded, setLoaded] = useState<{ key: string; photos: Images }>()
  const [shown, setShown] = useState(!small)
  const keys = imageKeys(page)
  const key = JSON.stringify(keys)
  const sourceKey = card.id + ':' + key + (small ? ':small' : '')
  const last = useRef({ page, card })
  last.current = { page, card }
  useEffect(() => {
    if (!small || shown || !window.IntersectionObserver) { setShown(true); return }
    const observer = new IntersectionObserver(entries => {
      if (entries[0]?.isIntersecting) { setShown(true); observer.disconnect() }
    }, { rootMargin: '160px' })
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [shown, small])
  useEffect(() => {
    if (!shown) return
    let current = true
    void photosFor(keys, card, book, small).then(photos => {
      if (current) setLoaded({ key: sourceKey, photos })
    })
    return () => { current = false }
  }, [sourceKey, book.assets, card.coverUrl, shown, small])

  const ready = loaded && loaded.key === sourceKey
  useLayoutEffect(() => {
    const canvas = ref.current
    if (!canvas || !ready) return
    const draw = () => paint(canvas, last.current.card, last.current.page, loaded.photos, small ? 504 : editor ? 1080 : 1536)
    if (!editor) { draw(); return }
    const id = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(id)
  }, [ready, loaded, page, small, editor, card.name, card.summary])

  const style = { '--ratio': page.ratio, aspectRatio: page.ratio } as CSSProperties
  return (
    <div className={small ? 'nv-print nv-print--small' : 'nv-print'} style={style}>
      <canvas ref={ref} role="img" aria-label={page.title ? card.name + ' · ' + page.title : card.name} data-ready={!!ready} />
      {ready && loaded.photos.size < keys.length && <span className="nv-print-alert" role="status">{labels.missingImage}</span>}
      {link && page.layers.map(l => l.link && !l.hidden && (!pagesOnly || l.link.kind === 'page') && (
        <button key={l.id} className="nv-print-link" style={placement(l)} data-linked="true" data-reveal={!!reveal}
          aria-label={cardLayerName(l, card, labels) + ' · ' + labels.link}
          onClick={e => { e.stopPropagation(); link(l.link!) }} />
      ))}
      {children}
    </div>
  )
}

/** 衬底只取这张画页本身，不读设定、头像或其他画页。 */
export function ArtWash(props: Pick<Parameters<typeof Print>[0], 'card' | 'book' | 'page' | 'labels'>) {
  return <div className="nv-art-wash" aria-hidden="true"><Print {...props} small /></div>
}
