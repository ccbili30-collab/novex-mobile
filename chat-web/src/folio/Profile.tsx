import { useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import type { ContextCard } from '../bridge/protocol'
import { ArrowDownIcon, ArrowUpIcon, BookOpenIcon, ChevronRightIcon, EditIcon, LayersIcon, PlusIcon } from '../components/Icons'
import { MarkdownView } from '../components/MarkdownView'
import type { LocaleCopy } from '../i18n/locales'
import { artCopy } from '../i18n/folio'
import { bookCopy } from '../i18n/book'
import { resolveModuleRouting } from '../runtime/cardVisibility'
import { NvButton } from '../ui/Primitives'
import { NvSheet } from '../ui/Overlay'
import { ExcerptDecision, type Edit } from './BookEditor'
import { Print } from './Print'
import { TitlePlate } from './TitlePlate'
import { getCardModules } from './cardFile'
import { blankChapter, firstEmpty } from './revision'
import { swap, type Folio } from './model'
import type { PreviewController } from '../preview/mockHost'

type Props = { card: ContextCard; copy: LocaleCopy; book: Folio; edit: Edit }
type Target = { id: string }

function heading(raw: string) {
  const i = raw.indexOf('/')
  return {
    group: i > 0 ? raw.slice(0, i).trim() : '',
    name: (i > 0 ? raw.slice(i + 1) : raw).trim(),
  }
}

export function Profile({ card, copy, book, target, edit, position, add, pin }: Props & {
  target?: Target; position: MutableRefObject<number>; add: () => void; pin: (id: string) => void
}) {
  const b = bookCopy(copy), t = artCopy(copy)
  const scroll = useRef<HTMLDivElement>(null)
  const modules = useMemo(() => getCardModules(card), [card])
  const blank = firstEmpty(card)
  const hasStage = !!card.immersiveStage || !!card.compatRenderRules?.length
  const pages = modules.map(m => heading(m.title))
  useLayoutEffect(() => {
    const node = scroll.current
    if (node) node.scrollTop = position.current
  }, [position])
  useLayoutEffect(() => {
    const node = scroll.current
    if (!target || !node) return
    const section = Array.from(node.querySelectorAll<HTMLElement>('[data-preview-module]'))
      .find(el => el.dataset.previewModule === target.id)
    if (!section) return
    const area = node.getBoundingClientRect()
    const rect = section.getBoundingClientRect()
    if (rect.top < area.top || rect.bottom > area.bottom) node.scrollTop += rect.top - area.top - 10
  }, [target])
  return <div className="nv-volume" data-page-motion="next" ref={scroll} onScroll={e => { position.current = e.currentTarget.scrollTop }}>
    <article className="nv-chapters">
      <TitlePlate card={card} book={book} copy={copy} />
      <div className="nv-chapter-inner">
        <NvButton variant="ghost" className="nv-inscription" aria-label={b.editTitle} onClick={() => edit({ mode: 'name' })}>
          <span className="nv-inscription-title">
            <strong>{card.name}</strong>
            <small>{card.kind === 'character' ? t.characters : t.worlds}</small>
            <EditIcon size={17} />
          </span>
          {card.summary && <span className="nv-foreword">{card.summary}</span>}
          {!!card.tags?.length && <span className="nv-index-words">{card.tags.join('　·　')}</span>}
        </NvButton>
        {blank ? <NvButton className="nv-blank-leaf" variant="ghost" onClick={add} data-preview-module={blank.id}>
          <EditIcon size={18} />{b.empty}
        </NvButton> : modules.map((m, i) => {
          const route = resolveModuleRouting(m)
          const { group, name } = pages[i]
          const write = () => edit({ mode: 'chapter', chapter: m })
          const linked = book.surface?.items.find(p => p.target.kind === 'module' && p.target.ref === m.id)?.target
          const artId = linked?.kind === 'module' && linked.art
          const picture = artId && book.pages.find(p => p.id === artId)
          const action = linked ? b.pinned : b.pin
          return <section className="nv-chapter" data-preview-module={m.id} key={m.id}>
            {group && group !== pages[i - 1]?.group && <span className="nv-chapter-group">{group}</span>}
            <h2><NvButton variant="ghost" onClick={write} aria-label={b.edit + ' · ' + (name || b.untitled)}>
              <small>{String(i + 1).padStart(2, '0')}</small><strong>{name || b.untitled}</strong><EditIcon size={16} />
            </NvButton></h2>
            {route !== 'always' && <NvButton className="nv-in-margin" variant="ghost" onClick={write}>
              <BookOpenIcon size={14} /><span>{b[route]}{route === 'triggered' && ' · ' + (m.triggers?.join('、') || t.noKeywords)}</span>
            </NvButton>}
            {picture && <NvButton className="nv-chapter-print" variant="ghost" onClick={() => pin(m.id)}
              aria-label={b.illustration + ' · ' + name}>
              <div className="nv-print-wrap"><Print card={card} book={book} page={picture} labels={t} small /></div>
            </NvButton>}
            {m.body.trim() ? <div className="nv-chapter-prose" onClick={e => {
              if ((e.target as Element).closest('a, button, input, pre, img') || window.getSelection()?.toString()) return
              write()
            }}>
              <MarkdownView messageId={card.id + '-' + m.id} text={m.body} copy={copy} streaming={false} />
            </div> : <NvButton variant="ghost" className="nv-in-margin" onClick={write}>{b.emptyLine}</NvButton>}
            <NvButton variant="ghost" className="nv-pin-line" aria-label={action + ' · ' + (name || b.untitled)}
              onClick={() => pin(m.id)}>{linked ? <LayersIcon size={15} /> : <PlusIcon size={15} />}{action}
              {linked && <ChevronRightIcon size={13} />}</NvButton>
          </section>
        })}
        {hasStage && <div className="nv-colophon">
          <NvButton variant="ghost" onClick={() => edit({ mode: 'stage' })}>
            <BookOpenIcon size={17} /><strong>{b.play}</strong><ChevronRightIcon />
          </NvButton>
        </div>}
      </div>
    </article>
  </div>
}

export function chapterToWrite(card: ContextCard) {
  return firstEmpty(card) ?? blankChapter()
}

export function Directory({ card, copy, controller, close, go, write }: Pick<Props, 'card' | 'copy'> & {
  controller: PreviewController; close: () => void; go: (id: string) => void; write: () => void
}) {
  const b = bookCopy(copy), t = artCopy(copy)
  const [draft, set] = useState<{ original: ContextCard; list: ReturnType<typeof getCardModules> }>()
  const [status, tell] = useState('')
  const [busy, wait] = useState(false)
  const list = draft?.list ?? getCardModules(card)
  const [leaving, leave] = useState(false)
  const [excerpt, decide] = useState(false)
  function cancel() {
    if (busy) return
    if (draft && draft.list !== draft.original.modules) leave(true)
    else close()
  }
  async function save(clear = false) {
    if (!draft || busy) return
    wait(true)
    decide(false)
    const result = await controller.updateCard(card.id, { modules: draft.list, ...(clear ? { summary: '' } : {}) }, draft.original)
    if (result === 'excerpt') { wait(false); decide(true); return }
    if (result === 'ok') close()
    else { wait(false); tell(result === 'changed' ? b.changed : t.saveError) }
  }
  if (excerpt) return <ExcerptDecision copy={copy} cancel={() => decide(false)} accept={() => void save(true)} />
  if (leaving) return <NvSheet title={b.unread} closeLabel={t.close} onClose={() => leave(false)}>
    <NvButton variant="row" onClick={() => leave(false)}>{t.keepEditing}</NvButton>
    <NvButton variant="row" danger onClick={close}>{t.discard}</NvButton>
  </NvSheet>
  return <NvSheet title={copy.cardPreviewTocLabel} closeLabel={t.close} onClose={cancel}>
    <div className="nv-directory">
      {list.map((m, index) => <div key={m.id}>
        <NvButton variant="ghost" disabled={!!draft} onClick={() => go(m.id)}>
          <small>{String(index + 1).padStart(2, '0')}</small><strong>{m.title || b.untitled}</strong>
        </NvButton>
        {draft && <>
          <NvButton variant="icon" aria-label={b.up + ' · ' + (m.title || b.untitled)} disabled={busy || index === 0}
            onClick={() => set({ ...draft, list: swap(list, index, -1) })}><ArrowUpIcon size={17} /></NvButton>
          <NvButton variant="icon" aria-label={b.down + ' · ' + (m.title || b.untitled)} disabled={busy || index === list.length - 1}
            onClick={() => set({ ...draft, list: swap(list, index, 1) })}><ArrowDownIcon size={17} /></NvButton>
        </>}
      </div>)}
    </div>
    {status && <p className="nv-art-error" role="alert">{status}</p>}
    <p className="nv-reading-help">{b.group}</p>
    <div className="nv-directory-foot">
      {draft ? <NvButton variant="primary" disabled={busy} onClick={() => void save()}>{busy ? t.saving : t.save}</NvButton> : <>
        {list.length > 1 && <NvButton variant="ghost" onClick={() => set({ original: card, list })}>{b.order}</NvButton>}
        <NvButton variant="primary" onClick={write}><PlusIcon />{b.next}</NvButton>
      </>}
    </div>
  </NvSheet>
}
