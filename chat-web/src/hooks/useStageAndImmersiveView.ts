import { useCallback, useEffect, useRef, useState } from 'react'
import { isAndroidNativeHost } from '../bridge/nativeHost'

export function readSessionStageViewPref(sessionId: string): 'stage' | 'chat' {
  try {
    const raw = window.localStorage.getItem(`novex.stageView.${sessionId}`)
    if (raw === 'chat' || raw === 'stage') return raw
    // 新开局先展示静态卡面。只有本人主动打开过的舞台，才按该故事的记录恢复。
    return 'chat'
  } catch {
    return 'chat'
  }
}

export function writeSessionStageViewPref(sessionId: string, view: 'stage' | 'chat'): void {
  try {
    window.localStorage.setItem(`novex.stageView.${sessionId}`, view)
  } catch {
    // ignore storage quota/privacy errors
  }
}

export function readSessionImmersivePref(sessionId: string): 'on' | 'off' {
  try {
    return window.localStorage.getItem(`novex.stageImmersive.${sessionId}`) === 'off' ? 'off' : 'on'
  } catch {
    return 'on'
  }
}

export function writeSessionImmersivePref(sessionId: string, on: boolean): void {
  try {
    window.localStorage.setItem(`novex.stageImmersive.${sessionId}`, on ? 'on' : 'off')
  } catch {
    // ignore storage quota/privacy errors
  }
}

export interface UseStageAndImmersiveViewOptions {
  sessionId: string
  hasActiveStage: boolean
  onBeforeEnter: () => void
  onStopActiveRun: () => void
}

/**
 * Fully decouples chrome immersion (hiding/showing topbar & bottom nav) from conversation
 * view ('chat' stream vs 'stage' frontend card):
 * - Toggling stage view switches the center viewport without collapsing topbar/bottom nav.
 * - Entering/exiting immersive collapses/restores topbar/bottom nav without switching views.
 * - Both preferences are initialized synchronously on Frame 1 for zero cold-start flash.
 */
export function useStageAndImmersiveView({
  sessionId,
  hasActiveStage,
  onBeforeEnter,
  onStopActiveRun,
}: UseStageAndImmersiveViewOptions) {
  const isSafeBoot =
    typeof window !== 'undefined' && window.location.hash.includes('safe=1')
  const [stageView, setStageView] = useState<'chat' | 'stage'>(() =>
    !isSafeBoot && hasActiveStage && readSessionStageViewPref(sessionId) !== 'chat' ? 'stage' : 'chat',
  )
  const [immersive, setImmersive] = useState<boolean>(
    () =>
      !isSafeBoot &&
      hasActiveStage &&
      readSessionStageViewPref(sessionId) !== 'chat' &&
      readSessionImmersivePref(sessionId) !== 'off',
  )
  const [stageExitConfirmOpen, setStageExitConfirmOpen] = useState(false)

  const prevSyncRef = useRef<{ sessionId: string; hasStage: boolean }>({
    sessionId,
    hasStage: hasActiveStage,
  })

  // A previously open stage must not run a new card in the frame before the effect.
  const switching = prevSyncRef.current.sessionId !== sessionId || prevSyncRef.current.hasStage !== hasActiveStage
  const stageViewActive = hasActiveStage && (switching
    ? !isSafeBoot && readSessionStageViewPref(sessionId) === 'stage' : stageView === 'stage')
  useEffect(() => {
    const prev = prevSyncRef.current
    if (prev.sessionId === sessionId && prev.hasStage === hasActiveStage) return
    prevSyncRef.current = { sessionId, hasStage: hasActiveStage }

    if (!hasActiveStage) {
      setStageExitConfirmOpen(false)
      setStageView('chat')
      if (prev.hasStage) setImmersive(false)
      return
    }
    const shouldOpenStage = !isSafeBoot && readSessionStageViewPref(sessionId) === 'stage'
    const shouldBeImmersive = shouldOpenStage && readSessionImmersivePref(sessionId) !== 'off'
    setStageExitConfirmOpen(false)
    setStageView(shouldOpenStage ? 'stage' : 'chat')
    setImmersive(shouldBeImmersive)
  }, [sessionId, hasActiveStage, isSafeBoot])

  const pushBrowserHistoryIfNeeded = (wasImmersive: boolean) => {
    if (!wasImmersive && !isAndroidNativeHost()) {
      try {
        window.history.pushState({ nvImmersive: true }, '')
      } catch {
        // restricted frames may reject history writes
      }
    }
  }

  const enterImmersive = useCallback(() => {
    onBeforeEnter()
    setStageExitConfirmOpen(false)
    if (hasActiveStage) writeSessionImmersivePref(sessionId, true)
    setImmersive((prev) => {
      pushBrowserHistoryIfNeeded(prev)
      return true
    })
  }, [hasActiveStage, onBeforeEnter, sessionId])

  const exitImmersive = useCallback(() => {
    setStageExitConfirmOpen(false)
    if (hasActiveStage) writeSessionImmersivePref(sessionId, false)
    setImmersive(false)
  }, [hasActiveStage, sessionId])

  const enterStageView = useCallback(() => {
    if (!hasActiveStage) return
    onBeforeEnter()
    setStageExitConfirmOpen(false)
    writeSessionStageViewPref(sessionId, 'stage')
    setStageView('stage')
  }, [hasActiveStage, onBeforeEnter, sessionId])

  const toggleStageView = useCallback(() => {
    if (!hasActiveStage) return
    onBeforeEnter()
    setStageExitConfirmOpen(false)
    setStageView((prev) => {
      const next = prev === 'stage' ? 'chat' : 'stage'
      writeSessionStageViewPref(sessionId, next)
      return next
    })
  }, [hasActiveStage, onBeforeEnter, sessionId])

  const forceExitImmersive = useCallback(() => {
    onStopActiveRun()
    setStageExitConfirmOpen(false)
    if (hasActiveStage) writeSessionImmersivePref(sessionId, false)
    setImmersive(false)
  }, [onStopActiveRun, hasActiveStage, sessionId])

  const requestExitImmersive = useCallback(() => {
    if (hasActiveStage && immersive) {
      setStageExitConfirmOpen(true)
    } else {
      exitImmersive()
    }
  }, [exitImmersive, hasActiveStage, immersive])

  return {
    stageView,
    stageViewActive,
    immersive: switching ? stageViewActive && readSessionImmersivePref(sessionId) === 'on' : immersive,
    setImmersive,
    stageExitConfirmOpen,
    setStageExitConfirmOpen,
    enterImmersive,
    exitImmersive,
    enterStageView,
    toggleStageView,
    forceExitImmersive,
    requestExitImmersive,
  }
}
