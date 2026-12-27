import type { ChatMessage, ContextCard } from '../bridge/protocol'
import { extractStagePatch } from '../frontend-cards/stageProtocol'
import { withExcerpt } from './placement'
import { lettering, makePage, motif, uid, type Folio } from './model'

/**
 * [设计意图] 阅读沿用对话的活动分支，只投影正文。既不在阅读时运行前端卡，也不重写历史。
 * 已压缩的段落可能还在路径上，保留实际可见原文，略过系统分割线、摘要和制卡工作记录。
 * 旧版开场白包含软件使用说明，阅读时仅跳过未手改的系统开场，不解析自然语言猜测人物台词。
 * 所有续写仍由原有会话执行器处理，不引入第二条发包路径。
 */
export function readable(m: ChatMessage) {
  if (m.isContextDivider || m.isCompactionAnchor || m.sessionMode === 'work' || m.phase === 'error') return false
  if (!m.edited && (m.id.startsWith('card-intro-') || m.id.startsWith('work-card-intro-'))) return false
  return Boolean(m.content.trim() || m.attachments?.some(a => a.kind === 'image' && a.previewUrl))
}

// [设计意图] 只记消息编号，不存正文。换分支后若原段落不在当前路径，回到这条路径的最新一段。
export function readingStart(entries: readonly Pick<ChatMessage, 'id'>[], cursor: string | undefined, batch: number) {
  const saved = cursor ? entries.findIndex(m => m.id === cursor) : -1
  const current = saved >= 0 ? saved : entries.length - 1
  const first = Math.max(0, Math.min(current, entries.length - batch))
  return { first, current, seek: saved >= 0 || entries.length > batch ? current : undefined }
}

export function bodyOf(m: ChatMessage) {
  return m.role === 'user' ? m.content : extractStagePatch(m.content, m.phase === 'streaming').cleanText.trim()
}

export function quoteFolio(book: Folio, text: string, card: ContextCard, title: string): Folio {
  const page = makePage('plain', title)
  page.layers = [
    { ...motif('rule', 'cinnabar'), x: .5, y: .16, w: .26, h: .04 },
    { ...lettering(text, 'ink', .061), h: .55, y: .48, w: .77 },
    { ...lettering(card.name, 'pine', .041), y: .86, h: .1, w: .65 },
  ]
  return withExcerpt(book, page, uid())
}
