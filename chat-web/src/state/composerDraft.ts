import type { ChatAttachment } from '../bridge/protocol'

type Quote = { messageId: string; text: string }
type Draft = { text: string; files: ChatAttachment[]; quote: Quote | null }

// [设计意图] 每一局有自己的输入区。草稿只在本次运行中跟随故事对象存在，不写入故事、备份或请求。
// 文件读取持有打开选择器时的草稿，哪怕随后切换故事、删除会话或用相同编号恢复备份，也不会串稿。
export class ComposerDraft {
  private state: Draft = { text: '', files: [], quote: null }
  private listeners = new Set<() => void>()
  private loading = 0

  isEmpty = () => !this.loading && !this.state.text && !this.state.files.length && !this.state.quote

  async read(files: Promise<ChatAttachment[]>) {
    this.loading++
    try { this.add(await files) } finally { this.loading-- }
  }

  get = () => this.state
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private patch(next: Partial<Draft>) {
    this.state = { ...this.state, ...next }
    for (const notify of this.listeners) notify()
  }

  edit = (text: string) => this.patch({ text })
  quote = (quote: Quote | null) => this.patch({ quote })
  add = (files: ChatAttachment[]) => this.patch({ files: [...this.state.files, ...files] })
  remove = (id: string) => this.patch({ files: this.state.files.filter(f => f.id !== id) })
  sent = () => this.patch({ text: '', files: [], quote: null })
}

export function storyDrafts() {
  const drafts = new WeakMap<object, ComposerDraft>()
  const forStory = (story: object) => {
    const existing = drafts.get(story)
    if (existing) return existing
    const fresh = new ComposerDraft()
    drafts.set(story, fresh)
    return fresh
  }
  return Object.assign(forStory, { has: (story: object) => drafts.get(story)?.isEmpty() === false })
}
