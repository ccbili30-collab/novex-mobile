import { lazy, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import type { ContextCard } from '../bridge/protocol'
import type { ArtCopy } from '../i18n/folio'
import { MESSAGES, type LocaleCopy } from '../i18n/locales'
import { bookCopy } from '../i18n/book'
import { buildCardTemplate } from '../preview/cardTemplates'
import { NvSheet } from '../ui/Overlay'
import { NvButton, NvSegmented } from '../ui/Primitives'
import { BookOpenIcon, SparkIcon, CloseIcon, EditIcon, FileIcon, ImageIcon, MoreIcon, PlusIcon, SearchIcon } from '../components/Icons'
import { readArtImage } from '../utils/attachments'
import { registerNativeBackHandler } from '../bridge/nativeHost'
import { defaultRatio, initialFolio, makePage, titlePage, clamp, uid, type Folio } from './model'
import { Print } from './Print'
import { grainKey } from './landscape'
import { Papers } from './Papers'
import type { Binding } from './placement'
import { newCard, type ArtAccess } from './shelf'
import '../styles/folio.css'
import '../styles/gallery.css'

export const LazyStudio = lazy(() => import('./Studio'))

type Kind = ContextCard['kind']
export type StartPage = 'face' | 'chapter' | 'outline'
export type ShelfPosition = { top: number; search: string; filter: Kind | 'all' }
interface Props {
  cards: ContextCard[]; t: ArtCopy; art: ArtAccess; kind: Kind; copy: LocaleCopy
  open: (card: ContextCard, page?: string, initial?: StartPage) => void; choose: (kind: Kind) => void
  position: MutableRefObject<ShelfPosition>; assistant?: (id?: string) => void; active: boolean
  creating: boolean; start: (value: boolean) => void; importing: boolean; upload: () => void
}

export function Cover({ card, t, art }: Pick<Props, 't' | 'art'> & { card: ContextCard }) {
  const saved = art.get(card.id)
  const book = useMemo(() => saved ?? initialFolio(card), [card, saved])
  return <Print small card={card} page={book.pages[0]} book={book} labels={t} />
}

// 横幅独占一行。遇到落单的竖幅，让它在原顺序里单独居中，不给另一张不存在的卡留位。
function singleRows(list: ContextCard[], art: ArtAccess) {
  const alone = new Set<string>()
  let pending: ContextCard | undefined
  for (const card of list) {
    if ((art.get(card.id)?.pages[0].ratio ?? defaultRatio(card.kind)) > 1.17) {
      if (pending) alone.add(pending.id)
      pending = undefined
    } else pending = pending ? undefined : card
  }
  if (pending) alone.add(pending.id)
  return alone
}

function Tile({ card, t, art, open, single }: Pick<Props, 't' | 'art' | 'open'> & { card: ContextCard; single: boolean }) {
  const saved = art.get(card.id)
  const book = useMemo(() => saved ?? initialFolio(card), [card, saved])
  const page = book.pages[0]
  return <button type="button" className="nv-art-tile" data-wide={page.ratio > 1.17} data-alone={single} aria-label={card.name} onClick={() => open(card, page.id)}>
    <Print small={!single} card={card} page={page} book={book} labels={t} />
    <span><strong>{card.name}</strong><small>{card.kind === 'world' ? t.worlds : t.characters}</small></span>
  </button>
}

// [设计意图] 新用户第一眼看到的纸可以直接命名、换纸、换画，只在保存成功后进入卡册。
// 这是持久化之前的真实画页。名字由卡片绑定，设定、对话和背后的文件始终分开。
type LeafProps = Pick<Props, 't' | 'copy' | 'art' | 'kind' | 'choose' | 'open' | 'start' | 'active'>
  & Partial<Pick<Props, 'assistant' | 'upload' | 'importing'>> & { linked?: boolean; empty?: boolean }
export function FirstPage({ t, copy, art, kind, choose, open, assistant, start, active, empty, importing, upload, linked }: LeafProps) {
  const b = bookCopy(copy)
  const [more, ways] = useState(false)
  const [entry, begin] = useState<StartPage>('face')
  const [id] = useState(() => 'card-' + uid())
  const [leaving, setLeaving] = useState<'import' | 'exit'>()
  const [saving, setSaving] = useState(false)
  const [working, setWorking] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [style, setStyle] = useState<Binding | 'poem'>()
  const [file, setFile] = useState<{ url: string; ratio: number; preview?: string }>()
  const photo = useRef<HTMLInputElement>(null)
  const title = useRef<HTMLInputElement>(null)
  const alive = useRef(true)
  const reading = useRef(0)
  const seed = grainKey(id)
  const world = kind === 'world'
  const paper = style ?? (world ? 'tide' : 'mist')
  const label = world ? t.startWorld : t.startChar
  const busy = saving || !!importing
  const card = useMemo(() => ({ ...newCard({ kind, name: name.trim() || label, content: '', summary: '',
    coverUrl: file?.preview }, t.profile)!, id }), [id, name, label, kind, t, file])
  const preview = useMemo(() => name.trim() ? card : { ...card, name: '' }, [card, name])
  const book = useMemo<Folio>(() => {
    const ratio = defaultRatio(kind)
    const img = uid()
    const page = file ? makePage('plain', '', img, clamp(file.ratio, .25, 4))
      : paper === 'poem' ? makePage('poem', '', undefined, ratio) : titlePage(paper, seed, ratio)
    return { version: 1, pages: [page], assets: file ? { [img]: file.url } : {} }
  }, [file, seed, kind, paper])
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; reading.current++ }
  }, [])
  const dirty = !!(name || file || style || working || entry !== 'face')
  const exit = () => {
    if (busy) return
    if (dirty) setLeaving('exit')
    else start(false)
  }
  useEffect(() => {
    if (!active || empty) return
    return registerNativeBackHandler(() => { exit(); return true }, linked ? 55 : 21)
  }, [active, busy, dirty, empty, linked, start])
  function pick(next: Binding | 'poem') {
    reading.current++
    setWorking(false)
    setFile(undefined)
    setStyle(next)
    setError('')
  }
  async function read(selected: File) {
    const rev = ++reading.current
    setWorking(true)
    const image = await readArtImage(selected, true)
    if (rev !== reading.current) return
    setWorking(false)
    if (image) setFile(image)
    setError(image ? '' : t.badImage)
  }
  async function create(coauthor = false) {
    if (busy || working) return
    if (!name.trim()) { setError(coauthor ? b.noNameYet : b.needTitle); title.current?.focus(); return }
    setSaving(true)
    const source = entry !== 'outline' ? card : { ...card,
      modules: buildCardTemplate(kind, copy !== MESSAGES.en) }
    try {
      const result = await art.save(id, book, undefined, source)
      if (result === 'ok') {
        start(false)
        open(source, book.pages[0].id, coauthor ? 'face' : entry)
        if (coauthor) assistant?.(source.id)
        return
      }
    } catch { /* Keep the named page and its image in place for retry. */ }
    if (alive.current) { setSaving(false); setError(t.saveError) }
  }
  return <div className="nv-new-leaf" data-nested={!!linked} aria-busy={busy} onKeyDown={e => {
    if (e.key === 'Escape' && !empty) { e.stopPropagation(); exit() }
  }}>
    <div className="nv-gallery-head">
      <h1>{linked ? t.newLink : empty ? t.gallery : t.createCard}</h1>
      {empty && upload && <NvButton variant="ghost" disabled={busy} onClick={() => dirty ? setLeaving('import') : upload()}><FileIcon size={16} />{copy.studioImportDocBtn}</NvButton>}
      {!linked && <NvButton variant="icon" aria-label={t.moreWays} disabled={busy} onClick={() => ways(true)}><MoreIcon size={20} /></NvButton>}
      {!empty && <NvButton variant="icon" aria-label={t.close} disabled={busy} onClick={exit}><CloseIcon /></NvButton>}
    </div>
    <div className="nv-leaf-body">
      <div className="nv-leaf-kind nv-book-tabs">
        <NvSegmented value={kind} options={[{ id: 'character', label: copy.cardTabCharacters }, { id: 'world', label: copy.cardTabWorlds }]}
          onChange={next => { if (!busy) choose(next) }} />
      </div>
      <div className="nv-print-wrap nv-leaf-preview" onClick={() => title.current?.focus()}>
        <Print card={preview} book={book} page={book.pages[0]} labels={t} editor />
      </div>
      <div className="nv-leaf-tools">
        <div className="nv-papers" aria-label={t.binding}>
          <Papers t={t} seed={seed} pick={pick} selected={file ? undefined : paper} />
          <NvButton variant="ghost" className="nv-paper" aria-pressed={!file && paper === 'poem'} onClick={() => pick('poem')}>
            <span data-poem="true" aria-hidden="true">{t.text.slice(0, 1)}</span>{t.poem}
          </NvButton>
          <NvButton variant="ghost" className="nv-paper" aria-pressed={!!file} disabled={busy} onClick={() => photo.current?.click()}>
            <span><ImageIcon size={20} /></span>{t.own}
          </NvButton>
        </div>
        <input type="file" ref={photo} accept="image/png,image/jpeg,image/webp,image/avif" hidden onChange={event => {
          const selected = event.target.files?.[0]
          event.target.value = ''
          if (selected) void read(selected)
        }} />
        {entry !== 'face' && <NvButton variant="ghost" className="nv-new-chapter-mode" onClick={() => begin('face')}>
          {entry === 'outline' ? b.template : b.blank}<CloseIcon size={16} />
        </NvButton>}
        <form className="nv-leaf-form" onSubmit={e => { e.preventDefault(); void create() }}>
          <label><EditIcon size={16} /><input ref={title} value={name} autoComplete="off" aria-label={label}
            enterKeyHint="done" placeholder={world ? t.createPlace : t.createTitle} disabled={busy} maxLength={120} onChange={e => { setName(e.target.value); if (error === b.needTitle || error === b.noNameYet) setError('') }} /></label>
          <NvButton variant="primary" type="submit" disabled={busy || working}>{saving ? t.saving : world ? t.createWorld : t.createChar}</NvButton>
        </form>
        {linked && <p className="nv-art-note">{t.keepCard}</p>}
        {error && <p role="alert" className="nv-art-error">{error}</p>}
      </div>
    </div>
    {more && <NvSheet title={t.moreWays} closeLabel={t.close} onClose={() => ways(false)}>
      <NvButton variant="row" onClick={() => { begin('outline'); ways(false) }}>
        <BookOpenIcon size={19} /><span>{b.template}<small>{b.templateHint}</small></span>
      </NvButton>
      <NvButton variant="row" onClick={() => { begin('chapter'); ways(false) }}>
        <EditIcon size={19} /><span>{b.blank}<small>{b.blankHint}</small></span>
      </NvButton>
      {assistant && <NvButton variant="row" disabled={working} onClick={() => {
        ways(false)
        if (dirty) void create(true)
        else assistant()
      }}>
        <SparkIcon size={19} /><span>{b.assist}<small>{dirty ? b.workWithDraft : b.assistHint}</small></span>
      </NvButton>}
    </NvSheet>}
    {leaving && <NvSheet title={leaving === 'import' ? b.removeDraft : t.discardLeaf} closeLabel={t.close} onClose={() => setLeaving(undefined)}>
      <NvButton variant="row" onClick={() => setLeaving(undefined)}>{t.keepEditing}</NvButton>
      <NvButton variant="row" danger onClick={() => {
        setLeaving(undefined)
        if (leaving === 'import') upload?.()
        else start(false)
      }}>{leaving === 'import' ? b.discardImport : t.discard}</NvButton>
    </NvSheet>}
  </div>
}

