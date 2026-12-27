import { describe, expect, it } from 'vitest'
import { customAccent, normalizeAppearance } from './appearance'
import { defaultDisplayPreferences } from './chatStore'

describe('全局外观', () => {
  it('旧版内置强调色跟随界面风格，明确自选同一个色值时仍尊重选择', () => {
    const defaults = defaultDisplayPreferences()
    const user = { ...defaults, accentPreset: 'custom' as const }
    expect(customAccent(defaults)).toBeUndefined()
    expect(customAccent(normalizeAppearance({ ...defaults, visualStyle: 'warm-paper' }))).toBeUndefined()
    expect(customAccent(normalizeAppearance({ ...user, visualStyle: 'warm-paper' }))).toBe(defaults.customAccentHex)
  })

  it('切换风格只改变风格，完整重开保留阅读、头像、背景和明暗', () => {
    const before = normalizeAppearance({
      themePreference: 'system', fontFamily: 'kai', fontSize: 'lg',
      chatLayout: 'bubble', lineSpacing: 1.56, letterSpacing: 0.08,
      userAvatarUrl: 'data:image/png;base64,AAAA', chatBgUrl: 'data:image/png;base64,BBBB',
      chatBgMaskEnabled: false, chatBgTextTone: 'dark', chatBgBlur: 12,
    })
    expect(before.userAvatarUrl).toBeTruthy()
    expect(before.chatBgUrl).toBeTruthy()
    const choice = { ...before, visualStyle: 'warm-paper' as const }
    expect(normalizeAppearance(JSON.parse(JSON.stringify(choice)))).toEqual(choice)
    expect(normalizeAppearance({ ...choice, visualStyle: 'pure-modern' })).toEqual(before)
  })

  it('拒绝错误的自选色，缺少风格的旧配置沿用默认值', () => {
    const old = normalizeAppearance({ customAccentHex: 'invalid', accentPreset: 'custom', fontFamily: 'serif' })
    expect(old).toMatchObject({ fontFamily: 'serif', visualStyle: 'pure-modern', accentPreset: 'mint' })
    expect(customAccent(old)).toBeUndefined()
  })

  it('相同设置从配置和备份读入的结果一致，保留合法字段', () => {
    const values = JSON.parse('{"visualStyle":"future","fontSize":"xl","lineSpacing":5,"fontFamily":"kai","themePreference":"dark"}')
    const display = normalizeAppearance(values)
    expect(display).toMatchObject({ visualStyle: 'pure-modern', fontSize: 'md', fontFamily: 'kai', lineSpacing: 2.2, themePreference: 'dark' })
    expect(normalizeAppearance(display)).toEqual(display)
  })
})
