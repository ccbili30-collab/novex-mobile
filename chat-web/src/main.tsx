import './styles/tokens.css'
import './styles/controls.css'
import './styles/chat.css'
import './styles/motion.css'
import { getLastStorageError, loadDatabaseSnapshotAsync } from './storage/localDb'
import { isSafeImageUrl } from './utils/attachments'
import { StrictMode, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { customAccent } from './state/appearance'
import { BarContrast, ThemeContext, useResolvedTheme } from './ui/Theme'
import { createRoot } from 'react-dom/client'
import {
  installWindowBridge,
  isEmbeddedHost,
  setPreviewActionHandler,
} from './bridge/runtime'
import type { ThemeMode } from './bridge/protocol'
import { isAndroidNativeHost, nativeSetAppearance } from './bridge/nativeHost'
import { ChatStreamView } from './components/ChatStreamView'
import { createPreviewController } from './preview/mockHost'
import { PreviewShell } from './preview/PreviewShell'
import { createChatStore, useChatStoreSelector, type ChatStore, type ChatStoreState } from './state/chatStore'

function selectDocSync(s: ChatStoreState) {
  return { theme: s.theme, display: s.display, storySettings: s.storySettings, locale: s.locale }
}
function isDocSyncEqual(a: ReturnType<typeof selectDocSync>, b: ReturnType<typeof selectDocSync>) {
  return a.theme === b.theme && a.display === b.display && a.storySettings === b.storySettings && a.locale === b.locale
}

function DocumentSync({ store, children }: { store: ChatStore; children: ReactNode }) {
  const state = useChatStoreSelector(store, selectDocSync, isDocSyncEqual)
  useEffect(() => {
    const root = document.documentElement
    if (isAndroidNativeHost()) {
      root.dataset.nativeHost = 'android'
    } else if (typeof window !== 'undefined') {
      const qs = new URLSearchParams(window.location.search)
      if (qs.get('embed') === '1' || qs.get('embed') === 'true') {
        root.dataset.pcEmbed = '1'
        if (qs.get('toolbar') === '1' || qs.get('toolbar') === 'true') {
          root.dataset.pcEmbedToolbar = '1'
        }
      }
    }
    const vv = window.visualViewport
    if (!vv) return
    const syncIme = () => {
      const keyboardHeight = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))
      root.style.setProperty('--nv-ime-bottom', `${keyboardHeight}px`)
      root.dataset.imeOpen = keyboardHeight > 80 ? 'true' : 'false'
    }
    syncIme()
    vv.addEventListener('resize', syncIme)
    vv.addEventListener('scroll', syncIme)
    return () => {
      vv.removeEventListener('resize', syncIme)
      vv.removeEventListener('scroll', syncIme)
    }
  }, [])

  const theme = useResolvedTheme(state.display.themePreference ?? state.theme)
  const [bars, setBars] = useState<ThemeMode>()
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.theme = theme
    root.dataset.style = state.display.visualStyle
    if (isAndroidNativeHost()) {
      const canvas = getComputedStyle(root).getPropertyValue('--nv-canvas').trim()
      nativeSetAppearance(theme === 'dark', canvas, (bars ?? theme) === 'dark')
    }
  }, [theme, state.display.visualStyle, bars])

  useLayoutEffect(() => {
    const { dataset, style } = document.documentElement
    const {
      chatBgUrl,
      chatBgLuminance,
      chatBgMaskEnabled,
      chatBgMaskTone,
      chatBgTextTone,
      chatBgBlur,
      chatBgScrim,
      lineSpacing,
      letterSpacing,
    } = state.display

    const accent = customAccent(state.display)
    dataset.accent = accent ? 'custom' : 'default'
    if (accent) style.setProperty('--nv-custom-accent', accent)
    else style.removeProperty('--nv-custom-accent')

    const sessionBg = isSafeImageUrl(state.storySettings.sessionBgUrl)
      ? state.storySettings.sessionBgUrl?.trim()
      : undefined
    const globalBg = isSafeImageUrl(chatBgUrl) ? chatBgUrl?.trim() : undefined
    const activeBgUrl = sessionBg || globalBg
    const rawLum = sessionBg
      ? (state.storySettings.sessionBgLuminance ?? 0.5)
      : (chatBgLuminance ?? 0.5)

    const maskOn = (sessionBg ? state.storySettings.sessionBgMaskEnabled : chatBgMaskEnabled) !== false
    const maskTone = (sessionBg ? state.storySettings.sessionBgMaskTone : chatBgMaskTone) ?? 'white'
    const rawScrim = (sessionBg ? state.storySettings.sessionBgScrim : chatBgScrim) ?? 0.72
    const fogAlpha = maskOn ? Math.max(0, Math.min(0.95, rawScrim)) : 0
    const maskLum = maskTone === 'dark' ? 0.06 : 1
    const effLum = rawLum * (1 - fogAlpha) + maskLum * fogAlpha
    const tonePref = (sessionBg ? state.storySettings.sessionBgTextTone : chatBgTextTone) ?? 'auto'
    const resolvedTextTone =
      tonePref === 'auto' ? (effLum < 0.48 ? 'light' : 'dark') : tonePref

    const quotedUrl = activeBgUrl?.replace(
      /["\\\n\r\f]/g,
      (char) => '\\' + char.charCodeAt(0).toString(16) + ' ',
    )
    const activeBlur = (sessionBg ? state.storySettings.sessionBgBlur : chatBgBlur) ?? 4
    style.setProperty('--nv-chat-bg-image', quotedUrl ? `url("${quotedUrl}")` : 'none')
    style.setProperty('--nv-chat-bg-blur', `${Math.max(0, Math.min(24, activeBlur))}px`)
    style.setProperty('--nv-chat-bg-scrim', String(fogAlpha))
    style.setProperty(
      '--nv-chat-bg-mask-color',
      maskTone === 'dark' ? 'var(--nv-mist-dark)' : 'var(--nv-mist-white)',
    )
    dataset.hasBg = activeBgUrl ? 'true' : 'false'
    dataset.bgText = resolvedTextTone

    const safeLeading = Math.max(1.4, Math.min(2.2, lineSpacing ?? 1.74))
    const safeTracking = Math.max(-0.02, Math.min(0.12, letterSpacing ?? 0.01))
    style.setProperty('--nv-reading-leading', safeLeading.toFixed(2))
    style.setProperty('--nv-reading-tracking', `${safeTracking.toFixed(3)}em`)

    dataset.font = state.display.fontFamily
    dataset.size = state.display.fontSize
    dataset.layout = state.storySettings.chatLayout ?? state.display.chatLayout
    document.documentElement.lang = state.locale === 'zh' ? 'zh-CN' : 'en'
  }, [state.display, state.storySettings, state.locale])
  return (
    <ThemeContext.Provider value={theme}>
      <BarContrast.Provider value={setBars}>{children}</BarContrast.Provider>
    </ThemeContext.Provider>
  )
}

async function mountChat() {
  const store = createChatStore()
  const embedded = isEmbeddedHost()
  const saved = embedded ? null : await loadDatabaseSnapshotAsync()
  const previewController = embedded ? null : createPreviewController(saved)
  const freshInstall = isAndroidNativeHost() && !saved && !getLastStorageError() && !window.location.hash
  if (previewController) {
    setPreviewActionHandler((action) => previewController.handleAction(action))
  }
  installWindowBridge((event) => store.applyEvent(event))
  const root = document.getElementById('root')
  if (!root) return
  createRoot(root).render(
    <StrictMode>
      <DocumentSync store={store}>
        {previewController ? (
          <PreviewShell store={store} controller={previewController} freshInstall={freshInstall} />
        ) : (
          <ChatStreamView store={store} />
        )}
      </DocumentSync>
    </StrictMode>,
  )
}

void mountChat()
