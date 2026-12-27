import type { Locale } from '../i18n/locales'

export const PROTOCOL_VERSION = 1

export type ThemeMode = 'light' | 'dark'
export type ThemePreference = 'system' | 'light' | 'dark'
export type AccentPreset = 'mint' | 'custom'

export type VisualStyle = 'warm-paper' | 'pure-modern'
export type FontFamilyStyle = 'sans' | 'serif' | 'kai'
export type FontSizeScale = 'sm' | 'md' | 'lg'
export type ChatLayoutStyle = 'editorial' | 'bubble'
export type WallpaperMaskTone = 'white' | 'dark'
export type WallpaperTextTone = 'auto' | 'light' | 'dark'

export type ApiProtocol =
  | 'openai-chat'
  | 'openai-responses'
  | 'anthropic'
  | 'google-gemini'

export type ThinkingEffort = string

export type DocumentFormat = 'docx' | 'pdf' | 'text' | 'image' | 'binary'

export interface ChatAttachment {
  id: string
  kind: 'image' | 'file'
  name: string
  mimeType: string
  sizeBytes: number
  previewUrl?: string
  textPreview?: string
  extractedText?: string
  extractedCharCount?: number
  docFormat?: DocumentFormat
  pageCount?: number
}

export type ModuleRoutingMode = 'always' | 'triggered' | 'manual'

export interface CardModule {
  id: string
  title: string
  body: string
  /** How this module enters context: 'always' (Token 0 static prefix), 'triggered' (ephemeral tail on user keyword hit), 'manual' (title-only index). Defaults to 'always'. */
  routing?: ModuleRoutingMode
  /** Keywords for 'triggered' routing. Matched ONLY against latest user input. */
  triggers?: string[]
}

export interface MemoryTreeNode extends CardModule {
  /** Assistant message ID where this memory node was distilled; off-branch nodes auto-rollback. */
  sourceMessageId?: string
  /** Memory isolation channel ID (defaults to 'public'). */
  channelId?: string
  createdAtMs: number
}

export interface StageSendOptions {
  /** Channel ID this turn belongs to (defaults to 'public'), e.g. 'char:linye', 'group:ab'. */
  channelId?: string
  /** Channels physically visible to the LLM during this turn. Use ['*'] for omniscient director turns. */
  visibleChannels?: string[]
}

export interface MemoryDistillState {
  status: 'running' | 'done' | 'error'
  nodeTitles?: string[]
  errorMessage?: string
}

export interface AskQuestionPrompt {
  question: string
  options: string[]
  answeredOption?: string
}

export interface CardSessionDefaults {
  textStylePrompt?: string
  perTurnPrompt?: string
  diceInjectionEnabled?: boolean
  ledgerInjectionEnabled?: boolean
  realityInjection?: RealityInjectionSettings
}

export interface CompatRenderRule {
  id: string
  name: string
  findRegex: string
  replaceString: string
  /** Roles this display-only rule applies to. Defaults to ['assistant']. */
  placement?: ('user' | 'assistant')[]
  disabled?: boolean
  markdownOnly?: boolean
  promptOnly?: boolean
}

export interface StageToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export interface StageToolCallRecord {
  name: string
  args: Record<string, unknown>
}

export interface StageAssetEntry {
  /** Relative path inside the card package, e.g. `assets/avatar_gf.jpg` */
  path: string
  mimeType: string
  dataUrl: string
  width?: number
  height?: number
}

export interface CardImmersiveStage {
  html: string
  /** Multi-file offline bundle metadata (when installed via StageBundleHost). */
  bundleId?: string; bundleFileCount?: number; bundleExtractedBytes?: number
  initialState?: Record<string, unknown>; tools?: StageToolDefinition[]; assets?: Record<string, StageAssetEntry>; updatedAtMs?: number
}

export interface ContextCard {
  id: string
  kind: 'world' | 'character'
  name: string
  summary: string
  content: string
  coverUrl?: string
  accentTone?: 'mint' | 'mist' | 'slate'
  tags?: string[]
  modules?: CardModule[]
  defaults?: CardSessionDefaults
  compatRenderRules?: CompatRenderRule[]
  compatRenderEnabled?: boolean
  immersiveStage?: CardImmersiveStage
  enabled?: boolean
  updatedAtMs: number
}

export interface UserProfile {
  nickname: string
  bio: string
  useBioInChat: boolean
}

