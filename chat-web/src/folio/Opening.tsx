import { bookCopy } from '../i18n/book'
import { NvButton } from '../ui/Primitives'
import { useMemo, useState } from 'react'
import type { ContextCard } from '../bridge/protocol'
import type { LocaleCopy } from '../i18n/locales'
import { artCopy } from '../i18n/folio'
import type { ArtAccess } from './shelf'
import { initialFolio } from './model'
import { signed } from './piece'
import { ArtWash, Print } from './Print'
import { Viewer } from './Viewer'
import '../styles/folio.css'

export default function Opening({ card, get, copy }: { card: ContextCard; get: ArtAccess['get']; copy: LocaleCopy }) {
  const t = artCopy(copy)
  const [open, setOpen] = useState(false)
  const stored = get(card.id)
  const book = useMemo(() => stored ?? initialFolio(card), [stored, card])
  const page = book.pages[0]
  const titled = signed(page)
  return <>
    <button type="button" className="nv-story-opening" data-signed={titled} aria-label={card.name + ' · ' + t.full}
      onClick={e => { e.stopPropagation(); setOpen(true) }}>
      <ArtWash book={book} card={card} page={page} labels={t} />
      <div className="nv-print-wrap"><Print book={book} card={card} page={page} labels={t} /></div>
      {!titled && <strong>{card.name}</strong>}
    </button>
    {open && <Viewer book={book} card={card} page={page} t={t} close={() => setOpen(false)} />}
  </>
}

/** 助手改卡与手写共用同一张封面。卡名变更即时可见，旧对话原文留在原处。 */
export function WorkTitle({ card, get, copy, stale, open }: {
  card?: ContextCard; copy: LocaleCopy; get: ArtAccess['get']; stale: boolean; open: () => void
}) {
  const stored = card && get(card.id)
  const book = useMemo(() => stored ?? (card && initialFolio(card)), [card, stored])
  const b = bookCopy(copy)
  const text = card ? (stale ? copy.cardUpdateAvailableBadge : b.cardInWork) + ' · ' + card.name : b.chooseAgain
  return <NvButton variant="ghost" className="nv-work-title" aria-label={text} title={text} onClick={open}>
    {book && card && <span className="nv-print-wrap"><Print small book={book} card={card} page={book.pages[0]} labels={artCopy(copy)} /></span>}
    <span className="nv-mock-title">{(stale && copy.cardUpdateAvailableBadge) || card?.name || b.chooseAgain}</span>
  </NvButton>
}
