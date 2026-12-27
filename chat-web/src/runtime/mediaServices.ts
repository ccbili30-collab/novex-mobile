import { useSyncExternalStore } from 'react'
import { novexFetch } from '../bridge/nativeHost'

export type ProactivePreset = 'rare' | 'normal' | 'clingy' | 'custom'
export type MediaRouteKind = 'image' | 'tts'

export interface MediaProviderProfile {
  id: string
  name: string
  baseUrl: string
  apiKey: string
  modelId: string
  voiceId?: string
  fetchedModels: string[]
}

export interface QuietHoursConfig {
  enabled: boolean
  startHour: number
  endHour: number
}

export interface MediaServicesConfig {
  imageProviders: MediaProviderProfile[]
  activeImageProviderId: string
  ttsProviders: MediaProviderProfile[]
  activeTtsProviderId: string
  quietHours: QuietHoursConfig
}

export interface SessionProactiveConfig {
  proactiveEnabled: boolean
  preset: ProactivePreset
  minMinutes: number
  maxMinutes: number
  wakePrompt: string
  voiceIdOverride: string
  imageStyleOverride: string
}

const STORAGE_KEY = 'novex.mediaProviders.v4'
const SESSION_PROACTIVE_KEY = 'novex.sessionProactive.v1'

export const PROACTIVE_PRESET_RANGES: Record<Exclude<ProactivePreset, 'custom'>, [number, number]> = {
  rare: [120, 360],
  normal: [60, 180],
  clingy: [20, 60],
}

export const DEFAULT_MEDIA_SERVICES: MediaServicesConfig = {
  imageProviders: [],
  activeImageProviderId: '',
  ttsProviders: [],
  activeTtsProviderId: '',
  quietHours: { enabled: true, startHour: 23, endHour: 8 },
}

export const DEFAULT_SESSION_PROACTIVE: SessionProactiveConfig = {
  proactiveEnabled: false,
  preset: 'normal',
  minMinutes: 60,
  maxMinutes: 180,
  wakePrompt: '',
  voiceIdOverride: '',
  imageStyleOverride: '',
}

let cachedConfig: MediaServicesConfig = loadStoredConfig()
let cachedSessionMap: Record<string, SessionProactiveConfig> = loadStoredSessionMap()
let speakingMessageId: string | null = null
let hostAudioEl: HTMLAudioElement | null = null
let activeAudioUrl: string | null = null

const configListeners = new Set<() => void>()
const sessionListeners = new Set<() => void>()
const speakingListeners = new Set<() => void>()

function emit(set: Set<() => void>) {
  for (const fn of set) fn()
}

function loadStoredConfig(): MediaServicesConfig {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage?.getItem(STORAGE_KEY) : null
    if (!raw) return DEFAULT_MEDIA_SERVICES
    const p = JSON.parse(raw) as Partial<MediaServicesConfig>
    return {
      imageProviders: Array.isArray(p.imageProviders) ? p.imageProviders : [],
      activeImageProviderId: typeof p.activeImageProviderId === 'string' ? p.activeImageProviderId : '',
      ttsProviders: Array.isArray(p.ttsProviders) ? p.ttsProviders : [],
      activeTtsProviderId: typeof p.activeTtsProviderId === 'string' ? p.activeTtsProviderId : '',
      quietHours: { ...DEFAULT_MEDIA_SERVICES.quietHours, ...(p.quietHours ?? {}) },
    }
  } catch {
    return DEFAULT_MEDIA_SERVICES
  }
}

function loadStoredSessionMap(): Record<string, SessionProactiveConfig> {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage?.getItem(SESSION_PROACTIVE_KEY) : null
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, Partial<SessionProactiveConfig>>
    const out: Record<string, SessionProactiveConfig> = {}
    for (const [sid, val] of Object.entries(parsed)) {
      out[sid] = { ...DEFAULT_SESSION_PROACTIVE, ...val }
    }
    return out
  } catch {
    return {}
  }
}

function persistConfig(next: MediaServicesConfig): void {
  cachedConfig = next
  try {
    window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(cachedConfig))
  } catch {
    // ignore
  }
  emit(configListeners)
}

export function getMediaServicesConfig(): MediaServicesConfig {
  return cachedConfig
}

export function updateMediaServicesConfig(patch: {
  quietHours?: Partial<QuietHoursConfig>
}): void {
  persistConfig({
    ...cachedConfig,
    quietHours: patch.quietHours ? { ...cachedConfig.quietHours, ...patch.quietHours } : cachedConfig.quietHours,
  })
}

