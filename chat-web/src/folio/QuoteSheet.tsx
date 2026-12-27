import { useState } from 'react'
import type { ContextCard } from '../bridge/protocol'
import { CheckIcon, PlusIcon } from '../components/Icons'
import type { ArtCopy } from '../i18n/folio'
import type { LocaleCopy } from '../i18n/locales'
import { NvButton, NvSegmented } from '../ui/Primitives'
import { NvSheet } from '../ui/Overlay'
import type { Folio } from './model'
import { newCard } from './shelf'
import { quoteFolio } from './reading'

export type Album = { card: ContextCard; book: Folio }
export type QuoteDraft = Album & { fresh?: boolean }
export function QuoteSheet({ excerpt, t, copy, books, close, create }: {
  excerpt: string; t: ArtCopy; copy: LocaleCopy; books: Album[]; close: () => void; create: (draft: QuoteDraft) => void
}) {
  const [text, setText] = useState(excerpt)
  const [name, setName] = useState('')
  const [fresh, setFresh] = useState(!books.length)
  const [kind, setKind] = useState<ContextCard['kind']>('character')
  const disabled = !text.trim() || text.length > 2000
  const label = kind === 'character' ? t.startChar : t.startWorld
  function start() {
    const card = newCard({ name, kind, content: '', summary: '' }, t.profile)
    if (card) create({ card, book: quoteFolio({ version: 1, pages: [], assets: {} }, text.trim(), card, ''), fresh: true })
  }
  return <NvSheet title={fresh ? t.fromExtract : t.pickCard} closeLabel={t.close} onClose={close}>
    <textarea className="nv-art-field" rows={4} aria-label={t.saveQuote} value={text} onChange={e => setText(e.target.value)} />
    <p className="nv-art-note">{text.length > 2000 ? t.tooLong : fresh ? t.quoteOnly : t.extraNote}</p>
    {fresh ? <>
      <NvSegmented value={kind} onChange={setKind} options={[
        { id: 'character', label: copy.cardTabCharacters }, { id: 'world', label: copy.cardTabWorlds },
      ]} />
      <input className="nv-art-field" value={name} placeholder={label} aria-label={label} maxLength={120}
        onChange={e => setName(e.target.value)} />
      <NvButton wide variant="primary" disabled={disabled || !name.trim()} onClick={start}>{t.startArt}</NvButton>
      {books.length > 0 && <NvButton variant="row" onClick={() => setFresh(false)}>{t.pickCard}</NvButton>}
    </> : <>
      {books.map(({ card, book }) => <NvButton variant="row" disabled={disabled} key={card.id} onClick={() =>
        create({ card, book: quoteFolio(book, text.trim(), card, t.saveQuote) })}>
        <CheckIcon />{card.name}</NvButton>)}
      <NvButton variant="row" onClick={() => setFresh(true)}><PlusIcon />{t.fromExtract}</NvButton>
    </>}
  </NvSheet>
}
