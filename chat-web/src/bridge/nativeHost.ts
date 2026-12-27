/**
 * Clean-room bridge between chat-web and the thin Android native host (NovexHost).
 * In desktop/browser preview, every helper transparently routes to the Android simulator or Web APIs.
 */

import type { ThemeMode } from './protocol'

export interface NovexAndroidBridge {
  readonly platform?: string
  startStream(requestId: string, requestJson: string): void
  abortStream(requestId: string): void
  saveExportFile(filename: string, mime: string, content: string): void
  saveMediaFile?(mediaId: string, dataUrl: string): string
  setKeepAlive?(enabled: boolean): void
  notifyReplyDone?(title: string, body: string): void
  getNotificationPermission?(): string
  requestNotificationPermission?(): void
  isSystemDark?(): boolean
  setAppearance?(dark: boolean, canvas: string, darkBars: boolean): void
  setSystemTheme?(dark: boolean): void
  notifyFirstFrameReady?(): void
  openExternalUrl?(url: string): void
}

type NativeStreamEventType = 'headers' | 'chunk' | 'done' | 'error'

interface ActiveNativeStream {
  resolveResponse: (res: Response) => void
  rejectResponse: (err: Error) => void
  responded: boolean
  controller: ReadableStreamDefaultController<Uint8Array> | null
  encoder: TextEncoder
}

declare global {
  interface Window {
    NovexHost?: NovexAndroidBridge
    NovexVaultBridge?: {
      postMessage(message: string): void
      onmessage: ((ev: { data: string }) => void) | null
    }
    __novexNativeStreamEvent?: (
      requestId: string,
      type: NativeStreamEventType,
      payload: string,
    ) => void
    __novexNativeNotificationPermission?: (status: string) => void
    __novexHandleBack?: () => boolean
    NovexUpdateBridge?: {
      postMessage(message: string): void
      onmessage: ((ev: { data: string }) => void) | null
    }
  }
}

const activeStreams = new Map<string, ActiveNativeStream>()
let streamSeq = 1
const backHandlerStack: Array<{ handler: () => boolean; priority: number }> = []

export function isAndroidNativeHost(): boolean {
  return typeof window !== 'undefined' && typeof window.NovexHost?.startStream === 'function'
}

function ensureNativeCallbacks(): void {
  if (typeof window === 'undefined') return
  if (!window.__novexNativeStreamEvent) {
    window.__novexNativeStreamEvent = (requestId, type, payload) => {
      const entry = activeStreams.get(requestId)
      if (!entry) return
      if (type === 'headers') {
        if (entry.responded) return
        entry.responded = true
        let status = 200
        let contentType = 'text/event-stream'
        try {
          const meta = JSON.parse(payload) as { status?: number; contentType?: string }
          if (typeof meta.status === 'number') status = meta.status
          if (typeof meta.contentType === 'string' && meta.contentType) contentType = meta.contentType
        } catch {
          // keep defaults
        }
        const stream = new ReadableStream<Uint8Array>({
          start(ctrl) {
            entry.controller = ctrl
          },
          cancel() {
            activeStreams.delete(requestId)
            try {
              window.NovexHost?.abortStream(requestId)
            } catch {
              // ignore
            }
          },
        })
        const isNullBody = status === 101 || status === 204 || status === 205 || status === 304
        entry.resolveResponse(
          new Response(isNullBody ? null : stream, {
            status,
            headers: { 'Content-Type': contentType },
          }),
        )
        return
      }
      if (type === 'chunk') {
        if (!entry.responded) {
          window.__novexNativeStreamEvent?.(requestId, 'headers', JSON.stringify({ status: 200 }))
        }
        try {
          entry.controller?.enqueue(entry.encoder.encode(payload))
        } catch {
          // stream already closed
        }
        return
      }
      if (type === 'done') {
        activeStreams.delete(requestId)
        if (!entry.responded) {
          entry.responded = true
          entry.resolveResponse(new Response('', { status: 200 }))
          return
        }
        try {
          entry.controller?.close()
        } catch {
          // ignore
        }
        return
      }
      if (type === 'error') {
        activeStreams.delete(requestId)
        const err = new Error(payload || 'Native HTTP stream error')
        if (!entry.responded) {
          entry.responded = true
          entry.rejectResponse(err)
          return
        }
        try {
          entry.controller?.error(err)
        } catch {
          // ignore
        }
      }
    }
  }
}

