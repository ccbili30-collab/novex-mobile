import type { ContextCard, DisplayPreferences, UserProfile } from '../bridge/protocol'
import { cardModules, cardRows, cardRules, cardStage, cardTags, fillMissingFields, restoreSessionCards } from '../folio/cardFile'
import { validFolio, type StoredCard } from '../folio/shelf'
import type { PersistedDatabaseSnapshot, PersistedSessionRecord } from './localDb'

type Row = Record<string, unknown>
const row = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown): v is string => typeof v === 'string'
const identifier = (v: unknown): v is string => text(v) && !!v.trim() && !Object.hasOwn(Object.prototype, v)

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid backup')
}
function unique(list: unknown): asserts list is Array<Row & { id: string }> {
  check(Array.isArray(list))
  const ids = new Set<string>()
  for (const el of list) {
    check(row(el) && identifier(el.id) && !ids.has(el.id))
    ids.add(el.id)
  }
}

// 可选字段允许旧版本不提供。提供了就必须与使用它的读取路径类型相符。
function fields(value: unknown, strings: string[], numbers: string[] = [], flags: string[] = []) {
  if (value === undefined) return
  check(row(value))
  for (const k of strings) check(value[k] === undefined || text(value[k]))
  for (const k of numbers) check(value[k] === undefined || Number.isFinite(value[k]))
  for (const k of flags) check(value[k] === undefined || typeof value[k] === 'boolean')
}
function strings(values: unknown) {
  if (values !== undefined) check(Array.isArray(values) && values.every(text))
}
function objects(values: unknown, verify: (value: Row) => void) {
  if (values === undefined) return
  check(Array.isArray(values))
  for (const value of values) { check(row(value)); verify(value) }
}
function storyFields(value: unknown) {
  if (value === undefined) return
  check(row(value))
  fields(value, ['personaId', 'userDisplayName', 'userPersonaBio', 'userAvatarOverride', 'assistantDisplayName',
    'assistantAvatarOverride', 'sessionBgUrl', 'sessionBgMaskTone', 'sessionBgTextTone', 'chatLayout',
    'textStylePrompt', 'perTurnPrompt', 'thinkingEffort', 'sessionMode'],
  ['compactionKeepRecent', 'sessionBgLuminance', 'sessionBgScrim', 'sessionBgBlur', 'autoMemoryEveryTurns'],
  ['sessionBgMaskEnabled', 'showRoleHeader', 'diceInjectionEnabled', 'ledgerInjectionEnabled', 'thinkingEnabled',
    'webSearchEnabled', 'autoSyncCardToLibrary'])
  fields(value.realityInjection, [], [], ['enabled', 'injectTime', 'injectTimezoneLocale', 'injectNetworkIp',
    'injectDeviceScreen', 'injectBatteryNetwork'])
}
function messageFields(m: Row) {
  fields(m, ['thinking', 'quotedText', 'channelId', 'phase', 'phaseDetail', 'errorMessage', 'modelName', 'sessionMode'],
    ['thinkingDurationMs', 'phaseStartedAtMs', 'durationMs', 'createdAtMs', 'compactedTurnCount'],
    ['edited', 'isContextDivider', 'isCompactionAnchor'])
  strings(m.visibleChannels)
  objects(m.attachments, a => {
    check(text(a.name) && (a.kind === 'image' || a.kind === 'file'))
    fields(a, ['id', 'mimeType', 'previewUrl', 'textPreview', 'extractedText', 'docFormat'], ['sizeBytes', 'pageCount', 'extractedCharCount'])
  })
  objects(m.frames, f => { check(text(f.payload)); fields(f, ['id', 'kind', 'title']) })
  objects(m.tools, tool => {
    check(text(tool.name) && text(tool.label))
    fields(tool, ['id', 'status', 'summary', 'streamPreview'], ['durationMs'])
    objects(tool.recalledModules, entry => check(text(entry.path) && text(entry.body)))
  })
  objects(m.segments, seg => check(seg.type === 'tool' ? text(seg.stepId) : text(seg.text)))
  objects(m.stageToolCalls, tool => check(text(tool.name) && row(tool.args)))
  objects(m.workToolTranscript, turn => {
    fields(turn, ['assistantText', 'reasoningContent', 'thinkingSignature'])
    check(Array.isArray(turn.toolCalls) && Array.isArray(turn.toolResults))
    objects(turn.toolCalls, call => check(text(call.id) && row(call.function) && text(call.function.name) && text(call.function.arguments)))
    objects(turn.toolResults, result => check(text(result.toolCallId) && text(result.content)))
  })
  fields(m.usage, [], ['inputTokens', 'outputTokens', 'cachedTokens'])
  if (m.askQuestion !== undefined) {
    check(row(m.askQuestion) && text(m.askQuestion.question) && Array.isArray(m.askQuestion.options))
    strings(m.askQuestion.options)
    fields(m.askQuestion, ['answeredOption'])
  }
  if (m.memoryDistill !== undefined) {
    check(row(m.memoryDistill))
    fields(m.memoryDistill, ['status', 'errorMessage'])
    strings(m.memoryDistill.nodeTitles)
  }
}

