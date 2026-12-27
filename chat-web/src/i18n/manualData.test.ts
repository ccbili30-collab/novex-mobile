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

it('finds whole questions, common names, full-width input and controls directly from the interface', () => {
  const first = (q: string) => getUserManualChapters('zh', q)[0]?.id
  expect(first('每轮附言怎么使用？')).toBe('reminder')
  expect(first('会话设置在哪里')).toBe('rules')
  expect(first('每轮附言怎么用')).toBe('reminder')
  expect(first('请问，怎样关闭每轮附言')).toBe('reminder')
  expect(first('如何开启跨会话记忆？')).toBe('memory')
  expect(first('怎么恢复薄荷色？')).toBe('appearance')
  expect(first('怎么下载最新版？')).toBe('backup')
  expect(first('找不到下载链接')).toBe('backup')
  expect(first('我的长期记忆在哪')).toBe('memory')
  expect(first('怎么接入 ＭＣＰ（模型上下文协议）')).toBe('local')
  expect(first('怎么画图')).toBe('services')
  expect(first('怎么恢复备份')).toBe('backup')
  expect(first('压缩上下文')).toBe('context')
  expect(first('怎么使用？')).toBeUndefined()
  expect(first('？？？')).toBeUndefined()
  expect(first('不存在的项目怎么用')).toBeUndefined()
  expect(getUserManualChapters('en','How do I use per-turn notes?')[0]?.id).toBe('reminder')
  for (const locale of ['zh', 'en'] as const) {
    const c = getCopy(locale)
    for (const label of [c.realityMasterTitle, c.storyDice, c.storyLedger, c.realityIpTitle, c.sessionTabModel]) {
      expect(getUserManualChapters(locale, label)[0]?.id).toBe('rules')
    }
    expect(getUserManualChapters(locale, c.aboutLabLabel)[0]?.id).toBe('local')
    expect(getUserManualChapters(locale, c.importFullBackupBtn)[0]?.id).toBe('backup')
  }
})
