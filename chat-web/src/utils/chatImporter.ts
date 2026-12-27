import { cardRows, cardModules, cardTags, cardRules, cardStage } from '../folio/cardFile'
import type { CardImmersiveStage, CardModule, ChatMessage, ContextCard, SessionConfig, SessionStorySettings, ToolStep } from '../bridge/protocol'
import { extractCompatRenderRulesFromChara } from '../frontend-cards/compatPipeline'
import { ROOT_KEY, resolveActivePath } from '../state/messageTree'
import { MAX_STAGE_ASSET_BYTES, extractStageAssetsFromZipEntries, isStageAssetPath, listZipEntryNames, readZipRawEntries } from './zipAssets'
import { buildMultiFileImmersiveStage, hasMultiFileStageEntries } from '../frontend-cards/stageBundleHost'

import { readArchiveModules, readInitialState, readStageTools, isCardTextEntry,
  MAX_CARD_ENTRY_BYTES, MAX_CARD_READ_BYTES, MAX_STAGE_BUNDLE_ZIP_BYTES } from '../../../novex-card-mcp/src/card-format.mjs'

export interface ImportedConversation {
  title: string
  systemPrompt: string
  storySettings: SessionStorySettings
  config?: Partial<SessionConfig>
  messages: ChatMessage[]
  activeLeafId: string | null
  preferredChildByParent: Record<string, string>
  updatedAtMs?: number
}

type Row = Record<string, unknown>
const decoder = new TextDecoder('utf-8', { fatal: true })

function isRow(value: unknown): value is Row {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function row(value: unknown): Row {
  if (!isRow(value)) throw new Error('Invalid conversation record')
  return value
}
function string(value: unknown): string {
  return typeof value === 'string' ? value : ''
}
function rows(value: unknown): Row[] {
  if (!Array.isArray(value)) throw new Error('Missing conversation records')
  return value.map(row)
}
function jsonLines(source: string): Row[] {
  return source.split(/\r?\n/).filter(line => line.trim()).map(line => row(JSON.parse(line)))
}
function timestamp(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 0 && value < 1e11 ? Math.round(value * 1000) : value
  }
  const parsed = Date.parse(string(value))
  return Number.isFinite(parsed) ? parsed : fallback
}

