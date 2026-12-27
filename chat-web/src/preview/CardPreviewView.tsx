import { getCardModules } from '../folio/cardFile'
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { registerNativeBackHandler } from '../bridge/nativeHost'
import type { ContextCard } from '../bridge/protocol'
import {
  BookOpenIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, CloseIcon, CopyIcon, DownloadIcon, EditIcon, ExpandIcon,
  LayersIcon, MoreIcon, PaletteIcon, PlusIcon, SlidersIcon, SparkIcon, TrashIcon,
} from '../components/Icons'
import { artCopy } from '../i18n/folio'
import { bookCopy } from '../i18n/book'
import type { LocaleCopy } from '../i18n/locales'
import { NvButton, NvSegmented, NvSubpageBar } from '../ui/Primitives'
import { NvSheet } from '../ui/Overlay'
import { LazyStudio, type StartPage } from '../folio/Gallery'
import type { Link } from '../folio/model'
import { exportPrint } from '../folio/paint'
import { Profile, Directory, chapterToWrite } from '../folio/Profile'
import { BookEditor, type Focus } from '../folio/BookEditor'
import { ArtWash, Print } from '../folio/Print'
import { Pager, Viewer } from '../folio/Viewer'
import { PieceGrid } from '../folio/PieceGrid'
import { firstEmpty } from '../folio/revision'
import { useArrangement } from '../folio/useArrangement'
import { ArrangementDock, ArrangementSheets } from '../folio/ArrangementTools'
import type { PreviewController } from './mockHost'
import '../styles/face.css'

