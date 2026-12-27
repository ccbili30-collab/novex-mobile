import { matchingTriggers, resolveModuleRouting, storySummary } from './cardVisibility'
export { resolveModuleRouting } from './cardVisibility'
import type { ChatMessage, ContextCard, MemoryTreeNode } from '../bridge/protocol'
import type { LiveWireImage, LiveWireMessage } from '../preview/liveModelClient'

export interface TriggeredModuleHit {
  cardId: string
  cardName: string
  moduleId: string
  title: string
  body: string
  matchedKeywords: string[]
}

export interface MemoryRouteResult {
  /** Deterministic static blocks locked into Token 0 system prefix (KV-cache safe). */
  staticBlocks: string[]
  /** Triggered modules matched ONLY against latestUserInput -> ephemeral tail only. */
  triggeredHits: TriggeredModuleHit[]
  /** Ready-to-append ephemeral tail block (empty string when no module triggered). */
  triggeredTailBlock: string
  /** Flat title list of manual modules. */
  manualIndex: string[]
  /** Compact hierarchical directory skeleton of manual modules for Token 0 prefix. */
  manualDirectoryText: string
}

export interface ReadModuleResult {
  path: string
  matched: Array<{ cardName: string; title: string; body: string }>
  text: string
}

export const LIST_CARDS_TOOL_DEFINITION = {
  type: 'function' as const,
  function: {
    name: 'list_cards',
    description: '列出本地卡册中所有世界卡与角色卡的概览目录（不含正文），用于查看已有卡片、避免重名。',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
}

export const READ_CARD_TOOL_DEFINITION = {
  type: 'function' as const,
  function: {
    name: 'read_card',
    description: '读取指定卡片的简介、默认配置（defaults）和各模块的标题/路由/触发词目录（不一次性吐出长正文）。',
    parameters: {
      type: 'object',
      properties: {
        cardName: {
          type: 'string',
          description: '目标卡片名称或 ID',
        },
      },
      required: ['cardName'],
    },
  },
}

export const READ_MODULE_TOOL_DEFINITION = {
  type: 'function' as const,
  function: {
    name: 'read_module',
    description:
      '按路径前缀读取可查阅模块目录中本轮可见的设定正文和子项。仅当目录中有相关条目且当前回答需要具体设定时调用。',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: '目录中的模块路径或分组前缀，例如 "地理"、"地理/亚洲" 或 "人物/苏珊"',
        },
        cardName: {
          type: 'string',
          description: '可选：限定在指定卡片内查询',
        },
      },
      required: ['path'],
    },
  },
}

export const CREATE_CARD_BULK_TOOL_DEFINITION = {
  type: 'function' as const,
  function: {
    name: 'create_card_bulk',
    description:
      '一次性新建完整的世界卡或角色卡（含名称、简介、多个带路由/触发词的模块，以及可选默认文风/每轮携带/骰子/账本配置），并默认挂载到当前局。',
    parameters: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['world', 'character'],
          description: '卡片类型：world 世界卡 / character 角色卡',
        },
        name: {
          type: 'string',
          description: '卡片名称',
        },
        summary: {
          type: 'string',
          description: '一句话简介',
        },
        modules: {
          type: 'array',
          description: '初始模块列表',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: '模块标题或 / 分层路径' },
              body: { type: 'string', description: '模块正文' },
              routing: { type: 'string', enum: ['always', 'triggered', 'manual'] },
              triggers: { type: 'array', items: { type: 'string' } },
            },
            required: ['title', 'body'],
          },
        },
        defaults: {
          type: 'object',
          description: '可选：开新局时自动应用的默认配置',
          properties: {
            textStylePrompt: { type: 'string' },
            perTurnPrompt: { type: 'string' },
            diceInjectionEnabled: { type: 'boolean' },
            ledgerInjectionEnabled: { type: 'boolean' },
          },
        },
        mountToSession: {
          type: 'boolean',
          description: '是否自动挂载到当前对话，默认 true',
        },
      },
      required: ['kind', 'name', 'modules'],
    },
  },
}