export function cleanExtractedSystemPrompt(raw: string): string {
  const dateLine = /^\s*(?:current (?:date(?: and time)?|time)|conversation start date|knowledge cutoff(?: date)?|timestamp|当前(?:日期|时间)|知识截止日期)\s*[:：]\s*\d{4}[-年/]\d{1,2}(?:[-月/]\d{1,2}日?)?(?:[T ,]+\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?(?:\s*(?:Z|UTC|GMT)?(?:[+-]\d{2}:?\d{2})?)?\s*$/i
  return raw.replace(/\r\n?/g, '\n')
    .replace(/<(tools|tool_definitions|tool_calls|tool_call|tool_response|tool_result|available_tools)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .split('\n')
    .filter(line => !dateLine.test(line)
      && !/^\s*\[?\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?\]?\s*$/i.test(line)
      && !/^\s*(?:available tools|tool definitions|可用工具)\s*[:：]\s*(?:\[.*\]|\{.*\}|[\w.-]+(?:\s*,\s*[\w.-]+)*)?\s*$/i.test(line))
    .join('\n').replace(/^[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
}

function conversation(title: unknown, fallback: string): ImportedConversation {
  return {
    title: string(title).trim() || fallback,
    messages: [], storySettings: {}, systemPrompt: '', activeLeafId: null,
    preferredChildByParent: Object.create(null) as Record<string, string>,
  }
}

// Check links before giving them to the UI. JSON object keys used by the host
// to store branch choices must never alias a reserved key or the root marker.
function finish(chat: ImportedConversation, leaf?: unknown): ImportedConversation {
  const index = new Map(chat.messages.map(m => [m.id, m]))
  if (index.size !== chat.messages.length) throw new Error('Duplicate message ID')
  const checked = new Set<string>()
  for (const message of chat.messages) {
    if (!message.id || message.id === ROOT_KEY || Object.hasOwn(Object.prototype, message.id)) {
      throw new Error('Invalid message ID')
    }
    if (checked.has(message.id)) continue
    let cursor: ChatMessage | undefined = message
    const chain = new Set<string>()
    while (cursor && !checked.has(cursor.id)) {
      if (chain.has(cursor.id)) throw new Error('Cyclic conversation')
      chain.add(cursor.id)
      if (cursor.parentId !== null && !index.has(cursor.parentId)) throw new Error('Missing parent message')
      cursor = cursor.parentId === null ? undefined : index.get(cursor.parentId)
    }
    for (const id of chain) checked.add(id)
  }
  for (const [parent, child] of Object.entries(chat.preferredChildByParent)) {
    const node = index.get(child)
    if (!node || (node.parentId ?? ROOT_KEY) !== parent) delete chat.preferredChildByParent[parent]
  }
  const path = resolveActivePath(chat.messages, string(leaf) || null, chat.preferredChildByParent)
  for (const node of path) chat.preferredChildByParent[node.parentId ?? ROOT_KEY] = node.id
  chat.activeLeafId = path.at(-1)?.id ?? null
  chat.systemPrompt = cleanExtractedSystemPrompt(chat.systemPrompt)
  return chat
}

function textContent(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(textContent).filter(Boolean).join('\n')
  if (!isRow(value)) return ''
  if (value.parts) return textContent(value.parts)
  if (value.type && !['text', 'input_text', 'output_text'].includes(string(value.type))) return ''
  return string(value.text) || string(value.value) || string(value.content)
}

function readConfig(value: Row): Partial<SessionConfig> {
  const config: Partial<SessionConfig> = {}
  if (typeof value.modelName === 'string') config.modelName = value.modelName
  if (typeof value.temperature === 'number' && Number.isFinite(value.temperature)) config.temperature = value.temperature
  if (typeof value.maxContextMessages === 'number' && Number.isInteger(value.maxContextMessages)) {
    config.maxContextMessages = value.maxContextMessages
  }
  if (typeof value.showUsageMeta === 'boolean') config.showUsageMeta = value.showUsageMeta
  return config
}

// Keep native metadata, including rich messages, while validating the shape
// of data that renderers iterate over or render directly.
function nativeMessageExtras(m: Row): Partial<ChatMessage> {
  const extras: Partial<ChatMessage> = {}
  for (const key of ['thinking', 'modelName', 'quotedText', 'phaseDetail', 'errorMessage'] as const) {
    if (typeof m[key] === 'string') extras[key] = m[key]
  }
  for (const key of ['edited', 'isContextDivider', 'isCompactionAnchor'] as const) {
    if (typeof m[key] === 'boolean') extras[key] = m[key]
  }
  for (const key of ['durationMs', 'thinkingDurationMs', 'phaseStartedAtMs', 'compactedTurnCount'] as const) {
    if (typeof m[key] === 'number') extras[key] = m[key]
  }
  if (['connecting', 'thinking', 'streaming', 'tool_running', 'awaiting_approval', 'retrying', 'done', 'stopped', 'error'].includes(string(m.phase))) {
    extras.phase = m.phase as ChatMessage['phase']
  }
  if (isRow(m.usage)) {
    extras.usage = {}
    for (const key of ['inputTokens', 'outputTokens', 'cachedTokens'] as const) {
      if (typeof m.usage[key] === 'number') extras.usage[key] = m.usage[key]
    }
  }
  if (Array.isArray(m.tools)) {
    extras.tools = m.tools.map(row).filter(t => typeof t.id === 'string' && typeof t.label === 'string' && typeof t.name === 'string'
      && ['running', 'awaiting_approval', 'done', 'denied', 'error'].includes(string(t.status)))
      .map(t => ({ id: string(t.id), label: string(t.label), name: string(t.name), status: t.status as ToolStep['status'],
        summary: string(t.summary) || undefined, durationMs: typeof t.durationMs === 'number' ? t.durationMs : undefined }))
  }
  if (Array.isArray(m.frames)) {
    extras.frames = m.frames.map(row).filter(f => f.kind === 'html' || f.kind === 'card_preview')
      .map(f => ({ id: string(f.id), kind: f.kind as 'html' | 'card_preview', title: string(f.title), payload: string(f.payload) }))
  }
  if (Array.isArray(m.attachments)) {
    extras.attachments = m.attachments.map(row).filter(a => a.kind === 'file' || a.kind === 'image').map(a => ({
      id: string(a.id), name: string(a.name), kind: a.kind as 'file' | 'image', mimeType: string(a.mimeType),
      sizeBytes: typeof a.sizeBytes === 'number' ? a.sizeBytes : 0, textPreview: string(a.textPreview) || undefined,
      extractedText: string(a.extractedText) || undefined, previewUrl: string(a.previewUrl) || undefined,
      extractedCharCount: typeof a.extractedCharCount === 'number' ? a.extractedCharCount : undefined,
      pageCount: typeof a.pageCount === 'number' ? a.pageCount : undefined,
      docFormat: ['docx', 'pdf', 'text', 'image', 'binary'].includes(string(a.docFormat)) ? a.docFormat as 'docx' | 'pdf' | 'text' | 'image' | 'binary' : undefined,
    }))
  }
  return extras
}

function readStory(s: Row): SessionStorySettings {
  const story: SessionStorySettings = {}
  if (s.compactionKeepRecent === 10 || s.compactionKeepRecent === 16 || s.compactionKeepRecent === 24) {
    story.compactionKeepRecent = s.compactionKeepRecent
  }
  for (const key of ['personaId', 'userDisplayName', 'userPersonaBio', 'userAvatarOverride', 'assistantDisplayName', 'assistantAvatarOverride', 'sessionBgUrl', 'textStylePrompt', 'perTurnPrompt'] as const) {
    if (typeof s[key] === 'string') story[key] = s[key]
  }
  for (const key of ['showRoleHeader', 'sessionBgMaskEnabled', 'diceInjectionEnabled', 'ledgerInjectionEnabled', 'thinkingEnabled', 'webSearchEnabled'] as const) {
    if (typeof s[key] === 'boolean') story[key] = s[key]
  }
  for (const key of ['sessionBgLuminance', 'sessionBgScrim', 'sessionBgBlur'] as const) {
    if (typeof s[key] === 'number') story[key] = s[key]
  }
  if (s.thinkingEffort === 'low' || s.thinkingEffort === 'medium' || s.thinkingEffort === 'high') story.thinkingEffort = s.thinkingEffort
  if (s.chatLayout === 'editorial' || s.chatLayout === 'bubble') story.chatLayout = s.chatLayout
  if (s.sessionBgMaskTone === 'white' || s.sessionBgMaskTone === 'dark') story.sessionBgMaskTone = s.sessionBgMaskTone
  if (s.sessionBgTextTone === 'auto' || s.sessionBgTextTone === 'light' || s.sessionBgTextTone === 'dark') story.sessionBgTextTone = s.sessionBgTextTone
  if (isRow(s.realityInjection)) {
    const r = s.realityInjection
    story.realityInjection = {
      enabled: r.enabled === true, injectTime: r.injectTime === true, injectTimezoneLocale: r.injectTimezoneLocale === true,
      injectNetworkIp: r.injectNetworkIp === true, injectDeviceScreen: r.injectDeviceScreen === true, injectBatteryNetwork: r.injectBatteryNetwork === true,
    }
  }
  return story
}

function messageList(source: Row, fallback: string, native = false): ImportedConversation {
  const chat = conversation(source.title, fallback)
  const config = isRow(source.config) ? source.config : {}
  const prompts = [string(config.systemPrompt) || string(source.systemPrompt) || string(source.system_prompt)]
  if (native) {
    chat.config = readConfig(config)
    if (isRow(source.storySettings)) chat.storySettings = readStory(source.storySettings)
    if (isRow(source.preferredChildByParent)) {
      for (const [id, child] of Object.entries(source.preferredChildByParent)) {
        if (typeof child === 'string') chat.preferredChildByParent[id] = child
      }
    }
  }
  for (const [i, m] of rows(source.messages).entries()) {
    const content = textContent(m.content)
    if (m.role === 'system' || m.role === 'developer') {
      prompts.push(content)
      continue
    }
    if (m.role === 'tool' || m.role === 'function') continue
    if (m.role !== 'user' && m.role !== 'assistant') throw new Error('Invalid message role')
    const previous = chat.messages.at(-1)?.id ?? null
    chat.messages.push({
      ...(native ? nativeMessageExtras(m) : {}),
      id: string(m.id) || `turn-${i + 1}`,
      parentId: native && m.parentId !== undefined ? string(m.parentId) || null : previous,
      role: m.role, content,
      thinking: string(m.thinking) || string(m.reasoning_content) || undefined,
      createdAtMs: typeof m.createdAtMs === 'number' ? m.createdAtMs : timestamp(m.created_at ?? m.timestamp, i),
    })
  }
  chat.systemPrompt = prompts.filter(Boolean).join('\n\n')
  if (!native && !chat.messages.length) throw new Error('No chat messages')
  return finish(chat, source.activeLeafId)
}

function chatGpt(source: Row, fallback: string): ImportedConversation {
  const chat = conversation(source.title, fallback)
  const tree = new Map(Object.entries(row(source.mapping)).map(([id, node]) => [id, row(node)]))
  const prompts = new Map<string, string>()
  const visible = new Set<string>()
  for (const [id, node] of tree) {
    if (!isRow(node.message)) continue
    const m = node.message
    const role = isRow(m.author) ? m.author.role : undefined
    const content = textContent(m.content)
    if (role === 'system' || role === 'developer') prompts.set(id, content)
    if (role !== 'user' && role !== 'assistant') continue
    if (isRow(m.metadata) && m.metadata.is_visually_hidden_from_conversation === true) continue
    if (m.recipient && m.recipient !== 'all') continue
    if (!content) continue
    visible.add(id)
    chat.messages.push({ id, parentId: string(node.parent) || null, role, content,
      createdAtMs: timestamp(m.create_time, chat.messages.length) })
  }
  // Mapping nodes can be invisible system/tool placeholders. Compress their
  // paths so a visible child can still reach its visible ancestors.
  const nearest = new Map<string, string | null>()
  function visibleAncestor(start: string | null): string | null {
    let id = start
    const visited = new Set<string>()
    while (id && !visible.has(id) && !nearest.has(id)) {
      if (visited.has(id)) throw new Error('Cyclic conversation')
      visited.add(id)
      id = string(tree.get(id)?.parent) || null
    }
    const result = id ? nearest.get(id) ?? (visible.has(id) ? id : null) : null
    for (const visitedId of visited) nearest.set(visitedId, result)
    return result
  }
  for (const m of chat.messages) m.parentId = visibleAncestor(m.parentId)
  const current = string(source.current_node)
  finish(chat, visibleAncestor(current || null))
  let cursor = (tree.has(current) ? current : chat.activeLeafId) || ''
  const seen = new Set<string>()
  const activePrompts: string[] = []
  while (cursor) {
    if (seen.has(cursor)) throw new Error('Cyclic conversation')
    seen.add(cursor)
    const prompt = prompts.get(cursor)
    if (prompt) activePrompts.push(prompt)
    cursor = string(tree.get(cursor)?.parent)
  }
  chat.systemPrompt = cleanExtractedSystemPrompt(activePrompts.reverse().join('\n\n'))
  return chat
}

function isDeepSeekSessionRow(source: Row): boolean {
  if (!Array.isArray(source.messages)) return false
  if (source.messages.length === 0) return 'current_message_id' in source
  const first = source.messages[0]
  return isRow(first) && Array.isArray(first.fragments)
}

function deepseekSession(source: Row, fallback: string): ImportedConversation {
  const chat = conversation(source.title, fallback)
  const msgs = rows(source.messages)
  for (const [i, m] of msgs.entries()) {
    const rawRole = string(m.role).toUpperCase()
    if (rawRole !== 'USER' && rawRole !== 'ASSISTANT') continue
    const role: 'user' | 'assistant' = rawRole === 'USER' ? 'user' : 'assistant'
    const id = m.id !== undefined && m.id !== null ? `ds-${String(m.id)}` : `ds-${i + 1}`
    const parentId =
      m.parent_id !== undefined && m.parent_id !== null ? `ds-${String(m.parent_id)}` : null

    const textParts: string[] = []
    const thinkParts: string[] = []
    const fileNames: string[] = []
    const fragments = Array.isArray(m.fragments) ? m.fragments : []
    for (const frag of fragments) {
      if (!isRow(frag)) continue
      const ftype = string(frag.type).toUpperCase()
      if (ftype === 'REQUEST' || ftype === 'RESPONSE' || ftype === 'TEMPLATE_RESPONSE') {
        const text = string(frag.content)
        if (text) textParts.push(text)
      } else if (ftype === 'THINK') {
        const thought = string(frag.content)
        if (thought) thinkParts.push(thought)
      } else if (ftype === 'FILE' && Array.isArray(frag.files)) {
        for (const f of frag.files) {
          if (isRow(f)) {
            const fname = string(f.file_name).trim()
            if (fname) fileNames.push(fname)
          }
        }
      }
    }

    let content = textParts.join('\n\n').trim()
    if (!content && fileNames.length > 0) {
      content = `[${fileNames.join(', ')}]`
    }
    const thinking = thinkParts.join('\n\n').trim() || undefined
    chat.messages.push({
      id,
      parentId,
      role,
      content,
      thinking,
      modelName:
        role === 'assistant'
          ? (thinking || m.thinking_enabled === true ? 'deepseek-reasoner' : 'deepseek-chat')
          : undefined,
      createdAtMs: timestamp(m.inserted_at, i),
    })
  }
  chat.updatedAtMs = timestamp(source.updated_at ?? source.inserted_at, Date.now())
  const leafId =
    source.current_message_id !== undefined && source.current_message_id !== null
      ? `ds-${String(source.current_message_id)}`
      : undefined
  return finish(chat, leafId)
}

function parseJson(value: unknown, fallback: string): ImportedConversation[] {
  if (Array.isArray(value)) {
    if (value.length && value.every(v => isRow(v) && isRow(v.mapping))) return value.map(v => chatGpt(v, fallback))
    return [messageList({ messages: value }, fallback)]
  }
  const source = row(value)
  if (source.type === 'noven-chats' || source.type === 'noven-full-backup') {
    const sessions = source.type === 'noven-chats' ? source.sessions : row(source.snapshot).sessions
    const chats = rows(sessions).map(s => messageList(s, fallback, true))
    if (!chats.length) throw new Error('No conversations')
    return chats
  }
  if (isRow(source.mapping)) return [chatGpt(source, fallback)]
  if (isDeepSeekSessionRow(source)) return [deepseekSession(source, fallback)]
  if (Array.isArray(source.messages)) return [messageList(source, fallback, 'activeLeafId' in source)]
  throw new Error('Unsupported conversation format')
}

function tavern(source: string, fallback: string): ImportedConversation {
  const [header, ...turns] = jsonLines(source)
  if (!header || !('user_name' in header || 'character_name' in header || 'chat_metadata' in header)) {
    throw new Error('Invalid SillyTavern header')
  }
  const chat = conversation(header.chat_name, fallback)
  const metadata = isRow(header.chat_metadata) ? header.chat_metadata : {}
  const prompts = [string(metadata.system_prompt) || string(header.system_prompt)]
  const displayName = (headerName: unknown, isUser: boolean) =>
    (string(headerName) !== 'unused' && string(headerName)) ||
    string(turns.find(t => t.is_user === isUser && !t.is_system && t.name)?.name) || undefined
  chat.storySettings.userDisplayName = displayName(header.user_name, true)
  chat.storySettings.assistantDisplayName = displayName(header.character_name, false)
  for (const [i, turn] of turns.entries()) {
    if (typeof turn.mes !== 'string') throw new Error('Invalid SillyTavern turn')
    // SillyTavern marks status notices using is_system. They are not instructions.
    if (turn.is_system === true) continue
    if (typeof turn.is_user !== 'boolean') throw new Error('Invalid SillyTavern role')
    // Older exports use a local wall-clock date with literal h/m/s/ms units.
    const clock = /^(\d{4})-(\d{1,2})-(\d{1,2}) @(\d{1,2})h (\d{1,2})m (\d{1,2})s(?: (\d{1,3})ms)?$/.exec(string(turn.send_date))
    const createdAtMs = clock
      ? new Date(+clock[1], +clock[2] - 1, +clock[3], +clock[4], +clock[5], +clock[6], Number(clock[7] ?? 0)).getTime()
      : timestamp(turn.send_date, i)
    chat.messages.push({
      id: `turn-${i + 1}`, parentId: chat.messages.at(-1)?.id ?? null,
      role: turn.is_user ? 'user' : 'assistant', content: turn.mes,
      thinking: isRow(turn.extra) ? string(turn.extra.reasoning) || undefined : undefined,
      createdAtMs,
    })
  }
  if (!chat.messages.length) throw new Error('No chat messages')
  chat.systemPrompt = prompts.join('\n\n')
  return finish(chat)
}

function markdown(source: string, fallback: string): ImportedConversation {
  const chat = conversation(undefined, fallback)
  const turns: Row[] = []
  let current: { role: string; lines: string[] } | undefined
  let fence = ''
  const commit = () => {
    if (current) turns.push({ role: current.role, content: current.lines.join('\n').replace(/^\n+|\n+$/g, '') })
  }
  for (const line of source.replace(/\r\n?/g, '\n').split('\n')) {
    const fenceMark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) {
      current?.lines.push(line)
      if (fenceMark && fenceMark[1][0] === fence[0] && fenceMark[1].length >= fence.length && !fenceMark[2].trim()) fence = ''
      continue
    }
    if (fenceMark) {
      fence = fenceMark[1]
      current?.lines.push(line)
      continue
    }
    const heading = /^ {0,3}#{1,6}[ \t]+(User|Assistant|System|用户|助手|系统)(?:[ \t]+\([^\n)]*\))?[ \t]*[:：]?[ \t]*#*[ \t]*$/i.exec(line)
    const bold = /^ {0,3}\*\*(User|Assistant|System|用户|助手|系统)(?:[:：]\*\*|\*\*[:：])[ \t]*(.*)$/i.exec(line)
    if (heading || bold) {
      commit()
      const label = (heading ?? bold)![1].toLowerCase()
      const role = ({ 用户: 'user', 助手: 'assistant', 系统: 'system' } as Record<string, string>)[label] ?? label
      current = { role, lines: bold?.[2] ? [bold[2]] : [] }
    } else if (current) {
      current.lines.push(line)
    } else if (line.startsWith('# ')) {
      chat.title = line.slice(2).trim() || fallback
    }
  }
  commit()
  return messageList({ title: chat.title, messages: turns }, fallback)
}

const sessionPath = 'database/session.jsonl'
const messagesPath = 'database/messages.jsonl'

async function readZipEntries(bytes: Uint8Array, want: (name: string) => boolean): Promise<Map<string, string>> {
  const raw = await readZipRawEntries(bytes, want)
  const utf8 = new TextDecoder('utf-8', { fatal: true })
  const entries = new Map<string, string>()
  for (const [name, buf] of raw.entries()) entries.set(name, utf8.decode(buf))
  return entries
}

function stripCardHtml(raw: string): string {
  if (!raw.includes('<')) return raw.trim()
  return raw
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<(?:br|hr)\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function parseImportedCardsJson(
  rawJson: string,
  fallbackKind: 'world' | 'character' = 'character',
  fallbackName?: string,
) : import('../folio/shelf').StoredCard[] {
  const parsed: unknown = JSON.parse(rawJson)
  const list = Array.isArray(parsed)
    ? parsed
    : isRow(parsed) && Array.isArray(parsed.cards)
      ? parsed.cards
      : isRow(parsed) && (parsed.kind === 'world' || parsed.kind === 'character') && !('cards' in parsed) ? [parsed] : null

  if (list) {
    return cardRows(list)
      .map((card) => ({
        ...(card.folio !== undefined ? { folio: card.folio as import('../folio/model').Folio } : {}),
        id: typeof card.id === 'string' && card.id.trim() ? card.id : '',
        kind: card.kind as 'world' | 'character',
        name: String(card.name),
        summary: typeof card.summary === 'string' ? card.summary : '',
        content: typeof card.content === 'string' ? card.content : '',
        coverUrl: typeof card.coverUrl === 'string' ? card.coverUrl : undefined,
        modules: cardModules(card.modules),
        tags: cardTags(card.tags),
        ...(card.accentTone === 'mint' || card.accentTone === 'mist' || card.accentTone === 'slate' ? { accentTone: card.accentTone } : {}),
        ...(typeof card.enabled === 'boolean' ? { enabled: card.enabled } : {}),
        defaults: isRow(card.defaults)
          ? {
              textStylePrompt: typeof card.defaults.textStylePrompt === 'string' ? card.defaults.textStylePrompt : undefined,
              perTurnPrompt: typeof card.defaults.perTurnPrompt === 'string' ? card.defaults.perTurnPrompt : undefined,
              diceInjectionEnabled: typeof card.defaults.diceInjectionEnabled === 'boolean' ? card.defaults.diceInjectionEnabled : undefined,
              ledgerInjectionEnabled: typeof card.defaults.ledgerInjectionEnabled === 'boolean' ? card.defaults.ledgerInjectionEnabled : undefined,
              realityInjection: isRow(card.defaults.realityInjection)
                ? {
                    enabled: Boolean(card.defaults.realityInjection.enabled),
                    injectTime: Boolean(card.defaults.realityInjection.injectTime),
                    injectTimezoneLocale: Boolean(card.defaults.realityInjection.injectTimezoneLocale),
                    injectNetworkIp: Boolean(card.defaults.realityInjection.injectNetworkIp),
                    injectDeviceScreen: Boolean(card.defaults.realityInjection.injectDeviceScreen),
                    injectBatteryNetwork: Boolean(card.defaults.realityInjection.injectBatteryNetwork),
                  }
                : undefined,
            }
          : undefined,
        compatRenderRules: cardRules(card.compatRenderRules),
        compatRenderEnabled:
          typeof card.compatRenderEnabled === 'boolean' ? card.compatRenderEnabled : undefined,
        immersiveStage: cardStage(card.immersiveStage),
        updatedAtMs: typeof card.updatedAtMs === 'number' ? card.updatedAtMs : Date.now(),
      }))
  }

  if (!isRow(parsed)) return []
  const data = isRow(parsed.data) && typeof parsed.data.name === 'string' ? parsed.data : parsed
  const rawStandaloneEntries =
    Array.isArray(data.entries) || isRow(data.entries) ? data.entries : null
  const isStandaloneWorldbook =
    Boolean(rawStandaloneEntries) &&
    !('character_book' in data) &&
    !('first_mes' in data) &&
    !string(parsed.spec).startsWith('chara_card')
  const cardName =
    string(data.name).trim() ||
    (isStandaloneWorldbook ? (fallbackName?.trim() || '导入世界书') : '')
  if (!cardName) return []

  const charaFields = ['description', 'personality', 'scenario', 'system_prompt', 'post_history_instructions', 'first_mes']
  if (charaFields.some(k => k in data && data[k] != null && typeof data[k] !== 'string')) return []
  // A generic document or package manifest can have a name and description, too.
  const marked = /^chara_card(?:_v[123])?$/.test(string(parsed.spec))
  const isCharaCard = isStandaloneWorldbook || marked || isRow(data.character_book) ||
    charaFields.some(k => k !== 'description' && typeof data[k] === 'string')
  if (!isCharaCard) return []

  const modules: CardModule[] = []
  const seen = new Set<string>()
  const pushModule = (
    title: string,
    rawBody: string,
    routing?: CardModule['routing'],
    triggers?: string[],
    keepEmpty = false,
  ) => {
    const body = stripCardHtml(rawBody)
    if (!body && !keepEmpty) return
    const key = `${title}\u0000${body}`
    if (seen.has(key)) return
    seen.add(key)
    modules.push({
      id: `m-${modules.length + 1}`,
      title,
      body,
      ...(routing ? { routing } : {}),
      ...(triggers && triggers.length > 0 ? { triggers } : {}),
    })
  }

  pushModule('设定描述', string(data.description), 'always')
  pushModule('性格特征', string(data.personality), 'always')
  pushModule('场景背景', string(data.scenario), 'always')
  pushModule('系统指令', string(data.system_prompt), 'always')
  pushModule('后置指令', string(data.post_history_instructions), 'always')
  pushModule('开场白', string(data.first_mes), 'manual')

  const book = isRow(data.character_book) ? data.character_book : null
  const rawBookEntries = book ? book.entries : rawStandaloneEntries
  const entryList: unknown[] = Array.isArray(rawBookEntries) ? rawBookEntries : isRow(rawBookEntries) ? Object.values(rawBookEntries) : []
  if (isStandaloneWorldbook && !entryList.length) return []
  for (const [i, entry] of entryList.entries()) {
    if (!isRow(entry) || (entry.content != null && typeof entry.content !== 'string')) return []
    if (typeof entry.content !== 'string' && !string(entry.name) && !string(entry.comment)) return []
    if (['key', 'keys', 'keysecondary', 'secondary_keys'].some(k => entry[k] != null &&
        (!Array.isArray(entry[k]) || entry[k].some(v => typeof v !== 'string')))) return []
    const primaryKeys = (Array.isArray(entry.keys) ? entry.keys : Array.isArray(entry.key) ? entry.key : []).map(string).filter(Boolean)
    const secondaryKeys = (Array.isArray(entry.secondary_keys) ? entry.secondary_keys : Array.isArray(entry.keysecondary) ? entry.keysecondary : []).map(string).filter(Boolean)
    const allKeys = Array.from(new Set([...primaryKeys, ...secondaryKeys]))
    const isDisabled = entry.enabled === false || entry.disable === true
    const isConstant = entry.constant === true || allKeys.length === 0
    const title = string(entry.comment).trim() || string(entry.name).trim() || (primaryKeys.length > 0 ? primaryKeys.slice(0, 3).join(' / ') : `世界书条目 ${i + 1}`)
    pushModule(title, string(entry.content), isDisabled ? 'manual' : isConstant ? 'always' : 'triggered', allKeys.length > 0 ? allKeys : undefined, true)
  }

  if (!isStandaloneWorldbook && !string(parsed.spec).startsWith('chara_card') && !modules.length &&
      !charaFields.some(k => typeof data[k] === 'string')) return []
  const ext = isRow(data.extensions) ? data.extensions : null
  const missai = ext && isRow(ext.missai) ? ext.missai : null
  const rawAvatar = string(missai?.avatarURL).trim()
  const coverUrl = /^https?:\/\//i.test(rawAvatar) || /^data:image\//i.test(rawAvatar) ? rawAvatar : undefined
  const summary =
    string(missai?.originalSummary).trim() ||
    stripCardHtml(string(data.creator_notes)) ||
    stripCardHtml(string(book?.description))
  const content = modules.map((m) => `【${m.title}】\n${m.body}`).join('\n\n') || summary
  const compatRenderRules = extractCompatRenderRulesFromChara(data)

  return [
    {
      id: string(missai?.characterID).trim() || '',
      kind: isStandaloneWorldbook ? 'world' : marked ? 'character' : fallbackKind,
      name: cardName,
      summary: summary.slice(0, 120),
      content,
      coverUrl,
      modules,
      ...(compatRenderRules.length > 0
        ? { compatRenderRules, compatRenderEnabled: true }
        : {}),
      updatedAtMs: Date.now(),
    },
  ]
}

/** Extract SillyTavern `chara` / `ccv3` base64 JSON payload from a PNG file's tEXt chunks. */
export function extractCharaCardFromPng(bytes: Uint8Array): string | null {
  if (bytes.length < 16) return null
  const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== pngSig[i]) return null
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 8
  let charaB64: string | null = null
  let ccv3B64: string | null = null

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false)
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7],
    )
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > bytes.length) break

    if (type === 'tEXt') {
      let sep = -1
      for (let i = dataStart; i < dataEnd; i++) {
        if (bytes[i] === 0) {
          sep = i
          break
        }
      }
      if (sep > dataStart) {
        const keyword = new TextDecoder('latin1').decode(bytes.subarray(dataStart, sep)).toLowerCase()
        if (keyword === 'chara' || keyword === 'ccv3') {
          const val = new TextDecoder('latin1').decode(bytes.subarray(sep + 1, dataEnd)).trim()
          if (keyword === 'ccv3') ccv3B64 = val
          else charaB64 = val
        }
      }
    }
    if (type === 'IEND') break
    offset = dataEnd + 4
  }

  const chosen = ccv3B64 ?? charaB64
  if (!chosen) return null
  try {
    const binary = atob(chosen.replace(/\s+/g, ''))
    const rawBytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) rawBytes[i] = binary.charCodeAt(i)
    return new TextDecoder('utf-8').decode(rawBytes)
  } catch {
    return null
  }
}

