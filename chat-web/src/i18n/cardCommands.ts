import type { Locale } from './locales'

const zh = {
  ambiguous: '有多张候选卡或同名章节，请先选定要改的那一张和章节',
  not_found: '没有找到要操作的卡片或章节',
  invalid: '卡片内容不完整或触发方式有误',
  excerpt: '旧简介里有受保护的摘录，请先在卡片里处理简介',
  changed: '原卡已变化，请先核对版本',
  failed: '手机未能保存，原卡保持不变',
  unchanged: '没有更改卡片',
  created: '已保存新卡',
  written: '已保存章节',
  deleted: '已删除章节',
  read: '查看卡片',
  updated: '已保存卡片信息',
  mounted: '已加入当前对话',
  unmounted: '已从当前对话移除',
  unnamed: '未命名卡片',
  chapter: '设定',
}
const en: Record<keyof typeof zh, string> = {
  ambiguous: 'Multiple matches. Select a specific card and chapter first',
  not_found: 'Card or chapter not found',
  invalid: 'Incomplete card or invalid trigger settings',
  excerpt: 'Review the protected excerpt in the introduction first',
  changed: 'The original has changed. Review both versions first',
  failed: 'Could not save. The original is unchanged',
  unchanged: 'Card unchanged',
  created: 'New card saved', written: 'Chapter saved', deleted: 'Chapter deleted', read: 'View card',
  updated: 'Card details saved', mounted: 'Added to this chat', unmounted: 'Removed from this chat',
  unnamed: 'Untitled card', chapter: 'Notes',
}
export const commands = (locale: Locale) => locale === 'zh' ? zh : en