export const WRITE_MODULE_TOOL_DEFINITION = {
  type: 'function' as const,
  function: {
    name: 'write_module',
    description:
      '在指定卡片中新增或更新一个设定/记忆模块（同名覆盖，不同名新增）。仅修改正文时省略路由和触发词，保留用户原有的触发条件。',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: '模块标题或层级路径，例如 "人物/苏珊" 或 "记忆树/酒馆密谈"',
        },
        body: {
          type: 'string',
          description: '模块正文内容',
        },
        routing: {
          type: 'string',
          enum: ['always', 'triggered', 'manual'],
          description: '路由模式：always 常驻前缀 / triggered 关键词触发 / manual 手动索引',
        },
        triggers: {
          type: 'array',
          items: { type: 'string' },
          description: '当 routing 为 triggered 时的触发词数组',
        },
        cardName: {
          type: 'string',
          description: '目标卡片编号或名称。省略时优先使用用户选择的卡片。同名且无法确定时请先询问用户',
        },
      },
      required: ['path', 'body'],
    },
  },
}

export const DELETE_MODULE_TOOL_DEFINITION = {
  type: 'function' as const,
  function: {
    name: 'delete_module',
    description: '从指定卡片中删除指定标题/路径的模块。',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: '要删除的模块标题或路径',
        },
        cardName: {
          type: 'string',
          description: '目标卡片编号或名称。省略时只操作用户选择的卡片或当前唯一的卡。无法确定时先询问用户',
        },
      },
      required: ['path'],
    },
  },
}

export const ASK_QUESTION_TOOL_DEFINITION = {
  type: 'function' as const,
  function: {
    name: 'ask_question',
    description:
      '向用户展示 2~4 个可点击的快捷选项以推进剧情分支或确认选择。调用后本轮立即结束等待用户点击，无需在正文重复列出选项。',
    parameters: {
      type: 'object',
      properties: {
        question: {
          type: 'string',
          description: '简短的追问提示语',
        },
        options: {
          type: 'array',
          items: { type: 'string' },
          description: '2~4 个简洁可点击的选项文案',
        },
      },
      required: ['question', 'options'],
    },
  },
}

export const MANAGE_MEMORY_NODE_TOOL_DEFINITION = {
  type: 'function' as const,
  function: {
    name: 'manage_memory_node',
    description:
      '管理当前会话的实时记忆树节点（查看列表、新增/更新节点、删除节点，或修改节点的频道隔离归属如从 char:A 公开到 public）。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'upsert', 'delete', 'set_channel'],
          description: '操作类型：list 查看全部记忆节点 / upsert 新增或覆盖 / delete 删除 / set_channel 修改频道归属',
        },
        nodeId: {
          type: 'string',
          description: '目标节点 ID（delete / set_channel / 按 ID 更新时使用）',
        },
        title: {
          type: 'string',
          description: '节点标题（upsert 必填；也可用标题匹配 delete / set_channel）',
        },
        body: {
          type: 'string',
          description: '节点正文（upsert 必填）',
        },
        triggers: {
          type: 'array',
          items: { type: 'string' },
          description: '触发关键词数组（可选）',
        },
        channelId: {
          type: 'string',
          description: '频道标识，如 "public"、"char:linye"（默认 "public"）',
        },
      },
      required: ['action'],
    },
  },
}

export const MANAGE_CARD_SESSION_TOOL_DEFINITION = {
  type: 'function' as const,
  function: {
    name: 'manage_card_session',
    description:
      '管理卡片与当前会话的挂载关系或修改卡片元信息（将卡册已有卡片挂载/卸载到当前会话，或更新卡片名称、简介、默认配置）。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['mount', 'unmount', 'update_meta'],
          description: 'mount 挂载卡片 / unmount 卸载卡片 / update_meta 修改名称简介或默认配置',
        },
        cardName: {
          type: 'string',
          description: '目标卡片名称或 ID',
        },
        name: {
          type: 'string',
          description: 'update_meta 可选：新卡片名称',
        },
        summary: {
          type: 'string',
          description: 'update_meta 可选：新卡片简介',
        },
        defaults: {
          type: 'object',
          description: 'update_meta 可选：默认文风/每轮提醒/骰子/账本配置',
          properties: {
            textStylePrompt: { type: 'string' },
            perTurnPrompt: { type: 'string' },
            diceInjectionEnabled: { type: 'boolean' },
            ledgerInjectionEnabled: { type: 'boolean' },
          },
        },
      },
      required: ['action', 'cardName'],
    },
  },
}

