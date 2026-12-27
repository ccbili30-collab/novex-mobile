import { useCallback, useEffect, useState } from 'react'
import { clamp } from './model'

interface ReadingView {
  mode: 'scene' | 'read'
  place?: { id: string; page: string }
  cursor?: string
  dark?: boolean
  size: number
}

// 新故事只记用户主动点选的阅读明暗。旧记录无法区分当时的默认值和手动选择，
// 保留原有值，直到读者点“跟随外观”。它只属于本机这段故事，不写进卡和对话。
export function useReadingView(sessionId: string, illustrated: boolean) {
  const key = 'novex.reading.' + sessionId
  const [view, setView] = useState<ReadingView>(() => {
    const defaults: ReadingView = { mode: illustrated ? 'scene' : 'read', size: 0 }
    try {
      const v: Partial<ReadingView> = JSON.parse(window.localStorage.getItem(key) ?? '{}')
      if (v?.mode === 'scene' || v?.mode === 'read') defaults.mode = v.mode
      if (typeof v?.size === 'number' && Number.isInteger(v.size)) defaults.size = clamp(v.size, -2, 5)
      if (typeof v?.cursor === 'string') defaults.cursor = v.cursor
      if (typeof v?.dark === 'boolean') defaults.dark = v.dark
      if (typeof v?.place?.id === 'string' && typeof v.place.page === 'string') defaults.place = v.place
    } catch { /* private browsing or a cleared preference */ }
    return defaults
  })
  useEffect(() => {
    try { window.localStorage.setItem(key, JSON.stringify(view)) } catch { /* still usable in memory */ }
  }, [key, view])
  const patchView = useCallback((patch: Partial<ReadingView>) => setView(old => ({ ...old, ...patch })), [])
  return [view, patchView] as const
}