export function Gallery(props: Props) {
  const { cards, t, copy, position, creating, choose, start, art, open, upload, importing } = props
  const [filter, setFilter] = useState(position.current.filter)
  const [search, setSearch] = useState(position.current.search)
  const [show, setShow] = useState(!!search)
  const shelf = useRef<HTMLDivElement>(null)
  const empty = !cards.length
  useLayoutEffect(() => {
    if (shelf.current) shelf.current.scrollTop = position.current.top
  }, [position, creating, empty])
  if (creating || empty) return <FirstPage {...props} empty={empty} />
  const key = search.trim().toLocaleLowerCase()
  const list = cards.filter(c => (filter === 'all' || c.kind === filter) &&
    (!key || [c.name, ...(c.tags ?? [])].some(s => s.toLocaleLowerCase().includes(key))))
  const single = singleRows(list, art)
  return <>
    <div className="nv-gallery-head">
      <h1>{t.gallery}</h1>
      <NvButton variant="icon" aria-label={t.search} aria-pressed={show} onClick={() => { setShow(!show); setSearch('') }}><SearchIcon size={19} /></NvButton>
      <NvButton variant="ghost" disabled={importing} onClick={upload}><FileIcon size={16} />{copy.studioImportDocBtn}</NvButton>
      <NvButton variant="primary" disabled={importing} onClick={() => start(true)}><PlusIcon size={16} />{copy.cardNewBtn}</NvButton>
    </div>
    {show && <input className="nv-index-search" autoFocus type="search" aria-label={t.search}
      placeholder={t.search} value={search} onChange={e => setSearch(e.target.value)} />}
    <div className="nv-index-tabs nv-book-tabs">
      <NvSegmented value={filter} options={[{ id: 'all', label: t.all }, { id: 'character', label: t.characters }, { id: 'world', label: t.worlds }]}
        onChange={next => { setFilter(next); if (next !== 'all') choose(next); shelf.current?.scrollTo(0, 0) }} />
    </div>
    <div className="nv-index-shelf" ref={shelf}>
      {!list.length && <p className="nv-art-note">{key ? t.noResult : filter === 'world' ? t.emptyWorld : t.emptyChar}</p>}
      <div className="nv-art-gallery" data-count={list.length}>
        {list.map(card => <Tile key={card.id} single={single.has(card.id)} card={card} t={t} art={art}
          open={(c, page) => { position.current = { top: shelf.current?.scrollTop ?? 0, filter, search }; open(c, page) }} />)}
      </div>
    </div>
  </>
}
