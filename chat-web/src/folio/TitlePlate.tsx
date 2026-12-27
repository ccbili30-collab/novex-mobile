import { useMemo } from 'react'
import type { ContextCard } from '../bridge/protocol'
import type { LocaleCopy } from '../i18n/locales'
import { artCopy } from '../i18n/folio'
import { Print } from './Print'
import type { Folio } from './model'

// [设计意图] 内页以作者的画作题图。原生风景只取画，不重复题名；
// 其他手工排版保留整页比例，留边衬在相同画面上。仅作衬纸，绝不回写或导出为原件。
export function TitlePlate({ card, book, copy }: { card: ContextCard; book: Folio; copy: LocaleCopy }) {
  const page = book.pages[0]
  const t = artCopy(copy)
  const scenery = useMemo(() => page.binding && page.layers.every(l => l.kind === 'text' && l.autoInk)
    ? { ...page, layers: [], ratio: 2.02 } : undefined, [page])
  const picture = scenery ?? page
  return <div className="nv-title-plate" data-landscape={!!scenery} aria-hidden="true">
    <div className="nv-plate-fill"><Print small={!scenery} book={book} card={card} page={picture} labels={t} /></div>
    {!scenery && <div className="nv-print-wrap"><Print small book={book} card={card} page={page} labels={t} /></div>}
  </div>
}
