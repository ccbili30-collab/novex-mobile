import { getCardModules } from './cardFile'
import { useState } from 'react'
import type { ContextCard } from '../bridge/protocol'
import type { LocaleCopy } from '../i18n/locales'
import type { ArtCopy } from '../i18n/folio'
import { NvButton, NvSegmented } from '../ui/Primitives'
import { NvOverlay, NvSheet } from '../ui/Overlay'
import {
  BookOpenIcon, CheckIcon, ChevronRightIcon, EditIcon, ForkIcon, ImageIcon, PaletteIcon,
  PlusIcon, QuoteIcon, TrashIcon,
} from '../components/Icons'
import { bookCopy } from '../i18n/book'
import { imagePage } from './model'
import { resolvePiece } from './piece'
import { Cover, FirstPage } from './Gallery'
import { PickImage } from './ArtTools'
import { Print } from './Print'
import { sizeOfPage, tones, type PaperTone, type Target } from './placement'
import type { Arrangement } from './useArrangement'
import type { ArtAccess } from './shelf'

type Props = { a: Arrangement; t: ArtCopy }
type SheetProps = Props & { readOnly: boolean; copy: LocaleCopy; cards: ContextCard[]; card: ContextCard; art: ArtAccess }

function TonePicker({ t, value, choose }: { t: ArtCopy; value: PaperTone; choose: (tone: PaperTone) => void }) {
  return <div className="nv-tones" aria-label={t.faceTone}>
    {tones.map(tone => <NvButton key={tone} variant="ghost" aria-pressed={tone === value} onClick={() => choose(tone)}>
      <span data-tone={tone}>{tone === value && <CheckIcon size={17} />}</span>{t[tone]}
    </NvButton>)}
  </div>
}

function Note({ a, t, initial }: Props & { initial?: Extract<Target, { kind: 'note' }> }) {
  const [value, setValue] = useState(initial?.text ?? '')
  const [tone, setTone] = useState<PaperTone>(initial?.tone ?? (a.surface.tone === 'linen' ? 'snow' : 'linen'))
  const [leaving, setLeaving] = useState(false)
  const dirty = value !== (initial?.text ?? '') || !!initial && tone !== initial.tone
  if (leaving) return <NvSheet title={t.discardNote} closeLabel={t.close} onClose={() => setLeaving(false)}>
    <NvButton variant="row" onClick={() => setLeaving(false)}>{t.keepEditing}</NvButton>
    <NvButton variant="row" danger onClick={a.close}>{t.discard}</NvButton>
  </NvSheet>
  return <NvSheet title={t.slip} closeLabel={t.close} onClose={() => dirty ? setLeaving(true) : a.close()}>
    <textarea className="nv-slip-input" aria-label={t.slipText} placeholder={t.slipText} data-tone={tone}
      value={value} maxLength={2000} rows={5} onChange={e => setValue(e.target.value)} />
    <TonePicker t={t} value={tone} choose={setTone} />
    <p className="nv-art-note">{t.captionHelp}</p>
    <NvButton variant="primary" wide disabled={!value.trim()} onClick={() =>
      a.insert({ kind: 'note', text: value.trim(), tone }, value.length > 48 ? { w: 4, h: 2 } : { w: 2, h: 2 })}>
      {initial ? t.done : t.place}
    </NvButton>
  </NvSheet>
}

