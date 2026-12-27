import { useRef, useState, type ReactNode } from 'react'
import type { CardModule, ContextCard } from '../bridge/protocol'
import type { PreviewController } from '../preview/mockHost'
import { NvOverlay, NvSheet } from '../ui/Overlay'
import { NvButton, NvSubpageBar, NvSwitchRow } from '../ui/Primitives'
import { ChevronRightIcon, ImageIcon, TrashIcon } from '../components/Icons'
import { artCopy } from '../i18n/folio'
import { bookCopy } from '../i18n/book'
import type { LocaleCopy } from '../i18n/locales'
import { isSafeImageUrl, readArtImage } from '../utils/attachments'
import { initialFolio, type Folio } from './model'
import { openingRules, type CardChange } from './revision'
import { Print } from './Print'
import { TitlePlate } from './TitlePlate'
import { ChapterPaper } from './ChapterPaper'
import '../styles/manuscript.css'

export type Focus = { mode: 'name' | 'rules' | 'stage' } | { mode: 'chapter'; chapter: CardModule }
export type Edit = (focus: Focus) => void
interface Props {
  original: ContextCard
  copy: LocaleCopy
  controller: PreviewController
  focus: Focus
  close: (chapter?: string) => void
}

type PageProps = {
  card: ContextCard
  book: Folio
  copy: LocaleCopy
  update: (change: CardChange) => void
}
export function Miniature({ card, book, copy }: Omit<PageProps, 'update'>) {
  return <span className="nv-mini-print nv-print-wrap">
    <Print small labels={artCopy(copy)} card={card} book={book} page={book.pages[0]} />
  </span>
}

// [设计意图] 写名字、章节和开局规则都在同一件作品里完成。焦点页沿用原画与标题，
// 写作时暂收其他入口，让键盘上方仍有完整的一张纸。保留底页和阅读位置，不另建第二份卡。
// 返回、设备返回和保存使用同一出口。没有存好时保留草稿，不能把失败当作一次成功的退出。
export function BookEditor({ original, controller, focus, copy, close }: Props) {
  const t = artCopy(copy), b = bookCopy(copy)
  const [book] = useState(() => controller.art.get(original.id) ?? initialFolio(original))
  const [change, set] = useState<CardChange>({})
  const [notice, tell] = useState('')
  const [leaving, leave] = useState(false)
  const [excerpt, decide] = useState<CardChange>()
  const [busy, working] = useState(false)
  const [reading, processing] = useState(false)
  const saving = useRef(false)
  const changed = Object.keys(change).length > 0
  const title = focus.mode === 'chapter' ? b.chapter : focus.mode === 'name' ? b.about : focus.mode === 'stage' ? b.play : b.rules
  const update = (value: CardChange) => { tell(''); set(old => ({ ...old, ...value })) }
  const cancel = () => {
    if (saving.current) return
    if (changed || reading) leave(true)
    else close()
  }
  async function commit(next = change) {
    if (saving.current || reading) return
    leave(false)
    decide(undefined)
    if (!Object.keys(next).length) { close(); return }
    if (next.name !== undefined && !next.name.trim()) { tell(b.needTitle); return }
    saving.current = true
    working(true)
    try {
      const clean = focus.mode === 'rules' ? { defaults: openingRules(original.defaults, next.defaults ?? {}) } : next
      const status = await controller.updateCard(original.id, clean, original)
      if (status === 'excerpt') { decide(next); return }
      if (status === 'ok') {
        const id = focus.mode === 'chapter' ? focus.chapter.id : undefined
        close(id && next.modules?.some(m => m.id === id) ? id : undefined)
      } else tell(status === 'changed' ? b.changed : t.saveError)
    } catch { tell(t.saveError) }
    finally { saving.current = false; working(false) }
  }
  const card = { ...original, ...change }
  const props = { card, book, copy, update }
  return <NvOverlay label={title} onBack={cancel}>
    <div className="nv-manuscript" data-mode={focus.mode} aria-busy={busy}>
      <NvSubpageBar backLabel={copy.actionCancel} onBack={cancel} title={<>
        <span className="nv-paper-title">{title}</span>
        <span className="nv-paper-compact"><Miniature {...props} /><span>{card.name || title}</span></span>
      </>}
        trailing={<NvButton variant="primary" disabled={busy || reading} onClick={() => void commit()}>{busy ? t.saving : t.save}</NvButton>} />
      <fieldset className="nv-manuscript-paper" disabled={busy}>
        {focus.mode !== 'name' && <div className="nv-page-owner">
          <Miniature {...props} />
          <strong>{original.name}</strong>
          <small>{original.kind === 'character' ? t.characters : t.worlds}</small>
        </div>}
        {focus.mode === 'name' && <Identity {...props} original={original} reading={reading} processing={processing} />}
        {focus.mode === 'rules' && <StoryOptions {...props} />}
        {focus.mode === 'chapter' && <ChapterPaper original={original} chapter={focus.chapter} book={book} copy={copy} update={update}
          remove={next => void commit(next)} />}
        {focus.mode === 'stage' && <StageOptions {...props} />}
      </fieldset>
      {notice && <p className="nv-art-error" role="alert">{notice}</p>}
    </div>
    {leaving && <NvSheet title={b.unread} closeLabel={t.close} onClose={() => leave(false)}>
      <NvButton variant="row" onClick={() => leave(false)}>{t.keepEditing}</NvButton>
      <NvButton variant="row" danger onClick={() => close()}>{t.discard}</NvButton>
      <NvButton wide variant="primary" disabled={reading} onClick={() => void commit()}>{b.saveExit}</NvButton>
    </NvSheet>}
    {excerpt && <ExcerptDecision copy={copy} cancel={() => decide(undefined)} accept={() => void commit({ ...excerpt, summary: '' })} />}
  </NvOverlay>
}

