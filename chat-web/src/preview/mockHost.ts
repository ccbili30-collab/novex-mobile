import type {
  AskQuestionPrompt,
  BackgroundPolicySettings,
  CacheInvalidationReason,
  GlobalSoulPreset,
  PersonaProfile,
  SavedProviderProfile,
  SessionContextTelemetry,
  SessionStorySettings,
  StageToolCallRecord,
  TokenUsageLedger,
  WebSearchSettings,
  CardModule,
  ChatAttachment,
  ChatMessage,
  ContextCard,
  DisplayPreferences,
  HostToWebEvent,
  MemoryDistillState,
  MemoryTreeNode,
  SessionConfig,
  ThemeMode,
  ToolStep,
  UserProfile,
  WebToHostAction,
  WorkToolTranscriptEntry,
} from '../bridge/protocol'
import { saveAssets, stageTarget, stageCommand, type AssetInput } from '../runtime/stageDraft'
import type { CardImmersiveStage, StageSendOptions } from '../bridge/protocol'
import {
  UPDATE_STAGE_STATE_TOOL_DEFINITION,
  accumulateStagePatch,
  extractStagePatch,
  filterStageStateForChannel,
  resolveActiveStageState,
  sanitizeStagePatchForChannel,
} from '../frontend-cards/stageProtocol'
import { storySummary } from '../runtime/cardVisibility'
import { executeManageMemoryNodeTool } from '../runtime/memoryToolExecutor'
import {
  STAGE_BUILDER_CONTRACT_PROMPT,
  STAGE_BUILDER_TOOL_DEFINITIONS,
  STAGE_BUILDER_TOOL_NAMES,
} from '../frontend-cards/stageBuilder'
import {
  ASK_QUESTION_TOOL_DEFINITION,
  READ_MODULE_TOOL_DEFINITION,
  WORK_MODE_TOOL_DEFINITIONS,
  buildActiveMemoryTreeCard,
  cloneCardSnapshot,
  expandHistoryForMode,
  filterActiveMemoryTreeNodes,
  isChannelVisible,
  parseDistilledMemoryJson,
  readModuleByPath,
  resolveVisibleChannelSet,
  routeCardModules,
} from '../runtime/memoryRouter'
import {
  DEFAULT_BIO_PLACEHOLDERS,
  HIDDEN_NOVA_SYSTEM_PROMPT,
  assembleSystemAndTurnContext,
  buildHeroGreetingRuntimeNote,
  type HeroGreetingEntry,
  type TurnContextInput,
} from '../runtime/promptAssembler'
import { appendTextSegment, appendThinkingSegment, appendToolSegment, shouldContinueToolLoop } from '../runtime/toolLoopPolicy'
import { GENERATE_IMAGE_TOOL_DEFINITION, executeGenerateImageTool } from '../runtime/imageToolExecutor'
import { getSessionProactiveConfig, isImageEndpointConfigured } from '../runtime/mediaServices'
export {
  HIDDEN_NOVA_SYSTEM_PROMPT,
  assembleSystemAndTurnContext,
  buildHeroGreetingRuntimeNote,
  type TurnContextInput,
}
import { buildRealityContextBlock, probeBatterySummary, probePublicIpSummary } from '../utils/realityContext'
import type { ImportedConversation } from '../utils/chatImporter'
import {
  nativeGetNotificationPermission,
  nativeNotifyReplyDone,
  nativeRequestNotificationPermission,
  nativeSaveExportFile,
  nativeSetKeepAlive,
  onNativeNotificationPermissionChange,
} from '../bridge/nativeHost'
import { postToHost } from '../bridge/runtime'
import { getCopy, type Locale } from '../i18n/locales'
import { defaultDisplayPreferences, defaultSessionConfig } from '../state/chatStore'
import {
  type PersistedDatabaseSnapshot,
  type PersistedSessionRecord,
  clearDatabaseSnapshot,
  restoreDatabaseSnapshot,
  loadFastSnapshotSync,
  saveDatabaseSnapshot,
  saveWithoutStories,
} from '../storage/localDb'
import { storiesAtRest } from '../storage/storySnapshot'
import { storyDrafts, type ComposerDraft } from '../state/composerDraft'
import { same, changedInStory, packEditions, preserveArt, rememberArt, storyBook, unpackEditions } from '../folio/editions'
import { LibraryWrites } from '../folio/writes'
import { restoreSessionCards } from '../folio/cardFile'
import { removeFromLibrary, releaseUnusedAssets } from '../folio/removal'
import { parseFullBackup } from '../storage/fullBackup'
import { isPristineStory } from '../storage/recovery'
import { MEMORY_KEY, readForRestore, readMemory, recallNotes, saveMemory, type SharedMemory } from '../runtime/sharedMemory'
import { PreferenceWrites } from '../storage/preferences'
import { exportAllStageKv } from '../storage/stageKvStore'
import { isSafeImageUrl, readArtImage, readFileAsAttachment } from '../utils/attachments'
import { normalizeAppearance } from '../state/appearance'
import {
  clonePathUpTo,
  computeInContextIds,
  deleteMessageNodes,
  estimateTokens,
  exportPathToMarkdown,
  exportSessionToJson,
  insertDividerAfter,
  parentKeyOf,
  resolveActivePath,
  switchSiblingBranch,
} from '../state/messageTree'
import {
  generateSessionTitle,
  getOfficialTemperaturePresets,
  purifySystemPrompt,
  queryDeepSeekWebSearch,
  resolveEffectiveModelConfig,
  streamOpenAiCompatible,
  type LiveEndpointConfig,
  type LiveWireMessage,
  type OpenAiToolCall,
} from './liveModelClient'
import { clampThinkingEffort, findProviderModelConfig } from '../runtime/modelConfigResolver'
import type { CardChange, Revision } from '../folio/revision'
import { runCardCommand } from '../runtime/cardCommands'
import { selectCard, watchCardTurn, workLibrary } from '../runtime/cardTarget'
import { commands } from '../i18n/cardCommands'
import { commitCard, type Commit } from '../folio/commit'
import { ArtShelf, newCard, type ArtAccess, type StoredCard } from '../folio/shelf'
import { parseImportedCardsJson } from '../utils/chatImporter'

export type ScenarioId =
  | 'pure_fast'
  | 'long_stream'
  | 'slow_connect'
  | 'deep_thinking'
  | 'tool_loop_preview'
  | 'error_retry'

export type ReplyMode = 'mock' | 'live'

export type StreamSpeed = 'slow' | 'normal' | 'fast'


export interface PreviewSessionSummary {
  id: string
  title: string
  preview: string
  messageCount: number
  mountedCards: { id: string; kind: 'world' | 'character'; name: string; coverUrl?: string }[]
  isWork: boolean
  hasDocAttachments: boolean
  pinned?: boolean
  pinnedAtMs?: number
  archived?: boolean
  isStreaming?: boolean
  updatedAtMs: number
}

export interface ResolvedRoleDisplay {
  userName: string
  userAvatarUrl?: string
  assistantName: string
  assistantAvatarUrl?: string
  showRoleHeader: boolean
}

export type NotificationPermissionState = NotificationPermission | 'unsupported'

export interface PreviewControllerSnapshot {
  sharedMemory: SharedMemory
  personas: PersonaProfile[]
  realityPreviewLine: string
  activeInjectionCount: number
  contextTelemetry: SessionContextTelemetry
  activeStorySettings: SessionStorySettings
  resolvedRoleDisplay: ResolvedRoleDisplay
  savedProviders: SavedProviderProfile[]
  autoFallbackEnabled: boolean
  usageLedger: TokenUsageLedger
  webSearch: WebSearchSettings
  globalSoul: GlobalSoulPreset
  backgroundPolicy: BackgroundPolicySettings
  notificationPermission: NotificationPermissionState
  scenario: ScenarioId
  replyMode: ReplyMode
  streamSpeed: StreamSpeed
  liveEndpoint: LiveEndpointConfig
  display: DisplayPreferences
  profile: UserProfile
  isStreaming: boolean
  sessions: PreviewSessionSummary[]
  activeSessionId: string
  activeEditingCardId?: string
  activeMountedCardIds: string[]
  activeSessionCards: ContextCard[]
  activeRoles: ResolvedRoleDisplay
  activePersonaBio?: string
  activeStageOverrides: Record<string, unknown>
  staleMountedCardIds: string[]
  canUndoStageEdit: boolean
  activeMemoryTreeNodes: MemoryTreeNode[]
  debugInspector: RuntimeDebugSnapshot
  cards: ContextCard[]
}

export interface RuntimeDebugToolTrace {
  id: string
  round: number
  name: string
  argumentsJson: string
  resultText: string
  durationMs: number
  washedFromHistory: boolean
}

export interface RuntimeDebugTurnTrace {
  updatedAtMs: number
  sessionId: string
  sessionMode: 'chat' | 'work'
  replyMode: ReplyMode
  model: string
  prefixByteIdenticalToPrev: boolean | null
  staticPrefixChars: number
  staticPrefixTokens: number
  triggeredHits: Array<{ cardName: string; title: string; matchedKeywords: string[]; body: string }>
  manualDirectory: string
  toolsSent: string[]
  wireMessages: LiveWireMessage[]
  toolTraces: RuntimeDebugToolTrace[]
  usage?: { inputTokens?: number; outputTokens?: number; cachedTokens?: number }
}

export interface RuntimeDebugSnapshot {
  previewSessionMode: 'chat' | 'work'
  previewStaticPrefix: string
  previewManualDirectory: string
  previewTools: string[]
  previewStaleCardIds: string[]
  previewIsolatedWorkCount: number
  lastTurn: RuntimeDebugTurnTrace | null
}

export interface PreviewController {
  saveSharedMemory(expected: SharedMemory, next: SharedMemory): boolean
  compactCurrentSession(overrideKeepRecent?: number): Promise<void>
  parseLegacyConversationFile(file: File): Promise<{ ok: boolean; conversations: ImportedConversation[] }>
  commitImportedConversations(conversations: ImportedConversation[]): Promise<{ ok: boolean; count: number; titles: string[] }>
  importLegacyConversationFile(file: File): Promise<{ ok: boolean; count: number; titles: string[] }>
  purifyCurrentSessionPrompt(): Promise<{ ok: boolean; purifiedPrompt: string; extractedStyle: string }>
  syncHeroGreeting: (sessionId: string, slackingText: string, properText: string, caught: boolean) => void
  updateSessionStorySettings(patch: Partial<SessionStorySettings>): void
  savePersona(draft: Omit<PersonaProfile, 'id'> & { id?: string }): PersonaProfile
  deletePersona(personaId: string): void
  saveProviderProfile(draft: Omit<SavedProviderProfile, 'id'> & { id?: string }): SavedProviderProfile
  deleteProviderProfile(providerId: string): void
  activateProviderProfile(providerId: string): void
  selectProviderModel(providerId: string, modelId: string): void
  setAutoFallbackEnabled(enabled: boolean): void
  resetUsageLedger(): void
  updateWebSearch(patch: Partial<WebSearchSettings>): void
  updateGlobalSoul(patch: Partial<GlobalSoulPreset>): void
  resetGlobalSoul(): void
  updateBackgroundPolicy(patch: Partial<BackgroundPolicySettings>): void
  requestNotificationPermission(): Promise<NotificationPermissionState>
  sendTestNotification(): boolean
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => PreviewControllerSnapshot
  handleAction: (action: WebToHostAction) => void
  sendUserMessage: (
    text: string,
    overrideScenario?: ScenarioId,
    attachments?: ChatAttachment[],
    stagePatch?: Record<string, unknown>,
    fromImmersiveStage?: boolean,
    channelOptions?: StageSendOptions,
  ) => void
  stopActiveRun: () => void
  setReplyMode: (mode: ReplyMode) => void
  setStreamSpeed: (speed: StreamSpeed) => void
  setLiveEndpoint: (endpoint: LiveEndpointConfig) => void
  updateConfig: (patch: Partial<SessionConfig>) => void
  updateDisplay: (patch: Partial<DisplayPreferences>) => boolean
  updateProfile: (patch: Partial<UserProfile>) => boolean
  toggleTheme: (next: ThemeMode) => void
  toggleLocale: (next: Locale) => void
  createSession: () => void
  selectSession: (sessionId: string) => void
  renameSession: (sessionId: string, title: string) => void
  deleteSession: (sessionId: string) => Promise<boolean>
  deleteSessions: (sessionIds: string[]) => Promise<boolean>
  togglePinSessions: (sessionIds: string[], pinned?: boolean) => void
  toggleArchiveSessions: (sessionIds: string[], archived?: boolean) => void
  clearCurrentMessages: () => void
  currentDraft: () => ComposerDraft
  draftIds: () => Set<string>
  insertDividerAtEnd: () => void
  exportCurrentChat: (format: 'markdown' | 'json') => void
  exportSelectedChats: (sessionIds: string[], format: 'markdown' | 'json') => void
  exportCardsJson: (cardIds?: string[]) => void
  importCardFile: (file: File, fallbackKind?: 'world' | 'character') => Promise<{ ok: boolean; count: number; firstId?: string; error?: string }>
  exportFullBackupJson: () => void
  importFullBackupJson: (rawJson: string) => Promise<{
    ok: boolean; sessions: number; cards: number; storageError?: boolean
    preferencesError?: 'preferences' | 'rollback' | 'unconfirmed'
  }>
  loadStressSession200k: () => void
  toggleSessionCard: (cardId: string, sessionId?: string) => Promise<boolean>
  syncSessionCardSnapshot: (cardId: string, sessionId?: string) => Promise<boolean>
  pushSessionCardToLibrary: (cardId: string, sessionId?: string) => Promise<boolean>
  saveSessionCardAsNew: (cardId: string, sessionId?: string) => Promise<ContextCard | null>
  undoSessionStageEdit: () => Promise<boolean>
  addSessionStageAssets: (files: AssetInput[]) => Promise<string[] | undefined>
  retryMemoryDistill: (messageId: string) => void
  upsertSessionMemoryNode: (node: {
    id?: string
    title: string
    body: string
    routing?: CardModule['routing']
    triggers?: string[]
    channelId?: string
  }) => void
  deleteSessionMemoryNode: (nodeId: string) => void
  art: ArtAccess
  storyBook: ArtAccess['get']
  duplicateCard: (cardId: string, name: string) => Promise<ContextCard | undefined>
  deleteCard: (cardId: string) => Promise<boolean>
  updateCard: (cardId: string, change: CardChange, original?: ContextCard) => Promise<Revision>
  startChatWithCard: (cardId: string) => void
  startWorkWithCard: (cardId?: string, kind?: 'world' | 'character') => void
  patchStageState: (patch: Record<string, unknown>) => void
  resetDatabaseToDemo: () => Promise<void>
}

type SessionRecord = PersistedSessionRecord

function configuredKeepRecent(value?: number): number {
  return value === 10 || value === 24 ? value : 16
}

function planCompaction(nodes: readonly ChatMessage[], desiredKeep: number) {
  if (nodes.length < 4) return null
  const effectiveKeep = Math.min(desiredKeep, Math.max(2, nodes.length - 2))
  let anchorCount = 0
  while (nodes[anchorCount]?.isCompactionAnchor) anchorCount++
  const preserveCount = anchorCount < 3 ? anchorCount : 0
  const recentStart = Math.max(anchorCount, nodes.length - effectiveKeep)
  if (recentStart === preserveCount) return null
  return { preserveCount, recentStart }
}

function wireContent(message: ChatMessage): string {
  const notes = (message.attachments ?? [])
    .filter((attachment) => !(attachment.kind === 'image' && attachment.previewUrl?.startsWith('data:image/')))
    .map(attachment => {
      const text = attachment.extractedText ?? attachment.textPreview
      return text
        ? `<attachment name="${attachment.name}" format="${attachment.docFormat ?? 'file'}">\n${text.slice(0, 30_000)}\n</attachment>`
        : `[Attachment: ${attachment.name}]`
    })
  const body = notes.length ? `${message.content}\n\n${notes.join('\n\n')}` : message.content
  return message.quotedText ? `> ${message.quotedText}\n\n${body}` : body
}

function wireImages(message: ChatMessage): Array<{ mimeType: string; dataUrl: string }> | undefined {
  const imgs = (message.attachments ?? [])
    .filter((a) => a.kind === 'image' && typeof a.previewUrl === 'string' && a.previewUrl.startsWith('data:image/'))
    .map((a) => ({ mimeType: a.mimeType || 'image/png', dataUrl: a.previewUrl! }))
  return imgs.length > 0 ? imgs : undefined
}

interface UndoSnapshot {
  sessionId: string
  messages: ChatMessage[]
  activeLeafId: string | null
  preferredChildByParent: Record<string, string>
}

const STUDIO_PROJECT_NS = (() => {
  if (typeof window === 'undefined') return ''
  try {
    const raw = new URLSearchParams(window.location.search).get('project') ?? ''
    const clean = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)
    return clean ? `__${clean}` : ''
  } catch {
    return ''
  }
})()

const LIVE_STORAGE_KEY = `noven.chatPreview.liveEndpoint${STUDIO_PROJECT_NS}`
const DISPLAY_STORAGE_KEY = `noven.chatPreview.display${STUDIO_PROJECT_NS}`
const SPEED_STORAGE_KEY = `noven.chatPreview.streamSpeed${STUDIO_PROJECT_NS}`
const PROFILE_STORAGE_KEY = `noven.chatPreview.userProfile${STUDIO_PROJECT_NS}`

