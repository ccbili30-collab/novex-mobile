import { useRef, useSyncExternalStore } from 'react'
import type {
  ChatMessage,
  DisplayPreferences,
  HostToWebEvent,
  SessionConfig,
  SessionStorySettings,
  ThemeMode,
  ToolStep,
  TurnPhase,
} from '../bridge/protocol'
import { MESSAGES, type Locale } from '../i18n/locales'
import {
  normalizeLinearMessages,
  parentKeyOf,
  resolveActivePath,
} from './messageTree'
import {
  appendTextSegment,
  appendThinkingSegment,
  appendToolSegment,
} from '../runtime/toolLoopPolicy'

export interface ChatStoreState {
  theme: ThemeMode
  locale: Locale
  sessionId: string
  sessionTitle: string
  systemPrompt: string
  config: SessionConfig
  storySettings: SessionStorySettings
  display: DisplayPreferences
  messages: ChatMessage[]
  activeLeafId: string | null
  preferredChildByParent: Record<string, string>
  treeVersion: number
  searchQuery: string
  canUndoDelete: boolean
}

export interface ChatStoreOptions {
  scheduleFrame?: (flush: () => void) => void
  now?: () => number
  /** Smoothly paces large upstream text bursts across animation frames (defaults to true in browser). */
  paceStreaming?: boolean
}

export interface ChatStore {
  getState: () => ChatStoreState
  subscribe: (listener: () => void) => () => void
  applyEvent: (event: HostToWebEvent) => void
  flush: () => void
}

export function defaultSessionConfig(locale: Locale = 'zh'): SessionConfig {
  return {
    modelName: 'deepseek-chat',
    systemPrompt: MESSAGES[locale].defaultSystemPrompt,
    temperature: 0.7,
    maxContextMessages: 0,
    showUsageMeta: true,
  }
}

// Older hosts own the theme and send only these four display fields.
const legacyDisplayDefaults: DisplayPreferences = {
  visualStyle: 'pure-modern',
  fontFamily: 'sans',
  fontSize: 'md',
  chatLayout: 'editorial',
}

const DEFAULT_CUSTOM_ACCENT_RGB = 0x18D6A0

export function defaultDisplayPreferences(): DisplayPreferences {
  return {
    ...legacyDisplayDefaults,
    themePreference: 'light',
    accentPreset: 'mint',
    customAccentHex: '#' + DEFAULT_CUSTOM_ACCENT_RGB.toString(16).toUpperCase(),
    chatBgMaskEnabled: true,
    chatBgMaskTone: 'white',
    chatBgTextTone: 'auto',
    chatBgBlur: 4,
    chatBgScrim: 0.72,
    lineSpacing: 1.74,
    letterSpacing: 0.01,
  }
}

function defaultScheduleFrame(flush: () => void): void {
  if (typeof globalThis.requestAnimationFrame === 'function') {
    globalThis.requestAnimationFrame(() => flush())
    return
  }
  globalThis.setTimeout(flush, 16)
}

function isThinkingPhase(phase: TurnPhase | undefined): boolean {
  return phase === 'connecting' || phase === 'thinking' || phase === 'retrying'
}