export function ExcerptDecision({ copy, cancel, accept }: { copy: LocaleCopy; cancel: () => void; accept: () => void }) {
  const t = artCopy(copy), b = bookCopy(copy)
  return <NvSheet title={b.intro} closeLabel={t.close} onClose={cancel}>
    <p className="nv-reading-help">{b.secret}</p>
    <NvButton variant="row" onClick={cancel}>{t.keepEditing}</NvButton>
    <NvButton wide variant="primary" onClick={accept}>{b.clearSecret}</NvButton>
  </NvSheet>
}

function Identity({ card, original, book, copy, update, reading, processing }: PageProps & {
  original: ContextCard; reading: boolean; processing: (v: boolean) => void
}) {
  const b = bookCopy(copy), t = artCopy(copy)
  const [tags, setTags] = useState(() => card.tags?.join(', ') ?? '')
  const [failed, fail] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const linked = book.pages.some(p => p.layers.some(l => l.kind === 'image' && l.src === 'cover'))
  const url = isSafeImageUrl(card.coverUrl) ? card.coverUrl : undefined
  async function photo(file: File) {
    processing(true)
    try {
      const image = await readArtImage(file)
      fail(!image)
      if (image) update({ coverUrl: image.url })
    } catch { fail(true) }
    finally { processing(false) }
  }
  return <div className="nv-writing-scroll nv-title-scroll">
    <TitlePlate book={book} card={card} copy={copy} />
    <div className="nv-signature">
      <div>
        <small>{card.kind === 'character' ? t.characters : t.worlds}</small>
        <input value={card.name} aria-label={b.ownName} enterKeyHint="next" placeholder={b.ownName}
          onChange={e => update({ name: e.target.value })} />
        <input aria-label={b.tags} value={tags} placeholder={b.tags} onChange={e => {
          setTags(e.target.value)
          const values = [...new Set(e.target.value.split(/[,，、\n]+/).map(v => v.trim()).filter(Boolean))]
          update({ tags: values.length ? values : undefined })
        }} />
        <small>{b.tagHint}</small>
      </div>
    </div>
    <Passage title={b.intro} body={card.summary} placeholder={b.introHint} hint={b.noteIntro} edit={summary => update({ summary })} />
    <div className="nv-sign-portrait">
      <input type="file" ref={input} hidden accept="image/png,image/jpeg,image/webp,image/avif" onChange={e => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) void photo(file)
      }} />
      <NvButton variant="ghost" disabled={reading} onClick={() => input.current?.click()}>
        {url ? <img draggable={false} alt="" src={url} /> : <ImageIcon size={20} />}
        <span>{url ? b.portraitChange : b.portraitAdd}</span>
      </NvButton>
      {card.coverUrl && !linked && <NvButton variant="icon" disabled={reading} aria-label={b.portraitRemove}
        onClick={() => update({ coverUrl: undefined })}><TrashIcon size={17} /></NvButton>}
      {linked && original.coverUrl !== card.coverUrl && <NvButton variant="ghost"
        disabled={reading} onClick={() => update({ coverUrl: original.coverUrl })}>{t.undo}</NvButton>}
    </div>
    <p className="nv-reading-help">{linked ? b.portraitLinked : b.portraitHint}</p>
    {failed && <p role="alert" className="nv-art-error">{t.badImage}</p>}
  </div>
}

