import { useState } from 'react'
import type { Locale } from '../i18n/locales'
import { memoryCopy } from '../i18n/memory'
import { MAX_BODY, MAX_KEYWORDS, MAX_NOTES, type SharedMemory, type SharedNote } from '../runtime/sharedMemory'
import { parseTriggerInput } from '../runtime/memoryRouter'
import { NvButton, NvNotice, NvSection, NvSettingField, NvSwitchRow } from '../ui/Primitives'
import type { PreviewController, PreviewControllerSnapshot } from './mockHost'

type Props = { locale: Locale; sim: PreviewControllerSnapshot; controller: PreviewController }

export function SharedMemoryPage({ locale, sim, controller }: Props) {
  const t = memoryCopy[locale]
  const memory = sim.sharedMemory
  const [editing, setEditing] = useState<{index: number; original: SharedMemory} | null>(null)
  const [armed, setArmed] = useState<{index: number; original: SharedMemory} | null>(null)
  const [failed, setFailed] = useState(false)
  const save = (next: SharedMemory) => {
    const ok = controller.saveSharedMemory(memory, next)
    setFailed(!ok)
    setArmed(null)
    return ok
  }
  const start = (index: number) => { setEditing({ index, original: memory }); setArmed(null); setFailed(false) }
  const selected = armed && armed.original === memory ? armed.index : null
  return <>
    <NvSection hint={t.privacy}>
      <NvSwitchRow title={t.use} description={t.hint} checked={memory.enabled}
        onChange={enabled => save({ ...memory, enabled })} />
      {failed && <NvNotice error>{t.failure}</NvNotice>}
    </NvSection>
    <NvSection caption={t.title + ' · ' + memory.notes.length + '/' + MAX_NOTES}>
      {!memory.notes.length && editing === null && <p className="nv-setting-hint">{t.empty}</p>}
      <div className="nv-memory-tree-list">
        {editing && <NoteEditor {...{ controller, sim, locale }} index={editing.index}
          initial={editing.original.notes[editing.index]} onClose={() => setEditing(null)} />}
        {memory.notes.map((note, index) =>
          <div className="nv-memory-tree-item" key={index}>
            <div className="nv-memory-tree-body">{note.body}</div>
            <div className="nv-memory-tree-head">
              <strong>{note.keywords || t.always}</strong>
              <NvButton variant="ghost" disabled={editing !== null} onClick={() => selected === index ? setArmed(null) : start(index)}>
                {selected === index ? t.cancel : t.edit}
              </NvButton>
              <NvButton variant="ghost" disabled={editing !== null} danger onClick={() =>
                selected === index ? save({ ...memory, notes: memory.notes.filter((_, i) => i !== index) }) : setArmed({ index, original: memory })}>
                {selected === index ? t.confirm : t.remove}
              </NvButton>
            </div>
          </div>)}
      </div>
      {editing === null && (memory.notes.length < MAX_NOTES
        ? <NvButton wide onClick={() => start(memory.notes.length)}>{t.add}</NvButton>
        : <NvNotice>{t.limit}</NvNotice>)}
    </NvSection>
  </>
}

export function NoteEditor({ locale, sim, controller, index, initial, onClose }: Props & {
  index?: number; initial?: SharedNote; onClose: (saved: boolean) => void
}) {
  const t = memoryCopy[locale]
  const [body, setBody] = useState(initial?.body ?? '')
  const [keywords, setKeywords] = useState(initial?.keywords ?? '')
  const [failed, setFailed] = useState(false)
  const memory = sim.sharedMemory
  const [original] = useState(() => JSON.stringify(memory.notes))
  const changed = original !== JSON.stringify(memory.notes)
  const tooLong = body.length > MAX_BODY || keywords.length > MAX_KEYWORDS
  const problem = changed ? t.conflict : (index ?? memory.notes.length) >= MAX_NOTES ? t.limit :
    tooLong ? t.shorten : keywords.trim() && !parseTriggerInput(keywords).length ? t.invalid : ''
  const save = () => {
    if (changed) return
    const notes = [...memory.notes]
    notes[index ?? notes.length] = { body: body.trim(), keywords: keywords.trim() }
    if (controller.saveSharedMemory(memory, { ...memory, notes })) onClose(true)
    else setFailed(true)
  }
  return <div className="nv-module-edit-box">
    <NvSettingField label={t.body + ' · ' + body.length + '/' + MAX_BODY}>
      <textarea className="nv-console-input" rows={3} aria-label={t.body} value={body} placeholder={t.example}
        onChange={e => setBody(e.target.value)} />
    </NvSettingField>
    <NvSettingField label={t.keywords} hint={t.help}>
      <input className="nv-field-input" aria-label={t.keywords} value={keywords} placeholder={t.exampleWords}
        onChange={e => setKeywords(e.target.value)} />
    </NvSettingField>
    {(failed || problem) && <NvNotice error>{problem || t.failure}</NvNotice>}
    <div className="nv-console-row">
      <NvButton variant="primary" disabled={!body.trim() || !!problem} onClick={save}>{t.save}</NvButton>
      <NvButton onClick={() => onClose(false)}>{t.cancel}</NvButton>
    </div>
  </div>
}