export function saveMediaProvider(kind: MediaRouteKind, profile: MediaProviderProfile, setActive = true): void {
  const listKey = kind === 'image' ? 'imageProviders' : 'ttsProviders'
  const activeKey = kind === 'image' ? 'activeImageProviderId' : 'activeTtsProviderId'
  const prev = cachedConfig[listKey]
  const exists = prev.some((p) => p.id === profile.id)
  const nextList = exists ? prev.map((p) => (p.id === profile.id ? profile : p)) : [...prev, profile]
  persistConfig({
    ...cachedConfig,
    [listKey]: nextList,
    [activeKey]: setActive || !cachedConfig[activeKey] ? profile.id : cachedConfig[activeKey],
  })
}

export function setActiveMediaProvider(kind: MediaRouteKind, id: string): void {
  const activeKey = kind === 'image' ? 'activeImageProviderId' : 'activeTtsProviderId'
  persistConfig({ ...cachedConfig, [activeKey]: id })
}

export function deleteMediaProvider(kind: MediaRouteKind, id: string): void {
  const listKey = kind === 'image' ? 'imageProviders' : 'ttsProviders'
  const activeKey = kind === 'image' ? 'activeImageProviderId' : 'activeTtsProviderId'
  const nextList = cachedConfig[listKey].filter((p) => p.id !== id)
  const nextActive = cachedConfig[activeKey] === id ? (nextList[0]?.id ?? '') : cachedConfig[activeKey]
  persistConfig({ ...cachedConfig, [listKey]: nextList, [activeKey]: nextActive })
}

export function getActiveMediaProvider(kind: MediaRouteKind): MediaProviderProfile | null {
  const list = kind === 'image' ? cachedConfig.imageProviders : cachedConfig.ttsProviders
  const activeId = kind === 'image' ? cachedConfig.activeImageProviderId : cachedConfig.activeTtsProviderId
  return list.find((p) => p.id === activeId) ?? null
}

export function useMediaServicesConfig(): MediaServicesConfig {
  return useSyncExternalStore(
    (cb) => {
      configListeners.add(cb)
      return () => configListeners.delete(cb)
    },
    () => cachedConfig,
    () => DEFAULT_MEDIA_SERVICES,
  )
}

export function getSessionProactiveConfig(sessionId: string): SessionProactiveConfig {
  return cachedSessionMap[sessionId] ?? DEFAULT_SESSION_PROACTIVE
}

export function updateSessionProactiveConfig(
  sessionId: string,
  patch: Partial<SessionProactiveConfig>,
): SessionProactiveConfig {
  const prev = getSessionProactiveConfig(sessionId)
  const next: SessionProactiveConfig = { ...prev, ...patch }
  if (patch.preset && patch.preset !== 'custom') {
    const [minM, maxM] = PROACTIVE_PRESET_RANGES[patch.preset]
    next.minMinutes = minM
    next.maxMinutes = maxM
  }
  cachedSessionMap = { ...cachedSessionMap, [sessionId]: next }
  try {
    window.localStorage?.setItem(SESSION_PROACTIVE_KEY, JSON.stringify(cachedSessionMap))
  } catch {
    // ignore
  }
  emit(sessionListeners)
  return next
}

export function useSessionProactiveConfig(sessionId: string): SessionProactiveConfig {
  return useSyncExternalStore(
    (cb) => {
      sessionListeners.add(cb)
      return () => sessionListeners.delete(cb)
    },
    () => getSessionProactiveConfig(sessionId),
    () => DEFAULT_SESSION_PROACTIVE,
  )
}

export function useSpeakingMessageId(): string | null {
  return useSyncExternalStore(
    (cb) => {
      speakingListeners.add(cb)
      return () => speakingListeners.delete(cb)
    },
    () => speakingMessageId,
    () => null,
  )
}

function setSpeaking(id: string | null): void {
  if (speakingMessageId === id) return
  speakingMessageId = id
  emit(speakingListeners)
}

export function isImageEndpointConfigured(): boolean {
  const ep = getActiveMediaProvider('image')
  return Boolean(ep && ep.baseUrl.trim() && ep.apiKey.trim() && ep.modelId.trim())
}

export function isTtsRouteConfigured(): boolean {
  const ep = getActiveMediaProvider('tts')
  return Boolean(ep && ep.baseUrl.trim() && ep.apiKey.trim() && ep.modelId.trim())
}