export const WORK_MODE_TOOL_DEFINITIONS = [
  LIST_CARDS_TOOL_DEFINITION,
  READ_CARD_TOOL_DEFINITION,
  READ_MODULE_TOOL_DEFINITION,
  CREATE_CARD_BULK_TOOL_DEFINITION,
  WRITE_MODULE_TOOL_DEFINITION,
  DELETE_MODULE_TOOL_DEFINITION,
  MANAGE_MEMORY_NODE_TOOL_DEFINITION,
  MANAGE_CARD_SESSION_TOOL_DEFINITION,
]

export function parseTriggerInput(raw: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const part of raw.split(/[,，、;；/\n]+/)) {
    const clean = part.trim()
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(clean)
  }
  return result
}

export function formatTriggerInput(triggers?: string[]): string {
  if (!triggers || triggers.length === 0) return ''
  return triggers.filter((t) => t.trim().length > 0).join('、')
}

export function cloneCardSnapshot(card: ContextCard): ContextCard {
  const stage = card.immersiveStage
  return {
    ...card,
    tags: card.tags ? [...card.tags] : undefined,
    defaults: card.defaults ? { ...card.defaults } : undefined,
    modules: card.modules
      ? card.modules.map((m) => ({
          ...m,
          triggers: m.triggers ? [...m.triggers] : undefined,
        }))
      : undefined,
    immersiveStage: stage
      ? {
          html: stage.html,
          ...(stage.bundleId ? { bundleId: stage.bundleId, bundleFileCount: stage.bundleFileCount, bundleExtractedBytes: stage.bundleExtractedBytes } : {}),
          initialState: stage.initialState
            ? (JSON.parse(JSON.stringify(stage.initialState)) as Record<string, unknown>)
            : undefined,
          tools: stage.tools
            ? stage.tools.map((t) => ({
                name: t.name,
                description: t.description,
                parameters: structuredClone(t.parameters ?? {}),
              }))
            : undefined,
          assets: stage.assets
            ? Object.fromEntries(
                Object.entries(stage.assets).map(([k, v]) => [k, { ...v }]),
              )
            : undefined,
          updatedAtMs: stage.updatedAtMs,
        }
      : undefined,
  }
}

/**
 * Deterministic signature of ONLY the parts of a card that enter Token 0 static prefix:
 * name, summary, always modules (title+body), and manual module titles.
 * Editing triggered/manual module bodies does NOT change this signature (0 cache bust).
 */
export function computeCardStaticSignature(card: ContextCard): string {
  const mods = card.modules
  if (!mods || mods.length === 0) {
    return JSON.stringify([card.kind, card.name.trim(), card.summary.trim(), card.content.trim()])
  }
  const alwaysEntries: Array<[string, string]> = []
  const manualTitles: string[] = []
  for (const m of mods) {
    const body = m.body.trim()
    if (!body) continue
    const mode = resolveModuleRouting(m)
    const title = m.title.trim() || card.name
    if (mode === 'always') alwaysEntries.push([title, body])
    else if (mode === 'manual') manualTitles.push(title)
  }
  return JSON.stringify([card.kind, card.name.trim(), storySummary(card), alwaysEntries, manualTitles])
}

export function computeCardStageSignature(card: ContextCard | undefined): string {
  const s = card?.immersiveStage
  if (!s) return ''
  return JSON.stringify([
    s.html,
    s.initialState ?? null,
    s.tools ?? null,
    s.assets ? Object.keys(s.assets).sort().map((k) => [k, s.assets![k]?.dataUrl.length ?? 0]) : null,
  ])
}

export function hasCardStaticUpdate(
  snapshot: ContextCard | undefined,
  liveCard: ContextCard | undefined,
): boolean {
  if (!snapshot || !liveCard) return false
  return (
    computeCardStaticSignature(snapshot) !== computeCardStaticSignature(liveCard) ||
    computeCardStageSignature(snapshot) !== computeCardStageSignature(liveCard)
  )
}

