import { useEffect, useRef, useState } from 'react'
import type { Locale } from '../i18n/locales'
import { getMediaServicesCopy } from '../i18n/mediaServicesCopy'
import {
  updateSessionProactiveConfig,
  useSessionProactiveConfig,
  type ProactivePreset,
} from '../runtime/mediaServices'
import {
  NvButton,
  NvSection,
  NvSegmented,
  NvSettingField,
  NvSwitchRow,
} from '../ui/Primitives'
import type { PreviewController } from './mockHost'

type TimeUnit = 'm' | 'h'

function splitMinutes(totalMins: number): { num: number; unit: TimeUnit } {
  if (totalMins >= 60 && totalMins % 60 === 0) {
    return { num: totalMins / 60, unit: 'h' }
  }
  return { num: totalMins, unit: 'm' }
}

function toMinutes(num: number, unit: TimeUnit): number {
  const safe = Math.max(1, Math.round(num))
  return unit === 'h' ? Math.min(1440, safe * 60) : Math.min(1440, Math.max(5, safe))
}

export function SessionProactiveSection({
  sessionId,
  locale,
  controller,
}: {
  sessionId: string
  locale: Locale
  controller: PreviewController
}) {
  const cfg = useSessionProactiveConfig(sessionId)
  const c = getMediaServicesCopy(locale)
  const [justSent, setJustSent] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const freqOptions: { id: ProactivePreset; label: string }[] = [
    { id: 'rare', label: c.freqRare },
    { id: 'normal', label: c.freqNormal },
    { id: 'clingy', label: c.freqClingy },
    { id: 'custom', label: c.freqCustom },
  ]

  const minPart = splitMinutes(cfg.minMinutes)
  const maxPart = splitMinutes(cfg.maxMinutes)

  const commitMin = (num: number, unit: TimeUnit) => {
    const nextMin = toMinutes(num, unit)
    updateSessionProactiveConfig(sessionId, {
      preset: 'custom',
      minMinutes: nextMin,
      maxMinutes: Math.max(nextMin, cfg.maxMinutes),
    })
  }

  const commitMax = (num: number, unit: TimeUnit) => {
    const nextMax = Math.max(cfg.minMinutes, toMinutes(num, unit))
    updateSessionProactiveConfig(sessionId, { preset: 'custom', maxMinutes: nextMax })
  }

  const handleTrySend = () => {
    const trigger = cfg.wakePrompt.trim() || c.sessionWakeDefaultTrigger
    controller.sendUserMessage(trigger)
    setJustSent(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setJustSent(false), 2400)
  }

  const isCustom = cfg.preset === 'custom'
  const staticRangeText = `${minPart.num}${minPart.unit} – ${maxPart.num}${maxPart.unit}`

  const rangeValueLabel = isCustom ? (
    <span className="nv-inline-range">
      <input
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={4}
        className="nv-inline-num"
        aria-label={c.sessionMinLabel}
        value={minPart.num}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D+/g, '')
          const n = Number(digits)
          if (digits && Number.isFinite(n) && n > 0) commitMin(n, minPart.unit)
        }}
      />
      <button
        type="button"
        className="nv-inline-unit"
        onClick={() => commitMin(minPart.num, minPart.unit === 'h' ? 'm' : 'h')}
      >
        {minPart.unit}
      </button>
      <span className="nv-inline-sep">–</span>
      <input
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={4}
        className="nv-inline-num"
        aria-label={c.sessionMaxLabel}
        value={maxPart.num}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D+/g, '')
          const n = Number(digits)
          if (digits && Number.isFinite(n) && n > 0) commitMax(n, maxPart.unit)
        }}
      />
      <button
        type="button"
        className="nv-inline-unit"
        onClick={() => commitMax(maxPart.num, maxPart.unit === 'h' ? 'm' : 'h')}
      >
        {maxPart.unit}
      </button>
    </span>
  ) : (
    staticRangeText
  )

  return (
    <>
      <NvSection
        caption={c.sessionSection}
        trailing={
          cfg.proactiveEnabled ? (
            <NvButton variant="ghost" onClick={handleTrySend}>
              {justSent ? c.sessionWakeTestDone : c.sessionWakeTestBtn}
            </NvButton>
          ) : undefined
        }
      >
        <NvSwitchRow
          title={c.sessionWakeTitle}
          description={c.sessionWakeDesc}
          checked={cfg.proactiveEnabled}
          onChange={(proactiveEnabled) => updateSessionProactiveConfig(sessionId, { proactiveEnabled })}
        />
        {cfg.proactiveEnabled && (
          <>
            <NvSettingField label={c.sessionFreqLabel} valueLabel={rangeValueLabel}>
              <NvSegmented
                options={freqOptions}
                value={cfg.preset}
                onChange={(preset) => updateSessionProactiveConfig(sessionId, { preset })}
              />
            </NvSettingField>
            <NvSettingField label={c.sessionWakePromptLabel}>
              <textarea
                className="nv-console-input"
                rows={2}
                placeholder={c.sessionWakePromptPlaceholder}
                value={cfg.wakePrompt}
                onChange={(e) => updateSessionProactiveConfig(sessionId, { wakePrompt: e.target.value })}
              />
            </NvSettingField>
          </>
        )}
      </NvSection>
    </>
  )
}
