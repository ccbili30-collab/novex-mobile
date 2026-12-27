import { lazy, Suspense, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { BookOpenIcon, ChevronLeftIcon, ChevronRightIcon, CloseIcon, ContinueIcon, ImageIcon, MoreIcon, QuoteIcon, StopIcon } from '../components/Icons'
import { isStreamingPhase } from '../components/MessageItem'
import { MarkdownView } from '../components/MarkdownView'
import { ThemeContext, useBarContrast } from '../ui/Theme'
import { artCopy } from '../i18n/folio'
import type { LocaleCopy } from '../i18n/locales'
import type { PreviewController, PreviewControllerSnapshot } from '../preview/mockHost'
import { useChatStore, type ChatStore } from '../state/chatStore'
import { resolveActivePath } from '../state/messageTree'
import { NvButton, NvSegmented } from '../ui/Primitives'
import { NvOverlay, NvSheet } from '../ui/Overlay'
import { isSafeImageUrl } from '../utils/attachments'
import { initialFolio } from './model'
import { bodyOf, readable, readingStart } from './reading'
import { QuoteSheet, type QuoteDraft } from './QuoteSheet'
import { ReaderReply, type StoryComposer } from './ReaderReply'
import { useReadingView } from './useReadingView'
import { Print } from './Print'
import { Viewer } from './Viewer'
import '../styles/folio.css'
import '../styles/reader.css'

const Studio = lazy(() => import('./Studio'))
const batch = 16
type ReaderPanel = 'menu' | 'art' | 'quote' | 'view' | 'design' | 'saved'
export default function Reader({ store, copy, sim, controller, composer, close }: {
  composer: StoryComposer
  store: ChatStore; copy: LocaleCopy; sim: PreviewControllerSnapshot; controller: PreviewController; close: (focus?: boolean) => void
}) {
  const t = artCopy(copy)
  const state = useChatStore(store)
  const path = useMemo(() => resolveActivePath(state.messages, state.activeLeafId, state.preferredChildByParent),
    [state.messages, state.activeLeafId, state.preferredChildByParent])
  const entries = useMemo(() => path.filter(readable), [path])
  const albums = useMemo(() => sim.activeSessionCards.filter(c => sim.activeMountedCardIds.includes(c.id)).map(card => ({
    card, book: controller.storyBook(card.id) ?? initialFolio(card),
  })), [controller, sim.activeSessionCards, sim.activeMountedCardIds])
  const books = useMemo(() => sim.cards.filter(c => sim.activeMountedCardIds.includes(c.id)).map(card => ({
    card, book: controller.art.get(card.id) ?? initialFolio(card),
  })), [controller.art, sim.cards, sim.activeMountedCardIds])
  const choices = useMemo(() => albums.flatMap(b => b.book.pages.map(page => ({ ...b, page }))), [albums])
  const illustrated = !!choices[0]?.page.layers.some(l => l.kind === 'image' && !l.hidden)
  const theme = useContext(ThemeContext)
  const [{ mode, place, dark: contrast, size, cursor }, setView] = useReadingView(sim.activeSessionId, illustrated)
  const dark = contrast ?? (theme === 'dark')
  const override = contrast === undefined ? undefined : contrast ? 'dark' : 'light'
  useBarContrast(override)
  const art = choices.find(a => a.card.id === place?.id && a.page.id === place.page) ?? choices[0]
  const scene = mode === 'scene' && !!art
  const [panel, setPanel] = useState<ReaderPanel>()
  const [start] = useState(() => readingStart(entries, cursor, batch))
  const [first, setFirst] = useState(start.first)
  const [current, setCurrent] = useState(start.current)
  const [writing, setWriting] = useState(false)
  const follow = useRef(false)
  const seen = useRef(entries.length)
  const [excerpt, setExcerpt] = useState('')
  const [draft, setDraft] = useState<QuoteDraft>()
  const [selection, setSelection] = useState('')
  const scroll = useRef<HTMLDivElement>(null)
  const dest = useRef<number | undefined>(start.seek)
  const [seek, setSeek] = useState(0)
  const last = entries.length - 1
  const index = Math.min(Math.max(0, current), last)
  const entry = entries[index]
  const bookmark = index < last ? entry?.id : undefined
  useEffect(() => {
    if (cursor !== bookmark) setView({ cursor: bookmark })
  }, [bookmark, cursor, setView])
  const leaf = path.at(-1)
  const notice = leaf?.phase === 'awaiting_approval' ? copy.phaseAwaitingApproval : leaf?.phase === 'error' ? copy.phaseError : ''
  const question = leaf?.askQuestion?.answeredOption ? undefined : leaf?.askQuestion
  const range = scene ? entries.slice(index, index + 1) : entries.slice(first, first + batch)
  const end = first + batch
  const latest = scene ? index === last : end > last
  const currentMessage = entry && path.at(-1)?.id === entry.id
  const canContinue = currentMessage && entry.role === 'assistant' && !sim.isStreaming && !entry.askQuestion &&
    !entry.stageToolCalls?.length && !entry.frames?.length && !isStreamingPhase(entry.phase)
  const dismiss = () => setPanel(undefined)
  const next = (to: number) => {
    dest.current = to
    setSeek(n => n + 1)
    setSelection('')
    setFirst(Math.max(0, Math.min(to, entries.length - batch)))
    setCurrent(to)
  }
  useLayoutEffect(() => {
    if (scene) {
      if (scroll.current) scroll.current.scrollTop = 0
      dest.current = undefined
      return
    }
    if (dest.current === undefined) return
    const el = scroll.current?.querySelector<HTMLElement>('[data-entry="' + dest.current + '"]')
    if (el && scroll.current) scroll.current.scrollTop += el.getBoundingClientRect().top - scroll.current.getBoundingClientRect().top - 18
    dest.current = undefined
  }, [scene, first, index, seek])
  useEffect(() => {
    if (entries.length > seen.current && (follow.current || current < 0 || current === seen.current - 1)) next(last)
    seen.current = entries.length
    if (!sim.isStreaming) follow.current = false
  }, [entries.length, sim.isStreaming, current])
  useEffect(() => {
    const saveSelection = () => {
      const sel = window.getSelection()
      if (sel?.anchorNode && sel.focusNode && scroll.current?.contains(sel.anchorNode) && scroll.current.contains(sel.focusNode)) {
        setSelection(sel.toString().trim())
      }
    }
    document.addEventListener('selectionchange', saveSelection)
    return () => document.removeEventListener('selectionchange', saveSelection)
  }, [])
  function reply() {
    if (composer.hasExtras) { close(true); return }
    follow.current = true
    setWriting(false)
    composer.submit()
  }
  const quote = () => {
    if (!entry) return
    setExcerpt(selection || bodyOf(entry))
    setPanel('quote')
  }
  const style = { '--reader-step': size, '--scene-ratio': art?.page.ratio ?? 1 } as CSSProperties
  return <NvOverlay label={copy.readerTitle} onBack={() => writing ? setWriting(false) : close()} level={40}>
    <div className="nv-reader" data-reader-contrast={override} data-scene={scene} data-opening={!entries.length && !question && !notice} style={style}>
      <header>
        <NvButton variant="icon" aria-label={t.chat} onClick={() => close()}><CloseIcon size={19} /></NvButton>
        {art ? <NvSegmented value={mode} onChange={v => { next(Math.max(0, index)); setView({ mode: v }) }}
          options={[{ id: 'read', label: t.read }, { id: 'scene', label: t.scene }]} /> :
          <strong>{state.sessionTitle}</strong>}
        <NvButton variant="icon" aria-label={t.moreActions} onClick={() => setPanel('menu')}><MoreIcon size={18} /></NvButton>
      </header>
      {scene && <div className="nv-reader-art">
        <button type="button" className="nv-print-wrap" aria-label={t.full} onClick={() => setPanel('view')}>
          <Print book={art.book} card={art.card} page={art.page} labels={t} />
        </button>
        {choices.length > 1 && <NvButton aria-label={t.selectPage} variant="icon" onClick={() => setPanel('art')}><ImageIcon size={18} /></NvButton>}
      </div>}
      <div className="nv-reader-scroll" ref={scroll}
        onScroll={e => {
          if (scene) return
          const el = e.currentTarget
          const y = el.getBoundingClientRect().top + 30
          if (el.scrollTop + el.clientHeight >= el.scrollHeight - 3) {
            setCurrent(Math.min(end - 1, last))
            return
          }
          const near = Array.from(el.querySelectorAll<HTMLElement>('[data-entry]')).find(item => item.getBoundingClientRect().bottom > y)
          if (near && near.dataset.entry) setCurrent(Number(near.dataset.entry))
        }}>
        {!scene && first > 0 && <NvButton className="nv-reader-more" onClick={() => next(Math.max(0, first - batch))}>{t.earlier}</NvButton>}
        {!scene && !first && <div className="nv-reader-title">
          {art && <button type="button" aria-label={t.full} onClick={() => setPanel('view')}>
            <Print card={art.card} page={art.page} book={art.book} labels={t} />
          </button>}
          <h1>{state.sessionTitle}</h1>
        </div>}
        {!entries.length && scene && !art.page.layers.some(l => !l.hidden && l.kind === 'text' && l.bind === 'name') &&
          <div className="nv-reader-name">{art.card.name}</div>}
        {!entries.length && !art && <p className="nv-art-note">{t.noStory}</p>}
        {range.map((m, k) => {
          const who = m.role === 'assistant' ? sim.activeRoles.assistantName : sim.activeRoles.userName
          const text = bodyOf(m)
          const at = scene ? index : first + k
          return <article key={m.id} data-role={m.role} data-entry={at} onClick={() => { setCurrent(at); if (window.getSelection()?.isCollapsed) setSelection('') }}>
            {scene && <div className="nv-reader-byline"><strong>{who}</strong><span>{at + 1} / {entries.length}</span></div>}
            {m.attachments?.filter(a => a.kind === 'image' && isSafeImageUrl(a.previewUrl)).map(a =>
              <img key={a.id} src={a.previewUrl} alt={a.name} draggable={false} loading="lazy" />)}
            {m.role === 'user' ? <p>{text}</p> :
              <MarkdownView messageId={'read-' + m.id} text={text} streaming={isStreamingPhase(m.phase)} copy={copy} />}
          </article>
        })}
        {latest && !sim.isStreaming && question && leaf && <div className="nv-reader-options">
          {question.question && question.question !== leaf.content.trim() && <p>{question.question}</p>}
          {question.options.map((answer, i) => <NvButton key={i} onClick={() => {
            if (composer.hasExtras || composer.text.trim()) { close(true); return }
            follow.current = true
            controller.handleAction({ type: 'answer_question', messageId: leaf.id, answer })
          }}>{answer}</NvButton>)}
        </div>}
        {!scene && end <= last && <NvButton className="nv-reader-more" onClick={() => next(end)}>{t.later}</NvButton>}
      </div>
      {notice && <NvButton className="nv-reader-notice" onClick={() => close()}>{notice} · {t.checkChat}</NvButton>}
      {writing && !sim.isStreaming ? <ReaderReply composer={composer} copy={copy} t={t} send={reply} fold={() => setWriting(false)} /> :
      <footer>
        {scene && entries.length > 1 ? <NvButton variant="icon" aria-label={t.prevLine} disabled={index < 1}
          onClick={() => next(index - 1)}><ChevronLeftIcon size={20} /></NvButton> :
          <span className="nv-reader-count">{entries.length ? (index + 1) + ' / ' + entries.length : ''}</span>}
        <NvButton variant="primary" className="nv-reader-speak" onClick={() => {
          if (composer.hasExtras || notice || sim.isStreaming) close(true)
          else { next(Math.max(last, 0)); setWriting(true) }
        }}>{sim.isStreaming || composer.hasExtras || notice ? t.checkChat : !entries.length ? t.begin : t.speak}</NvButton>
        {sim.isStreaming ? <NvButton variant="icon" aria-label={copy.previewStopLabel} onClick={() => controller.stopActiveRun()}><StopIcon /></NvButton> :
          !latest ? <NvButton variant="icon" aria-label={t.nextLine} onClick={() => next(scene ? index + 1 : end)}><ChevronRightIcon size={20} /></NvButton> :
          canContinue ? <NvButton variant="icon" aria-label={copy.actionContinue} title={copy.actionContinue}
            onClick={() => controller.handleAction({ type: 'continue_generation', messageId: entry.id })}><ContinueIcon size={19} /></NvButton> :
            <span />}
      </footer>}
    </div>
    {panel === 'view' && art && <Viewer {...art} t={t} close={dismiss} />}
    {panel === 'menu' && <NvSheet title={copy.readerTitle} closeLabel={t.close} onClose={dismiss}>
      <div className="nv-reader-settings">
        <NvButton disabled={size <= -2} aria-label={t.smaller} onClick={() => setView({ size: size - 1 })}>A−</NvButton>
        <span>{size > 0 ? '+' : ''}{size}</span>
        <NvButton disabled={size >= 5} aria-label={t.bigger} onClick={() => setView({ size: size + 1 })}>A+</NvButton>
        {contrast !== undefined && <NvButton variant="ghost" onClick={() => setView({ dark: undefined })}>{t.followStyle}</NvButton>}
        <NvButton active={dark} onClick={() => setView({ dark: !dark })}>{dark ? t.readingLight : t.readingNight}</NvButton>
      </div>
      {entry && (selection || bodyOf(entry)) && <NvButton variant="row" onClick={quote}><QuoteIcon />{t.excerpt}</NvButton>}
      {choices.length > 1 && <NvButton variant="row" onClick={() => setPanel('art')}><ImageIcon />{t.selectPage}</NvButton>}
      {entry && <NvButton variant="row" onClick={() => { next(last); dismiss() }}><BookOpenIcon />{t.latest}</NvButton>}
    </NvSheet>}
    {panel === 'art' && <NvSheet title={t.selectPage} closeLabel={t.close} onClose={dismiss}>
      <div className="nv-reader-pick">{choices.map(({ card, page, book }) =>
        <button type="button" key={card.id + page.id} aria-pressed={page === art.page}
          onClick={() => { setView({ place: { id: card.id, page: page.id } }); dismiss() }}>
          <Print small labels={t} page={page} book={book} card={card} />
          <span>{card.name} · {page.title || t.first}</span>
        </button>)}</div>
    </NvSheet>}
    {panel === 'quote' && <QuoteSheet t={t} copy={copy} excerpt={excerpt} books={books} close={dismiss}
      create={value => { setDraft(value); setPanel('design') }} />}
    {panel === 'design' && draft && <Suspense fallback={null}>
      <Studio t={t} art={controller.art} card={draft.card} cards={sim.cards}
        {...(draft.fresh ? { seed: draft.book } : { append: draft.book })}
        first={draft.book.pages.at(-1)?.id} close={id => {
          if (id) {
            const book = controller.art.get(draft.card.id)!
            setDraft({ ...draft, book })
            setPanel('saved')
            return
          }
          setDraft(undefined)
          dismiss()
        }} />
    </Suspense>}
    {panel === 'saved' && draft && <Viewer card={draft.card} book={draft.book} page={draft.book.pages[0]}
      t={t} close={() => { setDraft(undefined); dismiss() }} />}
  </NvOverlay>
}