/** Build a compact 2-level path skeleton from manual module titles (e.g. "地理/亚洲"). */
export function formatManualDirectory(titles: string[]): string {
  if (titles.length === 0) return ''
  const groups = new Map<string, string[]>()
  const standalone: string[] = []
  for (const raw of titles) {
    const clean = raw.trim().replace(/^\/+|\/+$/g, '')
    if (!clean) continue
    const slashIdx = clean.indexOf('/')
    if (slashIdx > 0) {
      const root = clean.slice(0, slashIdx).trim()
      const rest = clean.slice(slashIdx + 1).trim()
      const bucket = groups.get(root) ?? []
      if (rest && !bucket.includes(rest)) bucket.push(rest)
      groups.set(root, bucket)
    } else if (!standalone.includes(clean)) {
      standalone.push(clean)
    }
  }
  const lines: string[] = []
  for (const [root, children] of groups) {
    lines.push(
      children.length > 0
        ? `- ${root} (含 ${children.length} 项: ${children.slice(0, 6).join(' / ')}${children.length > 6 ? ' / …' : ''})`
        : `- ${root}`,
    )
  }
  for (const item of standalone) {
    lines.push(`- ${item}`)
  }
  if (lines.length === 0) return ''
  return `[可查阅模块目录（仅标题，正文未加载；需要时调用 read_module 按路径前缀一次拉取）]\n${lines.join('\n')}`
}

/**
 * [设计意图] 目录、精确路径和模糊匹配共用可见性检查。关键词章节只认用户原话，
 * 工具猜出的标题或查询参数不能解锁它。指定原卡时不能因查找失败改查另一张。
 */
export function readModuleByPath(
  cards: readonly ContextCard[],
  rawPath: string,
  cardName?: string,
  userInput = '',
): ReadModuleResult {
  const clean = rawPath.trim().replace(/^\/+|\/+$/g, '')
  const needle = clean.toLowerCase()
  const cardNeedle = cardName?.trim().toLowerCase()
  const user = userInput.trim().toLowerCase()
  const direct: ReadModuleResult['matched'] = []
  const fallback: ReadModuleResult['matched'] = []
  if (needle) for (const card of cards) {
    if (cardNeedle && card.name.trim().toLowerCase() !== cardNeedle && card.id.toLowerCase() !== cardNeedle) continue
    for (const mod of card.modules ?? []) {
      if (resolveModuleRouting(mod) === 'triggered' && !matchingTriggers(mod, user).length) continue
      const body = mod.body.trim()
      if (!body) continue
      const title = mod.title.trim() || card.name
      const entry = { cardName: card.name, title, body }
      const exact = [title, card.name + '/' + title].some(label => {
        const path = label.replace(/^\/+|\/+$/g, '').toLowerCase()
        return path === needle || path.startsWith(needle + '/')
      })
      if (exact) direct.push(entry)
      else if (title.toLowerCase().includes(needle)) fallback.push(entry)
    }
  }
  const matched = direct.length ? direct : fallback
  const text =
    matched.length > 0
      ? matched.map((m) => `【${m.cardName} · ${m.title}】\n${m.body}`).join('\n\n')
      : `未在当前挂载卡片中找到路径「${clean || rawPath}」对应的设定模块。`

  return { path: clean || rawPath, matched, text }
}

/**
 * Pure TypeScript Memory Router (zero React/DOM, zero Python/shell).
 *
 * Cache & Anti-Loop Contract:
 * 1. `always` modules are placed in `staticBlocks` (Token 0 prefix) and stay deterministic.
 * 2. `triggered` modules scan ONLY `latestUserInput` (never AI replies or already-injected lore),
 *    preventing self-triggering loops and keeping historical KV prefix cache 100% intact.
 * 3. `manual` modules emit only a compact path-tree directory in `manualDirectoryText`.
 */
export function routeCardModules(
  cards: readonly ContextCard[],
  latestUserInput: string,
): MemoryRouteResult {
  const staticBlocks: string[] = []
  const triggeredHits: TriggeredModuleHit[] = []
  const manualIndex: string[] = []
  const manualTitles: string[] = []
  const normalizedUser = latestUserInput.trim().toLowerCase()

  for (const card of cards) {
    const header = `[${card.kind.toUpperCase()}] ${card.name}: ${storySummary(card)}`
    const modules = card.modules
    if (!modules || modules.length === 0) {
      staticBlocks.push([header, card.content].filter(Boolean).join('\n'))
      continue
    }

    const alwaysLines: string[] = []
    for (const mod of modules) {
      const body = mod.body.trim()
      if (!body) continue
      const title = mod.title.trim() || card.name
      const mode = resolveModuleRouting(mod)

      if (mode === 'always') {
        alwaysLines.push(`[${title}] ${body}`)
      } else if (mode === 'triggered') {
        const matchedKeywords = matchingTriggers(mod, normalizedUser)
        if (matchedKeywords.length) {
          triggeredHits.push({ cardId: card.id, cardName: card.name, moduleId: mod.id, title, body, matchedKeywords })
        }
      } else {
        manualIndex.push(`${card.name} / ${title}`)
        manualTitles.push(title)
      }
    }

    staticBlocks.push([header, ...alwaysLines].join('\n'))
  }

  const triggeredTailBlock =
    triggeredHits.length > 0
      ? [
          '[Memory routing · triggered by latest user input]',
          ...triggeredHits.map(
            (hit) =>
              `【${hit.cardName} · ${hit.title}】(${hit.matchedKeywords.join(', ')})\n${hit.body}`,
          ),
        ].join('\n\n')
      : ''

  return {
    staticBlocks,
    triggeredHits,
    triggeredTailBlock,
    manualIndex,
    manualDirectoryText: formatManualDirectory(manualTitles),
  }
}