export interface PersonaProfile {
  id: string
  name: string
  bio: string
  avatarUrl?: string
}

export interface RealityInjectionSettings {
  enabled: boolean
  injectTime: boolean
  injectTimezoneLocale: boolean
  injectNetworkIp: boolean
  injectDeviceScreen: boolean
  injectBatteryNetwork: boolean
}

export interface SessionStorySettings {
  /** Desired verbatim message count after compaction: 10, 16 (default), or 24. */
  compactionKeepRecent?: number
  personaId?: string
  userDisplayName?: string
  userPersonaBio?: string
  userAvatarOverride?: string
  assistantDisplayName?: string
  assistantAvatarOverride?: string
  sessionBgUrl?: string
  sessionBgLuminance?: number
  sessionBgMaskEnabled?: boolean
  sessionBgMaskTone?: WallpaperMaskTone
  sessionBgTextTone?: WallpaperTextTone
  sessionBgScrim?: number
  sessionBgBlur?: number
  chatLayout?: ChatLayoutStyle
  showRoleHeader?: boolean
  textStylePrompt?: string
  perTurnPrompt?: string
  diceInjectionEnabled?: boolean
  ledgerInjectionEnabled?: boolean
  thinkingEnabled?: boolean
  thinkingEffort?: ThinkingEffort
  webSearchEnabled?: boolean
  sessionMode?: 'chat' | 'work'
  /** Auto-distill memory every N chat assistant turns (0 or undefined = off; any positive integer allowed). */
  autoMemoryEveryTurns?: number
  /** When true, card/stage edits made in this session automatically sync back to the Card Book master card. */
  autoSyncCardToLibrary?: boolean
  realityInjection?: RealityInjectionSettings
}

export type ModelInputModality = 'text' | 'image' | 'video' | 'pdf'

export type ThinkingControlDialect = 'auto' | 'reasoning_effort' | 'enable_thinking' | 'thinking_disabled' | 'openrouter_reasoning' | 'none'

export interface ModelProbedSnapshot {
  probedAtMs: number
  contextWindow: number
  maxOutputTokens: number
  temperature: number
  inputModalities: ModelInputModality[]
  supportsNativeWebSearch: boolean
  supportsTools: boolean
  thinkingDialect: ThinkingControlDialect
  reasoningLevels: string[]
}

export interface ModelDetailConfig {
  smartConfig?: boolean
  probedSnapshot?: ModelProbedSnapshot
  contextWindow?: number
  maxOutputTokens?: number
  temperature?: number
  inputModalities?: ModelInputModality[]
  supportsStructuredOutput?: boolean
  supportsNativeWebSearch?: boolean
  supportsMidConversationSystem?: boolean
  reasoningLevels?: string[]
  thinkingDialect?: ThinkingControlDialect
  supportsThinking?: boolean
  supportsVision?: boolean
  supportsTools?: boolean
  lockTemperature?: boolean
}

export interface SavedProviderProfile {
  id: string
  name: string
  builtin?: boolean
  protocol?: ApiProtocol
  baseUrl: string
  apiKey: string
  modelId: string
  enabledModels?: string[]
  fetchedModels?: string[]
  modelConfigs?: Record<string, ModelDetailConfig>
  enabledForFallback: boolean
}

export interface ProviderUsageRecord {
  label: string
  inputTokens: number
  outputTokens: number
  cachedInputTokens?: number
  turns: number
}

export interface TokenUsageLedger {
  totalInputTokens: number
  totalOutputTokens: number
  totalCachedInputTokens?: number
  totalTurns: number
  byProvider: Record<string, ProviderUsageRecord>
}

export interface WebSearchSettings {
  enabled: boolean
  apiKey: string
  baseUrl?: string
}

export type ReplyLanguagePreference = 'auto' | 'zh' | 'en'
export interface GlobalSoulPreset {
  assistantName: string
  assistantAvatarUrl?: string
  speakingTone: string
  replyLanguage: ReplyLanguagePreference
  systemPrompt: string
}

export interface BackgroundPolicySettings {
  keepAliveEnabled: boolean
  notifyOnReplyDone: boolean
}