export function createChatStore(options: ChatStoreOptions = {}): ChatStore {
  const scheduleFrame = options.scheduleFrame ?? defaultScheduleFrame
  const now = options.now ?? (() => Date.now())
  const enablePacing =
    options.paceStreaming ??
    (typeof globalThis.requestAnimationFrame === 'function' && options.scheduleFrame === undefined)

  const initialConfig = defaultSessionConfig('zh')
  let state: ChatStoreState = {
    theme: 'light',
    locale: 'zh',
    sessionId: 'default',
    sessionTitle: MESSAGES.zh.previewTitle,
    systemPrompt: initialConfig.systemPrompt,
    config: initialConfig,
    storySettings: {},
    display: defaultDisplayPreferences(),
    messages: [],
    activeLeafId: null,
    preferredChildByParent: {},
    treeVersion: 0,
    searchQuery: '',
    canUndoDelete: false,
  }

  const listeners = new Set<() => void>()
  const pendingTextDeltas = new Map<string, string>()
  const pendingThinkingDeltas = new Map<string, string>()
  const thinkingStartedAt = new Map<string, number>()
  const deferredFinishes = new Map<string, Extract<HostToWebEvent, { type: 'turn_finish' }>>()
  let frameScheduled = false
  let frameGen = 0

  const emit = (): void => {
    for (const listener of listeners) {
      listener()
    }
  }

  const clearPendingBuffers = (): void => {
    pendingTextDeltas.clear()
    pendingThinkingDeltas.clear()
    thinkingStartedAt.clear()
    deferredFinishes.clear()
    frameScheduled = false
    frameGen++
  }

  const updateMessage = (
    messageId: string,
    updater: (message: ChatMessage, timestamp: number) => ChatMessage,
  ): boolean => {
    const index = state.messages.findIndex((item) => item.id === messageId)
    if (index < 0) return false
    const timestamp = now()
    const nextMessages = state.messages.slice()
    nextMessages[index] = updater(nextMessages[index], timestamp)
    state = { ...state, messages: nextMessages }
    return true
  }

  const applyTurnFinishImmediate = (event: Extract<HostToWebEvent, { type: 'turn_finish' }>): void => {
    const changed = updateMessage(event.messageId, (message, timestamp) => {
      const startedAt = thinkingStartedAt.get(event.messageId)
      const resolvedThinkingDuration =
        event.thinkingDurationMs ??
        message.thinkingDurationMs ??
        (startedAt !== undefined ? Math.max(0, timestamp - startedAt) : undefined)
      thinkingStartedAt.delete(event.messageId)

      return {
        ...message,
        phase: event.status,
        phaseStartedAtMs: timestamp,
        errorMessage: event.errorMessage,
        durationMs: event.durationMs ?? Math.max(0, timestamp - message.createdAtMs),
        thinkingDurationMs: resolvedThinkingDuration,
        modelName: event.modelName ?? message.modelName,
        usage: event.usage ?? message.usage,
        askQuestion: event.askQuestion ?? message.askQuestion,
        ephemeralDisplaySuffix: event.ephemeralDisplaySuffix ?? message.ephemeralDisplaySuffix,
      }
    })
    if (changed) emit()
  }

  const flush = (drainAll = true): void => {
    frameScheduled = false
    frameGen++
    if (pendingTextDeltas.size === 0 && pendingThinkingDeltas.size === 0) {
      if (deferredFinishes.size > 0) {
        const ready = Array.from(deferredFinishes.values())
        deferredFinishes.clear()
        for (const ev of ready) applyTurnFinishImmediate(ev)
      }
      return
    }

    const textBatch = new Map<string, string>()
    for (const [id, queued] of pendingTextDeltas.entries()) {
      if (drainAll || !enablePacing || queued.length <= 8) {
        textBatch.set(id, queued)
        pendingTextDeltas.delete(id)
      } else {
        // Strictly capped human-comfortable streaming speed (~150-450 chars/sec) so coarse
        // upstream chunks (e.g. OpenRouter/Gemini 300-600 char bursts) ALWAYS glide smoothly.
        const maxPerFrame =
          queued.length <= 80 ? 3 : queued.length <= 300 ? 5 : queued.length <= 800 ? 8 : 12
        let take = Math.min(queued.length, maxPerFrame)
        const lastCode = queued.charCodeAt(take - 1)
        if (take < queued.length && lastCode >= 0xd800 && lastCode <= 0xdbff) {
          take += 1
        }
        textBatch.set(id, queued.slice(0, take))
        const rest = queued.slice(take)
        if (rest.length > 0) pendingTextDeltas.set(id, rest)
        else pendingTextDeltas.delete(id)
      }
    }
    const thinkingBatch = new Map(pendingThinkingDeltas)
    pendingThinkingDeltas.clear()

    const timestamp = now()
    let changed = false

    const nextMessages = state.messages.map((message) => {
      const addThinking = thinkingBatch.get(message.id)
      const addText = textBatch.get(message.id)
      if (!addThinking && !addText) return message

      changed = true
      let nextPhase = message.phase
      let nextPhaseStartedAt = message.phaseStartedAtMs
      let nextThinking = message.thinking ?? ''
      let nextThinkingDuration = message.thinkingDurationMs

      if (addThinking) {
        nextThinking += addThinking
        if (!thinkingStartedAt.has(message.id)) {
          thinkingStartedAt.set(message.id, timestamp)
        }
        if (nextPhase === 'connecting' || nextPhase === 'retrying' || !nextPhase) {
          nextPhase = 'thinking'
          nextPhaseStartedAt = timestamp
        }
      }

      let nextContent = message.content
      if (addText) {
        nextContent += addText
        if (
          nextPhase === 'connecting' ||
          nextPhase === 'thinking' ||
          nextPhase === 'retrying' ||
          nextPhase === 'tool_running' ||
          !nextPhase
        ) {
          if (nextThinkingDuration === undefined && thinkingStartedAt.has(message.id)) {
            nextThinkingDuration = Math.max(
              0,
              timestamp - (thinkingStartedAt.get(message.id) ?? timestamp),
            )
          }
          nextPhase = 'streaming'
          nextPhaseStartedAt = timestamp
        }
      }

      let nextSegments = message.segments
      if (addThinking) nextSegments = appendThinkingSegment(nextSegments, addThinking)
      if (addText) nextSegments = appendTextSegment(nextSegments, addText)

      return {
        ...message,
        thinking: addThinking ? nextThinking : message.thinking,
        thinkingDurationMs: nextThinkingDuration,
        content: nextContent,
        ...(nextSegments && nextSegments.length > 0 ? { segments: nextSegments } : {}),
        phase: nextPhase,
        phaseStartedAtMs: nextPhaseStartedAt,
      }
    })

    if (changed) {
      state = { ...state, messages: nextMessages }
      emit()
    }

    if (deferredFinishes.size > 0) {
      for (const [id, ev] of Array.from(deferredFinishes.entries())) {
        if (!pendingTextDeltas.has(id)) {
          deferredFinishes.delete(id)
          applyTurnFinishImmediate(ev)
        }
      }
    }

    if (pendingTextDeltas.size > 0 || pendingThinkingDeltas.size > 0) {
      requestFlush()
    }
  }

  const requestFlush = (): void => {
    if (frameScheduled) return
    frameScheduled = true
    const gen = ++frameGen
    scheduleFrame(() => {
      if (gen !== frameGen) return
      flush(false)
    })
  }

  const resolveLeafFrom = (
    nodes: readonly ChatMessage[],
    requestedLeaf: string | null | undefined,
    preferred: Record<string, string>,
  ): string | null => {
    if (nodes.length === 0) return null
    const path = resolveActivePath(nodes, requestedLeaf ?? null, preferred)
    return path.length > 0 ? path[path.length - 1].id : null
  }

  const applyEvent = (event: HostToWebEvent): void => {
    switch (event.type) {
      case 'init': {
        clearPendingBuffers()
        const normalized = normalizeLinearMessages(event.messages)
        const preferred = event.preferredChildByParent ?? {}
        const mergedConfig: SessionConfig = {
          ...defaultSessionConfig(event.locale),
          ...event.config,
          systemPrompt: event.config?.systemPrompt ?? event.systemPrompt,
        }
        state = {
          theme: event.theme,
          locale: event.locale,
          sessionId: event.sessionId,
          sessionTitle: event.sessionTitle,
          systemPrompt: mergedConfig.systemPrompt,
          config: mergedConfig,
          storySettings: event.storySettings ?? {},
          display: {
            ...legacyDisplayDefaults,
            ...event.display,
          },
          messages: normalized,
          activeLeafId: resolveLeafFrom(normalized, event.activeLeafId, preferred),
          preferredChildByParent: preferred,
          treeVersion: state.treeVersion + 1,
          searchQuery: '',
          canUndoDelete: false,
        }
        emit()
        break
      }

      case 'theme': {
        if (state.theme === event.theme && state.display.themePreference === event.theme) return
        state = { ...state, theme: event.theme, display: { ...state.display, themePreference: event.theme } }
        emit()
        break
      }

      case 'story_settings_updated':
        state = { ...state, storySettings: event.storySettings }
        emit()
        break

      case 'locale': {
        if (state.locale === event.locale) return
        const prevDefault = MESSAGES[state.locale].defaultSystemPrompt
        const nextDefault = MESSAGES[event.locale].defaultSystemPrompt
        const shouldSwapPrompt = state.systemPrompt === prevDefault
        const nextPrompt = shouldSwapPrompt ? nextDefault : state.systemPrompt
        state = {
          ...state,
          locale: event.locale,
          systemPrompt: nextPrompt,
          config: { ...state.config, systemPrompt: nextPrompt },
        }
        emit()
        break
      }

      case 'session_replace': {
        clearPendingBuffers()
        const normalized = normalizeLinearMessages(event.messages)
        const preferred = event.preferredChildByParent ?? {}
        const mergedConfig: SessionConfig = {
          ...state.config,
          ...event.config,
          systemPrompt: event.config?.systemPrompt ?? event.systemPrompt,
        }
        state = {
          ...state,
          sessionId: event.sessionId,
          sessionTitle: event.sessionTitle,
          systemPrompt: mergedConfig.systemPrompt,
          config: mergedConfig,
          storySettings: event.storySettings ?? {},
          messages: normalized,
          activeLeafId: resolveLeafFrom(normalized, event.activeLeafId, preferred),
          preferredChildByParent: preferred,
          treeVersion: state.treeVersion + 1,
          canUndoDelete: event.canUndoDelete ?? false,
        }
        emit()
        break
      }

      case 'user_message': {
        flush()
        const existing = state.messages.findIndex((m) => m.id === event.message.id)
        const nextMessages = state.messages.slice()
        if (existing >= 0) {
          nextMessages[existing] = event.message
          state = { ...state, messages: nextMessages, treeVersion: state.treeVersion + 1 }
        } else {
          const parentId =
            event.message.parentId !== undefined
              ? event.message.parentId
              : state.activeLeafId
          const inserted: ChatMessage = { ...event.message, parentId }
          nextMessages.push(inserted)
          state = {
            ...state,
            messages: nextMessages,
            activeLeafId: inserted.id,
            preferredChildByParent: {
              ...state.preferredChildByParent,
              [parentKeyOf(parentId)]: inserted.id,
            },
            treeVersion: state.treeVersion + 1,
          }
        }
        emit()
        break
      }

      case 'assistant_start': {
        flush()
        const timestamp = now()
        const initialPhase = event.phase ?? 'connecting'

        if (event.appendToMessageId) {
          const idx = state.messages.findIndex((m) => m.id === event.appendToMessageId)
          if (idx >= 0) {
            const nextMessages = state.messages.slice()
            const existingMsg = nextMessages[idx]
            nextMessages[idx] = {
              ...existingMsg,
              phase: initialPhase,
              phaseStartedAtMs: timestamp,
              phaseDetail: event.phaseDetail,
              errorMessage: undefined,
            }
            state = {
              ...state,
              messages: nextMessages,
              activeLeafId: resolveLeafFrom(
                nextMessages,
                existingMsg.id,
                state.preferredChildByParent,
              ),
            }
            emit()
            break
          }
        }

        if (initialPhase === 'thinking') {
          thinkingStartedAt.set(event.messageId, timestamp)
        }
        const existing = state.messages.findIndex((m) => m.id === event.messageId)
        const parentId =
          event.parentId !== undefined
            ? event.parentId
            : existing >= 0
              ? state.messages[existing].parentId
              : state.activeLeafId

        const created: ChatMessage = {
          id: event.messageId,
          parentId,
          role: 'assistant',
          content: '',
          modelName: event.modelName ?? state.config.modelName,
          ...(event.channelId ? { channelId: event.channelId } : {}),
          phase: initialPhase,
          phaseStartedAtMs: timestamp,
          phaseDetail: event.phaseDetail,
          createdAtMs: event.createdAtMs ?? timestamp,
        }
        const nextMessages = state.messages.slice()
        if (existing >= 0) {
          nextMessages[existing] = created
        } else {
          nextMessages.push(created)
        }
        state = {
          ...state,
          messages: nextMessages,
          activeLeafId: created.id,
          preferredChildByParent: {
            ...state.preferredChildByParent,
            [parentKeyOf(parentId)]: created.id,
          },
          treeVersion: state.treeVersion + 1,
        }
        emit()
        break
      }

      case 'turn_phase': {
        flush()
        const changed = updateMessage(event.messageId, (message, timestamp) => {
          const startedAt = event.startedAtMs ?? timestamp
          let nextThinkingDuration = message.thinkingDurationMs
          if (event.phase === 'thinking' && !thinkingStartedAt.has(event.messageId)) {
            thinkingStartedAt.set(event.messageId, startedAt)
          } else if (
            !isThinkingPhase(event.phase) &&
            nextThinkingDuration === undefined &&
            thinkingStartedAt.has(event.messageId)
          ) {
            nextThinkingDuration = Math.max(
              0,
              startedAt - (thinkingStartedAt.get(event.messageId) ?? startedAt),
            )
          }
          return {
            ...message,
            phase: event.phase,
            phaseStartedAtMs: startedAt,
            phaseDetail: event.detail,
            thinkingDurationMs: nextThinkingDuration,
          }
        })
        if (changed) emit()
        break
      }

      case 'thinking_delta': {
        if (!event.delta) return
        pendingThinkingDeltas.set(
          event.messageId,
          (pendingThinkingDeltas.get(event.messageId) ?? '') + event.delta,
        )
        requestFlush()
        break
      }

      case 'text_delta': {
        if (!event.delta) return
        pendingTextDeltas.set(
          event.messageId,
          (pendingTextDeltas.get(event.messageId) ?? '') + event.delta,
        )
        requestFlush()
        break
      }

      case 'tool_event': {
        flush()
        const changed = updateMessage(event.messageId, (message, timestamp) => {
          const existingTools: ToolStep[] = message.tools ? message.tools.slice() : []
          const idx = existingTools.findIndex((s) => s.id === event.step.id)
          if (idx >= 0) {
            existingTools[idx] = event.step
          } else {
            existingTools.push(event.step)
          }
          const nextPhase: TurnPhase =
            event.step.status === 'awaiting_approval'
              ? 'awaiting_approval'
              : event.step.status === 'running'
                ? 'tool_running'
                : message.phase ?? 'tool_running'
          const nextSegments = appendToolSegment(message.segments, event.step.id)
          return {
            ...message,
            tools: existingTools,
            segments: nextSegments,
            phase: nextPhase,
            phaseStartedAtMs: timestamp,
            phaseDetail: event.step.label,
          }
        })
        if (changed) emit()
        break
      }

      case 'frame_patch': {
        flush()
        const changed = updateMessage(event.messageId, (message) => {
          const existingFrames = message.frames ? message.frames.slice() : []
          const idx = existingFrames.findIndex((f) => f.id === event.frame.id)
          if (idx >= 0) {
            existingFrames[idx] = event.frame
          } else {
            existingFrames.push(event.frame)
          }
          return { ...message, frames: existingFrames }
        })
        if (changed) emit()
        break
      }

      case 'stage_update': {
        const changed = updateMessage(event.messageId, (message) => ({
          ...message,
          ...(event.stageToolCalls !== undefined ? { stageToolCalls: event.stageToolCalls } : {}),
          ...(event.stageStatePatch !== undefined ? { stageStatePatch: event.stageStatePatch } : {}),
          ...(event.attachments !== undefined ? { attachments: event.attachments } : {}),
        }))
        if (changed) emit()
        break
      }

      case 'turn_finish': {
        if (
          enablePacing &&
          event.status === 'done' &&
          (pendingTextDeltas.get(event.messageId)?.length ?? 0) > 10
        ) {
          const msg = state.messages.find((m) => m.id === event.messageId)
          const frozenDuration =
            event.durationMs ?? (msg ? Math.max(0, now() - msg.createdAtMs) : undefined)
          deferredFinishes.set(event.messageId, { ...event, durationMs: frozenDuration })
          requestFlush()
          break
        }
        flush(true)
        applyTurnFinishImmediate(event)
        break
      }

      case 'message_updated': {
        flush()
        const changed = updateMessage(event.messageId, (message) => ({
          ...message,
          content: event.content,
          edited: event.edited ?? true,
        }))
        if (changed) emit()
        break
      }

      case 'branch_switched': {
        flush()
        const nextPreferred = event.preferredChildByParent ?? state.preferredChildByParent
        state = {
          ...state,
          activeLeafId: resolveLeafFrom(state.messages, event.activeLeafId, nextPreferred),
          preferredChildByParent: nextPreferred,
          treeVersion: state.treeVersion + 1,
        }
        emit()
        break
      }

      case 'messages_replaced': {
        clearPendingBuffers()
        const normalized = normalizeLinearMessages(event.messages)
        const nextPreferred = event.preferredChildByParent ?? state.preferredChildByParent
        state = {
          ...state,
          messages: normalized,
          activeLeafId: resolveLeafFrom(normalized, event.activeLeafId, nextPreferred),
          preferredChildByParent: nextPreferred,
          treeVersion: state.treeVersion + 1,
          canUndoDelete: event.canUndoDelete ?? state.canUndoDelete,
        }
        emit()
        break
      }

      case 'config_updated': {
        const nextConfig: SessionConfig = {
          ...state.config,
          ...event.config,
        }
        state = {
          ...state,
          config: nextConfig,
          systemPrompt: nextConfig.systemPrompt,
        }
        emit()
        break
      }

      case 'display_updated': {
        const nextDisplay: DisplayPreferences = {
          ...state.display,
          ...event.display,
        }
        state = {
          ...state,
          display: nextDisplay,
        }
        emit()
        break
      }

      case 'search_updated': {
        if (state.searchQuery === event.query) return
        state = { ...state, searchQuery: event.query }
        emit()
        break
      }
      case 'memory_distill_updated': {
        state = {
          ...state,
          messages: state.messages.map((m) =>
            m.id === event.messageId ? { ...m, memoryDistill: event.memoryDistill } : m,
          ),
        }
        emit()
        break
      }
    }
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    applyEvent,
    flush,
  }
}

export type ShellStoreState = Pick<
  ChatStoreState,
  'locale' | 'theme' | 'sessionId' | 'sessionTitle' | 'config' | 'display'
>

export function useChatStore(store: ChatStore): ChatStoreState {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState)
}

export function useChatStoreSelector<T>(
  store: ChatStore,
  selector: (state: ChatStoreState) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const cacheRef = useRef<{ has: boolean; value: T }>({ has: false, value: undefined as T })
  const getSnapshot = () => {
    const next = selector(store.getState())
    if (cacheRef.current.has && isEqual(cacheRef.current.value, next)) {
      return cacheRef.current.value
    }
    cacheRef.current = { has: true, value: next }
    return next
  }
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot)
}