export const DEFAULT_MEMORY_CHANNEL = 'public'

export function normalizeChannelId(channelId?: string | null): string {
  const clean = typeof channelId === 'string' ? channelId.trim() : ''
  return clean || DEFAULT_MEMORY_CHANNEL
}

/**
 * Resolves the physical channel visibility whitelist for a turn:
 * - Returns `null` when wildcard `'*'` is requested (omniscient GM/director sees all channels).
 * - When `visibleChannels` is provided, always includes the turn's own `channelId`.
 * - When omitted: a `'public'` turn sees ONLY `'public'` (private `char:*` channels stay isolated);
 *   a private turn like `'char:A'` sees `['public', 'char:A']` (and never `'char:B'`).
 */
export function resolveVisibleChannelSet(
  channelId?: string | null,
  visibleChannels?: readonly string[] | null,
): ReadonlySet<string> | null {
  const selfChannel = normalizeChannelId(channelId)
  if (visibleChannels && visibleChannels.length > 0) {
    const cleaned = visibleChannels.map((c) => c.trim()).filter(Boolean)
    if (cleaned.includes('*')) return null
    if (cleaned.length > 0) {
      const set = new Set(cleaned)
      set.add(selfChannel)
      return set
    }
  }
  if (selfChannel === DEFAULT_MEMORY_CHANNEL) {
    return new Set([DEFAULT_MEMORY_CHANNEL])
  }
  return new Set([DEFAULT_MEMORY_CHANNEL, selfChannel])
}

export function isChannelVisible(
  itemChannelId: string | undefined | null,
  visibleSet: ReadonlySet<string> | null | undefined,
): boolean {
  if (visibleSet == null) return true
  return visibleSet.has(normalizeChannelId(itemChannelId))
}

/**
 * Mode-aware conversation history serializer:
 * - Physically filters out messages whose `channelId` is not in `visibleChannels` (when provided).
 * - In `chat` mode: preserves human-readable Chat + Work dialogue so spoken agreements in
 *   Work are never forgotten, while stripping all raw `workToolTranscript` (`tool_calls` /
 *   `role: "tool"`) JSON noise and skipping empty tool-only turns.
 * - In `work` mode: preserves full Chat + Work context AND replays `workToolTranscript`
 *   (`assistant.tool_calls` + `role: "tool"`) so multi-turn card engineering never loses track.
 */
export function expandHistoryForMode(
  items: readonly ChatMessage[],
  currentMode: 'chat' | 'work',
  toContent: (msg: ChatMessage) => string = (m) => m.content,
  toImages?: (msg: ChatMessage) => LiveWireImage[] | undefined,
  visibleChannels?: ReadonlySet<string> | null,
): { messages: LiveWireMessage[]; isolatedWorkCount: number; isolatedChannelCount: number } {
  const messages: LiveWireMessage[] = []
  let isolatedWorkCount = 0
  let isolatedChannelCount = 0

  for (const item of items) {
    if (!isChannelVisible(item.channelId, visibleChannels)) {
      isolatedChannelCount += 1
      continue
    }

    if (
      currentMode === 'chat' &&
      item.role === 'assistant' &&
      item.workToolTranscript &&
      item.workToolTranscript.length > 0
    ) {
      isolatedWorkCount += item.workToolTranscript.length
    }

    if (
      currentMode === 'work' &&
      item.role === 'assistant' &&
      item.workToolTranscript &&
      item.workToolTranscript.length > 0
    ) {
      for (const entry of item.workToolTranscript) {
        messages.push({
          role: 'assistant',
          content: entry.assistantText ?? '',
          ...(entry.reasoningContent ? { reasoning_content: entry.reasoningContent } : {}),
          ...(entry.thinkingSignature ? { thinking_signature: entry.thinkingSignature } : {}),
          tool_calls: entry.toolCalls,
        })
        for (const res of entry.toolResults) {
          messages.push({
            role: 'tool',
            tool_call_id: res.toolCallId,
            content: res.content,
          })
        }
      }
    }

    const content = toContent(item)
    const images = toImages?.(item)
    if (currentMode === 'chat' && item.sessionMode === 'work' && !content.trim() && !images?.length) {
      continue
    }

    const replayedWorkReasoning =
      currentMode === 'work' && item.role === 'assistant' && Boolean(item.workToolTranscript?.some((e) => e.reasoningContent))
    const reasoningPatch = item.role === 'assistant' && item.thinking && !replayedWorkReasoning ? { reasoning_content: item.thinking } : {}
    messages.push(images ? { role: item.role, content, images, ...reasoningPatch } : { role: item.role, content, ...reasoningPatch })
  }

  return { messages, isolatedWorkCount, isolatedChannelCount }
}