function verifyCard(c: StoredCard, inStory = false) {
  check(row(c) && identifier(c.id))
  cardRows([c])
  cardModules(c.modules)
  cardTags(c.tags)
  cardRules(c.compatRenderRules)
  cardStage(c.immersiveStage)
  if (c.immersiveStage?.bundleId !== undefined) check(identifier(c.immersiveStage.bundleId))
  if (c.folio !== undefined) check(!inStory && validFolio(c.folio))
  if (c.savedEditions !== undefined) {
    check(!inStory && Array.isArray(c.savedEditions))
    const seen = new Set<string>()
    for (const edition of c.savedEditions) {
      check(row(edition) && Array.isArray(edition.storyIds) && edition.storyIds.length)
      check(edition.book === null || validFolio(edition.book))
      for (const id of edition.storyIds) { check(identifier(id) && !seen.has(id)); seen.add(id) }
    }
  }
  storyFields(c.defaults)
  fields(c, ['accentTone'], ['updatedAtMs'], ['enabled', 'compatRenderEnabled'])
  fields(c.immersiveStage, ['bundleId'], ['bundleFileCount', 'bundleExtractedBytes', 'updatedAtMs'])
  objects(c.modules ?? undefined, m => fields(m, ['id']))
  objects(c.compatRenderRules ?? undefined, rule => fields(rule, ['name', 'id'], [], ['disabled', 'markdownOnly', 'promptOnly']))
}

function verifySession(s: PersistedSessionRecord) {
  check(text(s.title) && row(s.config) && text(s.config.modelName) && text(s.config.systemPrompt))
  check(row(s.preferredChildByParent) && Object.values(s.preferredChildByParent).every(text))
  check(s.activeLeafId == null || text(s.activeLeafId))
  if (s.mountedCardIds !== undefined) check(Array.isArray(s.mountedCardIds) && s.mountedCardIds.every(identifier))
  if (s.editingCardId !== undefined) check(identifier(s.editingCardId))
  if (s.retainedArt !== undefined) {
    check(row(s.retainedArt))
    for (const [id, book] of Object.entries(s.retainedArt)) {
      check(identifier(id) && s.mountedCardIds?.includes(id) && (book === null || validFolio(book)))
    }
  }
  if (s.mountedCardSnapshots !== undefined) {
    check(row(s.mountedCardSnapshots))
    for (const [id, card] of Object.entries(s.mountedCardSnapshots)) {
      verifyCard(card, true)
      check(id === card.id)
    }
  }
  fields(s, [], ['updatedAtMs', 'pinnedAtMs'], ['archived', 'pinned'])
  fields(s.config, [], ['temperature', 'maxContextMessages'], ['showUsageMeta'])
  storyFields(s.storySettings)
  if (s.stageState !== undefined) check(row(s.stageState))
  if (s.memoryTreeNodes !== undefined) {
    unique(s.memoryTreeNodes)
    cardModules(s.memoryTreeNodes)
    for (const node of s.memoryTreeNodes) {
      check(text(node.title) && text(node.body))
      fields(node, ['sourceMessageId', 'channelId'], ['createdAtMs'])
    }
  }
  unique(s.messages)
  const parents = new Map<string, string | null>()
  for (const m of s.messages) {
    check(text(m.content) && (m.role === 'user' || m.role === 'assistant') && (m.parentId == null || text(m.parentId)))
    messageFields(m)
    parents.set(m.id, m.parentId)
  }
  // 老存档可能缺少上游分支，允许已有断点，但不允许出现会使路径遍历无法结束的环。
  const done = new Set<string>()
  for (const start of parents.keys()) {
    if (done.has(start)) continue
    const seen = new Set<string>()
    for (let id: string | null | undefined = start; id && !done.has(id); id = parents.get(id)) {
      check(!seen.has(id))
      seen.add(id)
    }
    for (const id of seen) done.add(id)
  }
}