/**
 * Drop-in fetch replacement: routes through OkHttp on Android (CORS-free, 32ms batched)
 * and delegates directly to standard fetch() in browsers & Vitest.
 */
export async function novexFetch(input: string, init?: RequestInit): Promise<Response> {
  if (!isAndroidNativeHost() || !window.NovexHost) {
    const useLocalRelay =
      typeof document !== 'undefined' && document.querySelector('meta[name=novex-relay]') &&
      import.meta.env.MODE !== 'test' &&
      typeof window !== 'undefined' &&
      /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(window.location.origin) &&
      /^https?:\/\//i.test(input)
    if (!useLocalRelay) return fetch(input, init)
    const headers = new Headers(init?.headers)
    headers.set('X-Novex-Target', encodeURIComponent(input))
    headers.set('X-Novex-Method', init?.method ?? 'GET')
    return fetch('/api/model', { ...init, method: 'POST', headers, body: init?.body,
      credentials: 'omit', redirect: 'error' })
  }
  ensureNativeCallbacks()
  const requestId = `nxs-${Date.now()}-${++streamSeq}`
  const headersObj: Record<string, string> = {}
  if (init?.headers) {
    if (init.headers instanceof Headers) {
      init.headers.forEach((v, k) => {
        headersObj[k] = v
      })
    } else if (Array.isArray(init.headers)) {
      for (const [k, v] of init.headers) headersObj[k] = v
    } else {
      Object.assign(headersObj, init.headers)
    }
  }
  const bodyStr = typeof init?.body === 'string' ? init.body : undefined
  const signal = init?.signal

  return new Promise<Response>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const onAbort = () => {
      const entry = activeStreams.get(requestId)
      activeStreams.delete(requestId)
      try {
        window.NovexHost?.abortStream(requestId)
      } catch {
        // ignore
      }
      const abortErr = new DOMException('Aborted', 'AbortError')
      if (entry && !entry.responded) {
        entry.responded = true
        entry.rejectResponse(abortErr)
      } else {
        try {
          entry?.controller?.error(abortErr)
        } catch {
          // ignore
        }
      }
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    activeStreams.set(requestId, {
      resolveResponse: (res) => {
        resolve(res)
      },
      rejectResponse: (err) => {
        signal?.removeEventListener('abort', onAbort)
        reject(err)
      },
      responded: false,
      controller: null,
      encoder: new TextEncoder(),
    })

    try {
      window.NovexHost?.startStream(
        requestId,
        JSON.stringify({
          url: input,
          method: init?.method ?? 'GET',
          headers: headersObj,
          body: bodyStr,
        }),
      )
    } catch (err) {
      activeStreams.delete(requestId)
      signal?.removeEventListener('abort', onAbort)
      reject(err instanceof Error ? err : new Error(String(err)))
    }
  })
}

export function nativeSaveExportFile(filename: string, mime: string, content: string): boolean {
  if (!isAndroidNativeHost() || !window.NovexHost?.saveExportFile) return false
  try {
    window.NovexHost.saveExportFile(filename, mime, content)
    return true
  } catch {
    return false
  }
}

export type NativeVaultBucket = 'meta' | 'sessions' | 'cards' | 'stage_kv'

export interface NativeVaultResponse<T = Record<string, unknown>> {
  ok: boolean
  data?: T
  error?: string
  unconfirmed?: boolean
}

const vaultPending = new Map<
  string,
  { resolve: (resp: NativeVaultResponse) => void; timer: ReturnType<typeof setTimeout> }
