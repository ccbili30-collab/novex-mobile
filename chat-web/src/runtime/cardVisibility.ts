import type { CardModule, ContextCard, ModuleRoutingMode } from '../bridge/protocol'

export function resolveModuleRouting(mod: Pick<CardModule, 'routing'>): ModuleRoutingMode {
  if (mod.routing === 'triggered' || mod.routing === 'manual') return mod.routing
  return 'always'
}

/**
 * [设计意图] 旧版导入、智能制卡、手动制卡曾把正文开头另存为常驻简介。
 * 仅在组装消息时比对旧版截取方式，隐去与受限正文一致的旧摘录。
 * 旧库没有来源标记，用户写了完全相同的简介时也优先保护设定。
 * 不重写卡、存档或历史消息。签名与实际发送必须使用同一份简介。
 */
export function storySummary(card: ContextCard): string {
  const summary = card.summary.trim()
  if (!summary || summary.length > 80 || !card.modules?.length) return summary
  for (const m of card.modules) {
    if (resolveModuleRouting(m) === 'always' || !m.body.trim()) continue
    const body = m.body.trim()
    if ([body.split('\n')[0].trim().slice(0, 48),
      body.replace(/[#>*`\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60),
      body.slice(0, 48), body.replace(/\s+/g, ' ').slice(0, 80), body.slice(0, 40),
      ('【' + m.title + '】\n' + body).slice(0, 40)].some(prefix => prefix.trim() === summary)) return ''
    if (summary === card.content.slice(0, 40).trim() && summary.includes('【' + m.title + '】')) return ''
  }
  return summary
}

/** 查询路径和正文都不参与触发。传入的文字只取当前用户消息的原文，调用方已统一转为小写。 */
export function matchingTriggers(mod: Pick<CardModule, 'triggers'>, normalizedUser: string): string[] {
  if (!normalizedUser || !Array.isArray(mod.triggers)) return []
  return mod.triggers.map(raw => raw.trim()).filter(word => word && normalizedUser.includes(word.toLowerCase()))
}
