import { useRef, useState } from 'react'
import type { ContextCard } from '../bridge/protocol'
import type { ArtCopy } from '../i18n/folio'
import { NvButton, NvSubpageBar } from '../ui/Primitives'
import { NvOverlay, NvSheet } from '../ui/Overlay'
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, ExpandIcon, ImageIcon, LayersIcon, PlusIcon } from '../components/Icons'
import { mainIllustration, applyPaper, darkPaper, cardLayerName, clamp, initialFolio, lettering, motif, motifs, picture, uid, updateLayer, type Folio, type Layer, type Page } from './model'
import { Papers } from './Papers'
import { grainKey } from './landscape'
import { Print } from './Print'
import { Caption, InkRow, LinkMenu, PickImage, Row } from './ArtTools'
import { Manipulate } from './Manipulate'
import { Inspector } from './Inspector'
import { LayoutPicker, LayersPanel, PagesPanel } from './Panels'
import type { ArtAccess } from './shelf'
import { Viewer } from './Viewer'
import '../styles/studio.css'

interface State { book: Folio; current: string; selected?: string }
type Panel = 'layers' | 'pages' | 'main' | 'image' | 'caption' | 'link' | 'leave' | 'view'
type Tool = 'add' | 'layout' | 'mark' | 'item' | 'paper'
export default function Studio({ card, cards, art, t, first, seed, append, close }: {
  card: ContextCard; cards: ContextCard[]; art: ArtAccess; t: ArtCopy; first?: string; seed?: Folio; append?: Folio; close: (page?: string) => void
}) {
  const [stored] = useState(() => art.get(card.id))
  const [base] = useState(() => seed ?? append ?? stored ?? initialFolio(card))
  const [state, setState] = useState<State>(() => ({
    book: base, current: base.pages.find(p => p.id === first)?.id ?? base.pages[0].id,
  }))
  const [panel, setPanel] = useState<Panel>()
  const [tool, setTool] = useState<Tool>('add')
  const [replace, setReplace] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const past = useRef<State[]>([])
  const future = useRef<State[]>([])
  const burst = useRef(false)
  const { book } = state
  const page = book.pages.find(p => p.id === state.current)!
  const index = book.pages.indexOf(page)
  const layer = page.layers.find(l => l.id === state.selected)
  const active = layer && !layer.hidden && !layer.locked ? layer : undefined

  function commit(next: State) {
    if (state.book !== next.book) {
      if (!burst.current) {
        past.current = [...past.current.slice(-39), state]
        future.current = []
      }
      setError('')
    }
    setState(next)
  }
  function changePage(next: Page, selected = layer?.id, assets = book.assets) {
    commit({ book: { ...book, assets, pages: book.pages.map(p => p.id === page.id ? next : p) }, current: page.id, selected })
  }
  function patch(values: Partial<Layer>) {
    if (active) changePage(updateLayer(page, active.id, values))
  }
  function insert(item: Layer, assets = book.assets) {
    changePage({ ...page, layers: [...page.layers, item] }, item.id, assets)
    setPanel(undefined)
    setTool('item')
  }
  function travel(back: boolean) {
    const src = back ? past : future
    const dst = back ? future : past
    const target = src.current.pop()
    if (!target) return
    dst.current.push(state)
    burst.current = false
    setState(target)
    setTool(target.selected ? 'item' : 'add')
    setError('')
  }
  function pick(id?: string) {
    setState(s => ({ ...s, selected: id }))
    setTool(id ? 'item' : 'add')
  }
  function applyStyle(next: Page) {
    if (!page.layers.length) changePage({ ...next, id: page.id, title: page.title })
    else commit({ book: { ...book, pages: [...book.pages, next] }, current: next.id })
    setTool('add')
  }
  function askLeave() {
    if (busy) return
    if (panel) { setPanel(undefined); return }
    if (!seed && !append && book === base) close()
    else setPanel('leave')
  }
  async function save() {
    if (busy) return
    setBusy(true)
    setPanel(undefined)
    const result = await art.save(card.id, book, stored, seed ? card : undefined)
    if (result === 'ok') { close(page.id); return }
    setError(result === 'changed' ? t.conflict : t.saveError)
    setBusy(false)
  }
  const shared = {
    book, card, t, page, close: () => setPanel(undefined),
    update: (b: Folio, current = page.id, selected?: string) => {
      commit({ book: b, current, selected })
      setTool(selected ? 'item' : 'add')
    },
  }
  const inky = darkPaper(page.paper)
  const image = () => { setReplace(false); setPanel('image') }
  const text = () => { setReplace(false); setPanel('caption') }
  const startEdit = () => { setReplace(true); setPanel(layer?.kind === 'text' ? 'caption' : 'image') }
  const ratioOptions = [['2:3', 2 / 3], ['3:4', .75], ['1:1', 1], ['3:2', 1.5], ['16:9', 16 / 9]] as const
  return <NvOverlay label={t.compose} onBack={askLeave}>
    <div className="nv-atelier" aria-busy={busy}>
      <NvSubpageBar backLabel={t.exit} title={t.compose} onBack={askLeave} trailing={
        <NvButton variant="primary" disabled={busy} onClick={() => void save()}><CheckIcon />{busy ? t.saving : t.save}</NvButton>
      } />
      <div className="nv-art-history">
        <div>
          <NvButton variant="icon" aria-label={t.undo} disabled={!past.current.length} onClick={() => travel(true)}><ChevronLeftIcon size={19} /></NvButton>
          <NvButton variant="icon" aria-label={t.redo} disabled={!future.current.length} onClick={() => travel(false)}><ChevronRightIcon size={19} /></NvButton>
        </div>
        <NvButton variant="ghost" onClick={() => setPanel('pages')}><span>{t.pages}　{index + 1} / {book.pages.length}</span></NvButton>
        <div>
          <NvButton variant="icon" aria-label={t.layers} onClick={() => setPanel('layers')}><LayersIcon size={18} /></NvButton>
          <NvButton variant="icon" aria-label={t.preview} onClick={() => setPanel('view')}><ExpandIcon size={17} /></NvButton>
        </div>
      </div>
      <div className="nv-art-board" onPointerDown={e => { if ((e.target as Element).classList.contains('nv-print-wrap')) pick() }}>
        <div className="nv-print-wrap">
          <Print editor card={card} page={page} book={book} labels={t}>
            <Manipulate key={page.id} page={page} layer={layer} onPick={pick}
              onEnd={() => { burst.current = false }}
              onMove={item => {
                changePage(updateLayer(page, item.id, item), item.id)
                burst.current = true
              }} />
          </Print>
        </div>
      </div>
      <div className="nv-art-dock" data-tool={tool} onPointerDown={() => { burst.current = false }}
        onPointerUp={() => { burst.current = false }}>
        {error && <p className="nv-art-error" role="alert">{error}</p>}
        {active && tool === 'item' ? <>
          <div className="nv-art-context">
            <NvButton variant="ghost" onClick={() => pick()}><ChevronLeftIcon />{t.done}</NvButton>
            <span>{cardLayerName(active, card, t)}</span>
            <NvButton variant="ghost" active={!!active.link} onClick={() => setPanel('link')}>{active.link ? '✓ ' : ''}{t.adjustLink}</NvButton>
          </div>
          <div onInput={e => {
            if (e.target instanceof HTMLInputElement && e.target.type === 'range' && e.target.matches(':active'))
              queueMicrotask(() => { burst.current = true })
          }}>
            <Inspector key={active.id} item={active} t={t} patch={patch} edit={startEdit} />
          </div>
        </> : <>
          <Row>
            <NvButton active={tool === 'add' || tool === 'item'} onClick={() => pick()}><PlusIcon />{t.add}</NvButton>
            <NvButton active={tool === 'layout'} onClick={() => { pick(); setTool('layout') }}>{t.layout}</NvButton>
            <NvButton active={tool === 'paper'} onClick={() => { pick(); setTool('paper') }}>{t.paper}</NvButton>
          </Row>
          {tool === 'paper' ? <>
            <div className="nv-papers" aria-label={t.binding}>
              <Papers seed={page.binding?.seed ?? grainKey(page.id)} selected={page.binding?.style} t={t}
                pick={style => changePage(applyPaper(page, style === 'night' ? 'night' : 'paper',
                  { seed: page.binding?.seed ?? grainKey(page.id), style }))} />
            </div>
            <InkRow t={t} value={page.binding ? undefined : page.paper} change={paper => changePage(applyPaper(page, paper))} />
            <Row>{ratioOptions.map(([label, ratio]) => <NvButton key={label} active={ratio === page.ratio} onClick={() => changePage({ ...page, ratio })}>{label}</NvButton>)}</Row>
          </> : tool === 'layout' ? <>
            <LayoutPicker card={card} t={t} book={book} page={page} choose={applyStyle} />
            <p className="nv-art-note">{t.layoutHint}</p>
          </> : tool === 'mark' ? <>
            <Row>{motifs.map(shape =>
              <NvButton key={shape} onClick={() => insert(motif(shape, inky ? 'gold' : 'pine'))}>{t[shape]}</NvButton>)}</Row>
          </> : <>
            <div className="nv-create-tools">
              <NvButton onClick={() => setPanel('main')}><LayersIcon size={22} />{t.heroImage}</NvButton>
              <NvButton onClick={image}><ImageIcon size={22} />{t.image}</NvButton>
              <NvButton onClick={text}><span className="nv-tool-type" aria-hidden="true">T</span>{t.text}</NvButton>
              <NvButton onClick={() => setTool('mark')}><span className="nv-tool-type" aria-hidden="true">✧</span>{t.mark}</NvButton>
            </div>
            <p className="nv-art-note">{t.gesture}</p>
          </>}
        </>}
      </div>
    </div>
    {panel === 'caption' && <Caption t={t} card={card} layer={replace ? active : undefined} close={shared.close}
      done={(value, bind) => {
        if (replace) patch({ text: value, bind })
        else insert({ ...lettering(value, inky || page.layers.some(l => l.kind === 'image') ? 'paper' : 'ink'), bind } as Layer)
        shared.close()
      }} />}
    {(panel === 'image' || panel === 'main') && <NvSheet title={panel === 'main' ? t.heroImage : t.addImage} closeLabel={t.close} onClose={shared.close}>
      {panel === 'main' && <p className="nv-reading-help">{t.heroHint}</p>}
      <PickImage t={t} cover={card.coverUrl} onPick={(key, ratio, url) => {
        const src = url ? uid() : key
        const assets = url ? { ...book.assets, [src]: url } : book.assets
        if (panel === 'main') {
          const next = mainIllustration(page, src)
          changePage(next, undefined, assets)
          setTool('add')
        } else if (replace && active?.kind === 'image') changePage(updateLayer(page, active.id, { src }), active.id, assets)
        else if (!page.layers.length) {
          const l = picture(src, 1, 1)
          changePage({ ...page, layers: [l], ratio: clamp(ratio, .25, 4) }, l.id, assets)
          setTool('item')
        } else {
          const max = .77
          insert(picture(src, max * Math.min(1, ratio / page.ratio), max * Math.min(1, page.ratio / ratio)), assets)
        }
        shared.close()
      }} />
    </NvSheet>}
    {panel === 'link' && active && <LinkMenu {...shared} cards={cards} layer={active} change={link => {
      patch({ link }); shared.close()
    }} />}
    {panel === 'layers' && <LayersPanel {...shared} selected={layer} />}
    {panel === 'pages' && <PagesPanel {...shared} />}
    {panel === 'leave' && <NvSheet title={t.leaveTitle} closeLabel={t.close} onClose={shared.close}>
      <NvButton wide variant="primary" onClick={() => void save()}>{t.saveLeave}</NvButton>
      <NvButton variant="row" onClick={shared.close}>{t.keep}</NvButton>
      <NvButton variant="row" danger onClick={() => close()}>{t.discard}</NvButton>
    </NvSheet>}
    {panel === 'view' && <Viewer {...shared} />}
  </NvOverlay>
}
