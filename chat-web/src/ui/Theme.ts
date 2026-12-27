import { createContext, useContext, useLayoutEffect, useSyncExternalStore } from 'react'
import { readSystemTheme, subscribeSystemTheme } from '../bridge/nativeHost'
import type { ThemeMode, ThemePreference } from '../bridge/protocol'

export const ThemeContext = createContext<ThemeMode>('light')
export const BarContrast = createContext<(mode?: ThemeMode) => void>(() => {})

// 仅限读者明确选择的阅读明暗或互动作品要求的图标对比度。退出时回到此刻的应用外观。
export function useBarContrast(override?: ThemeMode) {
  const setContrast = useContext(BarContrast)
  useLayoutEffect(() => {
    if (!override) return
    setContrast(override)
    return () => setContrast()
  }, [override, setContrast])
}

// 手选浅色或深色时停止监听，切回跟随时直接读取当前值。
const fixed = () => () => {}

export function useResolvedTheme(choice: ThemePreference): ThemeMode {
  return useSyncExternalStore(
    choice === 'system' ? subscribeSystemTheme : fixed,
    choice === 'system' ? readSystemTheme : () => choice,
  )
}
