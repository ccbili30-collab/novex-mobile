import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { buildSandboxSrcDoc } from './compatPipeline'

const MIN_FRAME_HEIGHT = 44
const MAX_FRAME_HEIGHT = 1400

const THEME_VAR_NAMES = [
  '--nv-canvas',
  '--nv-surface',
  '--nv-pane',
  '--nv-primary-text',
  '--nv-secondary-text',
  '--nv-tertiary-text',
  '--nv-accent',
  '--nv-accent-deep',
  '--nv-accent-soft',
  '--nv-divider',
] as const

function readHostThemeVars(): Record<string, string> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return {}
  const styles = window.getComputedStyle(document.documentElement)
  const out: Record<string, string> = {}
  for (const name of THEME_VAR_NAMES) {
    const val = styles.getPropertyValue(name).trim()
    if (val) out[name] = val
  }
  return out
}

export const SandboxFrame = memo(function SandboxFrame({
  html,
  title,
  isLatest = false,
  onSendAction,
}: {
  html: string
  title: string
  isLatest?: boolean
  onSendAction?: (text: string) => void
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const nonceRef = useRef<string>(
    `nvx-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`,
  )
  const [height, setHeight] = useState(120)
  const [inView, setInView] = useState(isLatest)

  // Viewport recycling: unmount offscreen historical iframes while preserving
  // their last measured height so long chats stay 60fps on Android WebView.
  useEffect(() => {
    if (isLatest) {
      setInView(true)
      return
    }
    const el = wrapRef.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry) setInView(entry.isIntersecting)
      },
      { rootMargin: '420px 0px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [isLatest])

  useEffect(() => {
    const wrap = wrapRef.current
    if (wrap) wrap.style.minHeight = `${height}px`
    const frame = iframeRef.current
    if (frame) frame.style.height = `${height}px`
  }, [height, inView])

  useEffect(() => {
    const nonce = nonceRef.current
    const handleMessage = (event: MessageEvent) => {
      const data = event.data as Record<string, unknown> | null
      if (!data || data.nonce !== nonce) return
      if (data.type === 'novex:resize' && typeof data.height === 'number' && Number.isFinite(data.height)) {
        const clamped = Math.max(MIN_FRAME_HEIGHT, Math.min(MAX_FRAME_HEIGHT, Math.ceil(data.height)))
        setHeight(clamped)
      } else if (data.type === 'novex:send' && typeof data.text === 'string' && data.text.trim()) {
        onSendAction?.(data.text.trim())
      }
    }
    window.addEventListener('message', handleMessage)
    return () => window.removeEventListener('message', handleMessage)
  }, [onSendAction])

  const srcDoc = useMemo(
    () => (inView ? buildSandboxSrcDoc(html, nonceRef.current, readHostThemeVars()) : ''),
    [html, inView],
  )

  return (
    <div ref={wrapRef} className="nv-sandbox-frame-wrap">
      {inView && (
        <iframe
          ref={iframeRef}
          className="nv-sandbox-iframe"
          title={title}
          sandbox="allow-scripts allow-forms"
          srcDoc={srcDoc}
          scrolling="no"
        />
      )}
    </div>
  )
})
