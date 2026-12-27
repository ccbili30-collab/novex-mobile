/**
 * Public TypeScript declarations for `window.NovexStage` (v0.3.39).
 * Injected automatically by the Novex mobile client and browser lab. Real provider capabilities are disabled in the lab.
 */

export interface NovexStageSessionContext {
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

export interface NovexStageToolCall {
  name: string
  args?: Record<string, unknown>
}

export interface NovexStageMessage {
  id: string
  role: 'user' | 'assistant' | 'system' | 'tool'
  content: string
  createdAtMs?: number
  phase?: 'streaming' | 'tool_running' | 'done' | 'error'
  streaming?: boolean
  error?: string
  channelId?: string
  stagePatch?: Record<string, unknown>
  toolCalls?: NovexStageToolCall[]
}

export interface NovexStageSnapshot {
  sessionId: string
  sessionContext?: NovexStageSessionContext
  messages: NovexStageMessage[]
  toolCalls: NovexStageToolCall[]
  state: Record<string, unknown>
  isStreaming: boolean
  safeArea?: { top: number; bottom: number }
}

export interface NovexStageSendOptions {
  channelId?: string
  visibleChannels?: string[]
}

export interface NovexStageApi {
  readonly version?: string
  getState(): NovexStageSnapshot
  getMessages?(): NovexStageMessage[]
  getSafeArea?(): { top: number; bottom: number }
  assetUrl(path: string): string
  getAsset?(path: string): string
  onUpdate(fn: (snapshot: NovexStageSnapshot) => void): () => void
  send(text: string, patch?: Record<string, unknown>, options?: NovexStageSendOptions): void
  patchState(patch: Record<string, unknown>): void
  stop(): void
  exit(): void
  setCanGoBack(canGoBack: boolean): void
  onBack(fn: () => boolean | void): () => void
  setStatusBarStyle(style: 'light' | 'dark'): void
  storage: {
    get(key: string): Promise<unknown>
    set(key: string, value: unknown): Promise<boolean>
    remove(key: string): Promise<boolean>
    keys(prefix?: string): Promise<string[]>
    clear(): Promise<boolean>
  }
  media: {
    generateImage(params: { prompt: string; size?: string }): Promise<{ dataUrl?: string }>
  }
  voice: {
    speak(params: { text: string; voiceId?: string }): Promise<boolean>
    synthesize(params: { text: string; voiceId?: string }): Promise<{ dataUrl?: string; mimeType?: string }>
    stop(): Promise<boolean>
  }
  session: {
    getSettings(): Promise<Record<string, unknown>>
    updateSettings(patch: Record<string, unknown>): Promise<Record<string, unknown>>
  }
}

declare global {
  interface Window {
    NovexStage?: NovexStageApi
  }
}
