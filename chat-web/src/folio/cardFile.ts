import type { CardModule, ContextCard, CardImmersiveStage, CompatRenderRule, StageAssetEntry } from '../bridge/protocol'
import { getStageAssetMimeType, MAX_STAGE_ASSET_BYTES, MAX_STAGE_ASSETS_TOTAL_BYTES } from '../utils/zipAssets'

import { cardTools } from '../../../novex-card-mcp/src/card-format.mjs'
export { cardModules, cardTags, cardTools } from '../../../novex-card-mcp/src/card-format.mjs'

type Row = Record<string, unknown>
const isRow = (v: unknown): v is Row => v !== null && typeof v === 'object' && !Array.isArray(v)
const absent = (v: unknown) => v === null || v === undefined
const text = (v: unknown) => typeof v === 'string' ? v : ''

/** A file either imports as a whole or stays out of the library. Unfilled modules are valid. */
export function cardRows(input: unknown[]): Row[] {
  return input.map(c => {
    if (!isRow(c) || !text(c.name).trim() || (c.kind !== 'character' && c.kind !== 'world')) throw new Error('Invalid card')
    if (['content', 'summary', 'coverUrl'].some(k => !absent(c[k]) && typeof c[k] !== 'string')) throw new Error('Invalid field')
    return c
  })
}
export function cardRules(value: unknown): CompatRenderRule[] | undefined {
  if (absent(value)) return undefined
  if (!Array.isArray(value)) throw new Error('Invalid rules')
  return value.map((rule, idx) => {
    if (!isRow(rule) || !text(rule.findRegex).trim() || (!absent(rule.replaceString) && typeof rule.replaceString !== 'string') ||
        (!absent(rule.placement) && (!Array.isArray(rule.placement) || rule.placement.some(role => role !== 'user' && role !== 'assistant')))) {
      throw new Error('Invalid display rule')
    }
    return {
      id: text(rule.id) || 'rule-' + (idx + 1), name: text(rule.name), findRegex: text(rule.findRegex),
      replaceString: text(rule.replaceString), placement: Array.isArray(rule.placement) ? rule.placement : undefined,
      disabled: rule.disabled === true, markdownOnly: rule.markdownOnly === true, promptOnly: rule.promptOnly === true,
    }
  })
}

function cardAssets(value: unknown): Record<string, StageAssetEntry> | undefined {
  if (absent(value)) return undefined
  if (!isRow(value)) throw new Error('Invalid asset map')
  let total = 0
  return Object.fromEntries(Object.entries(value).map(([path, a]) => {
    const mimeType = getStageAssetMimeType(path)
    if (!isRow(a) || !mimeType || (!absent(a.path) && a.path !== path) || (!absent(a.mimeType) && a.mimeType !== mimeType) ||
        typeof a.dataUrl !== 'string' || !a.dataUrl.startsWith('data:' + mimeType + ';base64,')) throw new Error('Invalid asset')
    const data = a.dataUrl.slice(a.dataUrl.indexOf(',') + 1)
    const bytes = data.length * .75 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0)
    total += bytes
    if (bytes > MAX_STAGE_ASSET_BYTES || total > MAX_STAGE_ASSETS_TOTAL_BYTES ||
        !/^[a-zA-Z0-9+/]+=*$/.test(data)) throw new Error('Invalid image')
    return [path, { path, mimeType, dataUrl: a.dataUrl,
      ...(typeof a.width === 'number' ? { width: a.width } : {}), ...(typeof a.height === 'number' ? { height: a.height } : {}) }]
  }))
}

// A local bundle id is only valid for an installed archive. A portable file cannot grant access to one.
export function cardStage(value: unknown): CardImmersiveStage | undefined {
  if (absent(value)) return undefined
  if (!isRow(value) || typeof value.html !== 'string' ||
      (!absent(value.initialState) && !isRow(value.initialState))) throw new Error('Invalid stage')
  return {
    html: value.html, tools: cardTools(value.tools), assets: cardAssets(value.assets),
    ...(isRow(value.initialState) ? { initialState: value.initialState } : {}),
    ...(typeof value.updatedAtMs === 'number' ? { updatedAtMs: value.updatedAtMs } : {}),
  }
}

// [设计意图] 旧版已经导入过的卡和故事中的副本必须一同补空。保留旧故事消息和已安装的资源编号。
export function fillMissingFields(card: ContextCard): ContextCard {
  const next = { ...card, name: text(card.name), summary: text(card.summary), content: text(card.content) }
  if (Array.isArray(card.modules)) next.modules = card.modules.map((m, i) => ({
    ...m, id: text(m?.id) || 'm-' + (i + 1), title: text(m?.title), body: text(m?.body),
    ...(m?.triggers != null ? { triggers: Array.isArray(m.triggers) ? m.triggers.filter(t => typeof t === 'string') : [] } : {}),
  }))
  if (Array.isArray(card.immersiveStage?.tools)) next.immersiveStage = { ...card.immersiveStage,
    tools: card.immersiveStage.tools.filter(t => text(t?.name).trim()).map(t => ({
      ...t, description: text(t.description), parameters: isRow(t.parameters) ? t.parameters : {},
    })) }
  if (Array.isArray(card.compatRenderRules)) next.compatRenderRules = card.compatRenderRules
    .filter(r => text(r?.findRegex).trim()).map(r => ({ ...r, replaceString: text(r.replaceString) }))
  return next
}

export function restoreSessionCards<T extends { mountedCardSnapshots?: Record<string, ContextCard> }>(session: T): T {
  if (!session.mountedCardSnapshots) return session
  const entries = Object.entries(session.mountedCardSnapshots).filter(([, card]) => isRow(card))
  return { ...session, mountedCardSnapshots: Object.fromEntries(entries.map(([id, card]) => [id, fillMissingFields(card)])) }
}

// 只有正文的旧卡在所有入口都显示同一章。展开和链接不会改写原卡。
export function getCardModules(card: ContextCard): CardModule[] {
  if (card.modules?.length) return card.modules
  return [{ id: 'm-root', title: card.name, body: card.content, routing: 'always' }]
}