export async function parseNovexCardZip(bytes: Uint8Array, fallbackName: string): Promise<ContextCard[]> {
  if (bytes.byteLength > MAX_STAGE_BUNDLE_ZIP_BYTES) throw new Error('Card archive exceeds 128 MB')
  const allEntryNames = listZipEntryNames(bytes)
  const isMultiFileStage = hasMultiFileStageEntries(allEntryNames)
  const rawEntries = await readZipRawEntries(
    bytes,
    n => isCardTextEntry(n, isMultiFileStage) || (!isMultiFileStage && isStageAssetPath(n)),
    {
      maxEntryBytes: (n) => (isStageAssetPath(n) ? MAX_STAGE_ASSET_BYTES : MAX_CARD_ENTRY_BYTES),
      maxTotalBytes: MAX_CARD_READ_BYTES,
    },
  )
  const utf8 = new TextDecoder('utf-8', { fatal: true })
  const entries = new Map<string, string>()
  for (const [name, buf] of rawEntries.entries()) {
    if (!isStageAssetPath(name)) entries.set(name, utf8.decode(buf))
  }
  for (const name of allEntryNames) {
    if (isCardTextEntry(name, isMultiFileStage) && !entries.has(name)) throw new Error('Oversized card entry: ' + name)
  }
  const stageAssets = extractStageAssetsFromZipEntries(rawEntries)
  const rawStruct = entries.get('structure.json')
  if (!rawStruct) throw new Error('Missing structure.json in novex archive')
  const parsed = row(JSON.parse(rawStruct))
  const cardObj = row(parsed.card)
  if (!string(cardObj.name).trim() && !(string(cardObj.id).trim() && string(cardObj.kind)) &&
      !(Array.isArray(cardObj.modules) && cardObj.modules.length)) {
    throw new Error('Unrecognized card structure')
  }
  const contentsMap = isRow(parsed.contents) ? parsed.contents : {}
  const cardId = string(cardObj.id) || `novex-${Date.now()}`
  const cardName = string(cardObj.name).trim() || fallbackName.replace(/\.novex\.zip$|\.zip$/i, '') || 'Imported Card'
  const rawKind = string(cardObj.kind).toLowerCase()
  if (rawKind && rawKind !== 'character' && rawKind !== 'world') throw new Error('Unknown card kind')
  const kind: 'world' | 'character' = rawKind === 'character' ? 'character' : 'world'

  const modules = readArchiveModules(cardObj, contentsMap, entries, cardId)
  const tags = cardTags(cardObj.tags)

  if (modules.length === 0) {
    const mdEntries = Array.from(entries.entries())
      .filter(([k]) => k.endsWith('.md'))
      .sort(([a], [b]) => a.localeCompare(b))
    for (const [path, text] of mdEntries) {
      const clean = text.trim()
      if (!clean) continue
      const title = path.split('/').pop()?.replace(/\.md$/i, '') || path
      modules.push({ id: `md-${modules.length + 1}`, title, body: clean })
    }
  }

  const fullContent = modules.map((m) => `【${m.title}】\n${m.body}`).join('\n\n')
  const summary = string(cardObj.summary).trim() || string(parsed.summary).trim()
  const stageHtml = entries.get('stage/index.html')
  if (!isMultiFileStage && allEntryNames.includes('stage/index.html') && !stageHtml?.trim()) {
    throw new Error('Empty or oversized stage/index.html')
  }
  let immersiveStage: CardImmersiveStage | undefined
  if (isMultiFileStage || (stageHtml && stageHtml.trim())) {
    const rawInit = entries.get('stage/initial-state.json')
    const rawTools = entries.get('stage/tools.json')
    const initialState = rawInit === undefined ? undefined : readInitialState(rawInit)
    const tools = rawTools === undefined ? undefined : readStageTools(rawTools)
    if (isMultiFileStage) {
      immersiveStage = await buildMultiFileImmersiveStage(bytes, cardId, initialState, tools)
    } else if (stageHtml && stageHtml.trim()) {
      immersiveStage = {
        html: stageHtml,
        ...(initialState ? { initialState } : {}),
        ...(tools ? { tools } : {}),
        ...(stageAssets ? { assets: stageAssets } : {}),
      }
    }
  }

  const rawDefaults = isRow(parsed.defaults) ? parsed.defaults : null
  const parsedDefaults = rawDefaults
    ? {
        ...(typeof rawDefaults.textStylePrompt === 'string'
          ? { textStylePrompt: rawDefaults.textStylePrompt }
          : {}),
        ...(typeof rawDefaults.perTurnPrompt === 'string'
          ? { perTurnPrompt: rawDefaults.perTurnPrompt }
          : {}),
        ...(typeof rawDefaults.diceInjectionEnabled === 'boolean'
          ? { diceInjectionEnabled: rawDefaults.diceInjectionEnabled }
          : {}),
        ...(typeof rawDefaults.ledgerInjectionEnabled === 'boolean'
          ? { ledgerInjectionEnabled: rawDefaults.ledgerInjectionEnabled }
          : {}),
        ...(isRow(rawDefaults.realityInjection)
          ? {
              realityInjection: {
                enabled: Boolean(rawDefaults.realityInjection.enabled),
                injectTime: Boolean(rawDefaults.realityInjection.injectTime),
                injectTimezoneLocale: Boolean(rawDefaults.realityInjection.injectTimezoneLocale),
                injectNetworkIp: Boolean(rawDefaults.realityInjection.injectNetworkIp),
                injectDeviceScreen: Boolean(rawDefaults.realityInjection.injectDeviceScreen),
                injectBatteryNetwork: Boolean(rawDefaults.realityInjection.injectBatteryNetwork),
              },
            }
          : {}),
      }
    : undefined

  return [
    {
      id: cardId,
      kind,
      name: cardName,
      summary,
      content: fullContent || string(cardObj.content) || summary,
      modules, tags,
      ...(parsedDefaults && Object.keys(parsedDefaults).length > 0 ? { defaults: parsedDefaults } : {}),
      ...(immersiveStage ? { immersiveStage } : {}),
      updatedAtMs: Date.now(),
    },
  ]
}