>()
let vaultReqSeq = 0
let vaultListenerBoundBridge: unknown = null

export function hasNativeVault(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.NovexVaultBridge?.postMessage === 'function'
  )
}

function ensureVaultBridgeListener(): void {
  if (!hasNativeVault() || !window.NovexVaultBridge) return
  if (vaultListenerBoundBridge === window.NovexVaultBridge) return
  vaultListenerBoundBridge = window.NovexVaultBridge
  window.NovexVaultBridge.onmessage = (ev: { data: string }) => {
    try {
      const parsed = JSON.parse(String(ev?.data ?? '')) as {
        reqId?: string
        ok?: boolean
        data?: Record<string, unknown>
        error?: string
      }
      const reqId = typeof parsed.reqId === 'string' ? parsed.reqId : ''
      const entry = vaultPending.get(reqId)
      if (!entry) return
      vaultPending.delete(reqId)
      clearTimeout(entry.timer)
      entry.resolve({
        ok: Boolean(parsed.ok),
        data: parsed.data,
        error: typeof parsed.error === 'string' ? parsed.error : undefined,
      })
    } catch {
      // ignore malformed bridge message
    }
  }
}

export async function nativeVaultRequest<T = Record<string, unknown>>(
  payload: Record<string, unknown>,
  timeoutMs = 45_000,
): Promise<NativeVaultResponse<T>> {
  if (!hasNativeVault() || !window.NovexVaultBridge) {
    return { ok: false, error: 'NativeVaultBridge unavailable' }
  }
  ensureVaultBridgeListener()
  const reqId = `nv-${++vaultReqSeq}-${Date.now()}`
  return new Promise<NativeVaultResponse<T>>((resolve) => {
    const timer = setTimeout(() => {
      if (vaultPending.delete(reqId)) {
        resolve({ ok: false, unconfirmed: true, error: 'NativeVaultBridge timeout (result unknown)' })
      }
    }, timeoutMs)
    vaultPending.set(reqId, {
      resolve: (r) => resolve(r as NativeVaultResponse<T>),
      timer,
    })
    try {
      window.NovexVaultBridge!.postMessage(JSON.stringify({ ...payload, reqId }))
    } catch (err) {
      vaultPending.delete(reqId)
      clearTimeout(timer)
      resolve({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}

export function nativeSetKeepAlive(enabled: boolean): void {
  if (!isAndroidNativeHost()) return
  try {
    window.NovexHost?.setKeepAlive?.(enabled)
  } catch {
    // ignore
  }
}

export function nativeNotifyReplyDone(title: string, body: string): boolean {
  if (!isAndroidNativeHost() || !window.NovexHost?.notifyReplyDone) return false
  try {
    window.NovexHost.notifyReplyDone(title, body)
    return true
  } catch {
    return false
  }
}

export function nativeGetNotificationPermission(): 'granted' | 'denied' | null {
  if (!isAndroidNativeHost() || !window.NovexHost?.getNotificationPermission) return null
  try {
    const raw = window.NovexHost.getNotificationPermission()
    return raw === 'granted' ? 'granted' : 'denied'
  } catch {
    return null
  }
}

export function nativeRequestNotificationPermission(): boolean {
  if (!isAndroidNativeHost() || !window.NovexHost?.requestNotificationPermission) return false
  try {
    window.NovexHost.requestNotificationPermission()
    return true
  } catch {
    return false
  }
}

const notificationListeners = new Set<() => void>()

export function onNativeNotificationPermissionChange(listener: () => void): () => void {
  notificationListeners.add(listener)
  if (typeof window !== 'undefined' && !window.__novexNativeNotificationPermission) {
    window.__novexNativeNotificationPermission = () => {
      notificationListeners.forEach((cb) => cb())
    }
  }
  return () => {
    notificationListeners.delete(listener)
  }
}

// [设计意图] 手机直接读取系统日夜。浏览器与旧宿主沿用网页明暗偏好。
// 应用外观和用户允许传给助手的设备明暗共用此来源。
const colorScheme = () => globalThis.window?.matchMedia?.('(prefers-color-scheme: dark)')

export function readSystemTheme(): ThemeMode {
  if (isAndroidNativeHost()) {
    try {
      const dark = window.NovexHost?.isSystemDark?.()
      if (typeof dark === 'boolean') return dark ? 'dark' : 'light'
    } catch { /* 旧宿主可用网页偏好。 */ }
  }
  return colorScheme()?.matches ? 'dark' : 'light'
}

export function subscribeSystemTheme(change: () => void) {
  const media = colorScheme()
  media?.addEventListener('change', change)
  window.addEventListener('novex:system-theme', change)
  return () => {
    media?.removeEventListener('change', change)
    window.removeEventListener('novex:system-theme', change)
  }
}

export function nativeSetAppearance(dark: boolean, canvas: string, darkBars: boolean): void {
  const host = window.NovexHost
  if (!host || !isAndroidNativeHost()) return
  try {
    if (host.setAppearance) host.setAppearance(dark, canvas, darkBars)
    else host.setSystemTheme?.(darkBars)
  } catch {
    // 旧容器仍可由网页显示应用界面。
  }
}

let firstFrameNotified = false

export function nativeNotifyFirstFrameReady(): void {
  if (firstFrameNotified) return
  firstFrameNotified = true
  if (!isAndroidNativeHost() || !window.NovexHost?.notifyFirstFrameReady) return
  try {
    window.NovexHost.notifyFirstFrameReady()
  } catch {
    // ignore
  }
}

export function nativeOpenExternalUrl(url: string): boolean {
  if (isAndroidNativeHost() && window.NovexHost?.openExternalUrl) {
    try {
      window.NovexHost.openExternalUrl(url)
      return true
    } catch {
      return false
    }
  }
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer')
    return true
  }
  return false
}

export type InstallStatus = 'downloading' | 'permission_needed' | 'installing' | 'retry' | 'error'

export function nativeSupportsInAppUpdate(): boolean {
  return isAndroidNativeHost() && typeof window.NovexUpdateBridge?.postMessage === 'function'
}

// Only the trusted main page can request installation. Child cards never use this channel.
export function nativeDownloadAndInstallApk(
  url: string,
  onProgress: (status: InstallStatus, progress: number) => void,
): boolean {
  const bridge = typeof window !== 'undefined' && window.NovexUpdateBridge
  if (!bridge || !nativeSupportsInAppUpdate()) return false
  bridge.onmessage = event => {
    try {
      const { status, progress } = JSON.parse(event.data)
      if (!['downloading', 'permission_needed', 'installing', 'retry', 'error'].includes(status)) return
      onProgress(status, Number(progress) || 0)
      if (status !== 'downloading' && status !== 'installing') bridge.onmessage = null
    } catch {
      bridge.onmessage = null
      onProgress('error', 0)
    }
  }
  try {
    bridge.postMessage(url)
    return true
  } catch {
    bridge.onmessage = null
    return false
  }
}

export function registerNativeBackHandler(handler: () => boolean, priority = 0): () => void {
  const entry = { handler, priority }
  backHandlerStack.push(entry)
  if (typeof window !== 'undefined') {
    window.__novexHandleBack = () => {
      // Deterministic priority order: higher priority always wins regardless of React re-render order;
      // within the same priority, most-recently-registered (LIFO) wins.
      const ordered = backHandlerStack
        .map((item, idx) => ({ item, idx }))
        .sort((a, b) => (b.item.priority - a.item.priority) || (b.idx - a.idx))
      for (const { item } of ordered) {
        try {
          if (item.handler()) return true
        } catch {
          // ignore handler error and fall through
        }
      }
      return false
    }
  }
  return () => {
    const idx = backHandlerStack.lastIndexOf(entry)
    if (idx >= 0) backHandlerStack.splice(idx, 1)
  }
}
