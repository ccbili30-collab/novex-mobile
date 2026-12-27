export interface NovexStageMessage {
  id?: string
  role?: 'user' | 'assistant' | 'system' | 'tool' | string
  content?: string
  channelId?: string
  createdAtMs?: number
  phase?: 'streaming' | 'tool_running' | 'done' | 'error' | string
  streaming?: boolean
  error?: string
  toolCalls?: Array<{ name?: string; args?: Record<string, unknown> }>
}

export interface NovexStageSnapshot {
  sessionId?: string
  sessionContext?: {
    sessionId: string
    sessionTitle?: string
    character?: { id: string; name: string; avatarUrl?: string; persona: string; summary?: string }
    user?: { name: string; avatarUrl?: string; persona?: string }
  }
  messages?: NovexStageMessage[]
  toolCalls?: Array<{ name?: string; args?: Record<string, unknown> }>
  state?: Record<string, unknown>
  isStreaming?: boolean
  safeArea?: { top?: number; bottom?: number }
}

export interface NovexStageApi {
  version?: string
  getState(): NovexStageSnapshot
  onUpdate(fn: (snapshot: NovexStageSnapshot) => void): () => void
  send(text: string, patch?: Record<string, unknown>, options?: { channelId?: string; visibleChannels?: string[] }): void
  patchState(patch: Record<string, unknown>): void
  stop(): void
  exit(): void
  setCanGoBack(flag: boolean): void
  onBack(fn: () => boolean | void): () => void
  setStatusBarStyle(style: 'light' | 'dark'): void
  assetUrl(path: string): string
  storage: {
    get(key: string): Promise<unknown>
    set(key: string, value: unknown): Promise<boolean>
    remove(key: string): Promise<boolean>
    keys(prefix?: string): Promise<string[]>
    clear(): Promise<boolean>
  }
  media?: {
    generateImage(params: { prompt: string; size?: string }): Promise<{ dataUrl?: string }>
  }
  voice?: {
    speak(params: { text: string; voiceId?: string }): Promise<boolean>
    synthesize?(params: { text: string; voiceId?: string }): Promise<{ dataUrl?: string; mimeType?: string }>
    stop(): Promise<boolean>
  }
  session?: {
    getSettings(): Promise<Record<string, unknown>>
    updateSettings(patch: Record<string, unknown>): Promise<Record<string, unknown>>
  }
}

declare global {
  interface Window {
    NovexStage?: NovexStageApi
  }
}

export function getNovexStage(): NovexStageApi | null {
  return typeof window !== 'undefined' ? window.NovexStage ?? null : null
}

/** 安全写入：自动剥离嵌套 undefined，避免被宿主 stage_kv 拒收。 */
export async function saveStageJson(key: string, value: unknown): Promise<boolean> {
  const stage = getNovexStage()
  if (!stage?.storage) return false
  const sanitized = JSON.parse(JSON.stringify(value ?? null))
  return stage.storage.set(key, sanitized)
}

/** 严格读取：区分「键不存在（undefined）」和「读取报错（抛异常）」，避免报错被误判为空档。 */
export async function loadStageJsonStrict<T>(key: string): Promise<T | undefined> {
  const stage = getNovexStage()
  if (!stage?.storage) return undefined
  const val = await stage.storage.get(key)
  return val === undefined || val === null ? undefined : (val as T)
}