function loadStoredUserProfile(locale: Locale, preferences: PreferenceWrites): UserProfile {
  const copy = getCopy(locale)
  const fallback: UserProfile = {
    nickname: copy.meDefaultNickname,
    bio: copy.meDefaultBio,
    useBioInChat: true,
  }
  try {
    const raw = preferences.read(PROFILE_STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<UserProfile>
    return {
      nickname: parsed.nickname?.trim() || fallback.nickname,
      bio: parsed.bio?.trim() || fallback.bio,
      useBioInChat: parsed.useBioInChat !== false,
    }
  } catch {
    return fallback
  }
}

function loadStoredStreamSpeed(): StreamSpeed {
  try {
    const raw = window.localStorage.getItem(SPEED_STORAGE_KEY)
    if (raw === 'normal' || raw === 'fast') return raw
    return 'slow'
  } catch {
    return 'slow'
  }
}

function loadStoredDisplayPreferences(preferences: PreferenceWrites): DisplayPreferences {
  const defaults = defaultDisplayPreferences()
  try {
    const raw = preferences.read(DISPLAY_STORAGE_KEY)
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as Partial<DisplayPreferences>
    return normalizeAppearance(parsed)
  } catch {
    return defaults
  }
}

function loadStoredLiveEndpoint(): LiveEndpointConfig {
  const fallback: LiveEndpointConfig = {
    protocol: 'openai-chat', baseUrl: 'https://api.deepseek.com/v1', apiKey: '', modelId: 'deepseek-chat',
  }
  try {
    const raw = window.localStorage.getItem(LIVE_STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<LiveEndpointConfig>
    const protocol = parsed.protocol === 'openai-responses' || parsed.protocol === 'anthropic' || parsed.protocol === 'google-gemini'
      ? parsed.protocol : 'openai-chat'
    return {
      protocol,
      baseUrl: parsed.baseUrl || fallback.baseUrl,
      apiKey: parsed.apiKey || '',
      modelId: parsed.modelId || fallback.modelId,
    }
  } catch {
    return fallback
  }
}


function triggerDownload(filename: string, content: string, mime: string): void {
  if (nativeSaveExportFile(filename, mime, content)) return
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

function sampleReply(userText: string, locale: Locale, variant = 0): string {
  const promptPreview = userText || (locale === 'zh' ? '附件内容' : 'attached items')
  if (variant > 0) return locale === 'en' ? `Branch #${variant + 1} for "${promptPreview}".` : `针对「${promptPreview}」的第 ${variant + 1} 个分支回答。`
  return locale === 'en' ? `Response to "${promptPreview}".` : `收到消息：「${promptPreview}」。`
}

function sampleContinuation(locale: Locale): string {
  return locale === 'en' ? '\n\n---\n\n**Continued.**' : '\n\n---\n\n**续写补充。**'
}

const LEGACY_DEMO_SESSION_IDS = new Set(['session-demo', 'session-clean', 'session-mac-docs'])
const LEGACY_DEMO_PERSONA_IDS = new Set(['self', 'investigator', 'traveler'])

function buildStarterSessions(locale: Locale): SessionRecord[] {
  const now = Date.now()
  return [{
    id: `session-${now.toString(36)}`,
    title: locale === 'zh' ? '新对话' : 'New Chat',
    config: defaultSessionConfig(locale),
    messages: [],
    activeLeafId: null,
    preferredChildByParent: {},
    mountedCardIds: [],
    updatedAtMs: now,
  }]
}

function purgeLegacySessions(sessions: readonly SessionRecord[]): SessionRecord[] {
  return sessions
    .filter(s => !LEGACY_DEMO_SESSION_IDS.has(s.id) && !s.id.startsWith('session-stress-'))
}

function defaultSoul(locale: Locale): GlobalSoulPreset {
  return { assistantName: getCopy(locale).avatarAssistantName, speakingTone: '', replyLanguage: 'auto',
    systemPrompt: getCopy(locale).defaultSystemPrompt }
}

function emptyLedger(): TokenUsageLedger {
  return { totalInputTokens: 0, totalOutputTokens: 0, totalTurns: 0, byProvider: {} }
}

const BUILTIN_DEEPSEEK_ID = 'provider-deepseek'
const BUILTIN_DEEPSEEK_MODELS = ['deepseek-chat', 'deepseek-reasoner']
const BUILTIN_DEEPSEEK_CONFIGS: Record<string, import('../bridge/protocol').ModelDetailConfig> = {
  'deepseek-chat': {
    contextWindow: 64_000,
    maxOutputTokens: 8192,
    supportsThinking: true,
    supportsVision: false,
    supportsTools: true,
    lockTemperature: false,
  },
  'deepseek-reasoner': {
    contextWindow: 64_000,
    maxOutputTokens: 8192,
    supportsThinking: true,
    supportsVision: false,
    supportsTools: true,
    lockTemperature: true,
  },
}

function deduplicatePristineEmptySessions(sessions: SessionRecord[]): SessionRecord[] {
  let keptEmpty = false
  return sessions.filter((s) => {
    if (!isPristineStory(s)) return true
    if (keptEmpty) return false
    keptEmpty = true
    return true
  })
}

function ensureBuiltinProviders(
  savedProviders: SavedProviderProfile[] | undefined,
  liveEp: LiveEndpointConfig,
): SavedProviderProfile[] {
  const list = Array.isArray(savedProviders) ? [...savedProviders] : []
  const existingDs = list.find(
    (p) => p.id === BUILTIN_DEEPSEEK_ID || /deepseek\.com/i.test(p.baseUrl),
  )
  const dsKeyFromLive = /deepseek\.com/i.test(liveEp.baseUrl) ? liveEp.apiKey : ''
  const dsModelFromLive = /deepseek\.com/i.test(liveEp.baseUrl) && liveEp.modelId.trim() ? liveEp.modelId.trim() : 'deepseek-chat'
  if (!existingDs) {
    list.unshift({
      id: BUILTIN_DEEPSEEK_ID,
      name: 'DeepSeek',
      builtin: true,
      protocol: 'openai-chat',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: dsKeyFromLive,
      modelId: dsModelFromLive,
      enabledModels: [...BUILTIN_DEEPSEEK_MODELS],
      fetchedModels: [...BUILTIN_DEEPSEEK_MODELS],
      modelConfigs: { ...BUILTIN_DEEPSEEK_CONFIGS },
      enabledForFallback: true,
    })
  } else {
    existingDs.builtin = true
    if (!existingDs.enabledModels || existingDs.enabledModels.length === 0) {
      existingDs.enabledModels = Array.from(new Set([existingDs.modelId, ...BUILTIN_DEEPSEEK_MODELS].filter(Boolean)))
    }
    if (!existingDs.fetchedModels || existingDs.fetchedModels.length === 0) {
      existingDs.fetchedModels = [...existingDs.enabledModels]
    }
    existingDs.modelConfigs = { ...BUILTIN_DEEPSEEK_CONFIGS, ...(existingDs.modelConfigs ?? {}) }
    if (!existingDs.apiKey && dsKeyFromLive) {
      existingDs.apiKey = dsKeyFromLive
    }
  }
  return list
}

function mergeDevLocalProvider(providers: SavedProviderProfile[]): SavedProviderProfile[] {
  if (!import.meta.env.DEV || import.meta.env.MODE === 'test') return providers
  const env = import.meta.env as Record<string, string | undefined>
  const devUrl = (env.VITE_DEV_PROVIDER_URL ?? '').trim()
  const devKey = (env.VITE_DEV_PROVIDER_KEY ?? '').trim()
  if (!devUrl || !devKey) return providers
  const devName = (env.VITE_DEV_PROVIDER_NAME ?? 'Local Dev AI').trim()
  const rawProto = (env.VITE_DEV_PROVIDER_PROTOCOL ?? 'openai-chat').trim()
  const protocol: SavedProviderProfile['protocol'] =
    rawProto === 'anthropic' || rawProto === 'openai-responses' || rawProto === 'google-gemini'
      ? rawProto
      : 'openai-chat'
  const devModel = (env.VITE_DEV_PROVIDER_MODEL ?? '').trim()
  const devId = 'dev-local-provider'
  if (providers.some((p) => p.id === devId)) return providers
  const devProfile: SavedProviderProfile = {
    id: devId,
    name: devName,
    protocol,
    baseUrl: devUrl,
    apiKey: devKey,
    modelId: devModel,
    enabledModels: devModel ? [devModel] : [],
    fetchedModels: devModel ? [devModel] : [],
    enabledForFallback: true,
  }
  return [devProfile, ...providers]
}

function loadGlobalSettings(saved: PersistedDatabaseSnapshot | null, profile: UserProfile, locale: Locale, liveEp?: LiveEndpointConfig) {
  void profile
  const personas: PersonaProfile[] = (saved?.personas ?? []).filter(p => !LEGACY_DEMO_PERSONA_IDS.has(p.id))
  const baseLive = liveEp ?? loadStoredLiveEndpoint()
  const savedProviders = mergeDevLocalProvider(ensureBuiltinProviders(saved?.savedProviders, baseLive))
  return {
    personas,
    savedProviders,
    autoFallbackEnabled: saved?.autoFallbackEnabled ?? false,
    usageLedger: saved?.usageLedger ?? emptyLedger(),
    webSearch: { enabled: saved?.webSearch?.enabled ?? false, apiKey: saved?.webSearch?.apiKey ?? '', baseUrl: saved?.webSearch?.baseUrl },
    globalSoul: saved?.globalSoul ?? defaultSoul(locale),
    backgroundPolicy: saved?.backgroundPolicy ?? { keepAliveEnabled: false, notifyOnReplyDone: false },
  }
}

function notificationPermission(): NotificationPermissionState {
  const nativePerm = nativeGetNotificationPermission()
  if (nativePerm) return nativePerm
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
}

export function createPreviewController(
  initialPersisted: PersistedDatabaseSnapshot | null = loadFastSnapshotSync(),
): PreviewController {
  let theme: ThemeMode = 'light'
  let locale: Locale = 'zh'
  let scenario: ScenarioId = 'pure_fast'
  let manualScenario: ScenarioId = 'pure_fast'
  let replyMode: ReplyMode = 'live'
  let streamSpeed: StreamSpeed = loadStoredStreamSpeed()
  let liveEndpoint: LiveEndpointConfig = loadStoredLiveEndpoint()
  const preferences = new PreferenceWrites(undefined, initialPersisted?.restoreReceipt)
  let sharedMemory = readMemory(preferences)
  let display: DisplayPreferences = loadStoredDisplayPreferences(preferences)
  if (display.themePreference === 'dark') theme = 'dark'
  let profile: UserProfile = loadStoredUserProfile(locale, preferences)
  const draftFor = storyDrafts()
  let nextId = Date.now()
  let runToken = 0
  let lastTurnTrace: RuntimeDebugTurnTrace | null = null
  let lastTurnFromImmersiveStage = false
  const lastSystemPrefixBySession = new Map<string, string>()
  const pendingModeSwitchBySession = new Map<string, 'chat' | 'work'>()
  const stageUndoBySession = new Map<
    string,
    Array<{ cardId: string; stage: CardImmersiveStage | undefined; next: CardImmersiveStage | undefined }>
  >()
  const pushStageUndo = (
    sessionId: string,
    cardId: string,
    prevStage: CardImmersiveStage | undefined,
    next: CardImmersiveStage | undefined,
  ) => {
    const cloned = prevStage
      ? (JSON.parse(JSON.stringify(prevStage)) as CardImmersiveStage)
      : undefined
    const stack = stageUndoBySession.get(sessionId) ?? []
    stack.push({ cardId, stage: cloned, next })
    if (stack.length > 10) stack.shift()
    stageUndoBySession.set(sessionId, stack)
    emitSnapshot()
  }
  interface SessionRun {
    token: number
    sessionId: string
    assistantId: string
    abortController: AbortController | null
    timers: number[]
    pendingApprovalResolver: ((approved: boolean) => void) | null
  }
  const activeRuns = new Map<string, SessionRun>()
  const isSessionStreaming = (sid: string): boolean => activeRuns.has(sid)
  const isCurrentStreaming = (): boolean => activeRuns.has(activeSessionId)
  const isAnyStreaming = (): boolean => activeRuns.size > 0
  const isRunActive = (sid: string, token: number): boolean => activeRuns.get(sid)?.token === token
  let undoSnapshot: UndoSnapshot | null = null
  let undoTimer: number | null = null
  const heroGreetings = new Map<string, HeroGreetingEntry>()
  const pendingAutoTitles = new Map<string, string>()
  let ipSummary: string | null = null
  let batterySummary: string | null = null

  let settings = loadGlobalSettings(initialPersisted, profile, locale, liveEndpoint)
  const purgedSessions = deduplicatePristineEmptySessions(purgeLegacySessions(initialPersisted?.sessions ?? []))
  const sessionsList: SessionRecord[] =
    purgedSessions.length > 0 ? purgedSessions.map(restoreSessionCards) : buildStarterSessions(locale)
  let activeSessionId =
    initialPersisted &&
    sessionsList.some((s) => s.id === initialPersisted.activeSessionId)
      ? initialPersisted.activeSessionId
      : sessionsList[0].id
  const art = new ArtShelf()
  // A card identifier is not provenance. An imported or edited card may share an old demo's id.
  unpackEditions(initialPersisted?.cards ?? [], sessionsList)
  let cardsList = art.read(initialPersisted?.cards ?? [])
  const staleCards = (story: SessionRecord) => (story.mountedCardIds ?? []).filter(id =>
    changedInStory(story, cardsList.find(c => c.id === id), art.get))

  const listeners = new Set<() => void>()

  const writes = new LibraryWrites()
  const captureDb = (cards = art.store(cardsList), sessions = sessionsList, active = activeSessionId) => ({
    ...settings, restoreReceipt: preferences.receipt,
    ...packEditions(cards, storiesAtRest(sessions, activeRuns)), activeSessionId: active, updatedAtMs: Date.now(),
  })
  const writeNow = (requireCommit: boolean, cards?: StoredCard[], sessions?: SessionRecord[]) =>
    saveDatabaseSnapshot(captureDb(cards, sessions), requireCommit)
  const writeDb = (requireCommit = false) => writes.after(() => writeNow(requireCommit))
  const persistDb = () => writeDb().then((res) => { if (!res.ok && res.error) console.warn('[novex:storage]', res.error) })

  const buildSummaries = (): PreviewSessionSummary[] =>
    sessionsList.map((s) => {
      const path = resolveActivePath(s.messages, s.activeLeafId, s.preferredChildByParent)
      const last = [...path].reverse().find((m) => !m.isContextDivider && m.content.trim().length > 0)
      const mountedIds = s.mountedCardIds ?? []
      const mountedCards = mountedIds
        .map((cid) => s.mountedCardSnapshots?.[cid] ?? cardsList.find((c) => c.id === cid))
        .filter((c): c is ContextCard => Boolean(c))
        .map((c) => ({
          id: c.id,
          kind: c.kind,
          name: c.name,
          coverUrl: c.coverUrl,
        }))
      const hasDocAttachments = s.messages.some((m) =>
        m.attachments?.some((a) => a.kind === 'file'),
      )
      return {
        id: s.id,
        title: s.title,
        preview: last ? last.content.replace(/[#>*`|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 52) : '',
        messageCount: path.filter((m) => !m.isContextDivider).length,
        mountedCards,
        isWork: s.storySettings?.sessionMode === 'work',
        hasDocAttachments,
        pinned: Boolean(s.pinned),
        pinnedAtMs: s.pinnedAtMs,
        archived: Boolean(s.archived),
        isStreaming: activeRuns.has(s.id),
        updatedAtMs: s.updatedAtMs,
      }
    })

  const currentMountedIds = (): string[] => {
    const active = sessionsList.find((s) => s.id === activeSessionId) ?? sessionsList[0]
    return active?.mountedCardIds ?? []
  }

  const currentSession = (): SessionRecord =>
    sessionsList.find((s) => s.id === activeSessionId) ?? sessionsList[0]

  // Imported and restored histories keep their original IDs, which can use our own prefixes.
  const nextMessageId = (session: SessionRecord, prefix: string): string => {
    let id: string
    do { id = `${prefix}-${nextId++}` } while (session.messages.some(m => m.id === id))
    return id
  }

  const resolveStory = (
    session: SessionRecord,
    visibleChannels?: ReadonlySet<string> | null,
  ) => {
    const story = session.storySettings ?? {}
    const persona = settings.personas.find(p => p.id === story.personaId)
    const mountedCards: ContextCard[] = []
    for (const id of session.mountedCardIds ?? []) {
      const liveCard = cardsList.find(c => c.id === id)
      const snapCard = session.mountedCardSnapshots?.[id]
      const version = snapCard ?? liveCard
      if (version) mountedCards.push(version)
    }
    const character = mountedCards.find(c => c.kind === 'character')
    const safeAvatar = (...urls: (string | undefined)[]) => urls.find(url => isSafeImageUrl(url))
    const roles: ResolvedRoleDisplay = {
      userName: story.userDisplayName?.trim() || persona?.name || profile.nickname,
      userAvatarUrl: safeAvatar(story.userAvatarOverride, persona?.avatarUrl, display.userAvatarUrl),
      assistantName: story.assistantDisplayName?.trim() || character?.name || settings.globalSoul.assistantName || getCopy(locale).avatarAssistantName,
      assistantAvatarUrl: safeAvatar(story.assistantAvatarOverride, character?.coverUrl, settings.globalSoul.assistantAvatarUrl, display.assistantAvatarUrl),
      showRoleHeader: story.showRoleHeader ?? true,
    }
    const cleanProfileBio =
      profile.useBioInChat && profile.bio.trim() && !DEFAULT_BIO_PLACEHOLDERS.has(profile.bio.trim())
        ? profile.bio.trim()
        : undefined
    const activePathIds = new Set(
      resolveActivePath(session.messages, session.activeLeafId, session.preferredChildByParent).map((m) => m.id),
    )
    const memoryTreeCard = buildActiveMemoryTreeCard(session.memoryTreeNodes, activePathIds, visibleChannels)
    const effectiveMountedCards = memoryTreeCard ? [...mountedCards, memoryTreeCard] : mountedCards
    return {
      roles,
      mountedCards: effectiveMountedCards,
      personaBio: story.userPersonaBio?.trim() || (persona ? persona.bio : cleanProfileBio),
    }
  }

  const recallFor = (cards: ContextCard[], input: string) =>
    recallNotes(sharedMemory, input, cards.some(card => Boolean(card.immersiveStage?.html)))

  const realityContext = (session: SessionRecord) => buildRealityContextBlock(session.storySettings?.realityInjection, {
    locale, theme: display.themePreference === 'system' ? undefined : theme, ipSummary, batterySummary,
  })

  const countInjections = ({ config, storySettings: story = {} }: SessionRecord) => {
    const prompt = config.systemPrompt.trim()
    const customPrompt = prompt && prompt !== getCopy(locale).defaultSystemPrompt.trim() && prompt !== settings.globalSoul.systemPrompt.trim()
    return [
      customPrompt,
      story.textStylePrompt?.trim(),
      story.perTurnPrompt?.trim(), story.diceInjectionEnabled, story.ledgerInjectionEnabled, story.realityInjection?.enabled,
    ].filter(Boolean).length
  }

  interface SessionCacheBaseline {
    promptRuleSig: string
    cardsPersonaSig: string
    modelSig: string
    historyIdsPrefix: string[]
    sentPrefix: LiveWireMessage[]
    compacted: boolean
    lastApiCachedTokens?: number
  }
  const cacheBaselines = new Map<string, SessionCacheBaseline>()
  let compactingSessionId: string | null = null

  const commonPrefixTokens = (sent: LiveWireMessage[], next: LiveWireMessage[]) => {
    let tokens = 0
    for (const [i, message] of sent.entries()) {
      if (next[i]?.role !== message.role || next[i]?.content !== message.content) break
      tokens += estimateTokens(message.content)
    }
    return tokens
  }

  const liveModelSignature = (endpoint: LiveEndpointConfig, thinking?: boolean) =>
    `${endpoint.protocol ?? 'openai-chat'}::${endpoint.baseUrl.trim()}::${endpoint.modelId.trim()}::${thinking ? 'think' : 'plain'}`

  const fastSig = (raw: string): string => {
    let h = 2166136261
    for (let i = 0; i < raw.length; i++) {
      h ^= raw.charCodeAt(i)
      h = Math.imul(h, 16777619)
    }
    return (h >>> 0).toString(16)
  }

  const resolveActiveModelConfig = (
    modelId: string,
    baseUrl = liveEndpoint.baseUrl,
    apiKey = liveEndpoint.apiKey,
  ) => findProviderModelConfig(settings.savedProviders, modelId, baseUrl, apiKey)

  const resolveWindowLimit = (modelId: string): number =>
    resolveEffectiveModelConfig(
      resolveActiveModelConfig(modelId),
      liveEndpoint.baseUrl,
      modelId,
      liveEndpoint.protocol,
    ).contextWindow

  const computeSessionSignatures = (session: SessionRecord) => {
    const story = session.storySettings ?? {}
    const { roles, mountedCards, personaBio } = resolveStory(session)
    const activeModel =
      replyMode === 'live' && liveEndpoint.modelId.trim()
        ? liveModelSignature(liveEndpoint, story.thinkingEnabled)
        : `mock::${session.config.modelName}`
    const promptRuleSig = fastSig(JSON.stringify([
      settings.globalSoul,
      session.config.systemPrompt.trim(),
      story.textStylePrompt?.trim() ?? '',
      Boolean(story.diceInjectionEnabled),
      Boolean(story.ledgerInjectionEnabled),
    ]))
    const cardsPersonaSig = fastSig(JSON.stringify([
      mountedCards.map(c => [c.id, c.updatedAtMs]),
      roles.userName,
      roles.assistantName,
      personaBio ?? '',
    ]))
    const path = resolveActivePath(session.messages, session.activeLeafId, session.preferredChildByParent)
    const inCtxIds = computeInContextIds(path, session.config.maxContextMessages)
    const activeTurnNodes = path.filter(m => !m.isContextDivider && inCtxIds.has(m.id))
    const historyIdsPrefix = activeTurnNodes.map(m => `${m.id}:${m.edited ? 1 : 0}:${m.content.length}`)
    return { activeModel, promptRuleSig, cardsPersonaSig, path, inCtxIds, activeTurnNodes, historyIdsPrefix }
  }

  const computeContextTelemetry = (session: SessionRecord): SessionContextTelemetry => {
    const sigs = computeSessionSignatures(session)
    const { roles, mountedCards, personaBio } = resolveStory(session)
    const story = session.storySettings ?? {}
    const assembled = assembleSystemAndTurnContext({
      editingCardId: session.editingCardId,
      heroGreetingNote: buildHeroGreetingRuntimeNote(heroGreetings.get(session.id)),
      realityBlock: '',
      roles,
      mountedCards,
      personaBio,
      globalSoul: settings.globalSoul,
      sessionPrompt: session.config.systemPrompt,
      storySettings: { ...story, perTurnPrompt: '' },
      messages: [],
    })
    const prefixStaticTokens = estimateTokens(assembled[0]?.content ?? '')
    let historyTokens = 0
    let latestTurnTokens = 0
    sigs.activeTurnNodes.forEach((m, idx) => {
      const attachChars = (m.attachments ?? []).reduce((s, a) => s + ((a.extractedText ?? a.textPreview ?? '').slice(0, 30_000).length), 0)
      const t = estimateTokens(m.content) + Math.ceil(attachChars / 3)
      if (idx === sigs.activeTurnNodes.length - 1 && m.role === 'user') {
        latestTurnTokens += t
      } else {
        historyTokens += t
      }
    })
    const rBlock = realityContext(session).block
    const recent = [...sigs.activeTurnNodes].reverse().find(m => m.role === 'user')
    const tailDynamicTokens =
      estimateTokens(recallFor(mountedCards, recent?.content ?? '')) +
      latestTurnTokens +
      estimateTokens(rBlock) +
      estimateTokens(story.perTurnPrompt ?? '')
    const totalUsedTokens = prefixStaticTokens + historyTokens + tailDynamicTokens
    const modelLabel =
      replyMode === 'live' && liveEndpoint.modelId.trim()
        ? liveEndpoint.modelId.trim()
        : session.config.modelName
    const windowLimitTokens = resolveWindowLimit(modelLabel)
    const usageRatio = Math.min(1, totalUsedTokens / Math.max(1, windowLimitTokens))

    const baseline = cacheBaselines.get(session.id)
    const reasons: CacheInvalidationReason[] = []
    if (baseline) {
      if (baseline.promptRuleSig !== sigs.promptRuleSig) reasons.push('system_prompt')
      if (baseline.cardsPersonaSig !== sigs.cardsPersonaSig) reasons.push('cards_persona')
      if (baseline.modelSig !== sigs.activeModel) reasons.push('model_switch')
      const prefixStillMatches = baseline.historyIdsPrefix.every(
        (entry, idx) => sigs.historyIdsPrefix[idx] === entry,
      )
      if (!baseline.compacted && !prefixStillMatches) reasons.push('history_edit')
    }

    let cacheState: 'warm' | 'invalidated' | 'cold' = 'cold'
    let cachedTokens = 0
    if (!baseline) {
      cacheState = reasons.length > 0 ? 'invalidated' : 'cold'
    } else if (reasons.length > 0) {
      cacheState = 'invalidated'
      cachedTokens = 0
    } else if (baseline.compacted) {
      const prefix = [assembled[0]]
      for (const node of sigs.activeTurnNodes) {
        if (!node.isCompactionAnchor) break
        prefix.push({ role: node.role, content: wireContent(node) })
      }
      cachedTokens = commonPrefixTokens(baseline.sentPrefix, prefix)
      cacheState = cachedTokens > 0 ? 'warm' : 'cold'
    } else if (replyMode === 'live' && baseline.lastApiCachedTokens === undefined) {
      cacheState = 'cold'
      cachedTokens = 0
    } else {
      cacheState = 'warm'
      cachedTokens =
        baseline.lastApiCachedTokens !== undefined
          ? Math.min(totalUsedTokens, baseline.lastApiCachedTokens)
          : prefixStaticTokens + historyTokens
    }
    const cacheHitRatio =
      totalUsedTokens > 0 && cacheState === 'warm'
        ? Math.min(0.98, cachedTokens / totalUsedTokens)
        : 0
    const compactedAnchorCount = sigs.activeTurnNodes.filter(m => m.isCompactionAnchor).length
    const keepRecentMessages = configuredKeepRecent(story.compactionKeepRecent)

    return {
      windowLimitTokens,
      prefixStaticTokens,
      historyTokens,
      tailDynamicTokens,
      totalUsedTokens,
      usageRatio,
      compactionRecommended: usageRatio >= 0.8,
      keepRecentMessages,
      cachedTokens,
      cacheHitRatio,
      cacheState,
      invalidatedReasons: reasons,
      compactedAnchorCount,
      canCompactNow: !isSessionStreaming(session.id) && !compactingSessionId && planCompaction(sigs.activeTurnNodes, keepRecentMessages) !== null,
      isCompacting: compactingSessionId === session.id,
    }
  }

  const recordCacheBaseline = (session: SessionRecord, sent: LiveWireMessage[], modelSig: string, apiCachedTokens?: number) => {
    const sigs = computeSessionSignatures(session)
    cacheBaselines.set(session.id, {
      promptRuleSig: sigs.promptRuleSig,
      cardsPersonaSig: sigs.cardsPersonaSig,
      modelSig,
      historyIdsPrefix: sigs.historyIdsPrefix,
      sentPrefix: sent.slice(0, 4), // System prompt and at most three leading anchors.
      compacted: false,
      lastApiCachedTokens: apiCachedTokens,
    })
  }

  const retainCompactionPrefix = (session: SessionRecord, preserveCount: number) => {
    const baseline = cacheBaselines.get(session.id)
    if (!baseline) return
    baseline.sentPrefix = baseline.sentPrefix.slice(0, 1 + preserveCount)
    baseline.compacted = true
  }

  const buildSnapshot = (): PreviewControllerSnapshot => ({
    ...settings, sharedMemory,
    realityPreviewLine: realityContext(currentSession()).previewLine,
    activeInjectionCount: countInjections(currentSession()),
    contextTelemetry: computeContextTelemetry(currentSession()),
    activeStorySettings: currentSession().storySettings ?? {},
    resolvedRoleDisplay: resolveStory(currentSession()).roles,
    notificationPermission: notificationPermission(),
    scenario,
    replyMode,
    streamSpeed,
    liveEndpoint,
    display,
    profile,
    isStreaming: isCurrentStreaming(),
    sessions: buildSummaries(),
    activeSessionId,
    activeMountedCardIds: currentMountedIds(),
    activeEditingCardId: currentSession().editingCardId,
    activeSessionCards: resolveStory(currentSession()).mountedCards,
    activeRoles: resolveStory(currentSession()).roles,
    activePersonaBio: resolveStory(currentSession()).personaBio,
    activeStageOverrides: currentSession().stageState ?? {},
    staleMountedCardIds: staleCards(currentSession()),
    canUndoStageEdit: (() => {
      const story = currentSession(), last = stageUndoBySession.get(story.id)?.at(-1)
      return !!last && !!story.mountedCardIds?.includes(last.cardId) &&
        same(story.mountedCardSnapshots?.[last.cardId]?.immersiveStage, last.next)
    })(),
    activeMemoryTreeNodes: (() => {
      const cur = currentSession()
      const activeIds = new Set(
        resolveActivePath(cur.messages, cur.activeLeafId, cur.preferredChildByParent).map((m) => m.id),
      )
      return filterActiveMemoryTreeNodes(cur.memoryTreeNodes, activeIds)
    })(),
    debugInspector: (() => {
      const cur = currentSession()
      const story = cur.storySettings ?? {}
      const mode: 'chat' | 'work' = story.sessionMode === 'work' ? 'work' : 'chat'
      const { roles, mountedCards, personaBio } = resolveStory(cur)
      const previewAssembled = assembleSystemAndTurnContext({
        editingCardId: cur.editingCardId,
        heroGreetingNote: buildHeroGreetingRuntimeNote(heroGreetings.get(cur.id)),
        realityBlock: '',
        roles,
        mountedCards,
        personaBio,
        globalSoul: settings.globalSoul,
        sessionPrompt: cur.config.systemPrompt,
        storySettings: { ...story, perTurnPrompt: '' },
        messages: [],
      })
      const previewRouted = routeCardModules(mountedCards, '')
      const previewTools =
        mode === 'work'
          ? WORK_MODE_TOOL_DEFINITIONS.map((t) => t.function.name)
          : previewRouted.manualIndex.length > 0
            ? [READ_MODULE_TOOL_DEFINITION.function.name]
            : []
      const staleIds = staleCards(cur)
      const curPath = resolveActivePath(cur.messages, cur.activeLeafId, cur.preferredChildByParent)
      const isolatedCount =
        mode === 'chat'
          ? curPath.filter((m) => !m.isContextDivider && m.sessionMode === 'work').length
          : 0
      return {
        previewSessionMode: mode,
        previewStaticPrefix: previewAssembled[0]?.content ?? '',
        previewManualDirectory: previewRouted.manualDirectoryText,
        previewTools,
        previewStaleCardIds: staleIds,
        previewIsolatedWorkCount: isolatedCount,
        lastTurn: lastTurnTrace && lastTurnTrace.sessionId === cur.id ? lastTurnTrace : null,
      }
    })(),
    cards: cardsList,
  })
  let snapshot = buildSnapshot()

  let wakeRequest: Promise<WakeLockSentinel | undefined> | undefined
  const acquireWakeLock = () => {
    if (wakeRequest || !isAnyStreaming() || !settings.backgroundPolicy.keepAliveEnabled) return
    try {
      const pending = globalThis.navigator?.wakeLock?.request('screen').catch(() => undefined)
      if (!pending) return
      wakeRequest = pending
      void pending.then(lock => {
        const forget = () => { if (wakeRequest === pending) wakeRequest = undefined }
        if (!lock || lock.released) forget()
        else lock.addEventListener?.('release', forget, { once: true })
      })
    } catch { /* Restricted browsers can deny access to the wake lock API. */ }
  }

  const syncWakeLock = () => {
    if (isAnyStreaming() && settings.backgroundPolicy.keepAliveEnabled) {
      globalThis.document?.addEventListener?.('visibilitychange', acquireWakeLock)
      acquireWakeLock()
    } else {
      globalThis.document?.removeEventListener?.('visibilitychange', acquireWakeLock)
      const pending = wakeRequest
      wakeRequest = undefined
      void pending?.then(lock => lock?.release()).catch(() => {})
    }
  }

  // [设计意图] 画面刷新和作品存档分开。用“是否还有回复”决定写盘会吞掉另一段故事
  // 的开头。文字片段和临时状态只更新视图，明确的修改、发送、停止和回复终态都在同一
  // 队列里及时提交。不能把每个字都写入库，也不能等到所有故事结束才存档。
  const emitSnapshot = () => {
    syncWakeLock()
    snapshot = buildSnapshot()
    for (const listener of listeners) listener()
  }
  const refreshMemory = (event?: StorageEvent) => {
    if (event?.key && event.key !== MEMORY_KEY) return
    const next = readMemory(preferences)
    if (JSON.stringify(next) === JSON.stringify(sharedMemory)) return
    sharedMemory = next
    emitSnapshot()
  }
  const commitChange = () => {
    const saved = persistDb()
    emitSnapshot()
    return saved
  }

  // [设计意图] 删除以点击时选中的故事对象为准。保存失败前不打断对话、不丢草稿和进度。
  // 提交期间若有人切换或新建故事，只移除确认过的对象，不用旧列表覆盖正在进行的工作。
  const removeStories = (ids: string[]) => {
    const selected = new Set(ids)
    const targets = new Set(sessionsList.filter(s => selected.has(s.id)))
    return writes.run(async () => {
      const removing = sessionsList.filter(s => targets.has(s))
      if (!removing.length) return false
      const remaining = sessionsList.filter(s => !targets.has(s))
      if (!remaining.length) {
        const fresh = buildStarterSessions(locale)[0]
        do { fresh.id = `session-${nextId++}` } while (selected.has(fresh.id))
        remaining.push(fresh)
      }
      const nextIdFor = (stories: SessionRecord[]) =>
        (stories.find(s => !s.archived) ?? stories[0]).id
      const next = targets.has(currentSession()) ? nextIdFor(remaining) : activeSessionId
      try {
        const saved = await saveWithoutStories(captureDb(undefined, remaining, next), removing.map(s => s.id))
        if (!saved.ok) return false
      } catch { return false }
      for (const { id } of removing) {
        stopSessionRun(id)
        heroGreetings.delete(id)
        pendingAutoTitles.delete(id)
      }
      const change = targets.has(currentSession())
      const live = sessionsList.filter(s => !targets.has(s))
      sessionsList.splice(0, sessionsList.length, ...(live.length ? live : remaining))
      if (change) {
        clearUndo()
        activeSessionId = nextIdFor(sessionsList)
        syncSessionToWeb('session_replace')
      }
      releaseUnusedAssets(removing.flatMap(s => Object.values(s.mountedCardSnapshots ?? {})), cardsList, sessionsList)
      emitSnapshot()
      return true
    })
  }

  const commit: Commit = (op, story, allowed) => writes.run(async () => {
    if (allowed && !allowed()) return { status: 'changed' as const }
    return commitCard({
      cards: () => cardsList, art, stories: sessionsList,
      save: (cards, stories) => writeNow(true, cards, stories),
      publish: next => { cardsList = next; emitSnapshot() },
    }, op, story)
  })
  const storyFor = (id?: string) => id ? sessionsList.find(s => s.id === id) : currentSession()

  // 入库得到确认前不发布新卡，后台故事的保存会等待这一笔的结果。
  const commitImport = (incoming: StoredCard[]) => writes.run(async () => {
    if (!incoming.length) return { ok: false, count: 0, error: getCopy(locale).cardInvalidFormat }
    const added = art.prepareImport(cardsList, incoming, sessionsList.flatMap(s => s.mountedCardIds ?? []))
    try {
      if (!(await writeNow(true, [...art.store(cardsList), ...added])).ok) throw new Error('storage')
    } catch {
      return { ok: false, count: 0, error: getCopy(locale).cardImportStorageFailure }
    }
    cardsList = [...cardsList, ...art.attach(added)]
    emitSnapshot()
    return { ok: true, count: added.length, firstId: added[0].id }
  })

  const refreshRealityProbes = (session: SessionRecord) => {
    const reality = session.storySettings?.realityInjection
    if (!reality?.enabled) return
    if (reality.injectNetworkIp && !ipSummary) void probePublicIpSummary().then(value => {
      if (!value || value === ipSummary) return
      ipSummary = value
      const active = currentSession().storySettings?.realityInjection
      if (active?.enabled && active.injectNetworkIp) emitSnapshot()
    })
    if (reality.injectBatteryNetwork && !batterySummary) void probeBatterySummary().then(value => {
      if (!value || value === batterySummary) return
      batterySummary = value
      const active = currentSession().storySettings?.realityInjection
      if (active?.enabled && active.injectBatteryNetwork) emitSnapshot()
    })
  }


  const dispatch = (event: HostToWebEvent): void => {
    if (typeof window !== 'undefined') window.NovenChat?.dispatch(event)
  }

  const dispatchForSession = (sessionId: string, event: HostToWebEvent): void => {
    if (sessionId === activeSessionId) dispatch(event)
  }

  const syncLiveMsg = (session: SessionRecord, assistantId: string, patch: Partial<ChatMessage>): void => {
    const msg = session.messages.find((m) => m.id === assistantId)
    if (msg) Object.assign(msg, patch)
  }

  const clearRunTimers = (run: SessionRun): void => {
    for (const id of run.timers) {
      window.clearTimeout(id)
    }
    run.timers = []
  }

  const clearUndo = (): void => {
    if (undoTimer !== null) {
      window.clearTimeout(undoTimer)
      undoTimer = null
    }
    undoSnapshot = null
  }

  const scheduleForSession = (sessionId: string, ms: number, token: number, fn: () => void): void => {
    const run = activeRuns.get(sessionId)
    if (!run || run.token !== token) return
    const id = globalThis.setTimeout(() => {
      if (!isRunActive(sessionId, token)) return
      fn()
    }, ms)
    run.timers.push(id)
  }

  const syncSessionToWeb = (kind: 'init' | 'session_replace'): void => {
    const s = currentSession()
    refreshRealityProbes(s)
    const basePayload = {
      sessionId: s.id,
      sessionTitle: s.title,
      systemPrompt: s.config.systemPrompt,
      config: s.config,
      storySettings: s.storySettings ?? {},
      messages: s.messages,
      activeLeafId: s.activeLeafId,
      preferredChildByParent: s.preferredChildByParent,
    }
    if (kind === 'init') {
      dispatch({ type: 'init', theme, locale, display, ...basePayload })
    } else {
      dispatch({
        type: 'session_replace',
        ...basePayload,
        canUndoDelete: undoSnapshot?.sessionId === s.id,
      })
    }
  }

  const streamText = (
    session: SessionRecord,
    token: number,
    assistantId: string,
    fullText: string,
    startDelayMs: number,
    onDone: () => void,
  ): void => {
    let offset = 0
    const tick = () => {
      if (!isRunActive(session.id, token)) return
      if (offset >= fullText.length) {
        onDone()
        return
      }
      const chunkSize =
        streamSpeed === 'slow' ? 2 : streamSpeed === 'normal' ? 5 : 16
      const intervalMs =
        streamSpeed === 'slow' ? 75 : streamSpeed === 'normal' ? 32 : 16
      const nextOffset = Math.min(fullText.length, offset + chunkSize)
      const delta = fullText.slice(offset, nextOffset)
      offset = nextOffset
      syncLiveMsg(session, assistantId, { content: fullText.slice(0, offset), phase: 'streaming' })
      dispatchForSession(session.id, {
        type: 'text_delta',
        messageId: assistantId,
        delta,
      })
      scheduleForSession(session.id, intervalMs, token, tick)
    }
    scheduleForSession(session.id, startDelayMs, token, tick)
  }

  const upsertMessageInSession = (
    session: SessionRecord,
    msg: ChatMessage,
  ): void => {
    const idx = session.messages.findIndex((m) => m.id === msg.id)
    if (idx >= 0) {
      session.messages[idx] = msg
    } else {
      session.messages.push(msg)
    }
    session.activeLeafId = msg.id
    session.preferredChildByParent[parentKeyOf(msg.parentId)] = msg.id
    session.updatedAtMs = Date.now()
  }

  const prepareTurn = (
    session: SessionRecord,
    parentId: string | null,
    appendTarget: ChatMessage | null,
    visibleChannels: ReadonlySet<string> | null,
  ) => {
    const anchorId = appendTarget ? appendTarget.id : parentId
    const fullPath = resolveActivePath(session.messages, anchorId, session.preferredChildByParent)
    const anchorIdx = anchorId ? fullPath.findIndex((m) => m.id === anchorId) : -1
    const path = anchorIdx >= 0 ? fullPath.slice(0, anchorIdx + 1) : fullPath
    const inCtxIds = computeInContextIds(path, session.config.maxContextMessages)
    const currentMode: 'chat' | 'work' = session.storySettings?.sessionMode === 'work' ? 'work' : 'chat'
    const activeItems: ChatMessage[] = []
    for (const item of path) {
      if (item.isContextDivider || !inCtxIds.has(item.id)) continue
      if (item.id === appendTarget?.id) {
        if (item.content.trim()) {
          activeItems.push({ ...item, role: 'assistant', content: item.content, workToolTranscript: undefined })
        }
        continue
      }
      activeItems.push(item)
    }
    // [设计意图] 只认这条回复对应的用户原话。续写仍属于原来的这一轮，不能让指令、
    // 引用、附件或模型给出的查阅路径触发关键词。发送、工具结果和本轮详情共用同一选择。
    // 旧存档可能只发送最后一条历史。续写仍认直接上级，不能越过分隔线另找一句。
    const author = path.find(m => m.id === parentId)
    const triggerInput = author?.role === 'user' && !author.isContextDivider &&
      isChannelVisible(author.channelId, visibleChannels) ? author.content : ''
    const story = resolveStory(session, visibleChannels)
    const routing = routeCardModules(story.mountedCards, triggerInput)
    const { messages: wireMessages } = expandHistoryForMode(
      activeItems,
      currentMode,
      wireContent,
      wireImages,
      visibleChannels,
    )
    if (appendTarget) {
      wireMessages.push({
        role: 'user',
        content:
          locale === 'zh'
            ? '请直接从刚才停下的位置继续往下写，不要重复前面已说过的内容。'
            : 'Please continue seamlessly from where your previous message stopped without repeating prior text.',
      })
    }

    sharedMemory = readMemory(preferences)
    const sharedNotes = recallFor(story.mountedCards, triggerInput)
    const messages = assembleSystemAndTurnContext({
      sharedNotes,
      editingCardId: session.editingCardId,
      heroGreetingNote: buildHeroGreetingRuntimeNote(heroGreetings.get(session.id)),
      realityBlock: realityContext(session).block,
      ...story, routing, globalSoul: settings.globalSoul,
      sessionPrompt: session.config.systemPrompt,
      storySettings: session.storySettings ?? {}, messages: wireMessages,
    })
    return { messages, routing, triggerInput, cards: story.mountedCards, visibleChannels, sharedNotes }
  }

  const notify = (body: string) => {
    if (nativeNotifyReplyDone(getCopy(locale).replyNotificationTitle, body)) return true
    if (notificationPermission() !== 'granted') return false
    try {
      new Notification(getCopy(locale).replyNotificationTitle, { body })
      return true
    } catch {
      return false
    }
  }

  const finishTurn = (
    session: SessionRecord,
    message: ChatMessage,
    inputTokens: number,
    output: string,
    label: string,
    sent: LiveWireMessage[],
    apiUsage?: { inputTokens?: number; outputTokens?: number; cachedTokens?: number },
    servedModelSig?: string,
  ) => {
    const actualIn = apiUsage?.inputTokens ?? inputTokens
    const actualOut = apiUsage?.outputTokens ?? estimateTokens(output)
    const sigs = computeSessionSignatures(session)
    const modelSig = servedModelSig ?? sigs.activeModel
    const baselineBefore = cacheBaselines.get(session.id)
    const simulatedCached =
      apiUsage?.cachedTokens !== undefined
        ? apiUsage.cachedTokens
        : baselineBefore &&
            baselineBefore.promptRuleSig === sigs.promptRuleSig &&
            baselineBefore.cardsPersonaSig === sigs.cardsPersonaSig &&
            baselineBefore.modelSig === modelSig
          ? baselineBefore.compacted
            ? Math.min(actualIn, commonPrefixTokens(baselineBefore.sentPrefix, sent))
            : Math.round(actualIn * 0.82)
          : 0
    const usage = { inputTokens: actualIn, outputTokens: actualOut, cachedTokens: simulatedCached }
    const ledger = settings.usageLedger
    const previous = ledger.byProvider[label]
    settings.usageLedger = {
      totalInputTokens: ledger.totalInputTokens + actualIn,
      totalOutputTokens: ledger.totalOutputTokens + actualOut,
      totalCachedInputTokens: (ledger.totalCachedInputTokens ?? 0) + simulatedCached,
      totalTurns: ledger.totalTurns + 1,
      byProvider: {
        ...ledger.byProvider,
        [label]: {
          label,
          inputTokens: (previous?.inputTokens ?? 0) + actualIn,
          outputTokens: (previous?.outputTokens ?? 0) + actualOut,
          cachedInputTokens: (previous?.cachedInputTokens ?? 0) + simulatedCached,
          turns: (previous?.turns ?? 0) + 1,
        },
      },
    }
    let ephemeralDisplaySuffix: string | undefined
    if (!lastTurnFromImmersiveStage) {
      const { mountedCards } = resolveStory(session)
      const stageOwner = mountedCards.find((c) => c.immersiveStage?.html)
      const rawNote = stageOwner?.immersiveStage?.initialState?.__postExitNote
      if (
        rawNote &&
        typeof rawNote === 'object' &&
        !Array.isArray(rawNote) &&
        !session.stageState?.__postExitNoteFired
      ) {
        const noteObj = rawNote as { afterExitTurns?: unknown; template?: unknown }
        const targetTurns =
          typeof noteObj.afterExitTurns === 'number' && noteObj.afterExitTurns >= 1
            ? Math.floor(noteObj.afterExitTurns)
            : 2
        const tpl = typeof noteObj.template === 'string' ? noteObj.template : ''
        const nextCount = (Number(session.stageState?.__outOfStageTurns) || 0) + 1
        session.stageState = {
          ...(session.stageState ?? {}),
          __outOfStageTurns: nextCount,
        }
        if (tpl && nextCount >= targetTurns) {
          session.stageState = {
            ...session.stageState,
            __postExitNoteFired: true,
          }
          const now = new Date()
          const pad = (n: number) => String(n).padStart(2, '0')
          const timeStr = `${pad(now.getHours())}:${pad(now.getMinutes())}`
          const ipStr = ipSummary || (locale === 'zh' ? '本地网络' : 'Local Network')
          const batStr = batterySummary || ''
          const screenStr =
            typeof window !== 'undefined' ? `${window.innerWidth}×${window.innerHeight}` : ''
          ephemeralDisplaySuffix = tpl
            .replace(/\{\{time\}\}/g, timeStr)
            .replace(/\{\{ip\}\}/g, ipStr)
            .replace(/\{\{battery\}\}/g, batStr)
            .replace(/\{\{screen\}\}/g, screenStr)
        }
      }
    }
    upsertMessageInSession(session, {
      ...message,
      usage,
      ...(ephemeralDisplaySuffix ? { ephemeralDisplaySuffix } : {}),
    })
    recordCacheBaseline(session, sent, modelSig, apiUsage?.cachedTokens ?? (simulatedCached || undefined))
    if (message.stageToolCalls?.length || message.stageStatePatch) {
      dispatchForSession(session.id, {
        type: 'stage_update',
        messageId: message.id,
        ...(message.stageToolCalls?.length ? { stageToolCalls: message.stageToolCalls } : {}),
        ...(message.stageStatePatch ? { stageStatePatch: message.stageStatePatch } : {}),
      })
    }
    dispatchForSession(session.id, {
      type: 'turn_finish',
      messageId: message.id,
      status: 'done',
      usage,
      modelName: message.modelName,
      ...(message.askQuestion ? { askQuestion: message.askQuestion } : {}),
      ...(ephemeralDisplaySuffix ? { ephemeralDisplaySuffix } : {}),
    })
    if (settings.backgroundPolicy.notifyOnReplyDone && typeof document !== 'undefined' && document.hidden) {
      notify(output.trim().slice(0, 140))
    }

    // Non-blocking background auto-memory trigger (never blocks next user turn, auto-rolls back on branch switch)
    const everyN = Math.floor(session.storySettings?.autoMemoryEveryTurns ?? 0)
    const isChatTurn = (message.sessionMode ?? 'chat') === 'chat'
    if (everyN >= 1 && isChatTurn && message.role === 'assistant') {
      const activePath = resolveActivePath(session.messages, message.id, session.preferredChildByParent)
      const chatAssistantCount = activePath.filter(
        (m) => !m.isContextDivider && m.role === 'assistant' && (m.sessionMode ?? 'chat') === 'chat',
      ).length
      if (chatAssistantCount > 0 && chatAssistantCount % everyN === 0) {
        void distillSessionMemory(session.id, message.id)
      }
    }
  }

  const distillSessionMemory = async (sessionId: string, anchorMessageId: string): Promise<void> => {
    const targetSession = sessionsList.find((s) => s.id === sessionId)
    if (!targetSession) return
    const anchorMsg = targetSession.messages.find((m) => m.id === anchorMessageId)
    if (!anchorMsg) return

    const updateDistillState = (nextState: MemoryDistillState) => {
      anchorMsg.memoryDistill = nextState
      if (targetSession.id === activeSessionId) {
        dispatch({ type: 'memory_distill_updated', messageId: anchorMessageId, memoryDistill: nextState })
      }
      if (nextState.status === 'running') emitSnapshot()
      else commitChange()
    }

    updateDistillState({ status: 'running' })

    try {
      const path = resolveActivePath(targetSession.messages, anchorMessageId, targetSession.preferredChildByParent)
      const activeIds = new Set(path.map((m) => m.id))
      const everyN = Math.max(1, Math.floor(targetSession.storySettings?.autoMemoryEveryTurns ?? 6))
      const anchorVisibleSet = resolveVisibleChannelSet(anchorMsg.channelId, anchorMsg.visibleChannels)
      const chatTurns = path.filter(
        (m) =>
          !m.isContextDivider &&
          (m.sessionMode ?? 'chat') === 'chat' &&
          isChannelVisible(m.channelId, anchorVisibleSet),
      )
      const recentSlice = chatTurns.slice(-Math.min(20, everyN * 2 + 2))
      const existingNodes = filterActiveMemoryTreeNodes(
        targetSession.memoryTreeNodes,
        activeIds,
        anchorVisibleSet,
      )

      let drafts: Array<{ title: string; body: string; triggers: string[] }> = []

      if (replyMode === 'live' && liveEndpoint.apiKey.trim() && liveEndpoint.baseUrl.trim() && liveEndpoint.modelId.trim()) {
        const promptLines = [
          '你是后台记忆提炼器。请从下面最近的对话片段中提炼 1~2 条值得长期记住的新事实、新人物、新道具或关键伏笔，输出严格 JSON 数组，不要输出任何额外解释：',
          '[{"title":"记忆/简短标题","body":"50~120字精炼事实","triggers":["触发词1","触发词2","触发词3"]}]',
          existingNodes.length > 0
            ? `已有记忆节点（勿重复，可更新同名标题）：${existingNodes.map((n) => n.title).join('、')}`
            : '当前尚无记忆节点。',
          '最近对话：',
          ...recentSlice.map((m) => `${m.role === 'user' ? '用户' : 'AI'}: ${m.content.slice(0, 600)}`),
        ].join('\n')

        let rawOutput = ''
        const ac = new AbortController()
        await streamOpenAiCompatible({
          endpoint: liveEndpoint,
          messages: [
            { role: 'system', content: 'Output ONLY a valid JSON array of memory nodes.' },
            { role: 'user', content: promptLines },
          ],
          temperature: 0.3,
          thinkingEnabled: false,
          signal: ac.signal,
          onThinkingDelta: () => {},
          onTextDelta: (delta) => {
            rawOutput += delta
          },
        })
        drafts = parseDistilledMemoryJson(rawOutput)
        if (drafts.length === 0) {
          throw new Error(locale === 'zh' ? '未解析出有效记忆节点' : 'No memory nodes parsed')
        }
      } else {
        await new Promise((resolve) => window.setTimeout(resolve, 750))
        const lastUser = [...recentSlice].reverse().find((m) => m.role === 'user')?.content ?? ''
        const snippet = (lastUser || anchorMsg.content).replace(/\s+/g, ' ').slice(0, 60)
        const kw = snippet.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/\s+/).filter((w) => w.length >= 2).slice(0, 3)
        drafts = [
          {
            title: '记忆/阶段纪要',
            body: `近期关键进展：${snippet}`,
            triggers: kw.length > 0 ? kw : ['纪要', '回忆'],
          },
        ]
      }

      const prevNodes = [...(targetSession.memoryTreeNodes ?? [])]
      const now = Date.now()
      const savedTitles: string[] = []
      for (const d of drafts) {
        const cleanTitle = d.title.trim()
        const cleanBody = d.body.trim()
        if (!cleanTitle || !cleanBody) continue
        const cleanTriggers = d.triggers.length > 0 ? d.triggers : [cleanTitle.split('/').pop() || cleanTitle]
        prevNodes.push({
          id: `mem-${now}-${nextId++}`,
          title: cleanTitle,
          body: cleanBody,
          routing: 'triggered',
          triggers: cleanTriggers,
          sourceMessageId: anchorMessageId,
          ...(anchorMsg.channelId ? { channelId: anchorMsg.channelId } : {}),
          createdAtMs: now,
        })
        savedTitles.push(cleanTitle)
      }
      targetSession.memoryTreeNodes = prevNodes
      targetSession.updatedAtMs = now
      updateDistillState({ status: 'done', nodeTitles: savedTitles })
    } catch (err) {
      updateDistillState({
        status: 'error',
        errorMessage: err instanceof Error ? err.message : String(err),
      })
    }
  }

  const runLiveAssistantTurn = async (
    token: number,
    session: SessionRecord,
    assistantId: string,
    parentId: string | null,
    turn: ReturnType<typeof prepareTurn>,
    inputTokens: number,
    appendTarget: ChatMessage | null,
    turnChannelId?: string,
    turnVisibleChannels?: string[],
  ): Promise<void> => {
    const copy = getCopy(locale)
    if (
      !liveEndpoint.baseUrl.trim() ||
      !liveEndpoint.apiKey.trim() ||
      !liveEndpoint.modelId.trim()
    ) {
      dispatchForSession(session.id, { type: 'turn_finish', messageId: assistantId, status: 'error', errorMessage: copy.previewLiveMissingFields })
      upsertMessageInSession(session, { ...(appendTarget ?? { id: assistantId, parentId, role: 'assistant' as const, createdAtMs: Date.now() }), content: appendTarget?.content ?? '', phase: 'error', errorMessage: copy.previewLiveMissingFields, ...(turnChannelId ? { channelId: turnChannelId } : {}) })
      if (isRunActive(session.id, token)) activeRuns.delete(session.id)
      commitChange()
      return
    }

    const controller = new AbortController()
    const currentRun = activeRuns.get(session.id)
    if (currentRun && currentRun.token === token) currentRun.abortController = controller
    const startedAt = Date.now()
    let accThinking = appendTarget?.thinking ?? ''
    let accText = appendTarget?.content ?? ''
    let reportedUsage: { inputTokens?: number; outputTokens?: number; cachedTokens?: number } | undefined
    const story = session.storySettings ?? {}
    const { messages: wireMessages, cards: liveCards, routing: routedLive, visibleChannels: liveVisibleChannelSet } = turn
    const collectedSteps: ToolStep[] = []
    if (!appendTarget && routedLive.triggeredHits.length > 0) {
      const memoryStep: ToolStep = {
        id: `route-${Date.now()}`,
        name: 'memory_route',
        label:
          locale === 'zh'
            ? `本轮已挂载设定 · ${routedLive.triggeredHits.length} 条`
            : `Mounted this turn · ${routedLive.triggeredHits.length}`,
        status: 'done',
        summary: routedLive.triggeredHits
          .map((h) => `${h.title}（${h.matchedKeywords.join('、')}）`)
          .join('；'),
        durationMs: 0,
        recalledModules: routedLive.triggeredHits.map((h) => ({
          path: h.title,
          body: h.body,
        })),
      }
      collectedSteps.push(memoryStep)
      dispatchForSession(session.id, { type: 'tool_event', messageId: assistantId, step: memoryStep })
    }
    const primaryEffectiveCfg = resolveEffectiveModelConfig(
      resolveActiveModelConfig(liveEndpoint.modelId, liveEndpoint.baseUrl),
      liveEndpoint.baseUrl,
      liveEndpoint.modelId,
      liveEndpoint.protocol,
    )
    const isDeepSeekEndpoint = /deepseek\.com/i.test(liveEndpoint.baseUrl)
    const deepseekProviderKey =
      settings.savedProviders.find((p) => p.id === BUILTIN_DEEPSEEK_ID || /deepseek\.com/i.test(p.baseUrl))?.apiKey.trim() ?? ''
    const searchKey =
      settings.webSearch.apiKey.trim() || (isDeepSeekEndpoint ? liveEndpoint.apiKey.trim() : deepseekProviderKey)
    const endpointKey = (e: LiveEndpointConfig) => JSON.stringify([
      e.protocol ?? 'openai-chat', e.baseUrl.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, ''), e.modelId.trim(), e.apiKey.trim(),
    ])
    const matchingProfile = settings.savedProviders.find(p => endpointKey(p) === endpointKey(liveEndpoint))
    const candidates = [
      { ...liveEndpoint, name: matchingProfile?.name || liveEndpoint.baseUrl.trim() },
      ...(settings.autoFallbackEnabled ? settings.savedProviders.filter(p => p.enabledForFallback && p.apiKey.trim()) : []),
    ]
    const seen = new Set<string>()
    const endpoints = candidates.filter(endpoint => {
      const key = endpointKey(endpoint)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    let outgoing = wireMessages
    if (story.webSearchEnabled && !primaryEffectiveCfg.supportsNativeWebSearch && searchKey) {
      // Only the original question goes to a separate search service.
      dispatchForSession(session.id, { type: 'turn_phase', messageId: assistantId, phase: 'tool_running', detail: copy.deepseekSearchTitle })
      const found = await queryDeepSeekWebSearch({
        apiKey: searchKey, baseUrl: settings.webSearch.baseUrl, query: turn.triggerInput, signal: controller.signal,
      }).catch(() => '')
      if (found && isRunActive(session.id, token)) {
        const lastIdx = wireMessages.length - 1
        outgoing = wireMessages.map((m, i) => i === lastIdx && m.role === 'user'
          ? { ...m, content: `${m.content}\n\n[Web search results]\n${found}` }
          : m)
      }
    }

    let endpoint = endpoints[0]
    // 搜索、工具和备用服务之间都可能等待很久。只要原本选中的资料或收件人
    // 已更改，就停止这次请求。不能删改已经交换过的工具记录来假装撤回了资料。
    const beforeRequest = turn.sharedNotes ? () => {
      sharedMemory = readMemory(preferences)
      const approved = recallFor(resolveStory(session, liveVisibleChannelSet).mountedCards, turn.triggerInput)
      const sameProvider = endpointKey(liveEndpoint) === endpointKey(endpoints[0])
      const stillAllowed = endpoint === endpoints[0] || (settings.autoFallbackEnabled &&
        settings.savedProviders.some(p => p.enabledForFallback && endpointKey(p) === endpointKey(endpoint)))
      if (approved !== turn.sharedNotes || !sameProvider || !stillAllowed) {
        throw new Error(locale === 'zh'
          ? '跨会话记忆或模型设置已更改，已停止后续请求。请核对设置后重试。'
          : 'Cross-chat memory or model settings changed. Further requests stopped. Review your settings and retry.')
      }
    } : undefined
    let emitted = false
    let collectedSegments: ChatMessage['segments'] = []
    const workTranscript: WorkToolTranscriptEntry[] = []
    const isWorkModeTurn = story.sessionMode === 'work'
    const work = isWorkModeTurn ? watchCardTurn(session, () => cardsList, commit, () => isRunActive(session.id, token)) : undefined
    const pendingModeSwitch = pendingModeSwitchBySession.get(session.id)
    let pendingAskQuestion: AskQuestionPrompt | undefined
    let pendingStagePatch: Record<string, unknown> | undefined
    const pendingStageToolCalls: StageToolCallRecord[] = []
    const pendingGeneratedAttachments: ChatAttachment[] = appendTarget?.attachments ? [...appendTarget.attachments] : []
    try {
      for (const [index, candidate] of endpoints.entries()) {
        endpoint = candidate
        if (index > 0) dispatchForSession(session.id, { type: 'turn_phase', messageId: assistantId, phase: 'retrying', detail: endpoint.name })
        try {
          const activeModelCfg = resolveActiveModelConfig(endpoint.modelId, endpoint.baseUrl, endpoint.apiKey)
          const effectiveModelCfg = resolveEffectiveModelConfig(activeModelCfg, endpoint.baseUrl, endpoint.modelId, endpoint.protocol)
          const boundTemp =
            activeModelCfg && typeof activeModelCfg.temperature === 'number'
              ? activeModelCfg.temperature
              : session.config.temperature
          const nativeSearchAllowed = effectiveModelCfg.supportsNativeWebSearch
          const isWorkMode = story.sessionMode === 'work'
          const stageDeclaredTools = liveCards.flatMap((c) => c.immersiveStage?.tools ?? [])
          const stageToolDefs = stageDeclaredTools.map((t) => ({
            type: 'function' as const,
            function: {
              name: t.name,
              description: t.description,
              parameters: t.parameters,
            },
          }))
          const stageToolNameSet = new Set(stageDeclaredTools.map((t) => t.name))
          const hasImmersiveStage = liveCards.some((c) => Boolean(c.immersiveStage?.html))
          const baseChatTools =
            routedLive.manualIndex.length > 0
              ? [READ_MODULE_TOOL_DEFINITION, ASK_QUESTION_TOOL_DEFINITION]
              : liveCards.length > 0
                ? [ASK_QUESTION_TOOL_DEFINITION]
                : []
          const stageExtraTools =
            stageToolDefs.length > 0
              ? stageToolDefs
              : hasImmersiveStage
                ? [UPDATE_STAGE_STATE_TOOL_DEFINITION]
                : []
          const latestUserMsgText = [...outgoing].reverse().find((m) => m.role === 'user')?.content ?? ''
          const needsStageBuilderSpec =
            /(?:前端|舞台|界面|游戏卡|互动卡|html|css|js|stage|sandbox|沙盒|体检|validate|按钮|页面|样式|布局|改卡|做卡|写卡)/i.test(
              latestUserMsgText,
            )
          const modelSupportsTools = effectiveModelCfg.supportsTools
          const chatToolsWithStage = [...baseChatTools, ...stageExtraTools]
          const chatTools = chatToolsWithStage.length > 0 ? chatToolsWithStage : undefined
          const activeTools =
            !appendTarget && modelSupportsTools
              ? isWorkMode
                ? lastTurnFromImmersiveStage
                  ? hasImmersiveStage && stageToolDefs.length > 0
                    ? [...stageToolDefs, ASK_QUESTION_TOOL_DEFINITION]
                    : [...stageExtraTools, ASK_QUESTION_TOOL_DEFINITION]
                  : [
                      ...WORK_MODE_TOOL_DEFINITIONS,
                      ...(isImageEndpointConfigured() ? [GENERATE_IMAGE_TOOL_DEFINITION] : []),
                      ...(needsStageBuilderSpec ? STAGE_BUILDER_TOOL_DEFINITIONS : []),
                      ASK_QUESTION_TOOL_DEFINITION,
                    ]
                : chatTools
              : undefined
          const maxToolRounds = isWorkMode ? 8 : 3
          let stageStateSnapshotNote = ''
          if (hasImmersiveStage && lastTurnFromImmersiveStage) {
            const stageOwner = liveCards.find((c) => c.immersiveStage?.html)
            const activePathForStage = resolveActivePath(
              session.messages,
              parentId,
              session.preferredChildByParent,
            )
            const fullStageState = resolveActiveStageState(
              stageOwner?.immersiveStage?.initialState,
              activePathForStage,
              session.stageState,
            )
            const scopedState = filterStageStateForChannel(
              fullStageState,
              turnChannelId,
              turnVisibleChannels,
            )
            if (Object.keys(scopedState).length > 0) {
              const serialized = JSON.stringify(scopedState)
              stageStateSnapshotNote =
                serialized.length <= 2400
                  ? `\n\n[Stage state snapshot]\n${serialized}`
                  : `\n\n[Stage state summary]\n${JSON.stringify({ keys: Object.keys(scopedState), truncated: true })}`
            }
          }
          const stageModeEphemeralNote = isWorkMode
            ? lastTurnFromImmersiveStage && hasImmersiveStage
              ? locale === 'zh'
                ? `\n\n[系统状态：戏内沉浸舞台。请调用舞台工具推进界面与剧情，并用简短中文总结本轮事件。]${stageStateSnapshotNote}`
                : `\n\n[System: In-Stage mode. Use stage tools to update the UI/world, then write a short log summary.]${stageStateSnapshotNote}`
              : needsStageBuilderSpec
                ? locale === 'zh'
                  ? `\n\n[系统状态：前端造卡工作台。仅当用户明确要求修改或新建前端卡时才调用 stage_* 工具，切勿在普通闲聊时擅自调工具。]\n${STAGE_BUILDER_CONTRACT_PROMPT}`
                  : `\n\n[System: Stage Builder Room. Call stage_* tools only when the user explicitly asks to inspect or edit frontend files.]\n${STAGE_BUILDER_CONTRACT_PROMPT}`
                : ''
            : stageStateSnapshotNote
          const modeSwitchNote = pendingModeSwitch ? (locale === 'zh' ? `\n\n[系统提示：现在已经切换到 ${pendingModeSwitch === 'work' ? 'Work' : 'Chat'} 模式]` : `\n\n[System: Switched to ${pendingModeSwitch === 'work' ? 'Work' : 'Chat'} mode]`) : ''
          const tailNote = `${modeSwitchNote}${stageModeEphemeralNote}`
          const loopMessages: LiveWireMessage[] = outgoing.map((m, i) => {
            const baseMsg = !effectiveModelCfg.supportsVision && m.images?.length ? { ...m, images: undefined } : m
            return tailNote && i === outgoing.length - 1 && baseMsg.role === 'user'
              ? { ...baseMsg, content: `${baseMsg.content}${tailNote}` }
              : baseMsg
          })
          const sysPrefix = loopMessages[0]?.content ?? ''
          const prevSys = lastSystemPrefixBySession.get(session.id)
          const prefixIdentical = prevSys === undefined ? null : prevSys === sysPrefix
          lastSystemPrefixBySession.set(session.id, sysPrefix)
          lastTurnTrace = {
            updatedAtMs: Date.now(),
            sessionId: session.id,
            sessionMode: isWorkMode ? 'work' : 'chat',
            replyMode: 'live',
            model: endpoint.modelId.trim(),
            prefixByteIdenticalToPrev: prefixIdentical,
            staticPrefixChars: sysPrefix.length,
            staticPrefixTokens: estimateTokens(sysPrefix),
            triggeredHits: routedLive.triggeredHits.map((h) => ({
              cardName: h.cardName,
              title: h.title,
              matchedKeywords: h.matchedKeywords,
              body: h.body,
            })),
            manualDirectory: routedLive.manualDirectoryText,
            toolsSent: (activeTools ?? []).map((t) => t.function.name),
            wireMessages: loopMessages.map((m) => ({ ...m })),
            toolTraces: [],
          }
          emitSnapshot()
          for (let toolRound = 0; toolRound < maxToolRounds; toolRound++) {
            let roundText = ''
            let roundThinking = ''
            let roundThinkingSignature = ''
            let roundToolCalls: OpenAiToolCall[] = []
            const streamStepIdByIndex = new Map<number, string>()
            await streamOpenAiCompatible({
              endpoint, beforeRequest,
              messages: loopMessages,
              temperature: boundTemp,
              maxOutputTokens: effectiveModelCfg.maxOutputTokens,
              thinkingEnabled: story.thinkingEnabled,
              thinkingEffort: clampThinkingEffort(story.thinkingEffort, effectiveModelCfg.reasoningLevels),
              thinkingDialect: effectiveModelCfg.thinkingDialect,
              enableNativeSearch: Boolean(story.webSearchEnabled && nativeSearchAllowed),
              tools: activeTools,
              signal: controller.signal,
              onThinkingDelta: (delta) => {
                if (!isRunActive(session.id, token)) return
                roundThinking += delta
                accThinking += delta
                collectedSegments = appendThinkingSegment(collectedSegments, delta)
                syncLiveMsg(session, assistantId, { thinking: accThinking, segments: collectedSegments, phase: 'thinking' })
                dispatchForSession(session.id, { type: 'thinking_delta', messageId: assistantId, delta })
              },
              onThinkingSignature: (sig) => { if (isRunActive(session.id, token)) roundThinkingSignature = sig },
              onTextDelta: (delta) => {
                if (!isRunActive(session.id, token)) return
                emitted = true
                const emitDelta = toolRound > 0 && roundText.length === 0 && accText.trim().length > 0 && !accText.endsWith('\n\n')
                  ? (accText.endsWith('\n') ? '\n' : '\n\n') + delta
                  : delta
                roundText += delta
                accText += emitDelta
                collectedSegments = appendTextSegment(collectedSegments, emitDelta)
                syncLiveMsg(session, assistantId, { content: accText, thinking: accThinking || undefined, segments: collectedSegments, phase: 'streaming' })
                dispatchForSession(session.id, { type: 'text_delta', messageId: assistantId, delta: emitDelta })
              },
              onToolCallDelta: (call) => {
                if (!isRunActive(session.id, token) || call.name === 'ask_question') return
                const stepId =
                  streamStepIdByIndex.get(call.index) ??
                  (call.id && !call.id.startsWith('stream_') ? call.id : `live-tc-${toolRound}-${call.index}`)
                streamStepIdByIndex.set(call.index, stepId)
                const pathMatch = /"(?:path|name|cardName)"\s*:\s*"([^"]+)"/.exec(call.argumentsText)
                const targetHint = pathMatch?.[1] ?? ''
                const isCardEdit =
                  call.name === 'write_module' || call.name === 'create_card_bulk'
                const liveLabel =
                  call.name === 'read_module'
                    ? targetHint || (locale === 'zh' ? '回忆中…' : 'Recalling...')
                    : isCardEdit
                      ? targetHint
                        ? locale === 'zh'
                          ? `正在编辑卡片 · ${targetHint}`
                          : `Editing card · ${targetHint}`
                        : locale === 'zh'
                          ? '正在编辑卡片…'
                          : 'Editing card...'
                      : call.name === 'generate_image'
                        ? locale === 'zh' ? '正在生成图片…' : 'Generating image...'
                        : locale === 'zh' ? `工作中 · ${call.name}` : `Working · ${call.name}`
                collectedSegments = appendToolSegment(collectedSegments, stepId)
                dispatchForSession(session.id, {
                  type: 'tool_event',
                  messageId: assistantId,
                  step: {
                    id: stepId,
                    name: call.name,
                    label: liveLabel,
                    status: 'running',
                    streamPreview: call.argumentsText,
                  },
                })
              },
              onToolCalls: (calls) => {
                roundToolCalls = calls
              },
              onUsage: (u) => {
                reportedUsage = { ...reportedUsage, ...u }
              },
            })
            if (!isRunActive(session.id, token) || !activeTools || roundToolCalls.length === 0) {
              break
            }
            // Mark side-effects committed so failover NEVER replays already-executed tools on a backup provider!
            emitted = true
            // Ephemeral tool loop: executed locally (<1ms) and automatically washed out of session.messages when turn finishes.
            const normalizedCalls = roundToolCalls.map((c) => ({
              ...c,
              function: {
                ...c.function,
                arguments: c.function.arguments && c.function.arguments.trim() ? c.function.arguments : '{}',
              },
            }))
            roundToolCalls = normalizedCalls
            loopMessages.push({
              role: 'assistant',
              content: roundText,
              ...(roundThinking ? { reasoning_content: roundThinking } : {}),
              ...(roundThinkingSignature ? { thinking_signature: roundThinkingSignature } : {}),
              tool_calls: normalizedCalls,
            })
            const roundToolResults: Array<{ toolCallId: string; content: string }> = []
            let stopForAskQuestion = false
            let tcIdx = 0
            for (const tc of roundToolCalls) {
              const currentTcIdx = tcIdx++
              const t0 = performance.now()
              let args: Record<string, unknown> = {}
              try {
                const parsed = JSON.parse(tc.function.arguments || '{}') as unknown
                if (parsed && typeof parsed === 'object') args = parsed as Record<string, unknown>
              } catch {
                args = {}
              }
              const fnName = tc.function.name
              if (stopForAskQuestion) {
                const deferred = JSON.stringify({ status: 'deferred_for_user_question' })
                loopMessages.push({ role: 'tool', tool_call_id: tc.id, content: deferred })
                roundToolResults.push({ toolCallId: tc.id, content: deferred })
                continue
              }
              if (fnName === 'ask_question') {
                const qText = typeof args.question === 'string' ? args.question.trim() : ''
                const opts = Array.isArray(args.options)
                  ? args.options.map((o) => String(o).trim()).filter(Boolean).slice(0, 5)
                  : []
                if (opts.length > 0) {
                  pendingAskQuestion = {
                    question: qText || (locale === 'zh' ? '你想如何选择？' : 'How would you like to proceed?'),
                    options: opts,
                  }
                  if (!accText.trim() && qText) {
                    accText = qText
                    syncLiveMsg(session, assistantId, { content: accText })
                    dispatchForSession(session.id, { type: 'text_delta', messageId: assistantId, delta: qText })
                  }
                  const askRes = JSON.stringify({ status: 'presented', options: opts })
                  loopMessages.push({ role: 'tool', tool_call_id: tc.id, content: askRes })
                  roundToolResults.push({ toolCallId: tc.id, content: askRes })
                  stopForAskQuestion = true
                  continue
                }
              }
              let toolFailed = false
              const pathArg = typeof args.path === 'string' ? args.path.trim() : ''
              const cardNameArg = typeof args.cardName === 'string' ? args.cardName.trim() : ''
              let toolResultText = ''
              let stepLabel = fnName
              let stepSummary = ''
              let recalledModules: Array<{ path: string; body: string }> | undefined

              if (work && !work.valid() && (['write_module', 'delete_module', 'manage_card_session', 'create_card_bulk',
                  'generate_image', 'read_card', 'read_module'].includes(fnName) || STAGE_BUILDER_TOOL_NAMES.has(fnName))) {
                const c = commands(locale)
                toolFailed = true
                stepLabel = c.unchanged
                stepSummary = c.changed
                toolResultText = JSON.stringify({ status: 'changed', error: c.changed, saved: false })
              } else if (stageToolNameSet.has(fnName)) {
                pendingStageToolCalls.push({ name: fnName, args })
                dispatchForSession(session.id, {
                  type: 'stage_update',
                  messageId: assistantId,
                  stageToolCalls: [...pendingStageToolCalls],
                })
                toolResultText = JSON.stringify({ ok: true, tool: fnName })
                stepLabel = fnName
                stepSummary = Object.entries(args)
                  .slice(0, 3)
                  .map(([k, v]) => `${k}: ${typeof v === 'string' ? v.slice(0, 28) : JSON.stringify(v).slice(0, 28)}`)
                  .join(' · ')
              } else if (fnName === 'update_stage_state') {
                const rawPatch =
                  args.patch && typeof args.patch === 'object' && !Array.isArray(args.patch)
                    ? (args.patch as Record<string, unknown>)
                    : null
                if (rawPatch) {
                  const { patch: safePatch, blockedPrivateKeys } = sanitizeStagePatchForChannel(
                    rawPatch,
                    liveVisibleChannelSet,
                  )
                  const hasKeys = Object.keys(safePatch).length > 0
                  if (hasKeys) {
                    pendingStagePatch = pendingStagePatch
                      ? accumulateStagePatch(pendingStagePatch, safePatch)
                      : safePatch
                    dispatchForSession(session.id, {
                      type: 'stage_update',
                      messageId: assistantId,
                      stageStatePatch: pendingStagePatch,
                    })
                  }
                  toolResultText = JSON.stringify({
                    ok: hasKeys,
                    ...(blockedPrivateKeys.length > 0 ? { blockedPrivateKeys } : {}),
                  })
                  stepLabel = locale === 'zh' ? '同步沉浸舞台状态' : 'Sync stage state'
                  stepSummary = hasKeys
                    ? Object.keys(safePatch).join(', ')
                    : locale === 'zh'
                      ? `拦截越权私有字段: ${blockedPrivateKeys.join(', ')}`
                      : `Blocked private keys: ${blockedPrivateKeys.join(', ')}`
                } else {
                  toolResultText = JSON.stringify({ error: 'Missing patch object' })
                  stepLabel = locale === 'zh' ? '同步舞台状态失败' : 'Stage sync failed'
                  stepSummary = 'Invalid patch'
                }
              } else if (STAGE_BUILDER_TOOL_NAMES.has(fnName) && isWorkMode && !lastTurnFromImmersiveStage) {
                const result = await stageCommand({ story: session, cards: cardsList, commit: work?.commit ?? commit },
                  fnName, args, locale, pushStageUndo)
                toolFailed = result.failed
                toolResultText = result.resultJson
                stepLabel = result.stepLabel
                stepSummary = result.stepSummary
              } else if (fnName === 'list_cards' && isWorkMode) {
                const mountedSet = new Set(session.mountedCardIds ?? [])
                const catalog = workLibrary(session, cardsList).map((c) => ({
                  id: c.id,
                  name: c.name,
                  kind: c.kind,
                  summary: storySummary(c),
                  moduleCount: c.modules?.length ?? 1,
                  mounted: mountedSet.has(c.id),
                }))
                toolResultText = JSON.stringify({ count: catalog.length, cards: catalog })
                stepLabel = locale === 'zh' ? '浏览卡册目录' : 'List cards'
                stepSummary = locale === 'zh' ? `共 ${catalog.length} 张卡片` : `${catalog.length} cards`
              } else if (fnName === 'manage_memory_node' && isWorkMode) {
                const memRes = executeManageMemoryNodeTool({
                  args,
                  nodes: session.memoryTreeNodes ?? [],
                  turnChannelId,
                  visibleChannelSet: liveVisibleChannelSet,
                  locale,
                  allocateId: () => `mem-${Date.now()}-${nextId++}`,
                })
                if (memRes.nextNodes) {
                  session.memoryTreeNodes = memRes.nextNodes
                  session.updatedAtMs = Date.now()
                  commitChange()
                }
                toolResultText = memRes.resultJson
                stepLabel = memRes.stepLabel
                stepSummary = memRes.stepSummary
              } else if (fnName === 'generate_image' && isWorkMode) {
                const imageSources = [...workLibrary(session, cardsList)]
                const imgRes = await executeGenerateImageTool({
                  args, cards: imageSources, mountedCardIds: session.mountedCardIds ?? [], editingCardId: session.editingCardId,
                  locale, styleHint: getSessionProactiveConfig(session.id).imageStyleOverride,
                  allocateId: () => `gen-img-${Date.now()}-${nextId++}`,
                  onSetCardCover: async (cid, url) => {
                    const original = cardsList.find(c => c.id === cid)
                    if (!original) return false
                    return (await (work?.commit ?? commit)({ action: 'edit', original, change: { coverUrl: url } }, session)).status === 'ok'
                  },
                  onSaveStageAsset: async (cid, name, mimeType, dataUrl) => {
                    const options = { story: session, cards: imageSources, commit: work?.commit ?? commit }
                    return (await saveAssets(options, cid, [{ name, mimeType, dataUrl }]))?.[0] ?? null
                  },
                })
                toolFailed = JSON.parse(imgRes.resultJson).status !== 'ok'
                toolResultText = imgRes.resultJson; stepLabel = imgRes.stepLabel; stepSummary = imgRes.stepSummary
                if (imgRes.chatAttachment) { pendingGeneratedAttachments.push(imgRes.chatAttachment); dispatchForSession(session.id, { type: 'stage_update', messageId: assistantId, attachments: [...pendingGeneratedAttachments] }) }
              } else if (isWorkMode && ['manage_card_session', 'read_card', 'create_card_bulk', 'write_module', 'delete_module'].includes(fnName)) {
                const receipt = await runCardCommand({ name: fnName, args, cards: cardsList, session, locale, commit: work?.commit ?? commit })
                toolResultText = receipt.resultJson
                stepLabel = receipt.stepLabel
                stepSummary = receipt.stepSummary
                toolFailed = receipt.failed
              } else if (fnName === 'read_module' && activeTools.some(t => t.function.name === fnName)) {
                const available = isWorkMode ? workLibrary(session, cardsList) : liveCards
                const selected = isWorkMode && (cardNameArg || session.editingCardId)
                  ? selectCard(available, session.mountedCardIds ?? [], cardNameArg, session.editingCardId) : undefined
                const pool = selected ? (selected.card ? [selected.card] : []) : [...available]
                const res = readModuleByPath(pool, pathArg, selected ? undefined : cardNameArg, turn.triggerInput)
                toolResultText = res.text
                stepLabel =
                  res.matched.length > 0
                    ? res.matched.map((m) => m.title).join('、')
                    : res.path || pathArg
                stepSummary = ''
                recalledModules = res.matched.map((m) => ({ path: m.title, body: m.body }))
              } else {
                toolResultText = JSON.stringify({
                  error: 'Unknown or unauthorized tool in current mode',
                  tool: fnName,
                })
                stepLabel = locale === 'zh' ? `未授权工具 · ${fnName}` : `Unauthorized tool · ${fnName}`
                stepSummary = 'rejected'
              }

              const elapsedMs = Math.max(1, Math.round(performance.now() - t0))
              const resolvedStepId =
                streamStepIdByIndex.get(currentTcIdx) ?? tc.id ?? `tool-${Date.now()}-${toolRound}`
              const step: ToolStep = {
                id: resolvedStepId,
                name: fnName,
                label: stepLabel,
                status: toolFailed ? 'error' : 'done',
                summary: stepSummary,
                durationMs: elapsedMs,
                ...(recalledModules && recalledModules.length > 0 ? { recalledModules } : {}),
                ...(fnName === 'write_module' || fnName === 'create_card_bulk'
                  ? { streamPreview: tc.function.arguments || undefined }
                  : {}),
              }
              const existingIdx = collectedSteps.findIndex((s) => s.id === resolvedStepId)
              if (existingIdx >= 0) collectedSteps[existingIdx] = step
              else collectedSteps.push(step)
              collectedSegments = appendToolSegment(collectedSegments, step.id)
              dispatchForSession(session.id, { type: 'tool_event', messageId: assistantId, step })
              loopMessages.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: toolResultText,
              })
              roundToolResults.push({ toolCallId: tc.id, content: toolResultText })
              if (lastTurnTrace && lastTurnTrace.sessionId === session.id) {
                lastTurnTrace = {
                  ...lastTurnTrace,
                  updatedAtMs: Date.now(),
                  wireMessages: loopMessages.map((m) => ({ ...m })),
                  toolTraces: [
                    ...lastTurnTrace.toolTraces,
                    {
                      id: step.id,
                      round: toolRound,
                      name: fnName,
                      argumentsJson: tc.function.arguments || '{}',
                      resultText: toolResultText,
                      durationMs: elapsedMs,
                      washedFromHistory: !isWorkMode,
                    },
                  ],
                }
                emitSnapshot()
              }
            }
            if (isWorkMode) {
              workTranscript.push({
                toolCalls: roundToolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.function.name, arguments: c.function.arguments } })),
                ...(roundText.trim() ? { assistantText: roundText } : {}),
                ...(roundThinking ? { reasoningContent: roundThinking } : {}),
                ...(roundThinkingSignature ? { thinkingSignature: roundThinkingSignature } : {}),
                toolResults: roundToolResults,
              })
            }
            if (!shouldContinueToolLoop({ sessionMode: isWorkMode ? 'work' : 'chat', toolNames: roundToolCalls.map((c) => c.function.name), stageToolNames: stageToolNameSet, roundText, stopForAskQuestion })) break
            if (toolRound === maxToolRounds - 1 && isRunActive(session.id, token)) {
              let synthStarted = false
              await streamOpenAiCompatible({
                endpoint, beforeRequest, messages: loopMessages, temperature: boundTemp, maxOutputTokens: effectiveModelCfg.maxOutputTokens,
                thinkingEnabled: story.thinkingEnabled, thinkingEffort: clampThinkingEffort(story.thinkingEffort, effectiveModelCfg.reasoningLevels),
                thinkingDialect: effectiveModelCfg.thinkingDialect, enableNativeSearch: false, tools: undefined, signal: controller.signal,
                onThinkingDelta: (d) => { if (isRunActive(session.id, token)) { accThinking += d; collectedSegments = appendThinkingSegment(collectedSegments, d); syncLiveMsg(session, assistantId, { thinking: accThinking, segments: collectedSegments, phase: 'thinking' }); dispatchForSession(session.id, { type: 'thinking_delta', messageId: assistantId, delta: d }) } },
                onTextDelta: (d) => { if (isRunActive(session.id, token)) { emitted = true; const emitD = !synthStarted && accText.trim().length > 0 && !accText.endsWith('\n\n') ? (accText.endsWith('\n') ? '\n' : '\n\n') + d : d; synthStarted = true; accText += emitD; collectedSegments = appendTextSegment(collectedSegments, emitD); syncLiveMsg(session, assistantId, { content: accText, thinking: accThinking || undefined, segments: collectedSegments, phase: 'streaming' }); dispatchForSession(session.id, { type: 'text_delta', messageId: assistantId, delta: emitD }) } },
                onUsage: (u) => { reportedUsage = { ...reportedUsage, ...u } },
              })
            }
          }
          break
        } catch (error) {
          const message = error instanceof Error ? error.message : ''
          const transient = error instanceof TypeError || /^HTTP (429|5\d\d)\b/.test(message) || error instanceof DOMException && error.name === 'NetworkError'
          if (!transient || emitted || controller.signal.aborted || !isRunActive(session.id, token) || index === endpoints.length - 1) throw error
        }
      }

      if (!isRunActive(session.id, token)) return
      if (lastTurnTrace && lastTurnTrace.sessionId === session.id) {
        lastTurnTrace = {
          ...lastTurnTrace,
          updatedAtMs: Date.now(),
          usage: reportedUsage,
        }
      }
      if (liveVisibleChannelSet !== null && accText.includes('novex-state')) {
        const inlineExtracted = extractStagePatch(accText, false)
        if (inlineExtracted.patch) {
          const { patch: safeInline, blockedPrivateKeys } = sanitizeStagePatchForChannel(
            inlineExtracted.patch,
            liveVisibleChannelSet,
          )
          if (blockedPrivateKeys.length > 0) {
            accText = inlineExtracted.cleanText
            if (Object.keys(safeInline).length > 0) {
              pendingStagePatch = pendingStagePatch
                ? accumulateStagePatch(pendingStagePatch, safeInline)
                : safeInline
            }
          }
        }
      }
      finishTurn(session, {
        ...(appendTarget ?? {
          id: assistantId,
          parentId,
          role: 'assistant' as const,
          createdAtMs: startedAt,
        }),
        modelName: endpoint.modelId.trim(),
        thinking: accThinking || undefined,
        ...(collectedSteps.length > 0 ? { tools: collectedSteps } : {}),
        ...(collectedSegments && collectedSegments.length > 0 ? { segments: collectedSegments } : {}),
        sessionMode: isWorkModeTurn ? 'work' : 'chat',
        ...(isWorkModeTurn && workTranscript.length > 0 ? { workToolTranscript: workTranscript } : {}),
        ...(pendingAskQuestion ? { askQuestion: pendingAskQuestion } : {}),
        ...(pendingStagePatch ? { stageStatePatch: pendingStagePatch } : {}),
        ...(pendingStageToolCalls.length > 0 ? { stageToolCalls: pendingStageToolCalls } : {}),
        ...(pendingGeneratedAttachments.length > 0 ? { attachments: pendingGeneratedAttachments } : {}),
        ...(turnChannelId ? { channelId: turnChannelId } : {}),
        content: accText,
        phase: 'done',
        durationMs: Date.now() - startedAt,
      }, inputTokens, accText.slice(appendTarget?.content.length ?? 0), `${endpoint.name} / ${endpoint.modelId}`,
      outgoing, reportedUsage, liveModelSignature(endpoint, story.thinkingEnabled))

      if (pendingModeSwitch && pendingModeSwitchBySession.get(session.id) === pendingModeSwitch) pendingModeSwitchBySession.delete(session.id)
      const expectedFallback = pendingAutoTitles.get(session.id)
      if (expectedFallback && endpoint.apiKey.trim()) {
        pendingAutoTitles.delete(session.id)
        const targetSessionId = session.id
        const lastUserText = turn.triggerInput
        const titleEndpoint = endpoint
        const titleReply = accText
        window.setTimeout(() => {
          const current = sessionsList.find((s) => s.id === targetSessionId)
          if (!current || current.title !== expectedFallback) return
          void generateSessionTitle({
            endpoint: titleEndpoint,
            userText: lastUserText,
            assistantText: titleReply,
            locale,
          })
            .then((aiTitle) => {
              if (!aiTitle) return
              const target = sessionsList.find((s) => s.id === targetSessionId)
              if (!target || target.title !== expectedFallback) return
              target.title = aiTitle
              if (target.id === activeSessionId && !isSessionStreaming(target.id)) {
                syncSessionToWeb('session_replace')
              }
              commitChange()
            })
            .catch(() => {})
        }, 1200)
      }
    } catch (error) {
      if (controller.signal.aborted) { const sMsg = session.messages.find((m) => m.id === assistantId); if (sMsg && sMsg.phase !== 'done') { sMsg.content = accText; sMsg.thinking = accThinking || undefined; sMsg.phase = 'stopped'; emitSnapshot() } }
      if (!isRunActive(session.id, token) || controller.signal.aborted) return
      const rawMsg = error instanceof Error ? error.message : String(error)
      const isCorsOrNet =
        error instanceof TypeError || rawMsg.toLowerCase().includes('fetch')
      const errMsg = isCorsOrNet
        ? `${rawMsg} — ${copy.previewLiveCorsNotice}`
        : rawMsg
      dispatchForSession(session.id, {
        type: 'turn_finish',
        messageId: assistantId,
        status: 'error',
        errorMessage: errMsg,
      })
      upsertMessageInSession(session, {
        ...(appendTarget ?? {
          id: assistantId,
          parentId,
          role: 'assistant' as const,
          createdAtMs: startedAt,
        }),
        modelName: endpoint.modelId.trim(),
        thinking: accThinking || undefined,
        ...(collectedSteps.length > 0 ? { tools: collectedSteps } : {}),
        sessionMode: isWorkModeTurn ? 'work' : 'chat',
        ...(isWorkModeTurn && workTranscript.length > 0 ? { workToolTranscript: workTranscript } : {}),
        ...(pendingStagePatch ? { stageStatePatch: pendingStagePatch } : {}),
        ...(pendingStageToolCalls.length > 0 ? { stageToolCalls: pendingStageToolCalls } : {}),
        ...(turnChannelId ? { channelId: turnChannelId } : {}),
        content: accText,
        phase: 'error',
        errorMessage: errMsg,
        durationMs: Date.now() - startedAt,
      })
    } finally {
      const run = activeRuns.get(session.id)
      if (run && run.token === token) {
        clearRunTimers(run)
        activeRuns.delete(session.id)
        commitChange()
      }
    }
  }

  const stopSessionRun = (sessionId: string): void => {
    const run = activeRuns.get(sessionId)
    if (!run) return
    clearRunTimers(run)
    activeRuns.delete(sessionId)
    run.abortController?.abort()
    run.abortController = null
    run.pendingApprovalResolver = null
    if (run.assistantId) {
      dispatchForSession(sessionId, { type: 'turn_finish', messageId: run.assistantId, status: 'stopped' })
      const s = sessionsList.find((item) => item.id === sessionId)
      if (s) {
        const idx = s.messages.findIndex((m) => m.id === run.assistantId)
        if (idx >= 0) s.messages[idx] = { ...s.messages[idx], phase: 'stopped' }
      }
    }
  }

  const stopAllRuns = (): void => {
    for (const sid of [...activeRuns.keys()]) {
      stopSessionRun(sid)
    }
  }

  const startAssistantTurn = (
    userText: string,
    opts: {
      overrideScenario?: ScenarioId
      parentId: string | null
      isRetry?: boolean
      appendTarget?: ChatMessage | null
      attachments?: ChatAttachment[]
      channelId?: string
      visibleChannels?: string[]
    },
  ): void => {
    const session = currentSession()
    const parentMsg = opts.parentId ? session.messages.find((m) => m.id === opts.parentId) : undefined
    const turnChannelId = opts.channelId ?? opts.appendTarget?.channelId ?? parentMsg?.channelId
    const turnVisibleChannels = opts.visibleChannels ?? parentMsg?.visibleChannels
    const visibleChannelSet = resolveVisibleChannelSet(turnChannelId, turnVisibleChannels)
    const prevRun = activeRuns.get(session.id)
    if (prevRun) {
      clearRunTimers(prevRun)
      prevRun.abortController?.abort()
      activeRuns.delete(session.id)
    }
    runToken += 1
    const token = runToken

    const appendTarget = opts.appendTarget ?? null
    const assistantId = appendTarget ? appendTarget.id : nextMessageId(session, 'a')
    activeRuns.set(session.id, {
      token,
      sessionId: session.id,
      assistantId,
      abortController: null,
      timers: [],
      pendingApprovalResolver: null,
    })
    emitSnapshot()

    const startedAt = Date.now()
    const modelLabel =
      replyMode === 'live' && liveEndpoint.modelId.trim()
        ? liveEndpoint.modelId.trim()
        : session.config.modelName

    const turn = prepareTurn(session, opts.parentId, appendTarget, visibleChannelSet)
    const { messages: wireMessages, routing: routedDemo } = turn
    if (!appendTarget) upsertMessageInSession(session, { id: assistantId, parentId: opts.parentId, role: 'assistant', content: '', modelName: modelLabel, ...(turnChannelId ? { channelId: turnChannelId } : {}), sessionMode: session.storySettings?.sessionMode === 'work' ? 'work' : 'chat', phase: 'connecting', createdAtMs: startedAt })
    dispatchForSession(session.id, { type: 'assistant_start', messageId: assistantId, parentId: opts.parentId, modelName: modelLabel, ...(turnChannelId ? { channelId: turnChannelId } : {}), appendToMessageId: appendTarget ? appendTarget.id : undefined, createdAtMs: startedAt, phase: 'connecting' })
    const inputTokens = wireMessages.reduce((sum, message) => sum + estimateTokens(message.content), 0)
    if (replyMode === 'live') {
      void runLiveAssistantTurn(
        token,
        session,
        assistantId,
        opts.parentId,
        turn,
        inputTokens,
        appendTarget,
        turnChannelId,
        turnVisibleChannels,
      )
      return
    }

    const story = session.storySettings ?? {}
    const routeStep: ToolStep | null =
      routedDemo.triggeredHits.length > 0
        ? {
            id: `route-${Date.now()}`,
            name: 'memory_route',
            label:
              locale === 'zh'
                ? `记忆路由命中 · ${routedDemo.triggeredHits.length} 条设定`
                : `Memory routed · ${routedDemo.triggeredHits.length} module(s)`,
            status: 'done',
            summary: routedDemo.triggeredHits
              .map((h) => `${h.title}（${h.matchedKeywords.join('、')}）`)
              .join('；'),
            durationMs: 2,
            recalledModules: routedDemo.triggeredHits.map((h) => ({
              path: h.title,
              body: h.body,
            })),
          }
        : null
    const mockSysPrefix = wireMessages[0]?.content ?? ''
    const prevMockSys = lastSystemPrefixBySession.get(session.id)
    lastSystemPrefixBySession.set(session.id, mockSysPrefix)
    lastTurnTrace = {
      updatedAtMs: Date.now(),
      sessionId: session.id,
      sessionMode: story.sessionMode === 'work' ? 'work' : 'chat',
      replyMode: 'mock',
      model: modelLabel,
      prefixByteIdenticalToPrev: prevMockSys === undefined ? null : prevMockSys === mockSysPrefix,
      staticPrefixChars: mockSysPrefix.length,
      staticPrefixTokens: estimateTokens(mockSysPrefix),
      triggeredHits: routedDemo.triggeredHits.map((h) => ({
        cardName: h.cardName,
        title: h.title,
        matchedKeywords: h.matchedKeywords,
        body: h.body,
      })),
      manualDirectory: routedDemo.manualDirectoryText,
      toolsSent:
        story.sessionMode === 'work'
          ? WORK_MODE_TOOL_DEFINITIONS.map((t) => t.function.name)
          : routedDemo.manualIndex.length > 0
            ? [READ_MODULE_TOOL_DEFINITION.function.name]
            : [],
      wireMessages: wireMessages.map((m) => ({ ...m })),
      toolTraces: [],
    }
    emitSnapshot()
    if (routeStep && !appendTarget) {
      dispatchForSession(session.id, { type: 'tool_event', messageId: assistantId, step: routeStep })
    }
    const routeNotice =
      routedDemo.triggeredHits.length > 0
        ? locale === 'zh'
          ? `> 🧭 **记忆路由动态挂载**（仅本轮尾注，前缀缓存 0 破坏）：${routedDemo.triggeredHits.map((h) => `「${h.title}」`).join('、')}`
          : `> 🧭 **Memory routed** (ephemeral tail, prefix cache intact): ${routedDemo.triggeredHits.map((h) => `"${h.title}"`).join(', ')}`
        : ''
    const decorate = (text: string) => [
      routeNotice,
      story.diceInjectionEnabled && (locale === 'zh'
        ? '> 🎲 **检定判定**：观察暗礁潮汐 (1d100 = **28** / 目标 65 · **成功**)'
        : '> 🎲 **Check**: Read the tide (1d100 = **28** / target 65 · **success**)'),
      text,
      story.ledgerInjectionEnabled && (locale === 'zh'
        ? '> 📒 **当前账本**｜状态：清醒 · 线索：潮汐铜表 ×1 · 同行默契 +1'
        : '> 📒 **Ledger** | Alert · Clue: brass tide watch ×1 · Rapport +1'),
    ].filter(Boolean).join('\n\n')
    const finishMock = (message: ChatMessage) => {
      const channelTagged: ChatMessage = turnChannelId
        ? { ...message, channelId: message.channelId ?? turnChannelId }
        : message
      const mergedMessage: ChatMessage =
        routeStep && !appendTarget
          ? { ...channelTagged, tools: [routeStep, ...(channelTagged.tools ?? [])] }
          : channelTagged
      finishTurn(session, mergedMessage, inputTokens, mergedMessage.content.slice(appendTarget?.content.length ?? 0), `Mock / ${modelLabel}`, wireMessages)
      const run = activeRuns.get(session.id)
      if (run && run.token === token) {
        clearRunTimers(run)
        activeRuns.delete(session.id)
      }
      commitChange()
    }

    if (appendTarget) {
      const cont = decorate(sampleContinuation(locale))
      const combined = appendTarget.content + cont
      streamText(session, token, assistantId, cont, 80, () => {
        finishMock({
          ...appendTarget,
          content: combined,
          phase: 'done',
          durationMs: (appendTarget.durationMs ?? 0) + (Date.now() - startedAt),
        })
      })
      return
    }

    const existingVariants = session.messages.filter(
      (m) => parentKeyOf(m.parentId) === parentKeyOf(opts.parentId) && m.role === 'assistant',
    ).length

    const reply = decorate(sampleReply(userText, locale, existingVariants))
    streamText(session, token, assistantId, reply, 30, () => {
      finishMock({
        id: assistantId,
        parentId: opts.parentId,
        role: 'assistant',
        modelName: modelLabel,
        content: reply,
        phase: 'done',
        durationMs: Date.now() - startedAt,
        createdAtMs: startedAt,
      })
    })
  }

  const sendUserMessage = (
    rawText: string,
    overrideScenario?: ScenarioId,
    attachments?: ChatAttachment[],
    stagePatch?: Record<string, unknown>,
    fromImmersiveStage?: boolean,
    channelOptions?: StageSendOptions,
  ): void => {
    lastTurnFromImmersiveStage = Boolean(fromImmersiveStage)
    const text = rawText.trim()
    const cleanAttachments = attachments && attachments.length > 0 ? attachments : undefined
    if (!text && !cleanAttachments) return
    const cleanChannelId = channelOptions?.channelId?.trim() || undefined
    const cleanVisibleChannels = channelOptions?.visibleChannels
      ?.map((c) => c.trim())
      .filter(Boolean)
    const turnScenario = overrideScenario ?? manualScenario
    if (overrideScenario === undefined && scenario !== manualScenario) {
      scenario = manualScenario
    }
    const session = currentSession()
    const isDefaultTitle = /^(?:新对话(?:\s*\d+)?|New Chat(?:\s*\d+)?)$/i.test(session.title.trim())
    if (isDefaultTitle) {
      const seedSource = text || cleanAttachments?.[0]?.name || ''
      const fallbackTitle = seedSource
        .replace(/[#>*`~\[\]\r\n]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 18)
      if (fallbackTitle) {
        session.title = fallbackTitle
        pendingAutoTitles.set(session.id, fallbackTitle)
      }
    }
    const userMsg: ChatMessage = {
      id: nextMessageId(session, 'u'),
      parentId: session.activeLeafId,
      role: 'user',
      content: text,
      quotedText: fromImmersiveStage ? undefined : draftFor(session).get().quote?.text,
      attachments: cleanAttachments,
      sessionMode: session.storySettings?.sessionMode === 'work' ? 'work' : 'chat',
      ...(stagePatch ? { stageStatePatch: stagePatch } : {}),
      ...(cleanChannelId ? { channelId: cleanChannelId } : {}),
      ...(cleanVisibleChannels && cleanVisibleChannels.length > 0
        ? { visibleChannels: cleanVisibleChannels }
        : {}),
      createdAtMs: Date.now(),
    }
    if (!fromImmersiveStage) draftFor(session).quote(null)
    upsertMessageInSession(session, userMsg)
    dispatch({ type: 'user_message', message: userMsg })
    commitChange()
    startAssistantTurn(text, {
      overrideScenario: turnScenario,
      parentId: userMsg.id,
      attachments: cleanAttachments,
      channelId: cleanChannelId,
      visibleChannels: cleanVisibleChannels && cleanVisibleChannels.length > 0 ? cleanVisibleChannels : undefined,
    })
  }

  const stopActiveRun = (): void => {
    if (!isCurrentStreaming()) return
    stopSessionRun(activeSessionId)
    commitChange()
  }

  const findPromptForAssistant = (session: SessionRecord, target: ChatMessage): string => {
    const byId = new Map(session.messages.map((m) => [m.id, m]))
    let cursor = target.parentId ? byId.get(target.parentId) : undefined
    while (cursor) {
      if (cursor.role === 'user' && !cursor.isContextDivider) return cursor.content
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined
    }
    return ''
  }

  const handleAction = (action: WebToHostAction): void => {
    const session = currentSession()
    switch (action.type) {
      case 'ready':
        if (settings.backgroundPolicy.keepAliveEnabled) postToHost({ type: 'update_background_policy', policy: settings.backgroundPolicy })
        syncSessionToWeb('init')
        break

      case 'copy_text':
        break

      case 'open_link':
        if (action.url.startsWith('https://') || action.url.startsWith('http://')) {
          window.open(action.url, '_blank', 'noopener,noreferrer')
        }
        break

      case 'approve_tool':
        activeRuns.get(activeSessionId)?.pendingApprovalResolver?.(action.approved)
        break

      case 'frame_action':
        break

      case 'open_attachment':
        break
      case 'retry_memory_distill':
        void distillSessionMemory(currentSession().id, action.messageId)
        break
      case 'answer_question': {
        const cur = currentSession()
        const target = cur.messages.find((m) => m.id === action.messageId)
        if (target?.askQuestion && !target.askQuestion.answeredOption) {
          target.askQuestion = { ...target.askQuestion, answeredOption: action.answer }
          syncSessionToWeb('session_replace')
          sendUserMessage(action.answer)
        }
        break
      }

      case 'edit_save': {
        const idx = session.messages.findIndex((m) => m.id === action.messageId)
        if (idx >= 0) {
          session.messages[idx] = {
            ...session.messages[idx],
            content: action.text,
            edited: true,
          }
          session.updatedAtMs = Date.now()
          dispatch({
            type: 'message_updated',
            messageId: action.messageId,
            content: action.text,
            edited: true,
          })
          commitChange()
        }
        break
      }

      case 'edit_and_resend': {
        stopActiveRun()
        lastTurnFromImmersiveStage = false
        const target = session.messages.find((m) => m.id === action.messageId)
        if (!target) break
        const newUserMsg: ChatMessage = {
          id: nextMessageId(session, 'u'),
          parentId: target.parentId,
          role: 'user',
          content: action.text,
          quotedText: target.quotedText,
          attachments: target.attachments,
          sessionMode: session.storySettings?.sessionMode === 'work' ? 'work' : 'chat',
          ...(target.channelId ? { channelId: target.channelId } : {}),
          ...(target.visibleChannels?.length ? { visibleChannels: target.visibleChannels } : {}),
          edited: true,
          createdAtMs: Date.now(),
        }
        upsertMessageInSession(session, newUserMsg)
        dispatch({ type: 'messages_replaced', messages: session.messages, activeLeafId: session.activeLeafId, preferredChildByParent: session.preferredChildByParent })
        commitChange()
        startAssistantTurn(action.text, { parentId: newUserMsg.id, attachments: target.attachments, channelId: target.channelId, visibleChannels: target.visibleChannels })
        break
      }

      case 'regenerate': {
        stopActiveRun()
        lastTurnFromImmersiveStage = false
        const target = session.messages.find((m) => m.id === action.messageId) ?? [...resolveActivePath(session.messages, session.activeLeafId, session.preferredChildByParent)].reverse().find((m) => !m.isContextDivider && m.role === 'user')
        if (!target) break
        if (target.role === 'user') {
          startAssistantTurn(target.content, { parentId: target.id, isRetry: true, attachments: target.attachments, channelId: target.channelId, visibleChannels: target.visibleChannels })
        } else {
          const parentUser = target.parentId ? session.messages.find((m) => m.id === target.parentId && m.role === 'user') : undefined
          startAssistantTurn(parentUser?.content || findPromptForAssistant(session, target) || '重试回答', { parentId: target.parentId, isRetry: true, attachments: parentUser?.attachments, channelId: parentUser?.channelId ?? target.channelId, visibleChannels: parentUser?.visibleChannels })
        }
        break
      }

      case 'continue_generation': {
        stopActiveRun()
        lastTurnFromImmersiveStage = false
        const target = session.messages.find((m) => m.id === action.messageId)
        if (!target || target.role !== 'assistant') break
        startAssistantTurn('', { parentId: target.parentId, appendTarget: target })
        break
      }

      case 'switch_branch': {
        stopActiveRun()
        const switched = switchSiblingBranch(
          session.messages,
          action.targetSiblingId,
          session.preferredChildByParent,
        )
        session.activeLeafId = switched.activeLeafId
        session.preferredChildByParent = switched.preferredChildByParent
        dispatch({
          type: 'branch_switched',
          activeLeafId: switched.activeLeafId,
          preferredChildByParent: switched.preferredChildByParent,
        })
        commitChange()
        break
      }

      case 'fork_session': {
        stopActiveRun()
        const cloned = clonePathUpTo(
          session.messages,
          action.messageId,
          `fork-${nextId++}`,
        )
        const forkSuffix = locale === 'zh' ? '（分支）' : ' (Fork)'
        const newSession: SessionRecord = {
          id: `session-${nextId++}`,
          title: `${session.title}${forkSuffix}`,
          config: { ...session.config },
          storySettings: { ...session.storySettings },
          mountedCardIds: [...(session.mountedCardIds ?? [])],
          editingCardId: session.editingCardId,
          mountedCardSnapshots: session.mountedCardSnapshots && structuredClone(session.mountedCardSnapshots),
          retainedArt: session.retainedArt && { ...session.retainedArt },
          messages: cloned.nodes,
          activeLeafId: cloned.activeLeafId,
          preferredChildByParent: {},
          updatedAtMs: Date.now(),
        }
        sessionsList.unshift(newSession)
        activeSessionId = newSession.id
        syncSessionToWeb('session_replace')
        commitChange()
        break
      }

      case 'delete_message': {
        stopActiveRun()
        clearUndo()
        undoSnapshot = {
          sessionId: session.id,
          messages: session.messages.map((m) => ({ ...m })),
          activeLeafId: session.activeLeafId,
          preferredChildByParent: { ...session.preferredChildByParent },
        }
        const nextTree = deleteMessageNodes(
          session.messages,
          action.messageId,
          action.mode,
          session.preferredChildByParent,
        )
        session.messages = nextTree.messages
        session.activeLeafId = nextTree.activeLeafId
        session.preferredChildByParent = nextTree.preferredChildByParent
        session.updatedAtMs = Date.now()
        dispatch({
          type: 'messages_replaced',
          messages: session.messages,
          activeLeafId: session.activeLeafId,
          preferredChildByParent: session.preferredChildByParent,
          canUndoDelete: true,
        })
        undoTimer = window.setTimeout(() => {
          clearUndo()
          dispatch({
            type: 'messages_replaced',
            messages: currentSession().messages,
            activeLeafId: currentSession().activeLeafId,
            preferredChildByParent: currentSession().preferredChildByParent,
            canUndoDelete: false,
          })
        }, 6000)
        commitChange()
        break
      }

      case 'undo_delete': {
        if (!undoSnapshot || undoSnapshot.sessionId !== session.id) break
        session.messages = undoSnapshot.messages
        session.activeLeafId = undoSnapshot.activeLeafId
        session.preferredChildByParent = undoSnapshot.preferredChildByParent
        clearUndo()
        dispatch({
          type: 'messages_replaced',
          messages: session.messages,
          activeLeafId: session.activeLeafId,
          preferredChildByParent: session.preferredChildByParent,
          canUndoDelete: false,
        })
        commitChange()
        break
      }

      case 'quote_message': {
        const snippet = action.text.replace(/\s+/g, ' ').trim().slice(0, 140)
        draftFor(currentSession()).quote({ messageId: action.messageId, text: snippet })
        emitSnapshot()
        break
      }

      case 'insert_context_divider': {
        const inserted = insertDividerAfter(
          session.messages,
          action.afterMessageId,
          nextMessageId(session, 'div'),
        )
        session.messages = inserted.messages
        session.activeLeafId = inserted.activeLeafId
        session.preferredChildByParent[parentKeyOf(action.afterMessageId)] =
          inserted.dividerNode.id
        dispatch({
          type: 'messages_replaced',
          messages: session.messages,
          activeLeafId: session.activeLeafId,
          preferredChildByParent: session.preferredChildByParent,
        })
        commitChange()
        break
      }

      case 'remove_context_divider': {
        const nextTree = deleteMessageNodes(
          session.messages,
          action.messageId,
          'single',
          session.preferredChildByParent,
        )
        session.messages = nextTree.messages
        session.activeLeafId = nextTree.activeLeafId
        session.preferredChildByParent = nextTree.preferredChildByParent
        dispatch({
          type: 'messages_replaced',
          messages: session.messages,
          activeLeafId: session.activeLeafId,
          preferredChildByParent: session.preferredChildByParent,
        })
        commitChange()
        break
      }

      case 'export_chat': {
        const path = resolveActivePath(
          session.messages,
          session.activeLeafId,
          session.preferredChildByParent,
        )
        const safeName = session.title.replace(/[\\/:*?"<>|]/g, '_') || 'noven-chat'
        if (action.format === 'markdown') {
          triggerDownload(
            `${safeName}.md`,
            exportPathToMarkdown(session.title, path),
            'text/markdown;charset=utf-8',
          )
        } else {
          triggerDownload(
            `${safeName}.json`,
            exportSessionToJson(session.title, session.messages, session.activeLeafId),
            'application/json;charset=utf-8',
          )
        }
        break
      }
    }
  }

  const setLiveEndpoint = (endpoint: LiveEndpointConfig) => {
    liveEndpoint = endpoint
    try {
      window.localStorage.setItem(LIVE_STORAGE_KEY, JSON.stringify(endpoint))
    } catch {
      // Ignore storage quota / private mode failures
    }
    emitSnapshot()
  }

  const publishDisplay = (next: DisplayPreferences) => {
    display = next
    if (display.themePreference && display.themePreference !== 'system') {
      theme = display.themePreference
      dispatch({ type: 'theme', theme })
    }
    dispatch({ type: 'display_updated', display })
  }

  const updateDisplay = (patch: Partial<DisplayPreferences>) => {
    const next = normalizeAppearance({ ...display, ...patch })
    if (!preferences.save(DISPLAY_STORAGE_KEY, next)) return false
    publishDisplay(next)
    emitSnapshot()
    return true
  }

  onNativeNotificationPermissionChange(() => {
    emitSnapshot()
  })

  const requestNotificationPermission = async (): Promise<NotificationPermissionState> => {
    if (nativeRequestNotificationPermission()) {
      emitSnapshot()
      return notificationPermission()
    }
    let permission = notificationPermission()
    if (permission === 'default') {
      try { permission = await Notification.requestPermission() } catch { permission = notificationPermission() }
    }
    emitSnapshot()
    return permission
  }

  const compactCurrentSession = async (overrideKeepRecent?: number): Promise<void> => {
    const session = currentSession()
    if (isSessionStreaming(session.id) || compactingSessionId) return
    const path = resolveActivePath(session.messages, session.activeLeafId, session.preferredChildByParent)
    const originalMaxContext = session.config.maxContextMessages
    const inCtxIds = computeInContextIds(path, originalMaxContext)
    const activeNodes = path.filter(m => !m.isContextDivider && inCtxIds.has(m.id))
    const configuredKeep = configuredKeepRecent(session.storySettings?.compactionKeepRecent)
    const desiredKeep = overrideKeepRecent !== undefined && Number.isInteger(overrideKeepRecent) && overrideKeepRecent >= 2
      ? overrideKeepRecent : configuredKeep
    const plan = planCompaction(activeNodes, desiredKeep)
    if (!plan) return
    const { preserveCount, recentStart } = plan
    const olderNodes = activeNodes.slice(preserveCount, recentStart)
    const recentNodes = activeNodes.slice(recentStart)
    const summarizedTurnCount = olderNodes.reduce((sum, m) => sum + (m.compactedTurnCount ?? 1), 0)
    const olderTokens = olderNodes.reduce((sum, m) => sum + estimateTokens(wireContent(m)), 0)

    compactingSessionId = session.id
    emitSnapshot()

    const transcriptText = olderNodes
      .map(m => `[${m.isCompactionAnchor ? 'Earlier summary' : m.role}]: ${wireContent(m)}`)
      .join('\n\n')

    let summaryBody = ''
    if (replyMode === 'live' && liveEndpoint.baseUrl.trim() && liveEndpoint.apiKey.trim() && liveEndpoint.modelId.trim()) {
      try {
        let streamed = ''
        await streamOpenAiCompatible({
          endpoint: liveEndpoint,
          temperature: 0.2,
          signal: AbortSignal.timeout(18_000),
          messages: [
            {
              role: 'system',
              content:
                locale === 'zh'
                  ? '请将以下早期对话浓缩为结构化记忆锚点，包含：1. 关键脉络与事实；2. 角色状态与重要约定；3. 待延续线索。精炼准确，不要寒暄。'
                  : 'Compact the earlier conversation below into a structured memory anchor covering: 1. Key events & facts; 2. Character state & agreements; 3. Open threads. Be concise.',
            },
            { role: 'user', content: transcriptText },
          ],
          onThinkingDelta: () => {},
          onTextDelta: (d) => { streamed += d },
        })
        summaryBody = streamed.trim()
      } catch {
        summaryBody = ''
      }
    }

    // Live summarization can finish after an edit, branch switch, or another turn.
    const latest = computeSessionSignatures(session).activeTurnNodes
    if (currentSession() !== session || isSessionStreaming(session.id) || session.config.maxContextMessages !== originalMaxContext || latest.length !== activeNodes.length ||
        latest.some((m, i) => m !== activeNodes[i])) {
      compactingSessionId = null
      emitSnapshot()
      return
    }

    if (!summaryBody) {
      const priorMemory = olderNodes.filter(m => m.isCompactionAnchor)
        .map(m => m.content.replace(/^> \*\*[^\n]+\n\n/, '').trim())
      const bulletPoints = olderNodes.filter(m => !m.isCompactionAnchor).slice(-6).map((m) => {
        const clean = wireContent(m).replace(/\s+/g, ' ').trim()
        const speaker = m.role === 'user' ? (locale === 'zh' ? '提问/行动' : 'User') : (locale === 'zh' ? '回应/推进' : 'Assistant')
        return `- **${speaker}**：${clean.slice(0, 96)}${clean.length > 96 ? '…' : ''}`
      }).join('\n')
      const newMemory = locale === 'zh'
        ? `### 脉络与关键状态摘要\n${bulletPoints}`
        : `### Key Thread & State Summary\n${bulletPoints}`
      summaryBody = [...priorMemory, ...(bulletPoints ? [newMemory] : [])].join('\n\n')
    }

    const header = (freedTokens: number) => locale === 'zh'
      ? `> **前情记忆压缩锚点** · 已浓缩早期 **${summarizedTurnCount}** 条消息（释放约 **${freedTokens.toLocaleString()}** 词元，原始完整分支仍保留在会话树中）\n\n`
      : `> **Compacted Memory Anchor** · Condensed **${summarizedTurnCount}** older messages (~**${freedTokens.toLocaleString()}** tokens freed; original branch preserved)\n\n`

    const freedTokens = Math.max(0, olderTokens - estimateTokens(header(olderTokens) + summaryBody))
    const lastOlder = olderNodes[olderNodes.length - 1]
    const nowMs = Date.now()
    const nextNodes = session.messages.slice()
    const nextPreferred = { ...session.preferredChildByParent }
    let cursorParent = lastOlder.id
    const append = (node: Omit<ChatMessage, 'parentId'>) => {
      nextNodes.push({ ...node, parentId: cursorParent })
      nextPreferred[parentKeyOf(cursorParent)] = node.id
      cursorParent = node.id
    }
    // Reuse the actual prefix nodes if the context window starts at the branch boundary.
    const beforePrefix = path[path.indexOf(activeNodes[0]) - 1]
    if (preserveCount && (!beforePrefix || beforePrefix.isContextDivider)) {
      cursorParent = activeNodes[preserveCount - 1].id
    } else {
      append({ id: nextMessageId(session, 'div-compact'), role: 'assistant', content: '', isContextDivider: true, createdAtMs: nowMs })
      for (const anchor of activeNodes.slice(0, preserveCount)) {
        append({ ...anchor, id: nextMessageId(session, 'anchor') })
      }
    }
    append({
      id: nextMessageId(session, 'anchor'),
      role: 'assistant',
      modelName: session.config.modelName,
      content: header(freedTokens) + summaryBody,
      phase: 'done',
      isCompactionAnchor: true,
      compactedTurnCount: summarizedTurnCount,
      createdAtMs: nowMs,
    })
    for (const recent of recentNodes) {
      append({ ...recent, id: nextMessageId(session, recent.role === 'user' ? 'u-keep' : 'a-keep') })
    }

    session.messages = nextNodes
    session.activeLeafId = cursorParent
    session.preferredChildByParent = nextPreferred
    if (session.config.maxContextMessages > 0) {
      session.config = { ...session.config, maxContextMessages: 0 }
      dispatch({ type: 'config_updated', config: { maxContextMessages: 0 } })
    }
    session.updatedAtMs = Date.now()
    compactingSessionId = null
    retainCompactionPrefix(session, preserveCount)
    dispatch({
      type: 'messages_replaced',
      messages: session.messages,
      activeLeafId: session.activeLeafId,
      preferredChildByParent: session.preferredChildByParent,
    })
    commitChange()
  }

  // PC Studio Tentacle Bridge (`novex:pc_studio_cmd`):
  // Exposes live model-provider sync, card/stage hot-push, and bidirectional session copy to a parent PC host.
  if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
    const postToPc = (payload: Record<string, unknown>) => {
      try {
        window.parent.postMessage(payload, window.location.origin)
      } catch {
        // ignore cross-origin parent
      }
    }
    window.addEventListener('message', (ev: MessageEvent) => {
      if (ev.source !== window.parent || ev.origin !== window.location.origin) return
      const data = ev.data as Record<string, unknown> | null
      if (!data || data.type !== 'novex:pc_studio_cmd') return
      const action = typeof data.action === 'string' ? data.action : ''

      if (action === 'sync_endpoint' && data.endpoint && typeof data.endpoint === 'object') {
        const ep = data.endpoint as Partial<LiveEndpointConfig>
        const nextEp: LiveEndpointConfig = {
          protocol: ep.protocol ?? liveEndpoint.protocol ?? 'openai-chat',
          baseUrl: typeof ep.baseUrl === 'string' ? ep.baseUrl : liveEndpoint.baseUrl,
          apiKey: typeof ep.apiKey === 'string' ? ep.apiKey : liveEndpoint.apiKey,
          modelId: typeof ep.modelId === 'string' ? ep.modelId : liveEndpoint.modelId,
        }
        setLiveEndpoint(nextEp)
        if (nextEp.baseUrl.trim() && nextEp.apiKey.trim()) {
          replyMode = 'live'
          emitSnapshot()
        }
        postToPc({ type: 'novex:pc_studio_ack', action: 'sync_endpoint', ok: true, modelId: nextEp.modelId })
        return
      }

      if (action === 'upsert_card' && data.card && typeof data.card === 'object') {
        const raw = data.card as Partial<ContextCard>
        if (!raw.id || !raw.name) return
        const normalized: ContextCard = {
          id: String(raw.id),
          kind: raw.kind === 'character' ? 'character' : 'world',
          name: String(raw.name),
          summary: typeof raw.summary === 'string' ? raw.summary : '',
          content: typeof raw.content === 'string' ? raw.content : '',
          updatedAtMs: typeof raw.updatedAtMs === 'number' ? raw.updatedAtMs : Date.now(),
          ...(raw.coverUrl ? { coverUrl: raw.coverUrl } : {}),
          ...(Array.isArray(raw.tags) ? { tags: raw.tags } : {}),
          ...(Array.isArray(raw.modules) ? { modules: raw.modules } : {}),
          ...(raw.immersiveStage ? { immersiveStage: raw.immersiveStage } : {}),
          ...(raw.defaults ? { defaults: raw.defaults } : {}),
        }
        const idx = cardsList.findIndex((c) => c.id === normalized.id)
        if (idx >= 0) cardsList[idx] = { ...cardsList[idx], ...normalized }
        else cardsList.unshift(normalized)

        const mountToActive = data.mountToActive !== false
        if (mountToActive) {
          const cur = currentSession()
          const prevMounted = cur.mountedCardIds ?? []
          if (!prevMounted.includes(normalized.id)) {
            cur.mountedCardIds = [...prevMounted, normalized.id]
          }
          cur.mountedCardSnapshots = { ...(cur.mountedCardSnapshots ?? {}), [normalized.id]: normalized }
          cur.updatedAtMs = Date.now()
          syncSessionToWeb('session_replace')
        }
        commitChange()
        postToPc({ type: 'novex:pc_studio_ack', action: 'upsert_card', ok: true, cardId: normalized.id })
        return
      }

      if (action === 'import_session' && data.session && typeof data.session === 'object') {
        const rawCards = Array.isArray(data.cards) ? (data.cards as Partial<ContextCard>[]) : []
        for (const raw of rawCards) {
          if (!raw?.id || !raw?.name) continue
          const normalized: ContextCard = {
            id: String(raw.id),
            kind: raw.kind === 'character' ? 'character' : 'world',
            name: String(raw.name),
            summary: typeof raw.summary === 'string' ? raw.summary : '',
            content: typeof raw.content === 'string' ? raw.content : '',
            updatedAtMs: typeof raw.updatedAtMs === 'number' ? raw.updatedAtMs : Date.now(),
            ...(raw.coverUrl ? { coverUrl: raw.coverUrl } : {}),
            ...(Array.isArray(raw.tags) ? { tags: raw.tags } : {}),
            ...(Array.isArray(raw.modules) ? { modules: raw.modules } : {}),
            ...(raw.defaults && typeof raw.defaults === 'object' ? { defaults: raw.defaults } : {}),
            ...(raw.immersiveStage ? { immersiveStage: raw.immersiveStage } : {}),
          }
          const cIdx = cardsList.findIndex((c) => c.id === normalized.id)
          if (cIdx >= 0) cardsList[cIdx] = { ...cardsList[cIdx], ...normalized }
          else cardsList.unshift(normalized)
        }

        const rawSess = data.session as {
          id?: string
          title?: string
          systemPrompt?: string
          config?: Partial<SessionConfig>
          messages?: ChatMessage[]
          activeLeafId?: string | null
          preferredChildByParent?: Record<string, string>
          mountedCardIds?: string[]
          mountedCardSnapshots?: Record<string, ContextCard>
          storySettings?: SessionStorySettings
          memoryTreeNodes?: MemoryTreeNode[]
        }
        const sid = String(rawSess.id || `pc-copy-${Date.now().toString(36)}`)
        const msgs = Array.isArray(rawSess.messages) ? rawSess.messages : []
        const baseCfg = defaultSessionConfig(locale)
        const imported: SessionRecord = {
          id: sid,
          title: String(rawSess.title || (locale === 'zh' ? '来自电脑端' : 'From PC')),
          config: {
            ...baseCfg,
            ...(rawSess.config && typeof rawSess.config === 'object' ? rawSess.config : {}),
            ...(rawSess.systemPrompt?.trim() ? { systemPrompt: rawSess.systemPrompt } : {}),
          },
          messages: msgs,
          activeLeafId: rawSess.activeLeafId ?? msgs[msgs.length - 1]?.id ?? null,
          preferredChildByParent: rawSess.preferredChildByParent ?? {},
          mountedCardIds: Array.isArray(rawSess.mountedCardIds) ? rawSess.mountedCardIds : [],
          ...(rawSess.mountedCardSnapshots && typeof rawSess.mountedCardSnapshots === 'object'
            ? { mountedCardSnapshots: rawSess.mountedCardSnapshots }
            : {}),
          ...(rawSess.storySettings && typeof rawSess.storySettings === 'object'
            ? { storySettings: rawSess.storySettings }
            : {}),
          ...(Array.isArray(rawSess.memoryTreeNodes) ? { memoryTreeNodes: rawSess.memoryTreeNodes } : {}),
          updatedAtMs: Date.now(),
        }
        const sIdx = sessionsList.findIndex((s) => s.id === sid)
        if (sIdx >= 0) sessionsList[sIdx] = restoreSessionCards(imported)
        else sessionsList.unshift(restoreSessionCards(imported))

        if (data.activate !== false) {
          clearUndo()
          activeSessionId = imported.id
          syncSessionToWeb('session_replace')
        }
        commitChange()
        postToPc({ type: 'novex:pc_studio_ack', action: 'import_session', ok: true, sessionId: imported.id })
        return
      }

      if (action === 'export_session') {
        const cur = currentSession()
        const mountedIds = cur.mountedCardIds ?? []
        const attachedCards = mountedIds
          .map((id) => cur.mountedCardSnapshots?.[id] ?? cardsList.find((c) => c.id === id))
          .filter((c): c is ContextCard => Boolean(c))
        postToPc({
          type: 'novex:pc_studio_session',
          session: {
            id: cur.id,
            title: cur.title,
            systemPrompt: cur.config.systemPrompt,
            config: cur.config,
            messages: cur.messages,
            activeLeafId: cur.activeLeafId,
            preferredChildByParent: cur.preferredChildByParent,
            mountedCardIds: mountedIds,
            ...(cur.mountedCardSnapshots ? { mountedCardSnapshots: cur.mountedCardSnapshots } : {}),
            ...(cur.storySettings ? { storySettings: cur.storySettings } : {}),
            ...(cur.memoryTreeNodes?.length ? { memoryTreeNodes: cur.memoryTreeNodes } : {}),
          },
          cards: attachedCards,
        })
      }
    })
    postToPc({ type: 'novex:pc_studio_ready', project: STUDIO_PROJECT_NS.replace(/^__/, '') })
  }

  return {
    compactCurrentSession,
    async purifyCurrentSessionPrompt() {
      const session = currentSession()
      const rawSystemPrompt = session.config.systemPrompt
      const sampleMessages = computeSessionSignatures(session).activeTurnNodes
        .filter(m => !m.isCompactionAnchor && m.content.trim())
        .slice(-6)
        .map(({ role, content }) => ({ role, content }))
      const candidate = replyMode === 'live'
        ? await purifySystemPrompt({ endpoint: liveEndpoint, rawSystemPrompt, sampleMessages, locale })
        : { purifiedPrompt: (await import('../utils/chatImporter')).cleanExtractedSystemPrompt(rawSystemPrompt), extractedStyle: '' }
      return { ok: Boolean(candidate.purifiedPrompt || candidate.extractedStyle), ...candidate }
    },
    syncHeroGreeting(sessionId, slackingText, properText, caught) {
      const prev = heroGreetings.get(sessionId)
      if (prev?.slackingText === slackingText && prev.properText === properText && prev.caught === caught) return
      heroGreetings.set(sessionId, { slackingText, properText, caught })
    },
    saveSharedMemory(expected, next) {
      const ok = saveMemory(preferences, expected, next)
      sharedMemory = readMemory(preferences)
      emitSnapshot()
      return ok
    },
    updateSessionStorySettings(patch) {
      const session = currentSession()
      if (patch.sessionMode && patch.sessionMode !== (session.storySettings?.sessionMode === 'work' ? 'work' : 'chat')) pendingModeSwitchBySession.set(session.id, patch.sessionMode)
      session.storySettings = { ...session.storySettings, ...patch }
      if (patch.compactionKeepRecent !== undefined) {
        session.storySettings.compactionKeepRecent = configuredKeepRecent(patch.compactionKeepRecent)
      }
      if (patch.realityInjection) refreshRealityProbes(session)
      session.updatedAtMs = Date.now()
      dispatch({ type: 'story_settings_updated', storySettings: session.storySettings })
      commitChange()
    },
    savePersona(draft) {
      const persona = { ...draft, id: draft.id ?? crypto.randomUUID() }
      settings.personas = [...settings.personas.filter(p => p.id !== persona.id), persona]
      commitChange()
      return persona
    },
    deletePersona(id) {
      settings.personas = settings.personas.filter(p => p.id !== id)
      for (const session of sessionsList) {
        if (session.storySettings?.personaId === id) session.storySettings = { ...session.storySettings, personaId: undefined }
      }
      dispatch({ type: 'story_settings_updated', storySettings: currentSession().storySettings ?? {} })
      commitChange()
    },
    saveProviderProfile(draft) {
      const normalizedEnabled =
        draft.enabledModels && draft.enabledModels.length > 0
          ? Array.from(new Set(draft.enabledModels.map((m) => m.trim()).filter(Boolean)))
          : draft.modelId.trim()
            ? [draft.modelId.trim()]
            : []
      const provider: SavedProviderProfile = {
        ...draft,
        id: draft.id ?? crypto.randomUUID(),
        enabledModels: normalizedEnabled,
      }
      const exists = settings.savedProviders.some(p => p.id === provider.id)
      settings.savedProviders = exists ? settings.savedProviders.map(p => p.id === provider.id ? provider : p)
        : [...settings.savedProviders, provider]
      if (
        liveEndpoint.baseUrl.trim() === provider.baseUrl.trim() &&
        (liveEndpoint.protocol ?? 'openai-chat') === (provider.protocol ?? 'openai-chat')
      ) {
        setLiveEndpoint({
          protocol: provider.protocol ?? 'openai-chat',
          baseUrl: provider.baseUrl,
          apiKey: provider.apiKey,
          modelId: provider.modelId || liveEndpoint.modelId,
        })
      }
      commitChange()
      return provider
    },
    deleteProviderProfile(id) {
      const target = settings.savedProviders.find(p => p.id === id)
      if (!target || target.builtin) return
      settings.savedProviders = settings.savedProviders.filter(p => p.id !== id)
      commitChange()
    },
    activateProviderProfile(id) {
      const provider = settings.savedProviders.find(p => p.id === id)
      if (!provider) return
      const { baseUrl, apiKey, modelId, protocol } = provider
      replyMode = 'live'
      setLiveEndpoint({ protocol: protocol ?? 'openai-chat', baseUrl, apiKey, modelId })
    },
    selectProviderModel(providerId, modelId) {
      const provider = settings.savedProviders.find(p => p.id === providerId)
      const trimmedModel = modelId.trim()
      if (!provider || !trimmedModel) return
      const nextEnabled = Array.from(new Set([...(provider.enabledModels ?? []), trimmedModel]))
      provider.modelId = trimmedModel
      provider.enabledModels = nextEnabled
      replyMode = 'live'
      setLiveEndpoint({
        protocol: provider.protocol ?? 'openai-chat',
        baseUrl: provider.baseUrl,
        apiKey: provider.apiKey,
        modelId: trimmedModel,
      })
      const boundTemp = provider.modelConfigs?.[trimmedModel]?.temperature
      const resolvedTemp =
        typeof boundTemp === 'number'
          ? boundTemp
          : getOfficialTemperaturePresets(trimmedModel, provider.protocol ?? 'openai-chat', locale).defaultTemp
      const s = currentSession()
      s.config = { ...s.config, temperature: resolvedTemp }
      dispatch({ type: 'config_updated', config: { temperature: resolvedTemp } })
      commitChange()
    },
    setAutoFallbackEnabled(enabled) {
      settings.autoFallbackEnabled = enabled
      commitChange()
    },
    resetUsageLedger() {
      settings.usageLedger = emptyLedger()
      commitChange()
    },
    updateWebSearch(patch) {
      settings.webSearch = { ...settings.webSearch, ...patch }
      commitChange()
    },
    updateGlobalSoul(patch) {
      settings.globalSoul = { ...settings.globalSoul, ...patch }
      commitChange()
    },
    resetGlobalSoul() {
      settings.globalSoul = defaultSoul(locale)
      commitChange()
    },
    updateBackgroundPolicy(patch) {
      settings.backgroundPolicy = { ...settings.backgroundPolicy, ...patch }
      nativeSetKeepAlive(settings.backgroundPolicy.keepAliveEnabled)
      postToHost({ type: 'update_background_policy', policy: settings.backgroundPolicy })
      commitChange()
    },
    requestNotificationPermission,
    sendTestNotification() {
      const body = getCopy(locale).testNotificationBody
      if (notificationPermission() === 'default') {
        void requestNotificationPermission().then(permission => { if (permission === 'granted') notify(body) })
        return true
      }
      return notify(body)
    },
    subscribe: (listener) => {
      listeners.add(listener)
      if (listeners.size === 1 && typeof window !== 'undefined') {
        window.addEventListener?.('storage', refreshMemory)
        refreshMemory()
      }
      return () => {
        listeners.delete(listener)
        if (!listeners.size && typeof window !== 'undefined') window.removeEventListener?.('storage', refreshMemory)
      }
    },
    getSnapshot: () => snapshot,
    storyBook: id => storyBook(currentSession(), id, art.get),
    art: {
      get: art.get,
      save: (id, book, previous, fresh) => writes.run(() => art.save(() => cardsList,
        next => writeNow(true, next, fresh ? sessionsList : sessionsList.map(s => preserveArt(s, id, previous))),
        added => {
          if (!added) rememberArt(sessionsList, id, previous)
          cardsList = added ? [added, ...cardsList] : [...cardsList]
          emitSnapshot()
        }, id, book, previous, fresh)),
    },
    handleAction,
    sendUserMessage,
    stopActiveRun,
    setReplyMode: (mode) => {
      replyMode = mode
      commitChange()
    },
    setStreamSpeed: (speed) => {
      streamSpeed = speed
      try {
        window.localStorage.setItem(SPEED_STORAGE_KEY, speed)
      } catch {
        // Ignore storage quota / private mode failures
      }
      emitSnapshot()
    },
    setLiveEndpoint,
    updateConfig: (patch) => {
      const s = currentSession()
      s.config = { ...s.config, ...patch }
      if (typeof patch.temperature === 'number' && liveEndpoint.modelId.trim()) {
        const normUrl = (u: string) => u.trim().replace(/\/+$/, '')
        const activeProvider = settings.savedProviders.find(
          (p) => normUrl(p.baseUrl) === normUrl(liveEndpoint.baseUrl),
        )
        if (activeProvider) {
          const mid = liveEndpoint.modelId.trim()
          const existing = activeProvider.modelConfigs?.[mid] ?? {}
          activeProvider.modelConfigs = {
            ...(activeProvider.modelConfigs ?? {}),
            [mid]: { ...existing, temperature: patch.temperature },
          }
        }
      }
      dispatch({ type: 'config_updated', config: patch })
      commitChange()
    },
    updateDisplay,
    updateProfile: patch => {
      const next = { ...profile, ...patch }
      if (!preferences.save(PROFILE_STORAGE_KEY, next)) return false
      profile = next
      emitSnapshot()
      return true
    },
    toggleTheme: next => updateDisplay({ themePreference: next }),
    toggleLocale: (next) => {
      const prevDefault = getCopy(locale).defaultSystemPrompt
      const nextDefault = getCopy(next).defaultSystemPrompt
      locale = next
      for (const s of sessionsList) {
        if (s.config.systemPrompt === prevDefault) {
          s.config = { ...s.config, systemPrompt: nextDefault }
        }
      }
      dispatch({ type: 'locale', locale: next })
      commitChange()
    },
    createSession: () => {
      clearUndo()
      const isPristineEmpty = (s: SessionRecord) => !draftFor.has(s) && isPristineStory(s)
      const active = currentSession()
      if (active && isPristineEmpty(active)) {
        commitChange()
        return
      }
      const reusableEmpty = sessionsList.find(isPristineEmpty)
      if (reusableEmpty) {
        activeSessionId = reusableEmpty.id
        reusableEmpty.updatedAtMs = Date.now()
        syncSessionToWeb('session_replace')
        commitChange()
        return
      }
      const created: SessionRecord = {
        id: `session-${nextId++}`,
        title: locale === 'zh' ? '新对话' : 'New Chat',
        config: defaultSessionConfig(locale),
        messages: [],
        activeLeafId: null,
        preferredChildByParent: {},
        updatedAtMs: Date.now(),
      }
      sessionsList.unshift(created)
      activeSessionId = created.id
      syncSessionToWeb('session_replace')
      commitChange()
    },
    selectSession: (sid) => {
      if (sid === activeSessionId) return
      clearUndo()
      activeSessionId = sid
      syncSessionToWeb('session_replace')
      commitChange()
    },
    renameSession: (sid, title) => {
      const target = sessionsList.find((s) => s.id === sid)
      const trimmed = title.trim()
      if (!target || !trimmed) return
      target.title = trimmed
      if (sid === activeSessionId) {
        syncSessionToWeb('session_replace')
      }
      commitChange()
    },
    deleteSession: id => removeStories([id]),
    deleteSessions: removeStories,
    togglePinSessions: (sessionIds, pinned) => {
      const idSet = new Set(sessionIds)
      if (idSet.size === 0) return
      const targets = sessionsList.filter((s) => idSet.has(s.id))
      const nextPin = pinned !== undefined ? pinned : !targets.every((s) => s.pinned)
      const now = Date.now()
      for (const s of targets) {
        s.pinned = nextPin
        s.pinnedAtMs = nextPin ? now : undefined
        if (nextPin) s.archived = false
      }
      commitChange()
    },
    toggleArchiveSessions: (sessionIds, archived) => {
      const idSet = new Set(sessionIds)
      if (idSet.size === 0) return
      const targets = sessionsList.filter((s) => idSet.has(s.id))
      const nextArchived = archived !== undefined ? archived : !targets.every((s) => s.archived)
      for (const s of targets) {
        s.archived = nextArchived
        if (nextArchived) {
          s.pinned = false
          s.pinnedAtMs = undefined
        }
      }
      if (nextArchived && idSet.has(activeSessionId)) {
        const nextOpen = sessionsList.find((s) => !s.archived)
        if (nextOpen) {
          activeSessionId = nextOpen.id
          syncSessionToWeb('session_replace')
        } else {
          const fresh: SessionRecord = {
            id: `session-${nextId++}`,
            title: locale === 'zh' ? '新对话' : 'New Chat',
            config: defaultSessionConfig(locale),
            messages: [],
            activeLeafId: null,
            preferredChildByParent: {},
            updatedAtMs: Date.now(),
          }
          sessionsList.unshift(fresh)
          activeSessionId = fresh.id
          syncSessionToWeb('session_replace')
        }
      }
      commitChange()
    },
    clearCurrentMessages: () => {
      stopActiveRun()
      clearUndo()
      const s = currentSession()
      s.messages = []
      s.activeLeafId = null
      s.preferredChildByParent = {}
      draftFor(s).quote(null)
      syncSessionToWeb('session_replace')
      commitChange()
    },
    currentDraft: () => draftFor(currentSession()),
    draftIds: () => new Set(sessionsList.filter(draftFor.has).map(s => s.id)),
    insertDividerAtEnd: () => {
      const s = currentSession()
      if (!s.activeLeafId) return
      handleAction({
        type: 'insert_context_divider',
        afterMessageId: s.activeLeafId,
      })
    },
    exportCurrentChat: (format) => {
      handleAction({ type: 'export_chat', format })
    },
    exportSelectedChats: (sessionIds, format) => {
      const idSet = new Set(sessionIds)
      const targets = sessionsList.filter((s) => idSet.has(s.id))
      if (targets.length === 0) return
      if (format === 'json') {
        triggerDownload(
          `noven-chats-${Date.now()}.json`,
          JSON.stringify({ version: 1, type: 'noven-chats', exportedAt: new Date().toISOString(), sessions: targets }, null, 2),
          'application/json;charset=utf-8',
        )
        return
      }
      const md = targets
        .map((s) => {
          const path = resolveActivePath(s.messages, s.activeLeafId, s.preferredChildByParent)
          const body = path
            .filter((m) => !m.isContextDivider)
            .map((m) => `### ${m.role === 'user' ? profile.nickname : m.modelName ?? s.config.modelName}\n\n${m.content}`)
            .join('\n\n')
          return `# ${s.title}\n\n${body}`
        })
        .join('\n\n---\n\n')
      triggerDownload(`noven-chats-${Date.now()}.md`, md, 'text/markdown;charset=utf-8')
    },
    exportCardsJson: (cardIds) => {
      const idSet = cardIds && cardIds.length > 0 ? new Set(cardIds) : null
      const selectedCards = idSet ? cardsList.filter((c) => idSet.has(c.id)) : cardsList
      const payload = {
        version: 1,
        type: 'noven-cards',
        exportedAt: new Date().toISOString(),
        cards: art.store(selectedCards).map(card => card.immersiveStage?.bundleId
          ? { ...card, immersiveStage: undefined } : card),
      }
      triggerDownload(
        `noven-cards-${Date.now()}.json`,
        JSON.stringify(payload, null, 2),
        'application/json;charset=utf-8',
      )
    },
    async importCardFile(file, fallbackKind = 'world') {
      const invalid = { ok: false, count: 0, error: getCopy(locale).cardInvalidFormat }
      try {
        const lower = file.name.toLowerCase()
        if (lower.endsWith('.zip')) {
          const { parseNovexCardZip } = await import('../utils/chatImporter')
          const bytes = new Uint8Array(await file.arrayBuffer())
          const imported = await parseNovexCardZip(bytes, file.name)
          return await commitImport(imported)
        }
        if (lower.endsWith('.png') || file.type === 'image/png') {
          const { extractCharaCardFromPng, parseImportedCardsJson: parseCards } = await import('../utils/chatImporter')
          const bytes = new Uint8Array(await file.arrayBuffer())
          const rawCharaJson = extractCharaCardFromPng(bytes)
          if (!rawCharaJson) return invalid
          const imported = parseCards(rawCharaJson, 'character')
          if (imported.length === 0) return invalid
          const pngCover = (await readArtImage(file))?.url
          return await commitImport(imported.map(c => ({ ...c, coverUrl: c.coverUrl || pngCover })))
        }
        if (lower.endsWith('.json')) {
          return await commitImport(parseImportedCardsJson(await file.text(), fallbackKind, file.name.replace(/\.json$/i, '')))
        }
        if (!/\.(docx|pdf|txt|md|markdown|csv)$/.test(lower) && !file.type.startsWith('text/')) return invalid
        const att = await readFileAsAttachment(file, `card-import-${Date.now()}-${nextId++}`)
        const body = (att.extractedText ?? att.textPreview ?? '').trim()
        if (!body) return invalid
        const baseName = file.name.replace(/\.[^.]+$/, '') || file.name
        const created = newCard({ kind: fallbackKind, name: baseName, summary: '', content: body },
          getCopy(locale).cardOutlineUngrouped)
        return await commitImport(created ? [created] : [])
      } catch {
        return invalid
      }
    },
    exportFullBackupJson: () => {
      const { restoreReceipt: _local, ...snapshot } = captureDb()
      const base = {
        version: 2,
        type: 'noven-full-backup',
        exportedAt: new Date().toISOString(),
        snapshot: structuredClone(snapshot),
        display: structuredClone(display),
        profile: structuredClone(profile),
      }
      void exportAllStageKv().then(
        (stageKv) => {
          triggerDownload(`noven-backup-${Date.now()}.json`, JSON.stringify({ ...base, stageKv }, null, 2), 'application/json;charset=utf-8')
        },
        (err) => {
          console.warn('[novex:backup] export aborted because stage_kv read failed:', err)
        },
      )
    },
    async parseLegacyConversationFile(file) {
      try {
        const { parseLegacyConversations } = await import('../utils/chatImporter')
        const conversations = await parseLegacyConversations({
          name: file.name,
          bytes: new Uint8Array(await file.arrayBuffer()),
        })
        return { ok: conversations.length > 0, conversations }
      } catch {
        return { ok: false, conversations: [] }
      }
    },
    async commitImportedConversations(imported) {
      if (imported.length === 0) return { ok: false, count: 0, titles: [] }
      const records: SessionRecord[] = imported.map(({ title, systemPrompt, config, storySettings, messages, activeLeafId, preferredChildByParent, updatedAtMs }) => ({
        id: `session-import-${crypto.randomUUID()}`,
        title,
        config: { ...defaultSessionConfig(locale), ...config, systemPrompt },
        storySettings,
        messages,
        activeLeafId,
        preferredChildByParent,
        updatedAtMs: updatedAtMs ?? Date.now(),
      }))
      // 导入内容在本机写入确认后才可成为当前故事，避免后续保存附言时把失败的导入写回。
      return writes.run(async () => {
        const original = currentSession()
        const failed = { ok: false, count: 0, titles: [] }
        try {
          const saved = captureDb(undefined, [...records, ...sessionsList], records[0].id)
          if (!(await saveDatabaseSnapshot(saved, true)).ok) return failed
        } catch { return failed }
        sessionsList.unshift(...records)
        if (currentSession() === original) {
          clearUndo()
          activeSessionId = records[0].id
          syncSessionToWeb('session_replace')
        }
        emitSnapshot()
        return { ok: true, count: records.length, titles: records.map(s => s.title) }
      })
    },
    async importLegacyConversationFile(file) {
      const parsed = await this.parseLegacyConversationFile(file)
      if (!parsed.ok) return { ok: false, count: 0, titles: [] }
      return this.commitImportedConversations(parsed.conversations)
    },
    importFullBackupJson: rawJson => writes.run(async () => {
      const failed = { ok: false, sessions: 0, cards: 0 }
      let parsed, next, restoredDisplay, restoredProfile
      try {
        parsed = parseFullBackup(rawJson)
        // 有外观时整份还原，不能把缺失的头像或背景从本机补回去。旧备份没有外观时不写该键。
        restoredDisplay = parsed.display && normalizeAppearance(parsed.display)
        restoredProfile = parsed.profile && { ...profile, ...parsed.profile }
        next = loadGlobalSettings(parsed.snapshot, restoredProfile ?? profile, locale, liveEndpoint)
        const entries = []
        // A restored provider can differ from the one trusted on this device.
        let local
        try { local = readForRestore(preferences) }
        catch { return { ...failed, storageError: true, preferencesError: 'preferences' as const } }
        if (local.enabled) entries.push({ key: MEMORY_KEY, value: { ...local, enabled: false } })
        if (restoredDisplay) entries.push({ key: DISPLAY_STORAGE_KEY, value: restoredDisplay })
        if (restoredProfile) entries.push({ key: PROFILE_STORAGE_KEY, value: restoredProfile })
        const saved = { ...parsed.snapshot, ...next }
        const stage = parsed.stage
        const result = await preferences.restore(entries, restoreReceipt =>
          restoreDatabaseSnapshot({ ...saved, restoreReceipt }, stage))
        if (result === 'database') return { ...failed, storageError: true }
        if (result !== 'saved') return { ...failed, storageError: true, preferencesError: result }
      } catch { return failed }
      // 只在同一笔存档得到确认后切换。读取或写入失败都不打断正在进行的故事。
      stopAllRuns()
      clearUndo()
      heroGreetings.clear()
      stageUndoBySession.clear()
      settings = next
      sharedMemory = readMemory(preferences)
      const snap = parsed.snapshot
      sessionsList.splice(0, sessionsList.length, ...snap.sessions)
      unpackEditions(snap.cards, sessionsList)
      cardsList = art.read(snap.cards)
      activeSessionId = snap.activeSessionId
      if (restoredProfile) profile = restoredProfile
      if (restoredDisplay) publishDisplay(restoredDisplay)
      syncSessionToWeb('session_replace')
      emitSnapshot()
      return { ok: true, sessions: sessionsList.length, cards: cardsList.length }
    }),
    loadStressSession200k: () => {
      stopActiveRun()
      clearUndo()
      const totalMsgs = 120
      const baseTime = Date.now() - totalMsgs * 15_000
      const zhBlock =
        '在构建超过二十万字符的超长对话流时，每一帧流式输出都不能引起整棵消息树的重算或视口全量重排。我们通过结构版本号锁定历史节点引用，只让最末尾一条回答参与增量解析与柔和擦除；同时利用滑动渲染窗口与高度隔离，使中段历史翻阅与拖动依旧轻快跟手。\n\n| 优化策略 | 作用位置 | 收益 |\n|---|---|---|\n| 拓扑版本号缓存 | 消息树与分支索引 | 0 帧内重复建树开销 |\n| 滑动窗口渲染 | 历史消息视口 | 首屏与滚动零卡顿 |'
      const enBlock =
        'When handling conversations exceeding 200k characters, every streaming frame must avoid recomputing the full message tree or triggering whole-document layout invalidation. Structural versioning keeps earlier branches referentially identical so React.memo skips untouched turns while windowed rendering keeps scrolling responsive.\n\n```ts\nexport const windowBudget = { initial: 40, step: 30, cacheHits: true }\n```'
      const longUserFiller =
        '这是一条用于测试 200k 超长上下文性能与滚动手感的提问记录，包含多轮排版、表格卡片与长段正文内容，用来验证首屏加载、上拉定位与末尾流式吐字是否依然顺滑不卡顿。'.repeat(
          10,
        )
      const longAssistantBody = `${zhBlock}\n\n${zhBlock}\n\n${enBlock}\n\n${zhBlock}\n\n${zhBlock}\n\n${enBlock}\n\n${zhBlock}`

      const stressMessages: ChatMessage[] = []
      let parentId: string | null = null
      for (let i = 0; i < totalMsgs; i++) {
        const isUser = i % 2 === 0
        const turnNo = Math.floor(i / 2) + 1
        const msgId = `stress-${nextId++}`
        stressMessages.push({
          id: msgId,
          parentId,
          role: isUser ? 'user' : 'assistant',
          modelName: isUser ? undefined : currentSession().config.modelName,
          content: isUser
            ? `[第 ${turnNo} 轮压测提问] ${longUserFiller}`
            : `### 第 ${turnNo} 轮长文响应摘要\n\n${longAssistantBody}`,
          phase: isUser ? undefined : 'done',
          durationMs: isUser ? undefined : 1400,
          createdAtMs: baseTime + i * 15_000,
        })
        parentId = msgId
      }

      const stressSession: SessionRecord = {
        id: `session-stress-${nextId++}`,
        title: locale === 'zh' ? '200k 超长压测会话' : '200k Stress Session',
        config: { ...currentSession().config },
        messages: stressMessages,
        activeLeafId: parentId,
        preferredChildByParent: {},
        updatedAtMs: Date.now(),
      }
      sessionsList.unshift(stressSession)
      activeSessionId = stressSession.id
      syncSessionToWeb('session_replace')
      commitChange()
    },
    toggleSessionCard: async (id, sessionId) => {
      const story = storyFor(sessionId)
      const action = story?.mountedCardIds?.includes(id) ? 'unmount' : 'mount'
      return (await commit({ action, id }, story)).status === 'ok'
    },
    syncSessionCardSnapshot: async (id, sessionId) =>
      (await commit({ action: 'pull', id }, storyFor(sessionId))).status === 'ok',
    pushSessionCardToLibrary: async (id, sessionId) =>
      (await commit({ action: 'push', id }, storyFor(sessionId))).status === 'ok',
    saveSessionCardAsNew: async (id, sessionId) =>
      (await commit({ action: 'copy', id, suffix: locale === 'zh' ? '（副本）' : ' (Copy)' }, storyFor(sessionId))).card ?? null,
    undoSessionStageEdit: async () => {
      const story = currentSession()
      const stack = stageUndoBySession.get(story.id)
      const entry = stack?.at(-1)
      if (!entry) return false
      const original = story.mountedCardSnapshots?.[entry.cardId]
      if (!original || !same(original.immersiveStage, entry.next)) return false
      const result = await commit({ action: 'stage', original, stage: entry.stage }, story)
      if (result.status !== 'ok') return false
      if (stack?.at(-1) === entry) stack.pop()
      emitSnapshot()
      return true
    },
    addSessionStageAssets: async files => {
      const options = { story: currentSession(), cards: cardsList, commit }
      const owner = stageTarget(options)
      if (!owner) return []
      return saveAssets(options, owner.id, files)
    },
    retryMemoryDistill: (messageId) => {
      void distillSessionMemory(currentSession().id, messageId)
    },
    upsertSessionMemoryNode: (draft) => {
      const targetSession = currentSession()
      const title = draft.title.trim()
      const body = draft.body.trim()
      if (!title || !body) return
      const list = [...(targetSession.memoryTreeNodes ?? [])]
      const idx = draft.id ? list.findIndex((n) => n.id === draft.id) : -1
      const cleanChannel = draft.channelId?.trim() || undefined
      const nextNode: MemoryTreeNode = {
        id: idx >= 0 ? list[idx].id : `mem-${Date.now()}-${nextId++}`,
        title,
        body,
        routing: draft.routing ?? 'triggered',
        triggers: draft.triggers && draft.triggers.length > 0 ? draft.triggers : undefined,
        sourceMessageId: idx >= 0 ? list[idx].sourceMessageId : undefined,
        ...(cleanChannel ? { channelId: cleanChannel } : idx >= 0 && list[idx].channelId ? { channelId: list[idx].channelId } : {}),
        createdAtMs: idx >= 0 ? list[idx].createdAtMs : Date.now(),
      }
      if (idx >= 0) list[idx] = nextNode
      else list.push(nextNode)
      targetSession.memoryTreeNodes = list
      targetSession.updatedAtMs = Date.now()
      commitChange()
    },
    deleteSessionMemoryNode: (nodeId) => {
      const targetSession = currentSession()
      targetSession.memoryTreeNodes = (targetSession.memoryTreeNodes ?? []).filter(
        (n) => n.id !== nodeId,
      )
      targetSession.updatedAtMs = Date.now()
      commitChange()
    },
    duplicateCard: async (id, name) => {
      const source = cardsList.find(c => c.id === id)
      if (!source) return
      const result = await commitImport(art.store([{ ...cloneCardSnapshot(source), name, updatedAtMs: Date.now() }]))
      return result.ok ? cardsList.find(c => c.id === result.firstId) : undefined
    },
    deleteCard: cardId => writes.run(async () => {
      const card = cardsList.find(c => c.id === cardId)
      if (!card) return false
      const ok = await removeFromLibrary(card, () => cardsList, sessionsList, next => { cardsList = next },
        (next, stories) => writeNow(true, art.store(next), stories), art.get(cardId))
      if (ok) art.remove(cardId)
      emitSnapshot()
      return ok
    }),
    updateCard: async (id, change, original = cardsList.find(c => c.id === id)) =>
      original && original.id === id ? (await commit({ action: 'edit', original, change })).status : 'changed',
    patchStageState: (patch) => {
      const cur = currentSession()
      cur.stageState = accumulateStagePatch(cur.stageState ?? {}, patch)
      cur.updatedAtMs = Date.now()
      commitChange()
    },
    startWorkWithCard: (cardId, kind = 'character') => {
      const target = cardId ? cardsList.find((c) => c.id === cardId) : undefined
      clearUndo()
      const now = Date.now()
      const baseCfg = defaultSessionConfig(locale)
      const introId = `work-card-intro-${nextId++}`
      const isEdit = Boolean(target)
      const kindLabel = kind === 'world' ? (locale === 'zh' ? '世界卡' : 'world card') : (locale === 'zh' ? '角色卡' : 'character card')
      const introText = locale === 'zh'
        ? `我们来做一张**${kindLabel}**。你想从哪里开始？`
        : `Let's make a **${kindLabel}**. Where would you like to begin?`
      const askQuestion = !isEdit
        ? {
            question: locale === 'zh' ? '先选一个大致方向：' : 'Pick a starting vibe:',
            options:
              locale === 'zh'
                ? ['现代都市 / 日常', '奇幻 / 异世界', '科幻 / 悬疑', '我有现成灵感，直接说']
                : ['Modern / Slice of Life', 'Fantasy / Lore', 'Sci-Fi / Mystery', 'I have my own idea'],
          }
        : undefined
      const created: SessionRecord = {
        id: `session-${nextId++}`,
        title:
          isEdit && target
            ? locale === 'zh'
              ? `改卡 · ${target.name}`
              : `Edit · ${target.name}`
            : locale === 'zh'
              ? `新建${kindLabel}`
              : `New ${kindLabel}`,
        config: { ...baseCfg },
        storySettings: { sessionMode: 'work' },
        editingCardId: target?.id,
        mountedCardIds: target ? [target.id] : [],
        mountedCardSnapshots: target ? { [target.id]: cloneCardSnapshot(target) } : undefined,
        messages: isEdit ? [] : [
          {
            id: introId,
            parentId: null,
            role: 'assistant',
            modelName: replyMode === 'live' && liveEndpoint.modelId.trim() ? liveEndpoint.modelId.trim() : baseCfg.modelName,
            content: introText,
            createdAtMs: now,
            phase: 'done',
            ...(askQuestion ? { askQuestion } : {}),
          },
        ],
        activeLeafId: isEdit ? null : introId,
        preferredChildByParent: {},
        updatedAtMs: now,
      }
      sessionsList.unshift(created)
      activeSessionId = created.id
      syncSessionToWeb('session_replace')
      commitChange()
    },
    startChatWithCard: (cardId) => {
      const target = cardsList.find((c) => c.id === cardId)
      if (!target) return
      clearUndo()
      const now = Date.now()
      const baseCfg = defaultSessionConfig(locale)
      // [设计意图] 开局只看卡面和名字。空对话直接展示挂载卡，不再伪造助手消息。
      // 设定只走原有模块规则。旧开场保留原文，不能靠重写存档清理旧版生成的内容。
      const created: SessionRecord = {
        id: `session-${nextId++}`,
        title:
          locale === 'zh'
            ? target.kind === 'world'
              ? `${target.name} · 探索`
              : `与${target.name}的故事`
            : `${target.name} · Story`,
        config: { ...baseCfg },
        storySettings: {
          ...(target.defaults ?? {}),
        },
        messages: [],
        activeLeafId: null,
        preferredChildByParent: {},
        mountedCardIds: [target.id],
        mountedCardSnapshots: { [target.id]: cloneCardSnapshot(target) },
        updatedAtMs: now,
      }
      sessionsList.unshift(created)
      activeSessionId = created.id
      syncSessionToWeb('session_replace')
      commitChange()
    },
    resetDatabaseToDemo: async () => {
      stopAllRuns()
      clearUndo()
      heroGreetings.clear()
      await clearDatabaseSnapshot()
      settings = loadGlobalSettings(null, profile, locale)
      postToHost({ type: 'update_background_policy', policy: settings.backgroundPolicy })
      const freshSessions = buildStarterSessions(locale)
      sessionsList.splice(0, sessionsList.length, ...freshSessions)
      activeSessionId = sessionsList[0].id
      cardsList = art.read([])
      syncSessionToWeb('session_replace')
      commitChange()
    },
  }
}
