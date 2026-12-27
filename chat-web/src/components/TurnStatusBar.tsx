import { useEffect, useState } from 'react'
import type { ChatMessage } from '../bridge/protocol'
import type { LocaleCopy } from '../i18n/locales'
import { AlertIcon, RetryIcon } from './Icons'

const SLOW_THRESHOLD_MS = 8000

function formatElapsed(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)}s`
}

export function TurnStatusBar({
  message,
  copy,
  onRetry,
}: {
  message: ChatMessage
  copy: LocaleCopy
  onRetry: (messageId: string) => void
}) {
  const phase = message.phase
  const isWaiting = phase === 'connecting' || phase === 'retrying'
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    if (!isWaiting) return
    setNowMs(Date.now())
    const timer = window.setInterval(() => setNowMs(Date.now()), 100)
    return () => window.clearInterval(timer)
  }, [isWaiting, message.phaseStartedAtMs])

  if (isWaiting) {
    const startMs = message.phaseStartedAtMs ?? message.createdAtMs
    const elapsedMs = Math.max(0, nowMs - startMs)
    const isSlow = elapsedMs >= SLOW_THRESHOLD_MS
    const label =
      phase === 'retrying'
        ? message.phaseDetail || copy.phaseRetrying
        : copy.phaseConnecting

    return (
      <div className="nv-status-wrap" aria-live="polite">
        <div className={`nv-status-pill ${isSlow ? 'nv-status-pill--warn' : ''}`}>
          <span className={`nv-pulse-dot ${isSlow ? 'nv-pulse-dot--warn' : ''}`} />
          <span>{label}</span>
          <span className="nv-status-timer">{formatElapsed(elapsedMs)}</span>
        </div>
        {isSlow && <div className="nv-status-sub">{copy.phaseSlowHint}</div>}
      </div>
    )
  }

  if (phase === 'error') {
    return (
      <div className="nv-error-banner" role="alert">
        <div className="nv-error-main">
          <AlertIcon size={16} />
          <span>{message.errorMessage || copy.phaseError}</span>
        </div>
        <button
          type="button"
          className="nv-retry-inline-btn"
          onClick={() => onRetry(message.id)}
        >
          <RetryIcon size={13} />
          <span>{copy.actionRetry}</span>
        </button>
      </div>
    )
  }

  if (phase === 'stopped') {
    return <div className="nv-stopped-tag">{copy.phaseStopped}</div>
  }

  return null
}
