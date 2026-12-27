import { useState } from 'react'
import type { CardModule, ContextCard, ModuleRoutingMode } from '../bridge/protocol'
import { BookOpenIcon, CheckIcon, ChevronIcon, TrashIcon } from '../components/Icons'
import type { LocaleCopy } from '../i18n/locales'
import { artCopy } from '../i18n/folio'
import { bookCopy } from '../i18n/book'
import { formatTriggerInput, parseTriggerInput } from '../runtime/memoryRouter'
import { resolveModuleRouting } from '../runtime/cardVisibility'
import { NvButton } from '../ui/Primitives'
import { NvSheet } from '../ui/Overlay'
import { getCardModules } from './cardFile'
import type { Folio } from './model'
import { withChapter, type CardChange } from './revision'

const choices: ModuleRoutingMode[] = ['always', 'triggered', 'manual']

export function ChapterPaper({ original, chapter, book, copy, update, remove }: {
  original: ContextCard; chapter: CardModule; book: Folio; copy: LocaleCopy
  update: (change: CardChange) => void; remove: (change: CardChange) => void
}) {
  const b = bookCopy(copy), t = artCopy(copy)
  const [draft, set] = useState(chapter)
  const [words, type] = useState(() => formatTriggerInput(chapter.triggers))
  const [panel, show] = useState<'routing' | 'delete'>()
  const existing = getCardModules(original).some(m => m.id === chapter.id)
  const route = resolveModuleRouting(draft)
  const linked = book.surface?.items.some(p => p.target.kind === 'module' && p.target.ref === chapter.id)
    || book.pages.some(p => p.layers.some(l => l.link?.kind === 'module' && l.link.id === chapter.id))
  const hint = original.kind === 'world' ? b.writeWorld : b.writeChar
  function revise(patch: Partial<CardModule>) {
    const next = { ...draft, ...patch }
    set(next)
    update(withChapter(original, next.id, next))
  }
  const close = () => show(undefined)
  const placeholder = chapter.body ? b.write : hint
  return <>
    <div className="nv-ink-entry">
      <input aria-label={b.title} className="nv-ink-title" value={draft.title} placeholder={b.titleHint}
        onChange={e => revise({ title: e.target.value })} />
      <textarea aria-label={b.body} className="nv-ink-body" value={draft.body} placeholder={placeholder}
        onChange={e => revise({ body: e.target.value })} />
    </div>
    <div className="nv-ink-foot">
      <NvButton variant="ghost" aria-label={b.route} aria-expanded={panel === 'routing'} onClick={() => show('routing')}>
        <BookOpenIcon size={17} /><span>{b[route]}{route === 'triggered' && ' · ' + (draft.triggers?.join('、') || t.noKeywords)}</span><ChevronIcon rotated />
      </NvButton>
      <small>{draft.body.length}{b.lines}</small>
      {existing && <NvButton variant="icon" aria-label={b.remove} onClick={() => show('delete')}><TrashIcon size={17} /></NvButton>}
    </div>
    {panel === 'routing' && <NvSheet title={b.route} closeLabel={t.close} onClose={close}>
      <div className="nv-routing">
        {choices.map(choice => <NvButton variant="row" key={choice} aria-pressed={route === choice} onClick={() => {
          if (route !== choice) revise({ routing: choice, triggers: choice === 'triggered' ? parseTriggerInput(words) : undefined })
        }}>
          <span>{b[choice]}<small>{b[`${choice}Info`]}</small></span>
          {route === choice && <CheckIcon size={18} />}
        </NvButton>)}
        {route === 'triggered' && <>
          <textarea className="nv-art-field" aria-label={b.keywords} placeholder={b.keysHint} value={words} rows={2}
            onChange={e => { type(e.target.value); revise({ triggers: parseTriggerInput(e.target.value) }) }} />
          {!draft.triggers?.length && <p className="nv-reading-help">{b.noWords}</p>}
        </>}
        <NvButton variant="primary" wide onClick={close}>{t.done}</NvButton>
      </div>
    </NvSheet>}
    {panel === 'delete' && <NvSheet title={b.confirmRemove} closeLabel={t.close} onClose={close}>
      {linked && <p className="nv-reading-help">{b.references}</p>}
      <NvButton variant="row" onClick={close}>{copy.actionCancel}</NvButton>
      <NvButton variant="row" danger onClick={() => { close(); remove(withChapter(original, chapter.id)) }}>
        <TrashIcon />{b.removeYes}
      </NvButton>
    </NvSheet>}
  </>
}
