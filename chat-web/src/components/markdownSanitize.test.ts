import { describe, expect, it } from 'vitest'
import { sanitizeSafeUrl } from './MarkdownView'
import { MESSAGES } from '../i18n/locales'

describe('markdown URL sanitization', () => {
  it('blocks dangerous URL schemes', () => {
    expect(sanitizeSafeUrl('javascript:alert(1)')).toBeNull()
    expect(sanitizeSafeUrl('  JaVaScRiPt:alert(1)  ')).toBeNull()
    expect(sanitizeSafeUrl('java\nscript:alert(1)')).toBeNull()
    expect(sanitizeSafeUrl('vbscript:msgbox(1)')).toBeNull()
    expect(sanitizeSafeUrl('data:text/html,<script>alert(1)</script>')).toBeNull()
  })

  it('preserves standard safe URLs', () => {
    expect(sanitizeSafeUrl('https://noven.example.com/docs?a=1')).toBe(
      'https://noven.example.com/docs?a=1',
    )
    expect(sanitizeSafeUrl('http://127.0.0.1:5174')).toBe('http://127.0.0.1:5174')
    expect(sanitizeSafeUrl('mailto:hi@example.com')).toBe('mailto:hi@example.com')
  })
})

describe('i18n dictionary symmetry', () => {
  it('keeps identical key sets between zh and en', () => {
    const zhKeys = Object.keys(MESSAGES.zh).sort()
    const enKeys = Object.keys(MESSAGES.en).sort()
    expect(zhKeys).toEqual(enKeys)
    for (const key of zhKeys) {
      expect(MESSAGES.zh[key as keyof typeof MESSAGES.zh].length).toBeGreaterThan(0)
      expect(MESSAGES.en[key as keyof typeof MESSAGES.en].length).toBeGreaterThan(0)
    }
  })
})
