import { expect, it } from 'vitest'
import { getUserManualChapters } from './manualData'
import { getCopy } from './locales'

it('keeps both manuals searchable by current labels and covers the same tasks', () => {
  const ids = getUserManualChapters('zh').map(c => c.id)
  expect(getUserManualChapters('en').map(c => c.id)).toEqual(ids)
  expect(new Set(ids).size).toBe(ids.length)
  for (const locale of ['zh','en'] as const) {
    const copy = getCopy(locale)
    expect(getUserManualChapters(locale, copy.sessionRemindLabel).map(c => c.id)).toContain('reminder')
    expect(getUserManualChapters(locale, copy.meRowConnectTitle).map(c => c.id)).toContain('start')
  }
  expect(getUserManualChapters('zh', '附言 清空').some(c => c.id === 'reminder')).toBe(true)
  expect(getUserManualChapters('zh', '问号问号问号')).toHaveLength(0)
})
