import { useEffect, useRef, useState } from 'react'
import { computeDrainCount } from '../streaming/streamEngine'

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export interface SmoothStreamResult {
  displayText: string
  isRevealing: boolean
}

const TAIL_SETTLE_MS = 680
const MIN_COMMIT_INTERVAL_MS = 32

/**
 * 将模型下发的流式文本放进按帧释放的平滑缓冲池：
 * 1. 历史消息初始化或切分支瞬间直接呈现全文，绝不重放打字机动画；
 * 2. 原地编辑缩短/改写正文时立即贴合结果；
 * 3. 流结束后留出 260ms 尾音时间让末段淡入动画播完，再静止固化。
 */
export function useSmoothStreamText(
  rawText: string,
  streaming: boolean,
  messageKey: string,
): SmoothStreamResult {
  const bypass = prefersReducedMotion()

  const [displayedLen, setDisplayedLen] = useState<number>(() => rawText.length)
  const [settling, setSettling] = useState<boolean>(false)

  const prevKeyRef = useRef<string>(messageKey)
  const prevRawRef = useRef<string>(rawText)
  const rawRef = useRef<string>(rawText)
  const displayedRef = useRef<number>(rawText.length)
  const streamingRef = useRef<boolean>(streaming)
  const wasStreamingRef = useRef<boolean>(streaming)
  const rafIdRef = useRef<number>(0)
  const lastTickRef = useRef<number>(0)

  rawRef.current = rawText
  streamingRef.current = streaming

  const cancelPendingFrame = () => {
    if (rafIdRef.current) {
      window.cancelAnimationFrame(rafIdRef.current)
      rafIdRef.current = 0
    }
  }

  useEffect(() => {
    if (prevKeyRef.current !== messageKey) {
      cancelPendingFrame()
      prevKeyRef.current = messageKey
      prevRawRef.current = rawText
      displayedRef.current = rawText.length
      wasStreamingRef.current = streaming
      setDisplayedLen(rawText.length)
      setSettling(false)
      return
    }

    if (bypass) {
      cancelPendingFrame()
      prevRawRef.current = rawText
      displayedRef.current = rawText.length
      setDisplayedLen(rawText.length)
      setSettling(false)
      return
    }

    const prevRaw = prevRawRef.current
    prevRawRef.current = rawText

    if (
      !streaming &&
      (rawText.length < displayedRef.current ||
        (rawText !== prevRaw &&
          displayedRef.current === prevRaw.length &&
          !wasStreamingRef.current))
    ) {
      cancelPendingFrame()
      displayedRef.current = rawText.length
      setDisplayedLen(rawText.length)
      setSettling(false)
    }

    if (streaming) {
      wasStreamingRef.current = true
      setSettling(false)
    }
  }, [messageKey, rawText, streaming, bypass])

  useEffect(() => {
    if (bypass) {
      cancelPendingFrame()
      return
    }

    if (displayedRef.current >= rawText.length) {
      if (!streaming && wasStreamingRef.current) {
        wasStreamingRef.current = false
        setSettling(true)
      }
      return
    }

    if (rafIdRef.current !== 0) return

    lastTickRef.current = performance.now()
    const step = (nowMs: number) => {
      rafIdRef.current = 0
      const targetText = rawRef.current
      const curLen = displayedRef.current
      if (curLen >= targetText.length) {
        if (!streamingRef.current && wasStreamingRef.current) {
          wasStreamingRef.current = false
          setSettling(true)
        }
        return
      }

      const elapsed = nowMs - lastTickRef.current
      if (streamingRef.current && elapsed < MIN_COMMIT_INTERVAL_MS) {
        rafIdRef.current = window.requestAnimationFrame(step)
        return
      }
      lastTickRef.current = nowMs
      const pending = targetText.slice(curLen)
      const count = computeDrainCount(pending, elapsed, !streamingRef.current)

      if (count > 0) {
        const nextLen = Math.min(targetText.length, curLen + count)
        displayedRef.current = nextLen
        setDisplayedLen(nextLen)
        if (nextLen >= rawRef.current.length) {
          if (!streamingRef.current && wasStreamingRef.current) {
            wasStreamingRef.current = false
            setSettling(true)
          }
          return
        }
      }

      rafIdRef.current = window.requestAnimationFrame(step)
    }

    rafIdRef.current = window.requestAnimationFrame(step)
  }, [bypass, messageKey, rawText, streaming])

  useEffect(() => () => cancelPendingFrame(), [])

  useEffect(() => {
    if (!settling) return
    const timer = window.setTimeout(() => setSettling(false), TAIL_SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [settling])

  if (bypass) {
    return { displayText: rawText, isRevealing: streaming }
  }

  const effectiveLen =
    prevKeyRef.current !== messageKey
      ? rawText.length
      : Math.min(displayedLen, rawText.length)

  return {
    displayText: rawText.slice(0, effectiveLen),
    isRevealing: streaming || effectiveLen < rawText.length || settling,
  }
}