function PickCard({ cards, art, a, t, card }: SheetProps) {
  const [query, setQuery] = useState('')
  const options = cards.filter(c => c.id !== card.id && c.id !== '__session_memory_tree__')
  const list = options.filter(c => c.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  return <NvSheet title={t.pinCard} closeLabel={t.close} onClose={a.close}>
    {options.length > 6 && <input type="search" className="nv-art-field" value={query} aria-label={t.name}
      placeholder={t.name} onChange={e => setQuery(e.target.value)} />}
    <div className="nv-face-index">
      {list.map(c => <button key={c.id} type="button" aria-label={c.name} onClick={() =>
        a.insert({ kind: 'card', ref: c.id }, { w: 2, h: c.kind === 'world' ? 2 : 3 })}>
        <div className="nv-print-wrap"><Cover card={c} t={t} art={art} /></div><span>{c.name}</span>
      </button>)}
    </div>
    {!list.length && <p className="nv-art-note">{options.length ? t.noResult : t.noCards}</p>}
    <NvButton variant="primary" wide onClick={() => a.show('create')}><PlusIcon />{t.newLink}</NvButton>
  </NvSheet>
}

function CreateLink({ a, card, art, t, copy }: SheetProps) {
  const [kind, choose] = useState<ContextCard['kind']>(card.kind === 'world' ? 'character' : 'world')
  const back = () => a.show('card')
  return <NvOverlay label={t.newLink} onBack={back}>
    <FirstPage active linked kind={kind} choose={choose} copy={copy} t={t} art={art} start={back}
      open={next => a.insert({ kind: 'card', ref: next.id }, { w: 2, h: next.kind === 'world' ? 2 : 3 })} />
  </NvOverlay>
}

function Format({ a, t, card, cards, art, copy }: SheetProps) {
  const b = bookCopy(copy)
  const current = a.chosen!
  const piece = resolvePiece(current, card, a.book, cards, art, t)
  const module = current.target.kind === 'module'
  const [label, setLabel] = useState(current.label ?? '')
  const [fit, setFit] = useState(current.fit ?? piece.fit ?? 'cover')
  const [key, choose] = useState(module ? piece.page?.id : undefined)
  const [pick, open] = useState(false)
  const [extra, keep] = useState<ReturnType<typeof imagePage>>()
  const source = extra && key === extra.page.id ? extra.book : a.book
  const pages = extra?.book.pages ?? source.pages
  function accept() {
    const items = a.surface.items.map(p => {
      if (p !== current) return p
      const target = p.target.kind === 'module' ? { ...p.target, art: key } : p.target
      return { ...p, target, label: label.trim() || undefined, fit: module && !key ? undefined : fit }
    })
    a.change({ ...a.surface, items }, source)
    a.close()
  }
  return <NvSheet title={module ? b.lookName : t.viewStyle} closeLabel={t.close} onClose={a.close}>
    <input className="nv-art-field" value={label} placeholder={module ? piece.name : t.linkName} aria-label={t.linkName}
      maxLength={120} onChange={e => setLabel(e.target.value)} />
    {module && <>
      <p className="nv-reading-help">{b.artInfo}</p>
      <div className="nv-illustrations" aria-label={b.illustration}>
        <NvButton variant="ghost" aria-pressed={!key} onClick={() => choose(undefined)}>
          <span><BookOpenIcon size={21} /></span>{b.noArt}
        </NvButton>
        <NvButton variant="ghost" onClick={() => open(true)}>
          <span><ImageIcon size={21} /></span>{b.pickArt}
        </NvButton>
        {pages.map((page, i) => <NvButton key={page.id} variant="ghost" aria-pressed={page.id === key}
          onClick={() => choose(page.id)}>
          <span className="nv-print-wrap"><Print small page={page} book={extra?.book ?? source} card={card} labels={t} /></span>
          <small>{page.title || (i ? t.page + ' ' + (i + 1) : t.first)}</small>
        </NvButton>)}
      </div>
    </>}
    {(module ? !!key : !!piece.page) && <div className="nv-face-form">
      <NvSegmented value={fit} options={[{ id: 'contain', label: t.contain }, { id: 'cover', label: t.cover }]} onChange={setFit} />
    </div>}
    <NvButton variant="primary" wide onClick={accept}>{t.done}</NvButton>
    {pick && <NvSheet title={b.addArt} closeLabel={t.close} onClose={() => open(false)}>
      <PickImage t={t} cover={card.coverUrl} onPick={(src, ratio, data) => {
        const next = imagePage(a.book, src, ratio, data)
        keep(next); choose(next.page.id); open(false)
      }} />
    </NvSheet>}
  </NvSheet>
}

export function ArrangementSheets(props: SheetProps) {
  const { a, t, card } = props
  const { book, chosen, panel, show, close, surface } = a
  const note = chosen?.target.kind === 'note' ? chosen.target : undefined
  if (!panel) return null
  if (panel === 'create') return <CreateLink {...props} />
  if (panel === 'format' && chosen) return <Format {...props} />
  if (panel === 'card') return <PickCard {...props} />
  if (panel === 'note') return <Note a={a} t={t} initial={note} />
  if (panel === 'read' && note) return <NvSheet title={t.slip} closeLabel={t.close} onClose={close}>
    <div data-tone={note.tone} className="nv-slip-input">{note.text}</div>
    {!props.readOnly && <NvButton variant="row" onClick={() => show('note')}><EditIcon />{t.edit}</NvButton>}
  </NvSheet>
  if (panel === 'missing') return <NvSheet title={t.missingPin} closeLabel={t.close} onClose={close}>
    <p className="nv-art-note">{t.restorePin}</p>
    <NvButton variant="row" onClick={() => show('add')}><ForkIcon />{t.relink}</NvButton>
    <NvButton variant="row" onClick={a.remove}><TrashIcon />{t.remove}</NvButton>
  </NvSheet>
  if (panel === 'module') return <NvSheet title={t.pinModule} closeLabel={t.close} onClose={close}>
    <p className="nv-art-note">{t.linkNotice}</p>
    {getCardModules(card).map(m => <NvButton key={m.id} variant="row"
      onClick={() => a.insert({ kind: 'module', ref: m.id }, { w: 2, h: 1 })}>
      <BookOpenIcon /><span>{m.title || t.module}</span>
    </NvButton>)}
  </NvSheet>
  if (panel === 'page') return <NvSheet title={t.pinPage} closeLabel={t.close} onClose={close}>
    <div className="nv-face-index">
      {book.pages.map((p, i) => <button key={p.id} type="button" onClick={() =>
        a.insert({ kind: 'page', ref: p.id }, sizeOfPage(p))}>
        <div className="nv-print-wrap"><Print small card={card} page={p} book={book} labels={t} /></div>
        <span>{p.title || (i ? t.page + ' ' + (i + 1) : t.first)}</span>
      </button>)}
    </div>
  </NvSheet>
  if (panel === 'image') return <NvSheet title={t.addImage} closeLabel={t.close} onClose={close}>
    <PickImage t={t} cover={card.coverUrl} onPick={a.image} />
  </NvSheet>
  if (panel === 'look') return <NvSheet title={t.appearance} closeLabel={t.close} onClose={close}>
    <p className="nv-art-note">{t.first}</p>
    <div className="nv-face-form">
      <NvSegmented value={surface.cover} options={[{ id: 'full', label: t.fullPage }, { id: 'framed', label: t.framed }, { id: 'small', label: t.small }]}
        onChange={cover => a.change({ ...surface, cover })} />
    </div>
    <p className="nv-art-note">{t.faceTone}</p>
    <TonePicker t={t} value={surface.tone} choose={tone => a.change({ ...surface, tone })} />
    <NvButton variant="primary" wide onClick={close}>{t.done}</NvButton>
  </NvSheet>
  if (panel === 'leave') return <NvSheet title={t.arrangeExit} closeLabel={t.close} onClose={close}>
    <NvButton variant="row" onClick={() => void a.save()}><CheckIcon />{t.saveLeave}</NvButton>
    <NvButton variant="row" onClick={close}><EditIcon />{t.keepWorking}</NvButton>
    <NvButton variant="row" danger onClick={a.end}><TrashIcon />{t.discard}</NvButton>
  </NvSheet>
  const b = bookCopy(props.copy)
  const linked = props.cards.find(c => c.id !== card.id && c.id !== '__session_memory_tree__')
  return <NvSheet title={chosen ? t.relink : t.addToFace} closeLabel={t.close} onClose={close}>
    <div className="nv-place-pair">
      <NvButton variant="row" onClick={() => show('image')}><ImageIcon />{t.image}</NvButton>
      <NvButton variant="row" onClick={() => show('note')}><QuoteIcon />{t.slip}</NvButton>
    </div>
    <div className="nv-place-source">
      <NvButton variant="row" aria-label={t.pinCard} onClick={() => show('card')}>
        <span className="nv-print-wrap" aria-hidden>{linked ? <Cover card={linked} art={props.art} t={t} /> : <ForkIcon />}</span>
        <span>{t.pinCard}<small>{b.linkFromShelf}</small></span><ChevronRightIcon />
      </NvButton>
      <NvButton variant="row" aria-label={t.pinPage} onClick={() => show('page')}>
        <span className="nv-print-wrap" aria-hidden><Print small page={book.pages[1] ?? book.pages[0]} book={book} card={card} labels={t} /></span>
        <span>{t.pinPage}<small>{b.existingPage}</small></span><ChevronRightIcon />
      </NvButton>
      <NvButton variant="row" aria-label={t.pinModule} onClick={() => show('module')}>
        <span className="nv-print-wrap" aria-hidden><BookOpenIcon /></span>
        <span>{t.pinModule}<small>{b.sectionOnly}</small></span><ChevronRightIcon />
      </NvButton>
    </div>
  </NvSheet>
}

export function ArrangementDock({ a, t, copy }: Props & { copy: LocaleCopy }) {
  const note = a.chosen?.target.kind === 'note'
  return <div className="nv-face-dock" data-editing="true">
    {a.chosen && !note
      ? <NvButton variant="ghost" onClick={() => a.show('format')}><PaletteIcon size={18} />{a.chosen.target.kind === 'module' ? bookCopy(copy).lookName : t.style}</NvButton>
      : <NvButton variant="ghost" onClick={() => { a.select(undefined); a.show('look') }}><PaletteIcon size={18} />{t.appearance}</NvButton>}
    {a.chosen && <>
      <NvButton variant="ghost" onClick={() => a.show(note ? 'note' : 'add')}><EditIcon size={17} />{note ? t.edit : t.relink}</NvButton>
      <NvButton variant="icon" aria-label={t.remove} onClick={a.remove}><TrashIcon size={17} /></NvButton>
    </>}
    <NvButton variant="primary" onClick={() => a.add()}><PlusIcon size={18} />{t.place}</NvButton>
  </div>
}