// [设计意图] 作品是一张可以连续向下翻的卡。封面、链接与摘录共用原稿，设定只在主动进入后显示。
// 进入另一张作品记住返回位置，翻看和摆放都不改变当前对话，也不会运行互动卡的程序。
// 写作和阅读共享当前章节，编辑器暂时覆盖当前页以容纳键盘，退出后仍在这里。
// 即使以后开放更复杂的画页，也不能让未展示的设定随画面出现在故事里。
export function CardPreviewView({ card, controller, first, firstY, hasParent, active, isMountedHere, copy, onBack, entry, onCopy, onAiEdit,
  onDelete, onToggleMount, onStartChat, onLinked, onResume }: {
  card: ContextCard; controller: PreviewController; first?: string; firstY: number; hasParent: boolean; active: boolean; isMountedHere: boolean; copy: LocaleCopy
  onBack: () => void; entry: StartPage; onCopy: (card: ContextCard) => void; onAiEdit?: () => void; onDelete: () => Promise<boolean>; onToggleMount: () => Promise<boolean>
  onStartChat: () => void; onLinked: (id: string, from: string, y: number) => void; onResume: (id: string) => void
}) {
  const t = artCopy(copy), b = bookCopy(copy)
  const [panel, setPanel] = useState<'more' | 'design' | 'viewer' | 'stories' | 'contents' | 'share' | 'detach'>()
  const [profile, setProfile] = useState(entry !== 'face')
  const [target, setTarget] = useState<{ id: string }>()
  const [writer, setWriter] = useState<{ original: ContextCard; focus: Focus } | undefined>(() =>
    entry === 'chapter' ? { original: card, focus: { mode: 'chapter', chapter: chapterToWrite(card) } } : undefined)
  const reading = useRef(0)
  const [removing, setRemoving] = useState(false)
  const [armed, setArmed] = useState(false)
  const [notice, setNotice] = useState('')
  const [looking, setLooking] = useState(false)
  const [reveal, setReveal] = useState(false)
  const [current, setCurrent] = useState(first)
  const [zoom, setZoom] = useState<string>()
  const start = useRef<{ x: number; y: number }>()
  const scroll = useRef<HTMLDivElement>(null)
  const position = useRef(firstY)
  const a = useArrangement(card, controller.art, t, active)
  const { book, surface, editing } = a
  const page = (!editing && !looking && book.pages.find(p => p.id === current)) || book.pages[0]
  const zoomPage = book.pages.find(p => p.id === zoom) ?? page
  const solo = !editing && !book.surface && !surface.items.length
  const hasLinks = page.layers.some(l => !l.hidden && l.link)
  const snapshot = controller.getSnapshot()
  const stories = snapshot.sessions.filter(s => !s.archived && !s.isWork && s.mountedCards.some(c => c.id === card.id))
    .sort((x, y) => y.updatedAtMs - x.updatedAtMs)

  useLayoutEffect(() => { if (!profile && !a.focus && scroll.current) scroll.current.scrollTop = position.current }, [profile])
  useEffect(() => {
    if (!active || !profile) return
    return registerNativeBackHandler(() => { setProfile(false); return true }, 25)
  }, [active, profile])

  useEffect(() => {
    if (active && looking) return registerNativeBackHandler(() => { setLooking(false); return true }, 27)
  }, [active, looking])

  function close() { setPanel(undefined); setArmed(false) }
  function go(id: string) {
    setCurrent(id)
    setNotice('')
    setReveal(false)
  }
  function edit(focus: Focus) { close(); setNotice(''); setWriter({ original: card, focus }) }
  function addChapter() { edit({ mode: 'chapter', chapter: chapterToWrite(card) }) }
  function chapter(id: string) { close(); setProfile(true); setTarget({ id }) }
  function switchView(side: 'face' | 'profile') {
    setNotice('')
    setTarget(undefined)
    setProfile(side === 'profile')
  }
  function pin(id: string) {
    const item = surface.items.find(p => p.target.kind === 'module' && p.target.ref === id)
    switchView('face')
    go(book.pages[0].id)
    if (item) { a.begin(item.id); a.bring(item.id) }
    else a.insert({ kind: 'module', ref: id }, { w: 2, h: 1 })
  }
  async function changeAttachment() {
    setRemoving(true)
    try {
      const ok = await onToggleMount()
      setNotice(!ok ? t.saveError : isMountedHere ? b.detached : copy.cardAttachedToast)
    } catch { setNotice(t.saveError) }
    finally { setRemoving(false); close() }
  }
  async function duplicate() {
    if (removing) return
    setRemoving(true)
    try {
      const result = await controller.duplicateCard(card.id, card.name + ' · ' + b.copyName)
      if (!result) throw new Error()
      onCopy(result)
    } catch { close(); setNotice(t.saveError) }
    finally { setRemoving(false) }
  }
  function view(id: string) { setZoom(id); setPanel('viewer') }
  function jump(link: Link) {
    close()
    setNotice('')
    if (looking && link.kind === 'page' && book.pages.some(p => p.id === link.id)) { view(link.id); return }
    setLooking(false)
    if (link.kind === 'story') { setPanel('stories'); return }
    if (link.kind === 'page' && book.pages.some(p => p.id === link.id)) { go(link.id); scroll.current?.scrollTo(0, 0); return }
    if (link.kind === 'module' && getCardModules(card).some(m => m.id === link.id)) {
      chapter(link.id); return
    }
    if (link.kind === 'card' && snapshot.cards.some(c => c.id === link.id)) {
      if (link.id === card.id) scroll.current?.scrollTo(0, 0)
      else onLinked(link.id, page.id, position.current)
      return
    }
    setNotice(t.missingLink)
  }
  async function downloadFace() {
    if (!scroll.current || !surface.items.length) return
    const root = scroll.current
    close()
    setNotice(t.exporting)
    try {
      const { exportFace } = await import('../folio/artwork')
      await exportFace(root, card, book, snapshot.cards, controller.art, t)
      setNotice('')
    } catch (err) {
      setNotice(err instanceof Error && (err.message === t.tooHigh || err.message === t.exportMissing) ? err.message : t.exportError)
    }
  }
  async function download() {
    close()
    setNotice(t.exporting)
    try { await exportPrint(card, book, page); setNotice('') } catch { setNotice(t.exportError) }
  }
  function play() {
    if (!stories.length) onStartChat()
    else if (stories.length === 1) onResume(stories[0].id)
    else setPanel('stories')
  }
  return <div className="nv-card-detail-view nv-art-detail" data-side={profile ? 'profile' : 'face'}>
    {looking ? <NvButton className="nv-appreciate-exit" variant="icon" aria-label={b.leaveArt}
      onClick={() => setLooking(false)}><CloseIcon size={18} /></NvButton> : editing ? <NvSubpageBar backLabel={copy.actionCancel} onBack={a.leave} title={t.layoutName}
      trailing={<div className="nv-art-actions">
        <NvButton variant="icon" aria-label={t.undo} disabled={!a.undo || a.waiting} onClick={() => a.history('undo')}><ChevronLeftIcon /></NvButton>
        <NvButton variant="icon" aria-label={t.redo} disabled={!a.redo || a.waiting} onClick={() => a.history('redo')}><ChevronRightIcon /></NvButton>
        <NvButton variant="primary" disabled={a.waiting} onClick={() => void a.save()}>{a.waiting ? t.saving : t.save}</NvButton>
      </div>} /> :
      <NvSubpageBar backLabel={hasParent ? t.exit : t.gallery}
        title={<div className="nv-book-tabs">
          <NvSegmented value={profile ? 'profile' : 'face'} options={[{ id: 'face', label: b.face }, { id: 'profile', label: t.profile }]}
            onChange={switchView} />
        </div>}
        onBack={onBack}
        trailing={<div className="nv-art-actions">
          {!profile && !solo && <NvButton variant="icon" aria-label={b.appreciate} onClick={() => {
            setLooking(true); setReveal(false); setNotice('')
          }}><ExpandIcon size={17} /></NvButton>}
          <NvButton variant="icon" aria-label={copy.cardPreviewMoreLabel} onClick={() => setPanel('more')}><MoreIcon size={21} /></NvButton>
        </div>} />}
    {profile ? <Profile pin={pin} card={card} copy={copy} book={book} edit={edit} add={addChapter} target={target} position={reading} /> :
      <div className="nv-face-scroll" data-page-motion={editing ? undefined : "previous"} ref={scroll} data-solo={solo} data-looking={looking} data-tone={surface.tone} data-arrange={editing} onScroll={e => { position.current = e.currentTarget.scrollTop }}>
        {solo && <ArtWash card={card} book={book} page={page} labels={t} />}
        <div className="nv-face-page" data-frame={surface.cover}>
          <div className={solo ? 'nv-jacket nv-print-wrap' : 'nv-jacket'} onClick={() => editing ? a.show('look') : view(page.id)}
            onTouchStart={e => {
              const p = e.touches[0]
              start.current = e.touches.length === 1 && p ? { x: p.clientX, y: p.clientY } : undefined
            }}
            onTouchEnd={e => {
              const p = e.changedTouches[0]
              if (!p || !start.current || editing || looking) return
              const dx = start.current.x - p.clientX
              if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(start.current.y - p.clientY)) {
                const next = book.pages[book.pages.indexOf(page) + (dx > 0 ? 1 : -1)]
                if (next) go(next.id)
              }
              start.current = undefined
            }}>
            <Print labels={t} card={card} book={book} page={page} link={editing ? undefined : jump} reveal={reveal} />
          </div>
          {!editing && !looking && (hasLinks || book.pages.length > 1) && <div className="nv-jacket-bar">
            <Pager book={book} page={page} t={t} go={go} />
            {hasLinks && <NvButton variant="ghost" aria-pressed={reveal} onClick={() => setReveal(!reveal)}>{t.adjustLink}</NvButton>}
          </div>}
          <PieceGrid a={a} readOnly={looking} card={card} cards={snapshot.cards} t={t} art={controller.art} jump={jump} view={view} />
          {solo && <div className="nv-edition-caption">
            <NvButton variant="ghost" className="nv-art-signature" aria-label={b.editTitle} onClick={() => edit({ mode: 'name' })}>
              <small>{card.kind === 'world' ? t.worlds : t.characters}</small>
              <strong>{card.name}</strong><EditIcon size={16} />
            </NvButton>
            <NvButton variant="icon" aria-label={t.full} onClick={() => view(page.id)}><ExpandIcon size={18} /></NvButton>
          </div>}
        </div>
      </div>}
    {!looking && (a.message || notice || editing) && <p className="nv-art-note" role="status">{a.message || notice || t.surfaceHint}</p>}
    {!looking && !editing && card.defaults?.realityInjection?.enabled && card.defaults.realityInjection.injectNetworkIp &&
      <p className="nv-art-note">{t.networkNotice}</p>}
    {looking ? null : editing ? <ArrangementDock a={a} t={t} copy={copy} /> :
      <div className="nv-face-dock nv-edition-dock">
        {profile ? <>
          <NvButton variant="ghost" onClick={() => edit({ mode: 'rules' })}><SlidersIcon size={18} />{b.rules}</NvButton>
          {firstEmpty(card) ? <>
            <NvButton variant="ghost" onClick={() => edit({ mode: 'name' })}><EditIcon size={18} />{b.intro}</NvButton>
            {onAiEdit && <NvButton variant="ghost" onClick={onAiEdit}><SparkIcon size={18} />{b.ask}</NvButton>}
          </> : <>
            <NvButton variant="ghost" onClick={() => setPanel('contents')}><BookOpenIcon size={18} />{b.contents}</NvButton>
            <NvButton variant="ghost" onClick={addChapter}><PlusIcon size={18} />{b.next}</NvButton>
          </>}
        </> : <>
          <NvButton variant="ghost" onClick={() => setPanel('design')}><PaletteIcon size={18} />{page === book.pages[0] ? t.editCover : t.editPage}</NvButton>
          <NvButton variant="ghost" onClick={() => { setNotice(''); a.begin() }}><LayersIcon size={18} />{t.arrange}</NvButton>
          <NvButton variant="ghost" onClick={() => a.add()}><PlusIcon size={18} />{t.place}</NvButton>
        </>}
        <NvButton variant="primary" onClick={play}>{stories.length ? t.continueStory : copy.cardStartChatBtn}</NvButton>
      </div>}
    <ArrangementSheets a={a} readOnly={looking} t={t} copy={copy} card={card} cards={snapshot.cards} art={controller.art} />
    {panel === 'design' && <Suspense fallback={null}>
      <LazyStudio card={card} cards={snapshot.cards} art={controller.art} t={t} first={page.id}
        close={id => { if (id) go(id); close() }} />
    </Suspense>}
    {panel === 'viewer' && <Viewer card={card} book={book} page={zoomPage} t={t} close={close} jump={jump} />}
    {panel === 'stories' && <NvSheet title={t.chooseStory} closeLabel={t.close} onClose={close}>
      {stories.map(s => <NvButton variant="row" key={s.id} onClick={() => { close(); onResume(s.id) }}>
        <span>{s.title}<small>{s.preview}</small></span>
      </NvButton>)}
      <NvButton wide variant="primary" onClick={() => { close(); onStartChat() }}><PlusIcon />{copy.cardStartChatBtn}</NvButton>
    </NvSheet>}
    {writer && <BookEditor {...writer} controller={controller} copy={copy} close={id => {
      setWriter(undefined)
      if (id) chapter(id)
    }} />}
    {panel === 'contents' && <Directory controller={controller} card={card} copy={copy} close={close} go={chapter} write={addChapter} />}
    {panel === 'share' && <NvSheet title={b.sharing} closeLabel={t.close} onClose={close}>
      {!profile && !!surface.items.length && <NvButton variant="row" disabled={notice === t.exporting} onClick={() => void downloadFace()}>
        <DownloadIcon /><span>{t.faceExport}<small>{t.faceExportNote}</small></span>
      </NvButton>}
      <NvButton variant="row" onClick={() => void download()}><DownloadIcon />{t.export}</NvButton>
      <NvButton variant="row" onClick={() => { close(); controller.exportCardsJson([card.id]) }}><DownloadIcon />{card.immersiveStage?.bundleId ? t.artOnly : t.artExport}</NvButton>
      <p className="nv-art-note">{card.immersiveStage?.bundleId ? t.noBundle : t.artExportNote}</p>
    </NvSheet>}
    {panel === 'detach' && <NvSheet title={b.attachOff} closeLabel={t.close} onClose={() => { if (!removing) close() }}>
      <p className="nv-reading-help">{b.attachedKeep}</p>
      <NvButton variant="row" disabled={removing} onClick={close}>{copy.actionCancel}</NvButton>
      <NvButton variant="row" danger disabled={removing} onClick={() => void changeAttachment()}>{b.attachOff}</NvButton>
    </NvSheet>}
    {panel === 'more' && <NvSheet title={card.name} closeLabel={t.close} onClose={() => { if (!removing) close() }}>
      <fieldset className="nv-card-commands" disabled={removing}>
        <NvButton variant="row" onClick={() => edit({ mode: 'name' })}><EditIcon />{b.about}</NvButton>
        {!profile && <NvButton variant="row" onClick={() => { close(); switchView('profile') }}><BookOpenIcon />{t.editProfile}</NvButton>}
        <NvButton variant="row" onClick={() => edit({ mode: 'rules' })}><SlidersIcon />{b.rules}</NvButton>
        {onAiEdit && <NvButton variant="row" onClick={() => { close(); onAiEdit() }}><SparkIcon />{b.editWith}</NvButton>}
        <NvButton variant="row" aria-pressed={isMountedHere} onClick={() => {
          if (isMountedHere && snapshot.staleMountedCardIds.includes(card.id)) setPanel('detach')
          else void changeAttachment()
        }}>
          {isMountedHere ? <CheckIcon /> : <PlusIcon />}{isMountedHere ? b.attachOff : copy.cardAttachToCurrentBtn}
        </NvButton>
        {stories.length > 0 && <NvButton variant="row" onClick={() => { close(); onStartChat() }}><PlusIcon />{copy.cardStartChatBtn}</NvButton>}
        <NvButton variant="row" onClick={() => setPanel('share')}><DownloadIcon />{b.sharing}</NvButton>
        <NvButton variant="row" onClick={() => void duplicate()}><CopyIcon />{b.take}</NvButton>
      </fieldset>
      {armed && (stories.length > 0 || !!card.immersiveStage) &&
        <p className="nv-art-note" role="status">{t.keepStory}</p>}
      <NvButton variant="row" danger disabled={removing} onClick={async () => {
        if (!armed) { setArmed(true); return }
        setRemoving(true)
        if (!(await onDelete())) {
          setRemoving(false)
          close()
          setNotice(copy.cardDeleteFailed)
        }
      }}><TrashIcon />{armed ? copy.cardPreviewDeleteConfirm : t.deleteCard}</NvButton>
    </NvSheet>}
  </div>
}
