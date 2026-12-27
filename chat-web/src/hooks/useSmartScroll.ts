import { useCallback, useEffect, useRef, useState } from 'react'
import {
  readViewportGeometry,
  ScrollPhysicsController,
  type ScrollFollowMode,
} from './scrollPhysics'

export interface SmartScrollParams {
  sessionId: string
  activeLeafId: string | null
  lastUserMessageId: string | null
  activeTurnUserId: string | null
  isStreaming: boolean
  getMessageElement: (id: string) => HTMLDivElement | null
}

const UPWARD_KEYS = new Set(['ArrowUp', 'PageUp', 'Home'])
const INSTANT_PIN_DELTA_PX = 48

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function useSmartScroll(params: SmartScrollParams) {
  const {
    sessionId,
    activeLeafId,
    lastUserMessageId,
    activeTurnUserId,
    isStreaming,
    getMessageElement,
  } = params

  const containerRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const controllerRef = useRef<ScrollPhysicsController | null>(null)
  if (!controllerRef.current) {
    controllerRef.current = new ScrollPhysicsController()
  }

  const [runwayPx, setRunwayPx] = useState(0)
  const [scrollMode, setScrollMode] = useState<ScrollFollowMode>('pinned')
  const [showScrollToBottom, setShowScrollToBottom] = useState(false)

  const glideRafRef = useRef<number | null>(null)
  const glideTargetRef = useRef<number | null>(null)
  const touchStartYRef = useRef<number | null>(null)

  const prevSessionRef = useRef<string>(sessionId)
  const prevUserMsgRef = useRef<string | null>(lastUserMessageId)
  const prevLeafRef = useRef<string | null>(activeLeafId)
  const mountedRef = useRef(false)
  const latestStateRef = useRef({
    activeLeafId,
    activeTurnUserId,
    isStreaming,
  })
  latestStateRef.current = { activeLeafId, activeTurnUserId, isStreaming }

  const cancelGlide = useCallback(() => {
    if (glideRafRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(glideRafRef.current)
      glideRafRef.current = null
    }
    glideTargetRef.current = null
  }, [])

  const syncUiFromController = useCallback(() => {
    const el = containerRef.current
    const ctrl = controllerRef.current!
    setScrollMode(ctrl.mode)
    if (!el) {
      setShowScrollToBottom(false)
      return
    }
    const g = readViewportGeometry(el)
    setShowScrollToBottom(ctrl.shouldShowBottomPill(g, latestStateRef.current.isStreaming))
  }, [])

  const glideTo = useCallback(
    (targetTop: number, mode: 'auto' | 'smooth') => {
      const el = containerRef.current
      const ctrl = controllerRef.current!
      if (!el) return
      const floor = Math.max(0, el.scrollHeight - el.clientHeight)
      const clamped = Math.max(0, Math.min(floor, targetTop))

      if (
        mode === 'auto' ||
        prefersReducedMotion() ||
        Math.abs(clamped - el.scrollTop) <= 1.5
      ) {
        cancelGlide()
        ctrl.markProgrammaticScroll(clamped)
        el.scrollTop = clamped
        syncUiFromController()
        return
      }

      glideTargetRef.current = clamped
      if (glideRafRef.current !== null) return

      const step = () => {
        glideRafRef.current = null
        const scroller = containerRef.current
        const target = glideTargetRef.current
        if (!scroller || target === null || !ctrl.shouldAutoFollow()) {
          glideTargetRef.current = null
          return
        }

        const currentFloor = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
        const resolvedTarget = Math.max(
          0,
          Math.min(currentFloor, ctrl.mode === 'pinned' ? currentFloor : target),
        )
        const currentTop = scroller.scrollTop
        const diff = resolvedTarget - currentTop

        if (Math.abs(diff) <= 1.2) {
          ctrl.markProgrammaticScroll(resolvedTarget)
          scroller.scrollTop = resolvedTarget
          glideTargetRef.current = null
          syncUiFromController()
          return
        }

        const delta = Math.sign(diff) * Math.max(2, Math.abs(diff) * 0.34)
        const nextTop = currentTop + delta
        ctrl.markProgrammaticScroll(nextTop)
        scroller.scrollTop = nextTop
        syncUiFromController()
        glideRafRef.current = window.requestAnimationFrame(step)
      }

      glideRafRef.current = window.requestAnimationFrame(step)
    },
    [cancelGlide, syncUiFromController],
  )

  const reconcileLayout = useCallback(() => {
    const el = containerRef.current
    const ctrl = controllerRef.current!
    if (!el) return

    const { activeLeafId: leafId, activeTurnUserId: turnUserId } = latestStateRef.current

    if (ctrl.mode === 'anchored_turn' && turnUserId) {
      const userEl = getMessageElement(turnUserId)
      const leafEl = leafId ? getMessageElement(leafId) : userEl
      if (userEl && leafEl) {
        const turnBottom = leafEl.offsetTop + leafEl.offsetHeight - userEl.offsetTop
        const nextRunway = Math.max(0, el.clientHeight - turnBottom - 48)
        setRunwayPx((prev) => (Math.abs(prev - nextRunway) > 1 ? nextRunway : prev))
        const nextMode = ctrl.promoteAnchorIfFilled(turnBottom, el.clientHeight)
        if (nextMode === 'pinned') {
          setRunwayPx(0)
        }
      }
    } else if (ctrl.mode === 'pinned') {
      setRunwayPx((prev) => (prev !== 0 ? 0 : prev))
    }

    if (ctrl.shouldAutoFollow() && ctrl.mode === 'pinned') {
      const floor = Math.max(0, el.scrollHeight - el.clientHeight)
      const distance = floor - el.scrollTop
      if (distance > 0.5) {
        glideTo(floor, distance <= INSTANT_PIN_DELTA_PX ? 'auto' : 'smooth')
      }
    }

    syncUiFromController()
  }, [getMessageElement, glideTo, syncUiFromController])

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = 'smooth') => {
      const el = containerRef.current
      const ctrl = controllerRef.current!
      ctrl.pinToBottom()
      setRunwayPx(0)
      syncUiFromController()
      if (!el) return

      window.requestAnimationFrame(() => {
        const floor = Math.max(0, el.scrollHeight - el.clientHeight)
        glideTo(floor, behavior === 'auto' ? 'auto' : 'smooth')
      })
    },
    [glideTo, syncUiFromController],
  )

  const scrollToTop = useCallback(
    (behavior: ScrollBehavior = 'smooth') => {
      const el = containerRef.current
      const ctrl = controllerRef.current!
      cancelGlide()
      ctrl.onUpwardGesture()
      setRunwayPx(0)
      if (!el) {
        syncUiFromController()
        return
      }
      el.scrollTo({
        top: 0,
        behavior: behavior === 'auto' || prefersReducedMotion() ? 'auto' : 'smooth',
      })
      window.requestAnimationFrame(() => {
        syncUiFromController()
      })
    },
    [cancelGlide, syncUiFromController],
  )

  const handleScroll = useCallback(() => {
    const el = containerRef.current
    const ctrl = controllerRef.current!
    if (!el) return
    const g = readViewportGeometry(el)
    const prevMode = ctrl.mode
    ctrl.onScroll(g)
    if (prevMode !== ctrl.mode && ctrl.mode === 'free') {
      cancelGlide()
    }
    syncUiFromController()
  }, [cancelGlide, syncUiFromController])

  const handleWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      if (event.deltaY < -2) {
        cancelGlide()
        controllerRef.current!.onUpwardGesture()
        syncUiFromController()
      }
    },
    [cancelGlide, syncUiFromController],
  )

  const handleTouchStart = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      touchStartYRef.current = event.touches[0]?.clientY ?? null
      cancelGlide()
      controllerRef.current!.onTouchStart()
    },
    [cancelGlide],
  )

  const handleTouchMove = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      const currentY = event.touches[0]?.clientY
      if (
        touchStartYRef.current !== null &&
        currentY !== undefined &&
        currentY > touchStartYRef.current + 8
      ) {
        cancelGlide()
        controllerRef.current!.onUpwardGesture()
        syncUiFromController()
        return
      }
      const el = containerRef.current
      if (!el) return
      const g = readViewportGeometry(el)
      if (controllerRef.current!.distanceFromBottom(g) > 24) {
        controllerRef.current!.onUpwardGesture()
        syncUiFromController()
      }
    },
    [cancelGlide, syncUiFromController],
  )

  const handleTouchEnd = useCallback(() => {
    touchStartYRef.current = null
    const el = containerRef.current
    if (!el) return
    controllerRef.current!.onTouchEnd(readViewportGeometry(el))
    syncUiFromController()
    if (controllerRef.current!.mode === 'pinned') {
      const floor = Math.max(0, el.scrollHeight - el.clientHeight)
      if (floor - el.scrollTop > 0.5) {
        glideTo(floor, 'smooth')
      }
    }
  }, [glideTo, syncUiFromController])

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const el = containerRef.current
      if (!el) return
      if (event.pointerType === 'touch') {
        cancelGlide()
        controllerRef.current!.onTouchStart()
        return
      }
      const rect = el.getBoundingClientRect()
      if (event.clientX >= rect.right - 18) {
        cancelGlide()
        controllerRef.current!.onTouchStart()
      }
    },
    [cancelGlide],
  )

  const handlePointerUp = useCallback(() => {
    const el = containerRef.current
    if (!el || !controllerRef.current!.touchActive) return
    controllerRef.current!.onTouchEnd(readViewportGeometry(el))
    syncUiFromController()
  }, [syncUiFromController])

  useEffect(() => {
    const el = containerRef.current
    const contentEl = contentRef.current
    if (!el || !contentEl) return

    const onKeyDown = (event: KeyboardEvent) => {
      if (UPWARD_KEYS.has(event.key)) {
        cancelGlide()
        controllerRef.current!.onUpwardGesture()
        syncUiFromController()
      }
    }
    const onScrollEnd = () => {
      const ctrl = controllerRef.current!
      if (!ctrl.touchActive) {
        ctrl.onScroll(readViewportGeometry(el))
        syncUiFromController()
      }
    }

    el.addEventListener('keydown', onKeyDown)
    el.addEventListener('scrollend', onScrollEnd)

    let resizeObserver: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        reconcileLayout()
      })
      resizeObserver.observe(contentEl)
      resizeObserver.observe(el)
    }

    let imeObserver: MutationObserver | null = null
    let prevImeOpen = document.documentElement.dataset.imeOpen === 'true'
    let prevImeBottom = document.documentElement.style.getPropertyValue('--nv-ime-bottom')
    if (typeof MutationObserver !== 'undefined') {
      imeObserver = new MutationObserver(() => {
        const nextOpen = document.documentElement.dataset.imeOpen === 'true'
        const nextBottom = document.documentElement.style.getPropertyValue('--nv-ime-bottom')
        if (nextOpen === prevImeOpen && nextBottom === prevImeBottom) return
        prevImeOpen = nextOpen
        prevImeBottom = nextBottom
        if (nextOpen) {
          window.requestAnimationFrame(() => {
            const scroller = containerRef.current
            const ctrl = controllerRef.current
            if (!scroller || !ctrl) return
            const floor = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
            const distFromBottom = floor - scroller.scrollTop
            if (ctrl.mode === 'pinned' || distFromBottom <= 460) {
              ctrl.pinToBottom()
              glideTo(floor, 'smooth')
            }
          })
        }
      })
      imeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-ime-open', 'style'],
      })
    }

    return () => {
      el.removeEventListener('keydown', onKeyDown)
      el.removeEventListener('scrollend', onScrollEnd)
      resizeObserver?.disconnect()
      imeObserver?.disconnect()
    }
  }, [cancelGlide, glideTo, reconcileLayout, syncUiFromController])

  useEffect(() => {
    const ctrl = controllerRef.current!
    if (prevSessionRef.current !== sessionId) {
      prevSessionRef.current = sessionId
      prevUserMsgRef.current = lastUserMessageId
      cancelGlide()
      setRunwayPx(0)
      ctrl.resetForSession()
      syncUiFromController()

      const raf = window.requestAnimationFrame(() => {
        const el = containerRef.current
        if (!el) return
        const floor = Math.max(0, el.scrollHeight - el.clientHeight)
        ctrl.markProgrammaticScroll(floor)
        el.scrollTop = floor
        syncUiFromController()
      })
      return () => window.cancelAnimationFrame(raf)
    }

    const isNewUserTurn = Boolean(lastUserMessageId && lastUserMessageId !== prevUserMsgRef.current)
    const isRetryAssistantTurn =
      !isNewUserTurn &&
      isStreaming &&
      Boolean(activeLeafId && activeLeafId !== prevLeafRef.current && activeLeafId !== lastUserMessageId)

    if (isRetryAssistantTurn && activeLeafId) {
      prevLeafRef.current = activeLeafId
      const el = containerRef.current
      if (el && el.clientHeight > 0) {
        // Keep runway so replacing a tall reply with a fresh streaming placeholder never pulls earlier turns down.
        const retryRunway = Math.max(0, el.clientHeight - 180)
        setRunwayPx(retryRunway)
        ctrl.pinToBottom()
        syncUiFromController()
        const raf = window.requestAnimationFrame(() => {
          const leafEl = getMessageElement(activeLeafId)
          if (leafEl) {
            glideTo(Math.max(0, leafEl.offsetTop - 24), 'auto')
          }
        })
        return () => window.cancelAnimationFrame(raf)
      }
    }

    if (isNewUserTurn && lastUserMessageId) {
      prevUserMsgRef.current = lastUserMessageId
      prevLeafRef.current = activeLeafId
      const el = containerRef.current
      const userEl = getMessageElement(lastUserMessageId)
      if (el && userEl && el.clientHeight > 0) {
        const leafEl = activeLeafId ? getMessageElement(activeLeafId) : userEl
        const turnBottom =
          leafEl && leafEl.offsetTop >= userEl.offsetTop
            ? leafEl.offsetTop + leafEl.offsetHeight - userEl.offsetTop
            : userEl.offsetHeight
        const initialRunway = Math.max(0, el.clientHeight - turnBottom - 48)
        setRunwayPx(initialRunway)
        ctrl.onNewUserTurn(userEl.offsetTop)
        syncUiFromController()

        const raf = window.requestAnimationFrame(() => {
          const anchorTop = Math.max(0, userEl.offsetTop - 16)
          glideTo(anchorTop, 'smooth')
        })
        return () => window.cancelAnimationFrame(raf)
      }
    }

    prevUserMsgRef.current = lastUserMessageId
    prevLeafRef.current = activeLeafId
    return undefined
  }, [
    sessionId,
    lastUserMessageId,
    activeLeafId,
    isStreaming,
    getMessageElement,
    cancelGlide,
    glideTo,
    syncUiFromController,
  ])

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true
      const el = containerRef.current
      const ctrl = controllerRef.current!
      if (el) {
        const floor = Math.max(0, el.scrollHeight - el.clientHeight)
        ctrl.markProgrammaticScroll(floor)
        el.scrollTop = floor
        syncUiFromController()
      }
      return
    }
    reconcileLayout()
  }, [sessionId, activeLeafId, isStreaming, reconcileLayout, syncUiFromController])

  useEffect(() => () => cancelGlide(), [cancelGlide])

  const beginExternalScrub = useCallback(() => {
    cancelGlide()
    controllerRef.current!.onTouchStart()
    controllerRef.current!.onUpwardGesture()
    syncUiFromController()
  }, [cancelGlide, syncUiFromController])

  const endExternalScrub = useCallback(
    (atBottom: boolean) => {
      const el = containerRef.current
      const ctrl = controllerRef.current!
      if (atBottom) {
        const floor = el ? Math.max(0, el.scrollHeight - el.clientHeight) : 0
        ctrl.onTouchEnd({ top: floor, floor, height: el?.clientHeight ?? 0 })
        ctrl.pinToBottom()
      } else if (el) {
        ctrl.onTouchEnd(readViewportGeometry(el))
      }
      syncUiFromController()
    },
    [syncUiFromController],
  )

  return {
    containerRef,
    contentRef,
    runwayPx,
    scrollMode,
    showScrollToBottom,
    scrollToBottom,
    scrollToTop,
    beginExternalScrub,
    endExternalScrub,
    handleScroll,
    handleWheel,
    handleTouchStart,
    handleTouchMove,
    handleTouchEnd,
    handlePointerDown,
    handlePointerUp,
  }
}