export async function generateHostImage(input: {
  prompt: string
  size?: string
  styleHint?: string
}): Promise<{ ok: true; dataUrl: string } | { ok: false; error: string }> {
  const prompt = [input.prompt.trim(), input.styleHint?.trim()].filter(Boolean).join(', ')
  if (!prompt) return { ok: false, error: 'Empty image prompt' }
  const ep = getActiveMediaProvider('image')
  if (!ep || !ep.baseUrl.trim() || !ep.apiKey.trim() || !ep.modelId.trim()) {
    return { ok: false, error: '请先在「模型连接 → 生图模型」中添加并启用供应商' }
  }
  try {
    const rawBase = ep.baseUrl.trim()
    const endpointUrl = rawBase.endsWith('#')
      ? rawBase.slice(0, -1)
      : (() => {
          const clean = rawBase.replace(/\/+$/, '')
          if (/\/images\/generations$/i.test(clean)) return clean
          return /\/v\d+(?:alpha\d*|beta\d*)?$/i.test(clean)
            ? `${clean}/images/generations`
            : `${clean}/v1/images/generations`
        })()
    const res = await novexFetch(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ep.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: ep.modelId.trim(),
        prompt,
        ...(input.size ? { size: input.size } : {}),
        response_format: 'b64_json',
      }),
    })
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
    const json = (await res.json()) as { data?: Array<{ b64_json?: string; url?: string }> }
    const first = json.data?.[0]
    if (first?.b64_json) return { ok: true, dataUrl: `data:image/png;base64,${first.b64_json}` }
    if (first?.url) {
      // 宿主侧代拉远程图片转成内联 dataUrl，防止离线前端卡受外连策略拦截
      try {
        const imgRes = await novexFetch(first.url)
        if (imgRes.ok) {
          const blob = await imgRes.blob()
          const buf = await blob.arrayBuffer()
          const bytes = new Uint8Array(buf)
          let bin = ''
          for (let i = 0; i < bytes.length; i += 0x8000) {
            bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
          }
          const mime = blob.type || 'image/png'
          return { ok: true, dataUrl: `data:${mime};base64,${btoa(bin)}` }
        }
      } catch {
        // 降级返回原始 URL（桌面/非离线场景仍可用）
      }
      return { ok: true, dataUrl: first.url }
    }
    return { ok: false, error: '服务商未返回图片数据' }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export function stopHostTts(): void {
  if (hostAudioEl) {
    hostAudioEl.pause()
    hostAudioEl.onended = null
    hostAudioEl.onerror = null
  }
  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl)
    activeAudioUrl = null
  }
  setSpeaking(null)
}

export async function speakHostTts(input: {
  text: string
  messageId?: string
  voiceId?: string
}): Promise<{ ok: boolean; error?: string }> {
  const text = input.text.trim()
  if (!text) return { ok: false, error: 'Empty text' }
  const ep = getActiveMediaProvider('tts')
  if (!ep || !ep.baseUrl.trim() || !ep.apiKey.trim() || !ep.modelId.trim()) {
    return { ok: false, error: '请先在「模型连接 → 语音模型」中添加并启用供应商' }
  }
  stopHostTts()
  const voice = input.voiceId?.trim() || (ep.voiceId ?? '').trim()
  setSpeaking(input.messageId ?? '__preview__')
  try {
    const res = await novexFetch(`${ep.baseUrl.trim().replace(/\/+$/, '')}/audio/speech`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ep.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: ep.modelId.trim(),
        input: text,
        ...(voice ? { voice } : {}),
      }),
    })
    if (!res.ok) {
      setSpeaking(null)
      return { ok: false, error: `HTTP ${res.status}` }
    }
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    activeAudioUrl = url
    if (!hostAudioEl) hostAudioEl = new Audio()
    hostAudioEl.src = url
    hostAudioEl.onended = () => stopHostTts()
    hostAudioEl.onerror = () => stopHostTts()
    await hostAudioEl.play()
    return { ok: true }
  } catch (err) {
    stopHostTts()
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function synthesizeHostTts(input: {
  text: string
  voiceId?: string
}): Promise<{ ok: boolean; dataUrl?: string; mimeType?: string; error?: string }> {
  const text = input.text.trim()
  if (!text) return { ok: false, error: 'Empty text' }
  const ep = getActiveMediaProvider('tts')
  if (!ep || !ep.baseUrl.trim() || !ep.apiKey.trim() || !ep.modelId.trim()) {
    return { ok: false, error: '请先在「模型连接 → 语音模型」中添加并启用供应商' }
  }
  const voice = input.voiceId?.trim() || (ep.voiceId ?? '').trim()
  try {
    const res = await novexFetch(`${ep.baseUrl.trim().replace(/\/+$/, '')}/audio/speech`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ep.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: ep.modelId.trim(),
        input: text,
        ...(voice ? { voice } : {}),
      }),
    })
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
    const blob = await res.blob()
    const buf = await blob.arrayBuffer()
    const bytes = new Uint8Array(buf)
    let bin = ''
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    }
    const mimeType = blob.type || 'audio/mpeg'
    return { ok: true, dataUrl: `data:${mimeType};base64,${btoa(bin)}`, mimeType }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
