import { useContext, useEffect, useRef, useState } from 'react'
import type { DisplayPreferences, FontFamilyStyle, FontSizeScale, ThemePreference, VisualStyle } from '../bridge/protocol'
import { CheckIcon } from '../components/Icons'
import type { LocaleCopy } from '../i18n/locales'
import { customAccent } from '../state/appearance'
import type { ShellStoreState } from '../state/chatStore'
import { NvButton, NvNotice, NvSection, NvSegmented, NvSettingField, NvSliderRow } from '../ui/Primitives'
import { ThemeContext } from '../ui/Theme'
import type { PreviewController } from './mockHost'

function AccentRow({ display, copy, save }: {
  display: DisplayPreferences
  copy: LocaleCopy
  save: PreviewController['updateDisplay']
}) {
  const theme = useContext(ThemeContext)
  const input = useRef<HTMLInputElement>(null)
  const accent = customAccent(display)
  const current = () => accent ?? getComputedStyle(document.documentElement).getPropertyValue('--nv-accent').trim()

  // 色盘从正在使用的色值打开，内置色只在共用色表定义一次。
  useEffect(() => {
    if (input.current) input.current.value = current()
  }, [accent, display.visualStyle, theme])

  return (
    <div className="nv-accent-row">
      <span className="nv-accent-row-label">{copy.accentColorLabel}</span>
      {accent && (
        <NvButton variant="ghost" onClick={() => save({ accentPreset: 'mint' })}>
          {copy.accentResetDefault}
        </NvButton>
      )}
      <label className="nv-color-wheel">
        <input
          ref={input}
          type="color"
          aria-label={copy.accentColorLabel}
          onChange={(e) => {
            const saved = save({ accentPreset: 'custom', customAccentHex: e.target.value })
            if (!saved) e.currentTarget.value = current()
          }}
        />
      </label>
    </div>
  )
}

export function AppearancePage({
  state,
  copy,
  controller,
}: {
  state: ShellStoreState
  copy: LocaleCopy
  controller: PreviewController
}) {
  const d = state.display
  const [failed, setFailed] = useState(false)
  const save = (patch: Partial<DisplayPreferences>) => {
    const saved = controller.updateDisplay(patch)
    setFailed(!saved)
    return saved
  }

  const themes: { id: ThemePreference; label: string }[] = [
    { id: 'system', label: copy.craftThemeSystem },
    { id: 'light', label: copy.craftThemeLight },
    { id: 'dark', label: copy.craftThemeDark },
  ]
  const surfaces: { id: VisualStyle; label: string }[] = [
    { id: 'pure-modern', label: copy.craftStylePureModern },
    { id: 'warm-paper', label: copy.craftStyleWarmPaper },
  ]
  const fonts: { id: FontFamilyStyle; label: string }[] = [
    { id: 'sans', label: copy.craftFontSans },
    { id: 'serif', label: copy.craftFontSerif },
    { id: 'kai', label: copy.craftFontKai },
  ]
  const sizes: { id: FontSizeScale; label: string }[] = [
    { id: 'sm', label: copy.craftSizeSm },
    { id: 'md', label: copy.craftSizeMd },
    { id: 'lg', label: copy.craftSizeLg },
  ]

  return (
    <>
      {failed && <NvNotice error>{copy.saveAppearanceFailed}</NvNotice>}
      <NvSection caption={copy.surfaceLabel} card={false}>
        <NvSegmented
          label={copy.surfaceLabel}
          options={surfaces}
          value={d.visualStyle}
          onChange={(visualStyle) => save({ visualStyle })}
          renderSample={({ id, label }, selected) => (
            <span className="nv-style-swatch" data-style={id}>
              <span>{label}</span>
              <span className="nv-style-pigments" aria-hidden="true">
                <i /><i /><i />
                {selected && <CheckIcon size={17} />}
              </span>
            </span>
          )}
        />
      </NvSection>
      <NvSection>
        <NvSettingField label={copy.themeModeLabel}>
          <NvSegmented
            label={copy.themeModeLabel}
            options={themes}
            value={d.themePreference ?? state.theme}
            onChange={(themePreference) => save({ themePreference })}
          />
        </NvSettingField>
        <AccentRow display={d} copy={copy} save={save} />
      </NvSection>

      <NvSection caption={copy.textCaption}>
        <NvSettingField label={copy.craftFontHeading}>
          <NvSegmented label={copy.craftFontHeading} options={fonts} value={d.fontFamily} onChange={(fontFamily) => save({ fontFamily })} />
        </NvSettingField>
        <NvSettingField label={copy.craftSizeHeading}>
          <NvSegmented label={copy.craftSizeHeading} options={sizes} value={d.fontSize} onChange={(fontSize) => save({ fontSize })} />
        </NvSettingField>
        <NvSliderRow
          label={copy.lineSpacingLabel}
          valueLabel={(d.lineSpacing ?? 1.74).toFixed(2)}
          min={1.4}
          max={2.2}
          step={0.02}
          value={d.lineSpacing ?? 1.74}
          onChange={(lineSpacing) => save({ lineSpacing })}
        />
        <NvSliderRow
          label={copy.letterSpacingLabel}
          valueLabel={`${((d.letterSpacing ?? 0.01) * 100).toFixed(1)}%`}
          min={-0.02}
          max={0.12}
          step={0.005}
          value={d.letterSpacing ?? 0.01}
          onChange={(letterSpacing) => save({ letterSpacing })}
        />
      </NvSection>
    </>
  )
}
