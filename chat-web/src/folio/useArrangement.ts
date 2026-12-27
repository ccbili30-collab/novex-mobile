import { useEffect, useMemo, useRef, useState } from 'react'
import { registerNativeBackHandler } from '../bridge/nativeHost'
import type { ContextCard } from '../bridge/protocol'
import type { ArtCopy } from '../i18n/folio'
import { initialFolio, imagePage, uid, type Folio } from './model'
import { place, sizeOfPage, viewOf, type Placed, type Surface, type Target } from './placement'
import type { ArtAccess } from './shelf'

export type Panel = 'add' | 'create' | 'format' | 'note' | 'read' | 'card' | 'module' | 'page' | 'image' | 'look' | 'leave' | 'missing'
type Session = { base: Folio; previous?: Folio; undo: Folio[]; now: Folio; redo: Folio[] }
type Size = Pick<Placed, 'w' | 'h'>

// [设计意图] 布置只在当前卡里产生草稿。保存前所有操作均可撤销，提交走画页的同一条路径。
// 按下移除只丢掉一个位置，图片原页、原卡和原章节均保留。失效目标也保留其位置等待重新连接。
export function useArrangement(card: ContextCard, art: ArtAccess, t: ArtCopy, active: boolean) {
  const stored = art.get(card.id)
  const base = useMemo(() => stored ?? initialFolio(card), [stored, card])
  const [draft, setDraft] = useState<Session>()
  const [selection, select] = useState<string>()
  const [panel, show] = useState<Panel>()
  const [message, hint] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [focus, bring] = useState<string>()
  const saving = useRef(false)
  const book = draft?.now ?? base
  const surface = useMemo(() => viewOf(book), [book])
  const chosen = surface.items.find(p => p.id === selection)
  function session(): Session { return draft ?? { base, previous: stored, undo: [], now: base, redo: [] } }
  function begin(id?: string) {
    if (saving.current) return
    setDraft(session())
    hint('')
    select(id)
  }
  function close() {
    show(undefined)
    if (!draft) select(undefined)
  }
  function end() {
    setDraft(undefined)
    select(undefined)
    show(undefined)
    hint('')
  }
  function leave() {
    if (saving.current) return
    if (draft && draft.base !== draft.now) show('leave')
    else end()
  }
  useEffect(() => {
    if (draft && active) return registerNativeBackHandler(() => { leave(); return true }, 26)
  })
  function change(next: Surface, source: Folio = book) {
    if (saving.current) return
    const d = session()
    setDraft({ ...d, now: { ...source, surface: next }, undo: [...d.undo.slice(-39), d.now], redo: [] })
    hint('')
  }
  function history(step: 'undo' | 'redo') {
    if (saving.current || !draft) return
    const other = step === 'undo' ? 'redo' : 'undo'
    const now = draft[step].at(-1)
    if (!now) return
    setDraft({ ...draft, [step]: draft[step].slice(0, -1), now, [other]: [...draft[other], draft.now] })
    select(undefined)
    hint('')
  }
  async function save() {
    if (!draft || saving.current) return
    if (draft.base === draft.now) { end(); return }
    saving.current = true
    setWaiting(true)
    show(undefined)
    try {
      const status = await art.save(card.id, draft.now, draft.previous)
      if (status === 'ok') end()
      else hint(status === 'changed' ? t.surfaceConflict : t.saveError)
    } catch { hint(t.saveError) }
    finally { saving.current = false; setWaiting(false) }
  }
  function insert(target: Target, size: Size = { w: 2, h: 2 }, source = book) {
    const p = chosen ? { ...chosen, target } : place(surface.items, uid(), target, size)
    if (!p) { hint(t.surfaceFull); show(undefined); return }
    const items = chosen ? surface.items.map(old => old === chosen ? p : old) : [...surface.items, p]
    change({ ...surface, items }, source)
    select(p.id)
    bring(p.id)
    show(undefined)
  }
  function image(src: string, ratio: number, data?: string) {
    const next = imagePage(book, src, ratio, data)
    insert({ kind: 'page', ref: next.page.id }, sizeOfPage(next.page), next.book)
  }
  function remove() {
    if (!chosen) return
    change({ ...surface, items: surface.items.filter(p => p !== chosen) })
    show(undefined)
    select(undefined)
  }
  function add(next: Panel = 'add') { select(undefined); show(next) }
  return { book, surface, chosen, message, panel, focus, waiting, editing: !!draft, undo: !!draft?.undo.length,
    redo: !!draft?.redo.length, bring, begin, select, show, hint, close, end, leave, change, history, save, insert, image, remove, add }
}

export type Arrangement = ReturnType<typeof useArrangement>
