import { useMemo } from 'react'
import type { ContextCard } from '../bridge/protocol'
import { ArrowDownIcon, ArrowUpIcon, CheckIcon, PlusIcon, TrashIcon, CopyIcon } from '../components/Icons'
import type { ArtCopy } from '../i18n/folio'
import { NvButton, NvInputRow } from '../ui/Primitives'
import { NvSheet } from '../ui/Overlay'
import { cardLayerName, duplicatePage, makePage, swap, uid, type Folio, type Layer, type Page } from './model'
import { Print } from './Print'
import { Row } from './ArtTools'

interface PanelProps {
  t: ArtCopy; book: Folio; page: Page; card: ContextCard; close: () => void
  update: (book: Folio, page?: string, layer?: string) => void
}

export function LayoutPicker({ t, book, page, card, choose }: Pick<PanelProps, 't' | 'book' | 'page' | 'card'> & {
  choose: (page: Page) => void
}) {
  const layouts = useMemo(() => {
    const photo = page.layers.find(l => l.kind === 'image' && !l.hidden)
    const src = photo?.kind === 'image' ? photo.src : card.coverUrl ? 'cover' : undefined
    return (['print', 'mount', 'poem', 'plain'] as const).map(style => makePage(style, t[style], src, page.ratio))
  }, [card.coverUrl, page, t])
  return <div className="nv-layout-choices">
    {layouts.map(sample => <NvButton key={sample.id} aria-label={sample.title} onClick={() => choose(sample)}>
      <span className="nv-print-wrap" aria-hidden="true">
        <Print card={card} page={sample} book={book} small labels={t} />
      </span>{sample.title}
    </NvButton>)}
  </div>
}

export function PagesPanel({ t, book, page, card, update, close }: PanelProps) {
  const pages = book.pages
  const idx = pages.indexOf(page)
  const add = (duplicate: boolean) => {
    const next = duplicate ? duplicatePage(page) : makePage('plain', '', undefined, page.ratio)
    next.title = (duplicate && page.title ? page.title + ' · ' + t.copy : t.page + ' ' + (pages.length + 1))
    update({ ...book, pages: [...pages, next] }, next.id)
    close()
  }
  const remove = () => {
    if (pages.length === 1) return
    const kept = pages.filter(p => p.id !== page.id)
    update({ ...book, pages: kept }, kept[Math.min(idx, kept.length - 1)].id)
  }
  return <NvSheet title={t.pages} closeLabel={t.close} onClose={close}>
    <p className="nv-art-note">{t.pageHint}</p>
    <div className="nv-art-pages">
      {pages.map((p, i) => <NvButton key={p.id} className="nv-art-page" active={p.id === page.id}
        onClick={() => update(book, p.id)}>
        <div className="nv-print-wrap"><Print small card={card} book={book} page={p} labels={t} /></div>
        <span>{i === 0 ? t.first : i + 1} · {p.title || card.name}</span>
      </NvButton>)}
      <NvButton className="nv-art-page" onClick={() => add(false)}><PlusIcon size={22} />{t.addPage}</NvButton>
    </div>
    <NvInputRow label={t.title} placeholder={card.name} value={page.title}
      onChange={title => update({ ...book, pages: pages.map(p => p === page ? { ...page, title: title.slice(0, 80) } : p) })} />
    <Row>
      <NvButton onClick={() => add(true)}><CopyIcon />{t.duplicatePage}</NvButton>
      <NvButton disabled={idx === 0} onClick={() => update({ ...book, pages: [page, ...pages.filter(p => p !== page)] })}>{t.savePage}</NvButton>
    </Row>
    <Row>
      <NvButton disabled={idx === 0} onClick={() => update({ ...book, pages: swap(pages, idx, -1) })}>{t.up}</NvButton>
      <NvButton disabled={idx === pages.length - 1} onClick={() => update({ ...book, pages: swap(pages, idx, 1) })}>{t.down}</NvButton>
      <NvButton danger disabled={pages.length === 1} onClick={remove}><TrashIcon />{t.remove}</NvButton>
    </Row>
    <NvButton variant="primary" wide onClick={close}>{t.done}</NvButton>
  </NvSheet>
}

export function LayersPanel({ t, book, page, card, update, close, selected }: PanelProps & { selected?: Layer }) {
  const save = (layers: Layer[], id?: string) => {
    update({ ...book, pages: book.pages.map(p => p === page ? { ...page, layers } : p) }, page.id, id)
  }
  const layers = page.layers
  const i = selected ? layers.indexOf(selected) : -1
  const patch = (l: Layer) => save(layers.map(x => x === selected ? l : x), l.id)
  const duplicate = (l: Layer) => {
    const next = { ...l, id: uid(), locked: false, hidden: false, x: Math.min(l.x + .04, 1), y: Math.min(l.y + .04, 1) }
    save([...layers.slice(0, i + 1), next, ...layers.slice(i + 1)], next.id)
  }
  return <NvSheet title={t.layers} closeLabel={t.close} onClose={close}>
    {!layers.length && <p className="nv-art-note">{t.noLayers}</p>}
    {[...layers].reverse().map(l => <div key={l.id} className="nv-art-layer" data-current={l === selected}>
      <NvButton variant="row" onClick={() => update(book, page.id, l.id)}>
        {l === selected && <CheckIcon />}
        <span>{cardLayerName(l, card, t)}</span><small>{l.hidden && t.hide + ' · '}{l.locked && t.lock + ' · '}{t[l.kind]}</small>
      </NvButton>
      {l === selected && <>
        <Row>
          <NvButton aria-label={t.up} disabled={i === layers.length - 1 || l.locked} onClick={() => save(swap(layers, i, 1), l.id)}><ArrowUpIcon /></NvButton>
          <NvButton aria-label={t.down} disabled={i === 0 || l.locked} onClick={() => save(swap(layers, i, -1), l.id)}><ArrowDownIcon /></NvButton>
          <NvButton active={l.locked} onClick={() => patch({ ...l, locked: !l.locked })}>{l.locked ? t.unlock : t.lock}</NvButton>
          <NvButton onClick={() => patch({ ...l, hidden: !l.hidden })}>{l.hidden ? t.show : t.hide}</NvButton>
        </Row>
        <Row>
          <NvButton onClick={() => duplicate(l)}>{t.copy}</NvButton>
          <NvButton disabled={l.locked} danger onClick={() => save(layers.filter(x => x !== l))}>{t.remove}</NvButton>
          <NvButton variant="primary" onClick={close}>{t.done}</NvButton>
        </Row>
      </>}
    </div>)}
  </NvSheet>
}
