import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useBarContrast } from '../ui/Theme'
import type { ChatMessage, StageAssetEntry, StageSendOptions, ThemeMode } from '../bridge/protocol'
import {
  stageKvClearScope,
  stageKvGet,
  stageKvKeys,
  stageKvRemove,
  stageKvSet,
} from '../storage/localDb'
import {
  generateHostImage,
  getSessionProactiveConfig,
  speakHostTts,
  stopHostTts,
  synthesizeHostTts,
  updateSessionProactiveConfig,
} from '../runtime/mediaServices'
import { ensureStageBundleHostReady, getStageBundleHost } from './stageBundleHost'
import { buildStageSrcDoc, extractStagePatch } from './stageProtocol'

const STAGE_THEME_VARS = [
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
  '--nv-press',
  '--nv-action-fill',
  '--nv-action-fg',
  '--nv-action-radius',
  '--nv-font-title',
  '--nv-font-reading',
  '--nv-reading-size',
  '--nv-reading-leading',
  '--nv-reading-tracking',
  '--nv-safe-top',
  '--nv-safe-bottom',
  '--nv-ime-bottom',
] as const

function readThemeVars(): Record<string, string> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return {}
  const styles = window.getComputedStyle(document.documentElement)
  const out: Record<string, string> = {}
  for (const name of STAGE_THEME_VARS) {
    const val = styles.getPropertyValue(name).trim()
    if (val) out[name] = val
  }
  return out
}

export interface StageSessionContext {
  sessionId: string
  sessionTitle?: string
  character?: {
    id: string
    name: string
    avatarUrl?: string
    persona: string
    summary?: string
  }
  user?: {
    name: string
    avatarUrl?: string
    persona?: string
  }
}