// [设计意图] 整库替换前先在独立对象上检查所有故事、原卡、挂载副本和布置。
// 缺正文的旧卡仍按旧规则补空。卡册缺失、编号冲突或损坏的布置不能当成空库写入。
export function parseFullBackup(json: string) {
  const data: unknown = JSON.parse(json)
  check(row(data) && row(data.snapshot))
  if (data.type !== undefined) check(data.type === 'noven-full-backup')
  const snap = data.snapshot as unknown as PersistedDatabaseSnapshot
  unique(snap.cards)
  unique(snap.sessions)
  check(snap.sessions.length)
  for (const card of snap.cards) verifyCard(card)
  for (const session of snap.sessions) verifySession(session)
  const stories = new Map(snap.sessions.map(s => [s.id, s]))
  for (const card of snap.cards as StoredCard[]) {
    for (const edition of card.savedEditions ?? []) for (const id of edition.storyIds) {
      const story = stories.get(id)
      check(story?.mountedCardIds?.includes(card.id) && !Object.hasOwn(story.retainedArt ?? {}, card.id))
    }
  }
  if (snap.personas !== undefined) {
    unique(snap.personas)
    check(snap.personas.every(p => text(p.name) && text(p.bio) && (p.avatarUrl === undefined || text(p.avatarUrl))))
  }
  if (snap.savedProviders !== undefined) {
    unique(snap.savedProviders)
    for (const p of snap.savedProviders) {
      check(text(p.name) && text(p.baseUrl) && text(p.apiKey) && text(p.modelId))
      strings(p.enabledModels)
      strings(p.fetchedModels)
      fields(p, ['protocol'], [], ['builtin', 'enabledForFallback'])
      if (p.modelConfigs !== undefined) {
        check(row(p.modelConfigs))
        for (const config of Object.values(p.modelConfigs)) {
          for (const part of [config, config?.probedSnapshot]) {
            if (part === undefined) continue
            check(row(part))
            fields(part, ['thinkingDialect'], ['temperature', 'contextWindow', 'maxOutputTokens', 'probedAtMs'],
              ['smartConfig', 'supportsTools', 'supportsThinking', 'supportsVision', 'supportsStructuredOutput', 'supportsNativeWebSearch', 'supportsMidConversationSystem'])
            strings(part.inputModalities)
            strings(part.reasoningLevels)
          }
        }
      }
    }
  }
  for (const key of ['globalSoul', 'webSearch', 'usageLedger', 'backgroundPolicy']) {
    if (data.snapshot[key] !== undefined) check(row(data.snapshot[key]))
  }
  fields(snap, [], ['updatedAtMs'], ['autoFallbackEnabled'])
  fields(snap.globalSoul, ['assistantName', 'assistantAvatarUrl', 'speakingTone', 'systemPrompt', 'replyLanguage'])
  if (snap.globalSoul) check(text(snap.globalSoul.assistantName) && text(snap.globalSoul.systemPrompt) && text(snap.globalSoul.speakingTone))
  fields(snap.webSearch, ['apiKey', 'baseUrl'], [], ['enabled'])
  fields(snap.backgroundPolicy, [], [], ['keepAliveEnabled', 'notifyOnReplyDone'])
  if (snap.usageLedger) {
    check(row(snap.usageLedger.byProvider))
    fields(snap.usageLedger, [], ['totalInputTokens', 'totalOutputTokens', 'totalCachedInputTokens', 'totalTurns'])
    for (const entry of Object.values(snap.usageLedger.byProvider)) fields(entry, ['label'], ['inputTokens', 'outputTokens', 'cachedInputTokens', 'turns'])
  }
  fields(data.profile, ['nickname', 'bio'], [], ['useBioInChat'])
  fields(data.display, ['themePreference', 'accentPreset', 'customAccentHex', 'chatBgUrl', 'chatBgMaskTone', 'chatBgTextTone',
    'visualStyle', 'fontFamily', 'fontSize', 'chatLayout', 'userAvatarUrl', 'assistantAvatarUrl'],
  ['chatBgLuminance', 'chatBgBlur', 'chatBgScrim', 'lineSpacing', 'letterSpacing'], ['chatBgMaskEnabled'])
  if (data.stageKv !== undefined) check(row(data.stageKv))
  const cards: ContextCard[] = snap.cards.map(fillMissingFields)
  const sessions = snap.sessions.map(restoreSessionCards)
  return {
    snapshot: { ...snap, cards, sessions, activeSessionId: sessions.some(s => s.id === snap.activeSessionId)
      ? snap.activeSessionId : sessions[0].id, updatedAtMs: Date.now() },
    display: data.display as Partial<DisplayPreferences> | undefined,
    profile: data.profile as Partial<UserProfile> | undefined,
    stage: data.stageKv as Row | undefined,
  }
}