/**
 * Filters a session's Live Memory Tree to ONLY nodes that belong to the current active branch
 * AND are visible in the active `visibleChannels` set (if provided):
 * - Manual nodes (`!sourceMessageId`) are active when their channel is visible.
 * - Auto-distilled nodes are active ONLY when `sourceMessageId` is in `activePathMessageIds`
 *   AND their channel is visible.
 */
export function filterActiveMemoryTreeNodes(
  nodes: readonly MemoryTreeNode[] | undefined,
  activePathMessageIds: ReadonlySet<string>,
  visibleChannels?: ReadonlySet<string> | null,
): MemoryTreeNode[] {
  if (!nodes || nodes.length === 0) return []
  return nodes.filter(
    (n) =>
      (!n.sourceMessageId || activePathMessageIds.has(n.sourceMessageId)) &&
      isChannelVisible(n.channelId, visibleChannels),
  )
}

/**
 * Wraps active Live Memory Tree nodes as a virtual ContextCard for routing.
 * Nodes default to `'triggered'` so growing memory never mutates Token 0 static prefix!
 */
export function buildActiveMemoryTreeCard(
  nodes: readonly MemoryTreeNode[] | undefined,
  activePathMessageIds: ReadonlySet<string>,
  visibleChannels?: ReadonlySet<string> | null,
): ContextCard | null {
  const active = filterActiveMemoryTreeNodes(nodes, activePathMessageIds, visibleChannels)
  if (active.length === 0) return null
  return {
    id: '__session_memory_tree__',
    kind: 'world',
    name: '本局记忆树',
    summary: '随本局剧情动态生长的独立记忆节点',
    content: '',
    modules: active.map((n) => ({
      id: n.id,
      title: n.title,
      body: n.body,
      routing: n.routing ?? 'triggered',
      triggers: n.triggers,
    })),
    updatedAtMs: active[active.length - 1]?.createdAtMs ?? 0,
  }
}

export interface DistilledMemoryDraft {
  title: string
  body: string
  triggers: string[]
}

/** Tolerantly parses JSON array of distilled memory nodes from background LLM output. */
export function parseDistilledMemoryJson(rawText: string): DistilledMemoryDraft[] {
  const trimmed = rawText.trim()
  if (!trimmed) return []
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)
  const candidate = (fenced ? fenced[1] : trimmed).trim()
  const arrayStart = candidate.indexOf('[')
  const arrayEnd = candidate.lastIndexOf(']')
  if (arrayStart < 0 || arrayEnd <= arrayStart) return []
  try {
    const parsed: unknown = JSON.parse(candidate.slice(arrayStart, arrayEnd + 1))
    if (!Array.isArray(parsed)) return []
    const out: DistilledMemoryDraft[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Record<string, unknown>
      const title = typeof rec.title === 'string' ? rec.title.trim() : ''
      const body = typeof rec.body === 'string' ? rec.body.trim() : ''
      const rawTriggers = Array.isArray(rec.triggers)
        ? rec.triggers.map((t) => String(t).trim()).filter(Boolean)
        : typeof rec.triggers === 'string'
          ? parseTriggerInput(rec.triggers)
          : []
      if (!title || !body) continue
      out.push({ title, body, triggers: rawTriggers })
    }
    return out
  } catch {
    return []
  }
}
