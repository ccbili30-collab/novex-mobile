import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { registerNativeBackHandler } from '../bridge/nativeHost'
import { panelHeight, placeMenu, type NvPopoverOrigin } from './menuPosition'

export type { NvPopoverOrigin }

/**
 * [设计意图] 旧消息的更多操作要紧贴原按钮，同时完整可点。长故事按行裁切来减少绘制，
 * 菜单若留在行里会只剩最下面的删除。操作菜单和工具面板都在手机安全区域内布局。
 * 模型与上下文面板对齐输入区，横屏或键盘占用空间后在面板内滚动，不得把顶部推离屏幕。
 * 不取消长故事的裁切，只有打开时才测量和监听。关闭时保留原位置，直至收回动效结束。
 */
export function NvPopover({
  open, onOpenChange, origin = 'bottom-left', wrapperClassName = 'nv-popover-wrap',
  panelClassName = '', panelRole = 'dialog', panelLabel, trigger, children,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  origin?: NvPopoverOrigin
  wrapperClassName?: string
  panelClassName?: string
  panelRole?: 'dialog' | 'menu'
  panelLabel?: string
  trigger: ReactNode
  children: ReactNode
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [rendered, setRendered] = useState(false)
  const [shown, setShown] = useState(false)
  const host = rendered
    ? wrapRef.current?.closest<HTMLElement>('.nv-phone-frame') ?? document.body
    : null

  useEffect(() => {
    if (open) {
      setRendered(true)
      const raf = window.requestAnimationFrame(() => setShown(true))
      return () => window.cancelAnimationFrame(raf)
    }
    if (!rendered) return
    setShown(false)
    const timer = window.setTimeout(() => setRendered(false), 240)
    return () => window.clearTimeout(timer)
  }, [open, rendered])

  useLayoutEffect(() => {
    const anchor = wrapRef.current
    const menu = panelRef.current
    const space = menu?.parentElement
    if (!open || !host || !anchor || !menu || !space) return
    const dock = panelRole === 'dialog' ? anchor.closest<HTMLElement>('[data-popover-dock]') : null
    const place = () => {
      const box = space.getBoundingClientRect()
      const a = anchor.getBoundingClientRect()
      if (dock) {
        const height = panelHeight(box.height, dock.getBoundingClientRect().top - box.top, a.top - box.top)
        menu.style.bottom = box.height - height + 'px'
        menu.style.maxHeight = height + 'px'
        return
      }
      const pos = placeMenu({
        top: a.top - box.top, bottom: a.bottom - box.top, left: a.left - box.left, right: a.right - box.left,
      }, box, { width: menu.offsetWidth, height: menu.offsetHeight }, origin)
      menu.style.left = pos.left + 'px'
      menu.style.top = pos.top + 'px'
      menu.dataset.origin = pos.origin
    }
    place()
    const resize = new ResizeObserver(place)
    for (const el of [space, menu, anchor, dock]) if (el) resize.observe(el)
    const onScroll = (e: Event) => {
      if (e.target instanceof Element && e.target.contains(anchor)) onOpenChange(false)
    }
    // 输入区在键盘开合时以位移跟随，尺寸没变也要用落定后的位置再校准。
    const onSettle = (e: TransitionEvent) => {
      if (e.propertyName === 'transform' && e.target instanceof Element && e.target.contains(anchor)) place()
    }
    host.addEventListener('transitionend', onSettle)
    host.addEventListener('scroll', onScroll, true)
    const unregister = registerNativeBackHandler(() => { onOpenChange(false); return true }, 45)
    return () => {
      unregister()
      host.removeEventListener('transitionend', onSettle)
      host.removeEventListener('scroll', onScroll, true)
      resize.disconnect()
    }
  }, [open, host, origin, panelRole, onOpenChange])

  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (!wrapRef.current?.contains(target) && !panelRef.current?.contains(target)) onOpenChange(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onOpenChange(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, onOpenChange])

  const panel = rendered && (
    <div ref={panelRef} className={`nv-popover-panel ${panelClassName}`.trim()}
      data-open={shown && open ? 'true' : 'false'} data-origin={origin}
      role={panelRole} aria-label={panelLabel} onClick={e => e.stopPropagation()}>
      {children}
    </div>
  )
  return (
    <div ref={wrapRef} className={wrapperClassName}>
      {trigger}
      {host ? createPortal(<div className="nv-popover-space">{panel}</div>, host) : panel}
    </div>
  )
}
