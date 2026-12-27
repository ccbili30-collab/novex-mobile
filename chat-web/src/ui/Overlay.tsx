import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { registerNativeBackHandler } from '../bridge/nativeHost'
import { CloseIcon } from '../components/Icons'
import { NvButton } from './Primitives'
import '../styles/overlay.css'

export function NvOverlay({ label, onBack, children, sheet = false, level = 50 }: {
  label: string
  onBack: () => void
  children: ReactNode
  sheet?: boolean
  level?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onBack)
  close.current = onBack
  useLayoutEffect(() => {
    const el = ref.current!
    const previous = document.activeElement
    const frame = el.parentElement!
    const hidden = Array.from(frame.children).filter((child): child is HTMLElement =>
      child instanceof HTMLElement && child !== el && !child.inert && !child.classList.contains('nv-layer'))
    const lower = Array.from(frame.querySelectorAll<HTMLElement>(':scope > .nv-layer')).filter(n =>
      n !== el && !n.inert && Number(n.dataset.level) < level)
    const other = [...hidden, ...lower]
    for (const child of other) child.inert = true
    el.focus({ preventScroll: true })
    // 输入法弹出时先缩短可用的纸面，再把焦点移到键盘上方。用户自己滚动或收起键盘时不抢位置。
    let height = el.clientHeight
    const observer = new ResizeObserver(() => {
      const active = document.activeElement
      if (height > el.clientHeight && !el.inert && active instanceof HTMLElement &&
          el.contains(active) && active.matches('input, textarea, [contenteditable=true]')) {
        active.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'nearest' })
      }
      height = el.clientHeight
    })
    observer.observe(el)
    const unregister = registerNativeBackHandler(() => { close.current(); return true }, level)
    return () => {
      observer.disconnect()
      unregister()
      for (const child of other) child.inert = false
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [level])
  return createPortal(
    <div ref={ref} className={'nv-layer' + (sheet ? ' nv-layer--sheet' : '')} data-level={level}
      role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
      onClick={e => { e.stopPropagation(); if (sheet && e.target === e.currentTarget) close.current() }}
      onKeyDown={e => {
        if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close.current() }
      }}>
      {children}
    </div>, document.querySelector('.nv-phone-frame') ?? document.body,
  )
}

export function NvSheet({ title, closeLabel, onClose, children }: {
  title: string; closeLabel: string; onClose: () => void; children: ReactNode
}) {
  return <NvOverlay sheet label={title} onBack={onClose} level={80}>
    <section className="nv-layer-body">
      <div className="nv-layer-title">
        <strong>{title}</strong>
        <NvButton variant="icon" aria-label={closeLabel} onClick={onClose}><CloseIcon size={18} /></NvButton>
      </div>
      <div className="nv-layer-scroll">{children}</div>
    </section>
  </NvOverlay>
}