async function parseZipArchive(bytes: Uint8Array, fallback: string): Promise<ImportedConversation[]> {
  const entries = await readZipEntries(
    bytes,
    (name) =>
      name === sessionPath ||
      name === messagesPath ||
      name === 'chat_session_index.json' ||
      name === 'conversations.json' ||
      (name.startsWith('chat_sessions/') && name.endsWith('.json')),
  )

  if (entries.has(sessionPath) && entries.has(messagesPath)) {
    return novexFromEntries(entries, fallback)
  }

  const deepseekEntries = Array.from(entries.entries()).filter(
    ([name]) => name.startsWith('chat_sessions/') && name.endsWith('.json'),
  )
  if (deepseekEntries.length > 0) {
    const orderById = new Map<string, number>()
    const rawIndex = entries.get('chat_session_index.json')
    if (rawIndex) {
      try {
        const parsedIndex = JSON.parse(rawIndex)
        if (Array.isArray(parsedIndex)) {
          parsedIndex.forEach((item, idx) => {
            if (isRow(item) && typeof item.id === 'string') orderById.set(item.id, idx)
          })
        }
      } catch {
        // Fallback to updatedAtMs sort if index is unreadable
      }
    }

    const results: Array<{ order: number; chat: ImportedConversation }> = []
    for (const [path, raw] of deepseekEntries) {
      try {
        const parsed = row(JSON.parse(raw))
        const chat = deepseekSession(parsed, fallback)
        if (chat.messages.length === 0) continue
        const sid = string(parsed.id) || path.slice('chat_sessions/'.length, -'.json'.length)
        const order = orderById.get(sid) ?? Number.MAX_SAFE_INTEGER
        results.push({ order, chat })
      } catch {
        // Skip malformed individual session files inside large exports
      }
    }
    if (results.length === 0) throw new Error('No DeepSeek conversations found')
    results.sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order
      return (b.chat.updatedAtMs ?? 0) - (a.chat.updatedAtMs ?? 0)
    })
    return results.map((r) => r.chat)
  }

  const rawConversations = entries.get('conversations.json')
  if (rawConversations) {
    return parseJson(JSON.parse(rawConversations), fallback)
  }

  throw new Error('Missing supported conversation archive')
}

