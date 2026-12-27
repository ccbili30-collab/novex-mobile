import { useState } from 'react'
import type { CacheInvalidationReason, SessionContextTelemetry } from '../bridge/protocol'
import type { LocaleCopy } from '../i18n/locales'
import { NvButton, NvPopover, NvSegmented } from '../ui/Primitives'

function fmt(n: number): string {
  if (n < 1000) return String(n)
  return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`
}

export function ContextRingPopover({
  telemetry,
  copy,
  onCompactNow,
  onChangeKeepRecent,
}: {
  telemetry: SessionContextTelemetry
  copy: LocaleCopy
  onCompactNow: () => void
  onChangeKeepRecent: (count: number) => void
}) {
  const [open, setOpen] = useState(false)

  const radius = 6.5
  const circumference = 2 * Math.PI * radius
  const ratio = Math.max(0.02, Math.min(1, telemetry.usageRatio))
  const pct = Math.max(0, Math.round(telemetry.usageRatio * 1000) / 10)
  const tone =
    telemetry.usageRatio >= 0.9 ? 'danger' : telemetry.usageRatio >= 0.75 ? 'warn' : 'ok'

  const limit = Math.max(1, telemetry.windowLimitTokens)
  const sysW = (telemetry.prefixStaticTokens / limit) * 100
  const histW = (telemetry.historyTokens / limit) * 100
  const tailW = (telemetry.tailDynamicTokens / limit) * 100

  const stateLabel =
    telemetry.cacheState === 'warm'
      ? `${copy.ctxCacheWarmBadge} ${Math.round(telemetry.cacheHitRatio * 100)}%`
      : telemetry.cacheState === 'invalidated'
        ? copy.ctxCacheBustBadge
        : copy.ctxCacheColdBadge

  const reasonText = (reason: CacheInvalidationReason): string => {
    switch (reason) {
      case 'system_prompt':
        return copy.ctxBustReasonSystemPrompt
      case 'cards_persona':
        return copy.ctxBustReasonCardsPersona
      case 'history_edit':
        return copy.ctxBustReasonHistoryEdit
      case 'model_switch':
        return copy.ctxBustReasonModelSwitch
    }
  }

  const keepOptions = [
    { id: '10', label: copy.ctxKeepRecentUnit.replace('{count}', '10') },
    { id: '16', label: copy.ctxKeepRecentUnit.replace('{count}', '16') },
    { id: '24', label: copy.ctxKeepRecentUnit.replace('{count}', '24') },
  ]
  const keepVal = String([10, 16, 24].includes(telemetry.keepRecentMessages) ? telemetry.keepRecentMessages : 16)

  return (
    <NvPopover
      open={open}
      onOpenChange={setOpen}
      origin="bottom-center"
      wrapperClassName="nv-ctx-ring-wrap"
      panelClassName="nv-ctx-popover"
      panelRole="dialog"
      panelLabel={copy.ctxPopoverTitle}
      trigger={
        <button
          type="button"
          className={`nv-ctx-ring-btn nv-ctx-ring-btn--${tone} ${open ? 'nv-ctx-ring-btn--open' : ''}`}
          aria-label={copy.ctxRingTitle}
          aria-expanded={open}
          onClick={(e) => {
            e.stopPropagation()
            setOpen((v) => !v)
          }}
        >
          <svg className="nv-ctx-ring-svg" width="16" height="16" viewBox="0 0 18 18" aria-hidden="true">
            <circle className="nv-ctx-ring-track" cx="9" cy="9" r={radius} fill="none" strokeWidth="2.2" />
            <circle
              className="nv-ctx-ring-progress"
              cx="9"
              cy="9"
              r={radius}
              fill="none"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeDasharray={circumference.toFixed(2)}
              strokeDashoffset={(circumference * (1 - ratio)).toFixed(2)}
              transform="rotate(-90 9 9)"
            />
          </svg>
          <span className="nv-ctx-ring-num">{fmt(telemetry.totalUsedTokens)}</span>
          <span className={`nv-ctx-cache-dot nv-ctx-cache-dot--${telemetry.cacheState}`} aria-hidden="true" />
        </button>
      }
    >
      <div className="nv-ctx-head">
            <div className="nv-ctx-head-main">
              <strong className="nv-ctx-big">{pct}%</strong>
              <span className="nv-ctx-sub">
                {fmt(telemetry.totalUsedTokens)} / {fmt(telemetry.windowLimitTokens)}
              </span>
            </div>
            <span className={`nv-ctx-state-pill nv-ctx-state-pill--${telemetry.cacheState}`}>
              {telemetry.compactionRecommended ? copy.ctxCompactionRecommended : stateLabel}
            </span>
          </div>

          <svg className="nv-ctx-bar" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true">
            <rect className="nv-ctx-bar-track" x="0" y="0" width="100" height="6" />
            <rect className="nv-ctx-bar-sys" x="0" y="0" width={sysW.toFixed(3)} height="6" />
            <rect className="nv-ctx-bar-hist" x={sysW.toFixed(3)} y="0" width={histW.toFixed(3)} height="6" />
            <rect
              className="nv-ctx-bar-tail"
              x={(sysW + histW).toFixed(3)}
              y="0"
              width={tailW.toFixed(3)}
              height="6"
            />
          </svg>

          <div className="nv-ctx-legend">
            <div className="nv-ctx-legend-row">
              <span className="nv-ctx-swatch nv-ctx-swatch--sys" />
              <span>{copy.ctxSystemShort}</span>
              <strong>{telemetry.prefixStaticTokens.toLocaleString()}</strong>
            </div>
            <div className="nv-ctx-legend-row">
              <span className="nv-ctx-swatch nv-ctx-swatch--hist" />
              <span>{copy.ctxHistoryShort}</span>
              <strong>{telemetry.historyTokens.toLocaleString()}</strong>
            </div>
            <div className="nv-ctx-legend-row">
              <span className="nv-ctx-swatch nv-ctx-swatch--tail" />
              <span>{copy.ctxTailShort}</span>
              <strong>{telemetry.tailDynamicTokens.toLocaleString()}</strong>
            </div>
            <div className="nv-ctx-legend-row">
              <span className="nv-ctx-swatch nv-ctx-swatch--cache" />
              <span>{copy.ctxCachedLabel}</span>
              <strong>{`${Math.round(telemetry.cacheHitRatio * 100)}%`}</strong>
            </div>
          </div>

          {telemetry.invalidatedReasons.length > 0 && (
            <ul className="nv-ctx-bust-list">
              {telemetry.invalidatedReasons.map((r) => (
                <li key={r}>{reasonText(r)}</li>
              ))}
            </ul>
          )}

          <div className="nv-ctx-rules">
            <span className="nv-ctx-rules-title">{copy.ctxCacheRulesTitle}</span>
            <ul className="nv-ctx-rules-list">
              <li>{copy.ctxBustReasonSystemPrompt}</li>
              <li>{copy.ctxBustReasonCardsPersona}</li>
              <li>{copy.ctxBustReasonHistoryEdit}</li>
              <li>{copy.ctxBustReasonModelSwitch}</li>
            </ul>
          </div>

          <div className="nv-ctx-keep-row">
            <span className="nv-ctx-compact-title">{copy.ctxKeepRecentLabel}</span>
            <NvSegmented
              options={keepOptions}
              value={keepVal}
              onChange={(val) => onChangeKeepRecent(Number(val))}
            />
          </div>

          <div className="nv-ctx-compact-row">
            <span className="nv-ctx-compact-title">
              {copy.ctxCompactionTitle}
              {telemetry.compactedAnchorCount > 0 &&
                ` · ${copy.ctxCompactedAnchorsBadge.replace('{count}', String(telemetry.compactedAnchorCount))}`}
            </span>
            <NvButton
              variant="primary"
              disabled={!telemetry.canCompactNow || telemetry.isCompacting}
              onClick={onCompactNow}
            >
              {telemetry.isCompacting
                ? copy.ctxCompactingBtn
                : telemetry.canCompactNow
                  ? copy.ctxCompactNowBtn
                  : copy.ctxCompactNeedMoreTurns}
            </NvButton>
      </div>
    </NvPopover>
  )
}
