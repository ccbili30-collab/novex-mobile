import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { ChevronLeftIcon } from '../components/Icons'

const AUTO_HIDE_MS = 3800
const INITIAL_HIDE_MS = 1800
const DRAG_THRESHOLD_PX = 18

export function StageExitHandle({
  label,
  onExit,
}: {
  label: string
  onExit: () => void
}) {
  const btnRef = useRef<HTMLButtonElement | null>(null)
  const [awake, setAwake] = useState(true)
  const [dragging, setDragging] = useState(false)
  // Default near upper-right (18%) to stay clear of Android's mid-screen edge-back gesture zone.
  const [topPct, setTopPct] = useState(18)

  const hideTimerRef = useRef<number | null>(null)
  const suppressClickRef = useRef(false)
  const dragRef = useRef<{
    pointerId: number
    startY: number
    startTopPct: number
    moved: boolean
    containerHeight: number
  } | null>(null)

  const clearHideTimer = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current)
      hideTimerRef.current = null
    }
  }

  const scheduleHide = (delayMs = AUTO_HIDE_MS) => {
    clearHideTimer()
    hideTimerRef.current = window.setTimeout(() => {
      setAwake(false)
    }, delayMs)
  }

  useEffect(() => {
    scheduleHide(INITIAL_HIDE_MS)
    return () => clearHideTimer()
  }, [])

  useEffect(() => {
    const el = btnRef.current
    if (el) el.style.top = `${topPct}%`
  }, [topPct])

  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    suppressClickRef.current = false
    const parent = btnRef.current?.parentElement
    const containerHeight = parent ? parent.clientHeight : window.innerHeight
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startTopPct: topPct,
      moved: false,
      containerHeight: Math.max(240, containerHeight),
    }
    clearHideTimer()
  }

  const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const state = dragRef.current
    if (!state || state.pointerId !== e.pointerId) return
    const dy = e.clientY - state.startY
    if (!state.moved && Math.abs(dy) >= DRAG_THRESHOLD_PX) {
      state.moved = true
      suppressClickRef.current = true
      setDragging(true)
      setAwake(true)
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // ignore if pointer capture is unavailable
      }
    }
    if (state.moved) {
      const deltaPct = (dy / state.containerHeight) * 100
      const next = Math.max(12, Math.min(82, state.startTopPct + deltaPct))
      setTopPct(next)
    }
  }

  const handlePointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    const state = dragRef.current
    if (!state || state.pointerId !== e.pointerId) return
    dragRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    setDragging(false)
    if (state.moved) {
      scheduleHide(AUTO_HIDE_MS)
    }
  }

  const handlePointerCancel = () => {
    dragRef.current = null
    setDragging(false)
    scheduleHide(AUTO_HIDE_MS)
  }

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    // Two-step tap: first tap wakes and extends the pill away from the screen edge;
    // second tap unconditionally force-exits the immersive stage immediately.
    if (!awake) {
      setAwake(true)
      scheduleHide(AUTO_HIDE_MS)
    } else {
      clearHideTimer()
      onExit()
    }
  }

  return (
    <button
      ref={btnRef}
      type="button"
      className={`nv-stage-edge-handle ${awake ? 'nv-stage-edge-handle--awake' : ''} ${dragging ? 'nv-stage-edge-handle--dragging' : ''}`}
      aria-label={label}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onClick={handleClick}
    >
      <span className="nv-stage-edge-pill">
        <ChevronLeftIcon size={14} />
        {awake && <span className="nv-stage-edge-text">{label}</span>}
      </span>
    </button>
  )
}
