import type { ContextCard, CardModule, CardSessionDefaults } from '../bridge/protocol'
import { storySummary } from '../runtime/cardVisibility'
import { getCardModules } from './cardFile'
import { artCopy } from '../i18n/folio'
import { MESSAGES } from '../i18n/locales'
import { uid } from './model'

export type CardChange = Partial<Pick<ContextCard, 'name' | 'summary' | 'coverUrl' | 'tags' |
  'modules' | 'defaults' | 'compatRenderEnabled' | 'immersiveStage'>>
export type Revision = 'ok' | 'changed' | 'failed' | 'excerpt'

export function blankChapter(): CardModule {
  return { id: 'mod-' + uid(), title: '', body: '', routing: 'always' }
}

export function firstEmpty(card: ContextCard) {
  const chapters = getCardModules(card)
  const one = chapters.length === 1 ? chapters[0] : undefined
  if (!one || one.body.trim() || (one.routing && one.routing !== 'always') || one.triggers?.length) return
  if (!one.title.trim() || [artCopy(MESSAGES.zh).profile, artCopy(MESSAGES.en).profile].includes(one.title.trim())) return one
}

export function withChapter(card: ContextCard, id: string, next?: CardModule): CardChange {
  const chapters = getCardModules(card)
  const modules = !next ? chapters.filter(c => c.id !== id)
    : chapters.some(c => c.id === id) ? chapters.map(c => c.id === id ? next : c) : [...chapters, next]
  // 删除最后一节也不能让旧的整段正文被重新当成无章节卡。
  return { modules: modules.length ? modules : [blankChapter()] }
}

export function openingRules(base: CardSessionDefaults | undefined, changes: CardSessionDefaults) {
  const next = { ...base, ...changes }
  for (const key of ['textStylePrompt', 'perTurnPrompt'] as const) {
    if (!next[key]?.trim()) delete next[key]
  }
  for (const key of ['diceInjectionEnabled', 'ledgerInjectionEnabled'] as const) {
    if (!next[key]) delete next[key]
  }
  return Object.keys(next).length ? next : undefined
}

export function revised(original: ContextCard, change: CardChange): ContextCard {
  const next = { ...original, ...change, updatedAtMs: Date.now() }
  if (change.name !== undefined) next.name = change.name.trim() || original.name
  if (change.summary !== undefined) next.summary = change.summary.trim()
  if (change.modules) {
    next.content = change.modules.filter(m => m.body.trim()).map(m => '【' + m.title + '】\n' + m.body).join('\n\n')
  }
  return next
}

// 旧卡的简介有时是受限章节的摘录。改完正文后不再匹配原摘录时，交给作者决定是否一同移除。
export function wouldRevealExcerpt(original: ContextCard, next: ContextCard) {
  return !!original.summary.trim() && !storySummary(original) && original.summary.trim() === next.summary.trim() &&
    !!storySummary(next)
}