function novexToolSteps(parts: unknown[], messageId: string): ToolStep[] {
  const steps: ToolStep[] = []
  for (const [index, p] of parts.entries()) {
    if (!isRow(p) || !isRow(p.value)) continue
    if (!['toolUse', 'uiToolUse', 'toolResult', 'novexCardTask'].includes(string(p.type))) continue
    const value = p.value
    const name = string(value.name) || string(p.type)
    steps.push({
      id: string(value.toolUseId) || `${messageId}-tool-${index}`, name,
      label: string(value.label) || string(value.description) || name,
      status: value.success === false || value.status === 'error' ? 'error' : 'done',
      summary: string(value.output) || string(value.input) || undefined,
    })
  }
  return steps
}

function flag(value: unknown): boolean | undefined {
  if (value === true || value === 1) return true
  if (value === false || value === 0) return false
  return undefined
}

async function novexFromEntries(files: Map<string, string>, fallback: string): Promise<ImportedConversation[]> {
  const sessions = jsonLines(files.get(sessionPath)!)
  const messagesBySession = new Map<string, Row[]>()
  if (!sessions.length) throw new Error('No conversations')
  const soleSession = sessions.length === 1 ? string(sessions[0].id) : ''
  for (const m of jsonLines(files.get(messagesPath)!)) {
    const id = string(m.session_id) || soleSession
    const bucket = messagesBySession.get(id)
    if (bucket) bucket.push(m)
    else messagesBySession.set(id, [m])
  }
  const chats = sessions.map(session => {
    const chat = conversation(session.title, fallback)
    chat.systemPrompt = string(session.conversation_prompt)
    chat.storySettings = readStory({
      textStylePrompt: session.text_style_prompt, perTurnPrompt: session.per_turn_prompt,
      assistantDisplayName: session.assistant_display_name, userDisplayName: session.player_display_name,
      diceInjectionEnabled: flag(session.runtime_dice_enabled), ledgerInjectionEnabled: flag(session.runtime_ledger_enabled),
      showRoleHeader: flag(session.role_presentation_enabled),
    })
    if (typeof session.active_root_message_id === 'string') chat.preferredChildByParent[ROOT_KEY] = session.active_root_message_id
    const id = string(session.id)
    const records = messagesBySession.get(id) ?? []
    messagesBySession.delete(id)
    records.sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0))
    for (const [i, m] of records.entries()) {
      const parts = typeof m.parts_json === 'string' ? JSON.parse(m.parts_json) : m.parts_json
      if (!Array.isArray(parts) || (m.role !== 'assistant' && m.role !== 'user')) throw new Error('Invalid Novex message')
      const tools = novexToolSteps(parts, string(m.id))
      chat.messages.push({
        id: string(m.id), parentId: m.parent_message_id === undefined ? chat.messages.at(-1)?.id ?? null : string(m.parent_message_id) || null,
        role: m.role, content: textContent(parts), thinking: string(m.reasoning_content) || undefined,
        createdAtMs: timestamp(m.created_at, i), ...(tools.length ? { tools } : {}),
      })
      if (typeof m.active_child_id === 'string') chat.preferredChildByParent[string(m.id)] = m.active_child_id
    }
    return finish(chat, session.active_leaf_message_id)
  })
  if (messagesBySession.size) throw new Error('Missing Novex session record')
  return chats
}

/** Parse locally; only supported conversation records are read from backups. */
export async function parseLegacyConversations(input: {
  name: string
  bytes: Uint8Array
}): Promise<ImportedConversation[]> {
  const { name, bytes } = input
  const fallback = name.split(/[\\/]/).at(-1)?.replace(/\.[^.]+$/, '').trim() || 'Chat'
  if (/\.zip$/i.test(name) || (bytes[0] === 0x50 && bytes[1] === 0x4b)) return parseZipArchive(bytes, fallback)
  const source = decoder.decode(bytes)
  if (/\.jsonl$/i.test(name)) return [tavern(source, fallback)]
  if (/\.(?:md|markdown)$/i.test(name)) return [markdown(source, fallback)]
  if (/\.json$/i.test(name) || /^[\s\uFEFF]*[\[{]/.test(source)) return parseJson(JSON.parse(source), fallback)
  return [markdown(source, fallback)]
}