export interface DisplayPreferences {
  themePreference?: ThemePreference
  accentPreset?: AccentPreset
  customAccentHex?: string
  chatBgUrl?: string
  chatBgLuminance?: number
  chatBgMaskEnabled?: boolean
  chatBgMaskTone?: WallpaperMaskTone
  chatBgTextTone?: WallpaperTextTone
  chatBgBlur?: number
  chatBgScrim?: number
  lineSpacing?: number
  letterSpacing?: number
  visualStyle: VisualStyle
  fontFamily: FontFamilyStyle
  fontSize: FontSizeScale
  chatLayout: ChatLayoutStyle
  userAvatarUrl?: string
  assistantAvatarUrl?: string
}

export type TurnPhase =
  | 'connecting'
  | 'thinking'
  | 'streaming'
  | 'tool_running'
  | 'awaiting_approval'
  | 'retrying'
  | 'done'
  | 'stopped'
  | 'error'

export type ToolStepStatus =
  | 'running'
  | 'awaiting_approval'
  | 'done'
  | 'denied'
  | 'error'

export interface ToolStep {
  id: string
  name: string
  label: string
  status: ToolStepStatus
  summary?: string
  durationMs?: number
  recalledModules?: Array<{ path: string; body: string }>
  /** Live streaming arguments / card-editing preview while the model is writing a tool call. */
  streamPreview?: string
}

export interface FreeUiFrame {
  id: string
  kind: 'html' | 'card_preview'
  title?: string
  payload: string
}

export interface TokenUsage {
  inputTokens?: number
  outputTokens?: number
  cachedTokens?: number
}

export type CacheInvalidationReason =
  | 'system_prompt'
  | 'cards_persona'
  | 'history_edit'
  | 'model_switch'

export interface SessionContextTelemetry {
  windowLimitTokens: number
  prefixStaticTokens: number
  historyTokens: number
  tailDynamicTokens: number
  totalUsedTokens: number
  usageRatio: number
  compactionRecommended: boolean
  keepRecentMessages: number
  cachedTokens: number
  cacheHitRatio: number
  cacheState: 'warm' | 'invalidated' | 'cold'
  invalidatedReasons: CacheInvalidationReason[]
  compactedAnchorCount: number
  canCompactNow: boolean
  isCompacting: boolean
}

export interface SessionConfig {
  modelName: string
  systemPrompt: string
  temperature: number
  maxContextMessages: number
  showUsageMeta: boolean
}

export interface WorkToolTranscriptEntry {
  toolCalls: Array<{
    id: string
    type: 'function'
    function: {
      name: string
      arguments: string
    }
  }>
  assistantText?: string
  reasoningContent?: string
  thinkingSignature?: string
  toolResults: Array<{
    toolCallId: string
    content: string
  }>
}

export type MessageSegment = { type: 'thinking'; text: string } | { type: 'text'; text: string } | { type: 'tool'; stepId: string }

export interface ChatMessage {
  id: string
  parentId: string | null
  role: 'user' | 'assistant'
  content: string
  thinking?: string
  thinkingDurationMs?: number
  tools?: ToolStep[]
  segments?: MessageSegment[]
  sessionMode?: 'chat' | 'work'
  workToolTranscript?: WorkToolTranscriptEntry[]
  memoryDistill?: MemoryDistillState
  askQuestion?: AskQuestionPrompt
  stageStatePatch?: Record<string, unknown>
  stageToolCalls?: StageToolCallRecord[]
  /** Memory isolation channel ID (defaults to 'public'). */
  channelId?: string
  /** Visible channel whitelist captured on the user turn for deterministic retry/replay. */
  visibleChannels?: string[]
  /** Display-only suffix appended in UI after turn_finish; NEVER sent back to LLM history. */
  ephemeralDisplaySuffix?: string
  frames?: FreeUiFrame[]
  phase?: TurnPhase
  phaseStartedAtMs?: number
  phaseDetail?: string
  errorMessage?: string
  durationMs?: number
  usage?: TokenUsage
  modelName?: string
  quotedText?: string
  attachments?: ChatAttachment[]
  edited?: boolean
  isContextDivider?: boolean
  isCompactionAnchor?: boolean
  compactedTurnCount?: number
  createdAtMs: number
}

