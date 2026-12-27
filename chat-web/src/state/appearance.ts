import type { DisplayPreferences } from '../bridge/protocol'
import { isSafeImageUrl } from '../utils/attachments'
import { defaultDisplayPreferences } from './chatStore'

// [设计意图] 切换、重开与恢复备份只解释一次同一份外观偏好。
// 老存档的 mint 表达“使用内置强调色”，实际颜色由所选风格和明暗决定。
// 即使颜色值恰好相同，用户明确选的自定义色也必须保留。
// 风格、明暗、阅读字形与背景互不覆盖，切换这些选项不改作品本身。
export function customAccent(input: Partial<DisplayPreferences>) {
  const value = input.customAccentHex
  return input.accentPreset === 'custom' && typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)
    ? value : undefined
}

export function normalizeAppearance(input: Partial<DisplayPreferences>): DisplayPreferences {
  const defaults = defaultDisplayPreferences()
  const bounded = (n: number | undefined, min: number, max: number, fallback: number) =>
    typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
  const accent = customAccent(input)
  return {
    visualStyle: input.visualStyle === 'warm-paper' ? 'warm-paper' : defaults.visualStyle,
    fontFamily: input.fontFamily === 'serif' || input.fontFamily === 'kai' ? input.fontFamily : defaults.fontFamily,
    fontSize: input.fontSize === 'sm' || input.fontSize === 'lg' ? input.fontSize : defaults.fontSize,
    chatLayout: input.chatLayout === 'bubble' ? 'bubble' : defaults.chatLayout,
    userAvatarUrl: isSafeImageUrl(input.userAvatarUrl) ? input.userAvatarUrl : undefined,
    assistantAvatarUrl: isSafeImageUrl(input.assistantAvatarUrl) ? input.assistantAvatarUrl : undefined,
    themePreference: input.themePreference === 'system' || input.themePreference === 'dark'
      ? input.themePreference : 'light',
    accentPreset: accent ? 'custom' : defaults.accentPreset,
    customAccentHex: accent ?? defaults.customAccentHex,
    chatBgUrl: isSafeImageUrl(input.chatBgUrl) ? input.chatBgUrl?.trim() : undefined,
    chatBgLuminance: bounded(input.chatBgLuminance, 0, 1, 0.5),
    chatBgMaskEnabled: input.chatBgMaskEnabled !== false,
    chatBgMaskTone: input.chatBgMaskTone === 'dark' ? 'dark' : 'white',
    chatBgTextTone: input.chatBgTextTone === 'light' || input.chatBgTextTone === 'dark' ? input.chatBgTextTone : 'auto',
    chatBgBlur: bounded(input.chatBgBlur, 0, 24, 4),
    chatBgScrim: bounded(input.chatBgScrim, 0, 0.95, 0.72),
    lineSpacing: bounded(input.lineSpacing, 1.4, 2.2, 1.74),
    letterSpacing: bounded(input.letterSpacing, -0.02, 0.12, 0.01),
  }
}