function Passage({ title, body, placeholder, hint, edit }: {
  title: string; body?: string; placeholder: string; hint?: ReactNode; edit: (s: string) => void
}) {
  return <label className="nv-passage">
    <strong>{title}</strong>
    <textarea aria-label={title} rows={3} placeholder={placeholder} value={body ?? ''} onChange={e => edit(e.target.value)} />
    {hint && <small>{hint}</small>}
  </label>
}

function StoryOptions({ card, copy, update }: PageProps) {
  const b = bookCopy(copy), t = artCopy(copy), rules = card.defaults
  const revise = (changes: NonNullable<ContextCard['defaults']>) => update({ defaults: { ...rules, ...changes } })
  return <div className="nv-writing-scroll">
    <p className="nv-reading-help">{b.rulesHint}</p>
    <Passage title={b.style} body={rules?.textStylePrompt} placeholder={b.styleHint} edit={textStylePrompt => revise({ textStylePrompt })} />
    <Passage title={b.each} body={rules?.perTurnPrompt} placeholder={b.eachHint} edit={perTurnPrompt => revise({ perTurnPrompt })} />
    <NvSwitchRow title={b.dice} checked={!!rules?.diceInjectionEnabled} onChange={diceInjectionEnabled => revise({ diceInjectionEnabled })} />
    <NvSwitchRow title={b.ledger} checked={!!rules?.ledgerInjectionEnabled} onChange={ledgerInjectionEnabled => revise({ ledgerInjectionEnabled })} />
    {rules?.realityInjection?.enabled && rules.realityInjection.injectNetworkIp && <p className="nv-reading-help">{t.networkNotice}</p>}
  </div>
}

function StageOptions({ card, copy, update }: PageProps) {
  const b = bookCopy(copy), t = artCopy(copy), stage = card.immersiveStage
  const [confirm, ask] = useState(false)
  return <div className="nv-writing-scroll">
    {stage && <>
      <p className="nv-reading-help">{b.stageInfo.replace('{tools}', String(stage.tools?.length ?? 0))
        .replace('{assets}', String(Object.keys(stage.assets ?? {}).length))}</p>
      <NvButton variant="row" danger onClick={() => ask(true)}><TrashIcon />{b.stageDrop}<ChevronRightIcon /></NvButton>
    </>}
    {!!card.compatRenderRules?.length && <NvSwitchRow title={b.render.replace('{count}', String(card.compatRenderRules.length))}
      checked={card.compatRenderEnabled !== false} onChange={compatRenderEnabled => update({ compatRenderEnabled })} />}
    {confirm && <NvSheet title={b.stageDrop} closeLabel={t.close} onClose={() => ask(false)}>
      <p className="nv-reading-help">{b.stageKeep}</p>
      <NvButton variant="row" onClick={() => ask(false)}>{copy.actionCancel}</NvButton>
      <NvButton variant="row" danger onClick={() => { update({ immersiveStage: undefined }); ask(false) }}>{b.stageDrop}</NvButton>
    </NvSheet>}
  </div>
}
