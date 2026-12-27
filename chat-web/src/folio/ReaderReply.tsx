import { useLayoutEffect, useRef } from 'react'
import type { LocaleCopy } from '../i18n/locales'
import type { ArtCopy } from '../i18n/folio'
import { ChevronLeftIcon, SendIcon } from '../components/Icons'
import { NvButton } from '../ui/Primitives'

/**
 * [设计意图] 留在同一幅场景里接话，退出后能接着编辑刚才的草稿。
 * 输入值和发送动作都来自原对话。附件或引用须先回原输入框看清楚再发。
 * 这里仅展开文字，避免窄屏挤满工具。不能藏着发送附件，不能另建会话或另发请求。
 */
export interface StoryComposer {
  text: string; change: (s: string) => void; submit: () => void; hasExtras: boolean
}
export function ReaderReply({ composer, copy, t, fold, send }: {
  composer: StoryComposer; copy: LocaleCopy; t: ArtCopy; fold: () => void; send: () => void
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => { ref.current?.focus({ preventScroll: true }) }, [])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(110, el.scrollHeight + 2) + 'px'
  }, [composer.text])
  return <div className="nv-reader-reply">
    <NvButton variant="icon" aria-label={t.foldReply} onClick={fold}><ChevronLeftIcon size={19} /></NvButton>
    <textarea rows={1} ref={ref} value={composer.text} aria-label={t.speak} placeholder={copy.previewMockInputPlaceholder}
      onChange={e => composer.change(e.target.value)}
      onKeyDown={e => {
        if (!e.nativeEvent.isComposing && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          if (composer.text.trim()) send()
        }
      }} />
    <NvButton variant="icon" className="nv-reader-send" aria-label={copy.previewSendLabel}
      disabled={!composer.text.trim()} onClick={send}><SendIcon /></NvButton>
  </div>
}
