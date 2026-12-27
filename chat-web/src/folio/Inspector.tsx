import { useState } from 'react'
import type { ArtCopy } from '../i18n/folio'
import { NvButton } from '../ui/Primitives'
import { InkRow, Row, Slider } from './ArtTools'
import { bounded, type Layer } from './model'

export function Inspector({ t, item, patch, edit }: {
  t: ArtCopy; item: Layer; patch: (p: Partial<Layer>) => void; edit: () => void
}) {
  const [tab, setTab] = useState<'style' | 'focus' | 'tint'>(item.kind === 'mark' ? 'tint' : 'style')
  const [field, setField] = useState<'width' | 'height' | 'angle' | 'opacity' | 'size'>('width')
  const value = field === 'width' ? item.w : field === 'height' ? item.h : field === 'size' ? (item.kind === 'text' ? item.size : 0) : item[field]
  return <>
    <Row>
      {item.kind !== 'mark' && <NvButton active={tab === 'style'} onClick={() => setTab('style')}>{t.style}</NvButton>}
      <NvButton active={tab === 'focus'} onClick={() => setTab('focus')}>{t.focus}</NvButton>
      {item.kind !== 'image' && <NvButton active={tab === 'tint'} onClick={() => setTab('tint')}>{t.tint}</NvButton>}
      {item.kind !== 'mark' && <NvButton onClick={edit}>{item.kind === 'text' ? t.edit : t.change}</NvButton>}
    </Row>
    {tab === 'tint' && item.kind !== 'image' && <InkRow t={t} value={item.ink} change={ink => patch(item.kind === 'text' ? { ink, autoInk: false } : { ink })} />}
    {tab === 'style' && item.kind === 'text' && <>
      <Row>{(['serif', 'kai', 'sans', 'mono'] as const).map(font =>
        <NvButton key={font} active={item.font === font} data-typeface={font} onClick={() => patch({ font })}>{t[font]}</NvButton>)}</Row>
      <Row>
        <NvButton active={item.vertical} onClick={() => patch({ vertical: !item.vertical })}>{t.vertical}</NvButton>
        <NvButton active={item.bold} onClick={() => patch({ bold: !item.bold })}>{t.bold}</NvButton>
        <NvButton onClick={() => patch({ align: item.align === 'center' ? 'right' : item.align === 'right' ? 'left' : 'center' })}>{t[item.align]}</NvButton>
      </Row>
    </>}
    {tab === 'style' && item.kind === 'image' && <>
      <Row>
        {(['contain', 'cover'] as const).map(fit => <NvButton key={fit} active={item.fit === fit} onClick={() => patch({ fit })}>{t[fit]}</NvButton>)}
        <NvButton onClick={() => patch({ x: .5, y: .5, w: 1, h: 1, angle: 0 })}>{t.reset}</NvButton>
      </Row>
      <Row>
        <NvButton active={item.shade} onClick={() => patch({ shade: !item.shade })}>{t.shade}</NvButton>
        <NvButton active={item.frame} onClick={() => patch({ frame: !item.frame })}>{t.frame}</NvButton>
      </Row>
    </>}
    {tab === 'focus' && <>
      <Row>{(['width', 'height', 'angle', 'opacity', 'size'] as const).map(k => k === 'size' && item.kind !== 'text' ? null :
        <NvButton key={k} active={field === k} onClick={() => setField(k)}>{t[k]}</NvButton>)}
        <NvButton onClick={() => patch({ x: .5, y: .5 })}>{t.centerItem}</NvButton>
      </Row>
      <Slider label={t[field]} value={value} min={field === 'angle' ? -180 : field === 'opacity' ? .05 : .02}
        max={field === 'angle' ? 180 : field === 'size' ? .45 : field === 'opacity' ? 1 : 4}
        change={v => {
          if (field === 'angle') patch(bounded(item, 1, item.x, item.y, v))
          else patch({ [field === 'width' ? 'w' : field === 'height' ? 'h' : field]: v })
        }} />
    </>}
  </>
}
