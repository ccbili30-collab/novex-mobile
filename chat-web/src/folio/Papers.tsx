import { useLayoutEffect, useRef } from 'react'
import { NvButton } from '../ui/Primitives'
import type { ArtCopy } from '../i18n/folio'
import { drawLandscape } from './landscape'
import { bindings, type Binding } from './placement'
import '../styles/papers.css'

function Swatch({ seed, style }: { seed: number; style: Binding }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (ctx) drawLandscape(ctx, { style, seed }, 144, 112, getComputedStyle(document.documentElement))
  }, [style, seed])
  return <canvas ref={ref} width={144} height={112} aria-hidden="true" />
}

export function Papers({ seed, selected, t, pick }: {
  seed: number; selected?: string; t: ArtCopy; pick: (style: Binding) => void
}) {
  return <>{bindings.map(style =>
    <NvButton variant="ghost" className="nv-paper" key={style} aria-pressed={selected === style} onClick={() => pick(style)}>
      <Swatch seed={seed} style={style} />{t[style]}
    </NvButton>)}</>
}