export const ImmersiveStageFrame = memo(function ImmersiveStageFrame({
  stageHtml,
  visible,
  bundleId,
  stageAssets,
  title,
  messages,
  stageState,
  isStreaming,
  onSend,
  onPatchState,
  onStop,
  onExit,
  onCanGoBackChange,
  registerBackTrigger,
  onStageError,
  storageScope,
  sessionId,
  sessionContext,
  onStageReady,
  isolatedPreview = false,
  onFirstPaintReady,
}: {
  stageHtml: string
  visible: boolean
  bundleId?: string
  stageAssets?: Record<string, StageAssetEntry>
  title: string
  messages: ChatMessage[]
  stageState: Record<string, unknown>
  isStreaming: boolean
  onSend: (text: string, patch?: Record<string, unknown>, options?: StageSendOptions) => void
  onPatchState: (patch: Record<string, unknown>) => void
  onStop: () => void
  onExit: () => void
  onCanGoBackChange?: (canGoBack: boolean) => void
  registerBackTrigger?: (trigger: (() => void) | null) => void
  onStageError?: (errorText: string) => void
  storageScope?: string
  sessionId?: string
  sessionContext?: StageSessionContext
  onStageReady?: () => void
  isolatedPreview?: boolean
  onFirstPaintReady?: () => void
}) {
  const [barMode, setBarMode] = useState<ThemeMode>()
  useBarContrast(visible ? barMode : undefined)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const nonceRef = useRef<string>(
    `nvstage-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`,
  )
  const [bundleTarget, setBundleTarget] = useState<{ entryUrl: string; origin: string } | null>(() =>
    bundleId ? getStageBundleHost().resolveBundleUrl(bundleId) : null,
  )

  useEffect(() => {
    if (!bundleId) {
      setBundleTarget(null)
      return
    }
    const immediate = getStageBundleHost().resolveBundleUrl(bundleId)
    if (immediate) {
      setBundleTarget(immediate)
      return
    }
    let cancelled = false
    void ensureStageBundleHostReady().then((host) => {
      if (!cancelled) setBundleTarget(host.resolveBundleUrl(bundleId))
    })
    return () => {
      cancelled = true
    }
  }, [bundleId])

  const targetOrigin = bundleTarget ? bundleTarget.origin : '*'

  const srcDoc = useMemo(
    () => (bundleTarget ? undefined : buildStageSrcDoc(stageHtml, nonceRef.current, readThemeVars(), stageAssets)),
    [bundleTarget, stageHtml, stageAssets],
  )

  const payload = useMemo(
    () => ({
      sessionId: sessionId ?? '',
      ...(sessionContext ? { sessionContext } : {}),
      messages: messages
        .filter((m) => !m.isContextDivider)
        .map((m) => ({
          id: m.id,
          role: m.role,
          content: extractStagePatch(m.content, m.phase === 'streaming').cleanText,
          createdAtMs: m.createdAtMs,
          phase: m.phase,
          streaming: m.phase === 'streaming',
          ...(m.phase === 'error' ? { error: m.content } : {}),
          channelId: m.channelId ?? 'public',
          ...(m.stageStatePatch ? { stagePatch: m.stageStatePatch } : {}),
          ...(m.stageToolCalls?.length ? { toolCalls: m.stageToolCalls } : {}),
        })),
      toolCalls: messages
        .filter((m) => !m.isContextDivider && m.stageToolCalls?.length)
        .flatMap((m) => m.stageToolCalls ?? []),
      state: stageState,
      isStreaming,
    }),
    [sessionId, sessionContext, messages, stageState, isStreaming],
  )

  const connectedOrigin = useRef<string>()
  const payloadRef = useRef(payload)
  payloadRef.current = payload

  const pushHandshake = () => {
    const win = iframeRef.current?.contentWindow
    if (!win || !bundleTarget) return
    win.postMessage(
      { type: 'novex:stage_handshake', nonce: nonceRef.current, themeVars: readThemeVars() },
      bundleTarget.origin,
    )
  }

  const pushUpdate = () => {
    const win = iframeRef.current?.contentWindow
    if (!win || (bundleTarget && connectedOrigin.current !== bundleTarget.origin)) return
    win.postMessage(
      { type: 'novex:stage_update', nonce: nonceRef.current, payload: payloadRef.current },
      targetOrigin,
    )
  }

  const pushInsets = () => {
    const win = iframeRef.current?.contentWindow
    if (!win || (bundleTarget && connectedOrigin.current !== bundleTarget.origin)) return
    win.postMessage(
      { type: 'novex:stage_insets', nonce: nonceRef.current, vars: readThemeVars() },
      targetOrigin,
    )
  }

  useEffect(() => {
    pushUpdate()
  }, [payload])

  // Continuously mirror host safe-area & soft-keyboard (--nv-ime-bottom) changes into the stage iframe!
  useEffect(() => {
    if (typeof document === 'undefined') return
    pushInsets()
    const observer = new MutationObserver(() => pushInsets())
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'data-ime-open', 'data-theme', 'data-style', 'data-font', 'data-size', 'data-accent'],
    })
    const vv = window.visualViewport
    const onResize = () => pushInsets()
    vv?.addEventListener('resize', onResize)
    window.addEventListener('resize', onResize)
    return () => {
      observer.disconnect()
      vv?.removeEventListener('resize', onResize)
      window.removeEventListener('resize', onResize)
    }
  }, [])

  // 页面返回与临时系统栏明暗互不干扰。
  useEffect(() => {
    registerBackTrigger?.(() => {
      const win = iframeRef.current?.contentWindow
      if (win) {
        win.postMessage({ type: 'novex:stage_back', nonce: nonceRef.current }, targetOrigin)
      }
    })
    return () => {
      registerBackTrigger?.(null)
      onCanGoBackChange?.(false)
    }
  }, [registerBackTrigger, onCanGoBackChange])

  useEffect(() => {
    const nonce = nonceRef.current
    const onMessage = (event: MessageEvent) => {
      const activeWin = iframeRef.current?.contentWindow
      if (!activeWin || event.source !== activeWin) return
      if (event.origin !== (bundleTarget?.origin ?? 'null')) return
      const data = event.data as Record<string, unknown> | null
      if (!data) return
      if (bundleTarget && data.type === 'novex:stage_boot') {
        pushHandshake()
        return
      }
      if (data.nonce !== nonce) return
      if (data.type === 'novex:stage_ready') {
        connectedOrigin.current = targetOrigin
        onStageReady?.()
        pushInsets()
        pushUpdate()
      } else if (data.type === 'novex:stage_can_go_back') {
        onCanGoBackChange?.(Boolean(data.canGoBack))
      } else if (data.type === 'novex:stage_status_bar' && (data.style === 'light' || data.style === 'dark')) {
        setBarMode(data.style)
      } else if (data.type === 'novex:stage_send' && typeof data.text === 'string' && data.text.trim()) {
        const patch =
          data.patch && typeof data.patch === 'object' && !Array.isArray(data.patch)
            ? (data.patch as Record<string, unknown>)
            : undefined
        const channelId =
          typeof data.channelId === 'string' && data.channelId.trim() ? data.channelId.trim() : undefined
        const visibleChannels = Array.isArray(data.visibleChannels)
          ? data.visibleChannels.map((c) => String(c ?? '').trim()).filter(Boolean)
          : undefined
        const options: StageSendOptions | undefined =
          channelId || (visibleChannels && visibleChannels.length > 0)
            ? { ...(channelId ? { channelId } : {}), ...(visibleChannels?.length ? { visibleChannels } : {}) }
            : undefined
        onSend(data.text.trim(), patch, options)
      } else if (
        data.type === 'novex:stage_patch' &&
        data.patch &&
        typeof data.patch === 'object' &&
        !Array.isArray(data.patch)
      ) {
        onPatchState(data.patch as Record<string, unknown>)
      } else if (data.type === 'novex:stage_error' && typeof data.message === 'string') {
        const loc =
          typeof data.line === 'number' && data.line > 0
            ? ` (L${data.line}${typeof data.col === 'number' && data.col > 0 ? `:${data.col}` : ''})`
            : ''
        onStageError?.(`${data.message}${loc}`)
      } else if (data.type === 'novex:stage_storage_req' && typeof data.reqId === 'string') {
        const reqId = data.reqId
        const op = typeof data.op === 'string' ? data.op : ''
        const key = typeof data.key === 'string' ? data.key : ''
        const scope = storageScope?.trim() || title || 'default'
        const targetWin = activeWin
        const reply = (ok: boolean, value?: unknown, error?: string) => {
          if (iframeRef.current?.contentWindow !== targetWin) return
          targetWin.postMessage(
            { type: 'novex:stage_storage_res', nonce, reqId, ok, value, error },
            targetOrigin,
          )
        }
        void (async () => {
          try {
            if (op === 'get') {
              reply(true, await stageKvGet(scope, key))
            } else if (op === 'set') {
              const res = await stageKvSet(scope, key, data.value)
              if (!res.ok) onStageError?.(res.error ?? 'Stage storage write failed')
              reply(res.ok, res.ok, res.error)
            } else if (op === 'remove') {
              const res = await stageKvRemove(scope, key)
              reply(res.ok, res.ok, res.error)
            } else if (op === 'keys') {
              reply(true, await stageKvKeys(scope, key))
            } else if (op === 'clear') {
              const res = await stageKvClearScope(scope)
              reply(res.ok, res.ok, res.error)
            } else {
              reply(false, undefined, `Unsupported storage op: ${op}`)
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err)
            onStageError?.(msg)
            reply(false, undefined, msg)
          }
        })()
      } else if (data.type === 'novex:stage_capability_req' && typeof data.reqId === 'string') {
        const reqId = data.reqId
        const cap = typeof data.cap === 'string' ? data.cap : ''
        const params = (data.params && typeof data.params === 'object' ? data.params : {}) as Record<string, unknown>
        const targetWin = activeWin
        const reply = (ok: boolean, value?: unknown, error?: string) => {
          if (iframeRef.current?.contentWindow !== targetWin) return
          targetWin.postMessage({ type: 'novex:stage_capability_res', nonce, reqId, ok, value, error }, targetOrigin)
        }
        if (isolatedPreview) {
          reply(false, undefined, 'Model and session services are disabled in the card lab')
          return
        }
        const sid = sessionId?.trim() || ''
        void (async () => {
          try {
            if (cap === 'media.generateImage') {
              const sCfg = sid ? getSessionProactiveConfig(sid) : null
              const res = await generateHostImage({
                prompt: String(params.prompt ?? ''),
                size: typeof params.size === 'string' ? params.size : undefined,
                styleHint: sCfg?.imageStyleOverride,
              })
              reply(res.ok, res.ok ? { dataUrl: res.dataUrl } : undefined, res.ok ? undefined : res.error)
            } else if (cap === 'voice.speak') {
              const sCfg = sid ? getSessionProactiveConfig(sid) : null
              const res = await speakHostTts({
                text: String(params.text ?? ''),
                voiceId: typeof params.voiceId === 'string' ? params.voiceId : sCfg?.voiceIdOverride,
              })
              reply(res.ok, res.ok, res.error)
            } else if (cap === 'voice.synthesize') {
              const sCfg = sid ? getSessionProactiveConfig(sid) : null
              const res = await synthesizeHostTts({
                text: String(params.text ?? ''),
                voiceId: typeof params.voiceId === 'string' ? params.voiceId : sCfg?.voiceIdOverride,
              })
              reply(
                res.ok,
                res.ok ? { dataUrl: res.dataUrl, mimeType: res.mimeType } : undefined,
                res.ok ? undefined : res.error,
              )
            } else if (cap === 'voice.stop') {
              stopHostTts()
              reply(true, true)
            } else if (cap === 'session.getSettings' && sid) {
              reply(true, getSessionProactiveConfig(sid))
            } else if (cap === 'session.updateSettings' && sid) {
              const allowed: Partial<ReturnType<typeof getSessionProactiveConfig>> = {}
              if (typeof params.proactiveEnabled === 'boolean') allowed.proactiveEnabled = params.proactiveEnabled
              if (typeof params.voiceIdOverride === 'string') allowed.voiceIdOverride = params.voiceIdOverride
              if (typeof params.imageStyleOverride === 'string') allowed.imageStyleOverride = params.imageStyleOverride
              reply(true, updateSessionProactiveConfig(sid, allowed))
            } else {
              reply(false, undefined, `Unsupported capability: ${cap}`)
            }
          } catch (err) {
            reply(false, undefined, err instanceof Error ? err.message : String(err))
          }
        })()
      } else if (data.type === 'novex:stage_stop') {
        onStop()
      } else if (data.type === 'novex:stage_exit') {
        onExit()
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [isolatedPreview, sessionId, onStageReady, onSend, onPatchState, onStop, onExit, onCanGoBackChange, onStageError, storageScope, title, bundleTarget])

  return (
    <div className="nv-immersive-stage-wrap">
      <iframe
        ref={iframeRef}
        className="nv-immersive-stage-iframe"
        title={title}
        sandbox={bundleTarget ? 'allow-scripts allow-forms allow-same-origin' : 'allow-scripts allow-forms'}
        src={bundleTarget ? bundleTarget.entryUrl : undefined}
        srcDoc={srcDoc}
        onLoad={() => {
          if (bundleTarget) pushHandshake()
          else pushUpdate()
          if (onFirstPaintReady) {
            window.requestAnimationFrame(() => window.requestAnimationFrame(() => onFirstPaintReady()))
          }
        }}
      />
    </div>
  )
})
