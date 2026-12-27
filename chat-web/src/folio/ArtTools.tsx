import { getCardModules } from './cardFile'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ContextCard } from '../bridge/protocol'
import type { ArtCopy } from '../i18n/folio'
import { NvButton, NvSliderRow } from '../ui/Primitives'
import { NvSheet } from '../ui/Overlay'
import { ImageIcon, PlusIcon, CheckIcon } from '../components/Icons'
import { isSafeImageUrl, readArtImage } from '../utils/attachments'
import { inks, layerText, stockUrl, type Folio, type Ink, type Layer, type Link, type Page, type Stock } from './model'

export function Row({ children }: { children: ReactNode }) {
  return <div className="nv-art-row" data-dense={Array.isArray(children) && children.flat().length >= 5}>{children}</div>
}

export function InkRow({ t, value, change }: { t: ArtCopy; value?: Ink; change: (v: Ink) => void }) {
  return <Row>{inks.map(key => {
    const label = t[('ink' + key.charAt(0).toUpperCase() + key.slice(1)) as keyof ArtCopy]
    const style = { backgroundColor: 'var(--nv-ink-' + key + ')' }
    return <NvButton className="nv-art-chip" key={key} aria-label={label} title={label} aria-pressed={value === key}
      onClick={() => change(key)}><span style={style} /></NvButton>
  })}</Row>
}

export function Slider({ label, value, min = 0, max = 1, change }: {
  label: string; value: number; min?: number; max?: number; change: (n: number) => void
}) {
  const f = min < 0 ? 1 : 100
  return <NvSliderRow label={label} min={min * f} max={max * f} value={Math.round(value * f)} step={1}
    valueLabel={Math.round(value * f) + (f === 1 ? '°' : '%')} onChange={v => change(v / f)} />
}

export function PickImage({ t, cover, selected, onPick, textOption, onBusy }: {
  t: ArtCopy; cover?: string; selected?: string; textOption?: boolean; onBusy?: (busy: boolean) => void
  onPick: (src: Stock | 'cover' | 'file' | 'bare', ratio: number, url?: string, preview?: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)
  useEffect(() => () => { ++seq.current }, [])
  const select: typeof onPick = (...args) => {
    ++seq.current
    setFailed(false)
    onBusy?.(false)
    setBusy(false)
    onPick(...args)
  }
  const selectFile = async (file: File) => {
    const id = ++seq.current
    onBusy?.(true)
    setBusy(true)
    const data = await readArtImage(file, textOption)
    if (id !== seq.current) return
    onBusy?.(false)
    setBusy(false)
    if (data) select('file', data.ratio, data.url, data.preview)
    else setFailed(true)
  }
  return <>
    <input type="file" accept="image/png,image/webp,image/jpeg,image/avif" hidden ref={input} onChange={event => {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (file) void selectFile(file)
    }} />
    <div className="nv-art-pick">
      <NvButton className="nv-art-pick-item" active={selected === 'file'} disabled={busy} onClick={() => input.current?.click()}>
        <span><ImageIcon size={25} /><PlusIcon /></span>{t.own}
      </NvButton>
      {cover && isSafeImageUrl(cover) && <NvButton className="nv-art-pick-item" active={selected === 'cover'} onClick={e => {
        const img = e.currentTarget.querySelector('img')
        if (img?.naturalHeight) select('cover', img.naturalWidth / img.naturalHeight)
        else setFailed(true)
      }}><img alt="" referrerPolicy="no-referrer" src={cover} draggable={false} />{t.original}</NvButton>}
      {(['falcon', 'pass'] as const).map(k => <NvButton key={k} className="nv-art-pick-item" active={selected === k}
        onClick={() => select(k, k === 'falcon' ? 2 / 3 : 1.5)}>
        <img alt="" src={stockUrl(k, true)} draggable={false} />{t[k]}
      </NvButton>)}
      {textOption && <NvButton className="nv-art-pick-item" active={selected === 'bare'} onClick={() => select('bare', .75)}>
        <span className="nv-art-sample-type">{t.text}</span>{t.bare}
      </NvButton>}
    </div>
    {failed && <p role="alert" className="nv-art-error">{t.badImage}</p>}
  </>
}

export function Caption({ t, layer, card, close, done }: {
  t: ArtCopy; layer?: Layer; card: ContextCard; close: () => void
  done: (value: string, bind?: 'name' | 'summary') => void
}) {
  const [bind, setBind] = useState(layer?.kind === 'text' ? layer.bind : undefined)
  const [value, setValue] = useState(layer ? layerText(layer, card) : '')
  return <NvSheet title={t.caption} closeLabel={t.close} onClose={close}>
    <Row>
      <NvButton active={!bind} onClick={() => setBind(undefined)}>{t.custom}</NvButton>
      <NvButton active={bind === 'name'} onClick={() => setBind('name')}>{t.name}</NvButton>
      {card.summary && <NvButton active={bind === 'summary'} onClick={() => setBind('summary')}>{t.summary}</NvButton>}
    </Row>
    <textarea className="nv-art-field" aria-label={t.caption} rows={4} value={bind ? card[bind] : value}
      readOnly={!!bind} maxLength={2000} placeholder={t.caption} onChange={e => setValue(e.target.value)} />
    <p className="nv-art-note">{bind ? t.follow : t.captionHelp}</p>
    <NvButton variant="primary" wide disabled={!bind && !value.trim()} onClick={() => done(bind ? '' : value, bind)}>{t.done}</NvButton>
  </NvSheet>
}

export function LinkMenu({ t, book, page, card, cards, layer, change, close }: {
  t: ArtCopy; book: Folio; page: Page; card: ContextCard; cards: ContextCard[]; layer: Layer
  change: (link?: Link) => void; close: () => void
}) {
  const available: { kind: Link['kind']; id: string; name: string }[] = [
    { kind: 'story', id: '', name: t.story },
    ...book.pages.filter(p => p.id !== page.id).map(p => ({ kind: 'page' as const, id: p.id, name: p.title || card.name })),
    ...getCardModules(card).map(m => ({ kind: 'module' as const, id: m.id, name: m.title })),
    ...cards.filter(c => c.id !== card.id).map(c => ({ kind: 'card' as const, id: c.id, name: c.name })),
  ]
  return <NvSheet title={t.link} closeLabel={t.close} onClose={close}>
    <p className="nv-art-note">{t.linkHint}</p>
    <NvButton variant="row" onClick={() => change()}>{t.none}{!layer.link && <CheckIcon />}</NvButton>
    {available.map(({ kind, id, name }) =>
      <NvButton key={kind + id} variant="row" onClick={() => change({ kind, id })}>
        <span>{name}</span>{kind !== 'story' && <small>{t[kind]}</small>}
        {layer.link?.kind === kind && layer.link.id === id && <CheckIcon />}
      </NvButton>)}
  </NvSheet>
}