export type HostToWebEvent =
  | {
      type: 'init'
      theme: ThemeMode
      locale: Locale
      sessionId: string
      storySettings?: SessionStorySettings
      sessionTitle: string
      systemPrompt: string
      config?: Partial<SessionConfig>
      display?: Partial<DisplayPreferences>
      messages: ChatMessage[]
      activeLeafId?: string | null
      preferredChildByParent?: Record<string, string>
    }
  | {
      type: 'theme'
      theme: ThemeMode
    }
  | {
      type: 'locale'
      locale: Locale
    }
  | {
      type: 'session_replace'
      sessionId: string
      storySettings?: SessionStorySettings
      sessionTitle: string
      systemPrompt: string
      config?: Partial<SessionConfig>
      messages: ChatMessage[]
      activeLeafId?: string | null
      preferredChildByParent?: Record<string, string>
      canUndoDelete?: boolean
    }
  | {
      type: 'user_message'
      message: ChatMessage
    }
  | {
      type: 'assistant_start'
      messageId: string
      parentId?: string | null
      modelName?: string
      channelId?: string
      appendToMessageId?: string
      createdAtMs?: number
      phase?: TurnPhase
      phaseDetail?: string
    }
  | {
      type: 'turn_phase'
      messageId: string
      phase: TurnPhase
      detail?: string
      startedAtMs?: number
    }
  | {
      type: 'thinking_delta'
      messageId: string
      delta: string
    }
  | {
      type: 'text_delta'
      messageId: string
      delta: string
    }
  | {
      type: 'tool_event'
      messageId: string
      step: ToolStep
    }
  | {
      type: 'frame_patch'
      messageId: string
      frame: FreeUiFrame
    }
  | {
      type: 'stage_update'
      messageId: string
      stageToolCalls?: StageToolCallRecord[]
      stageStatePatch?: Record<string, unknown>
      attachments?: ChatAttachment[]
    }
  | {
      type: 'turn_finish'
      messageId: string
      status: 'done' | 'stopped' | 'error'
      errorMessage?: string
      durationMs?: number
      thinkingDurationMs?: number
      usage?: TokenUsage
      modelName?: string
      askQuestion?: AskQuestionPrompt
      ephemeralDisplaySuffix?: string
    }
  | {
      type: 'message_updated'
      messageId: string
      content: string
      edited?: boolean
    }
  | {
      type: 'branch_switched'
      activeLeafId: string
      preferredChildByParent?: Record<string, string>
    }
  | {
      type: 'messages_replaced'
      messages: ChatMessage[]
      activeLeafId: string | null
      preferredChildByParent?: Record<string, string>
      canUndoDelete?: boolean
    }
  | {
      type: 'config_updated'
      config: Partial<SessionConfig>
    }
  | {
      type: 'story_settings_updated'
      storySettings: SessionStorySettings
    }
  | {
      type: 'display_updated'
      display: Partial<DisplayPreferences>
    }
  | {
      type: 'search_updated'
      query: string
    }
  | {
      type: 'memory_distill_updated'
      messageId: string
      memoryDistill: MemoryDistillState
    }

export type WebToHostAction =
  | { type: 'ready'; protocolVersion: number }
  | { type: 'copy_text'; messageId: string; text: string }
  | { type: 'open_link'; url: string }
  | { type: 'open_attachment'; messageId: string; attachmentId: string }
  | { type: 'retry_memory_distill'; messageId: string }
  | { type: 'answer_question'; messageId: string; answer: string }
  | { type: 'approve_tool'; messageId: string; stepId: string; approved: boolean }
  | { type: 'frame_action'; messageId: string; frameId: string; payload: unknown }
  | { type: 'edit_save'; messageId: string; text: string }
  | { type: 'edit_and_resend'; messageId: string; text: string }
  | { type: 'regenerate'; messageId: string }
  | { type: 'continue_generation'; messageId: string }
  | { type: 'switch_branch'; messageId: string; targetSiblingId: string }
  | { type: 'fork_session'; messageId: string }
  | { type: 'quote_message'; messageId: string; text: string }
  | { type: 'insert_context_divider'; afterMessageId: string }
  | { type: 'remove_context_divider'; messageId: string }
  | { type: 'delete_message'; messageId: string; mode: 'single' | 'subtree' }
  | { type: 'undo_delete' }
  | { type: 'export_chat'; format: 'markdown' | 'json' }
  | { type: 'update_background_policy'; policy: BackgroundPolicySettings }

declare global {
  interface Window {
    NovenAndroid?: { postMessage: (payload: string) => void }
    NovenChat?: {
      protocolVersion: number
      dispatch: (input: HostToWebEvent | HostToWebEvent[]) => void
    }
  }
}
