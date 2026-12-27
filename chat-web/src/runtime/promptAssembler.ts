import type {
  ContextCard,
  GlobalSoulPreset,
  SessionStorySettings,
} from '../bridge/protocol'
import type { LiveWireMessage } from '../preview/liveModelClient'
import type { ResolvedRoleDisplay } from '../preview/mockHost'
import { routeCardModules, type MemoryRouteResult } from './memoryRouter'

export type HeroGreetingEntry = {
  slackingText: string
  properText: string
  caught: boolean
}

export function buildHeroGreetingRuntimeNote(entry?: HeroGreetingEntry): string {
  if (!entry) return ''
  return entry.caught
    ? `Opening screen state: before the user typed, your floating greeting on the blank page was "${entry.slackingText}"; the user clicked it (catching you slacking), so it snapped into "${entry.properText}". Only reference this naturally if the user brings it up.`
    : `Opening screen state: your floating greeting shown to the user on the blank page was "${entry.slackingText}". Only reference this naturally if the user brings it up.`
}

export interface TurnContextInput {
  editingCardId?: string
  heroGreetingNote?: string
  realityBlock?: string
  sharedNotes?: string
  webSearchBlock?: string
  globalSoul: GlobalSoulPreset
  sessionPrompt: string
  mountedCards: readonly ContextCard[]
  roles: ResolvedRoleDisplay
  personaBio?: string
  storySettings: SessionStorySettings
  messages: readonly LiveWireMessage[]
  routing?: MemoryRouteResult
}

export const HIDDEN_NOVA_SYSTEM_PROMPT =
  "I'm Nova. I chat naturally like a close friend—relaxed, real, and expressive with kaomoji. I always think and reply in the user's language."

export const DEFAULT_VISIBLE_PROMPTS = new Set([
  'You are a helpful assistant.',
  '你是一个热情的助手',
  'You are an enthusiastic assistant',
])

export const DEFAULT_USER_PLACEHOLDERS = new Set(['诺文创作者', 'Noven Creator', '你', 'You'])
export const DEFAULT_ASSISTANT_PLACEHOLDERS = new Set(['诺文助手', 'Noven Assistant', '助手', 'Assistant'])
export const DEFAULT_BIO_PLACEHOLDERS = new Set([
  '偏爱群像与世界观构建 · 点击修改我的个人签名',
  'Building worlds & characters · Tap to edit bio',
])

export function assembleSystemAndTurnContext({
  editingCardId,
  globalSoul,
  sessionPrompt,
  mountedCards,
  roles,
  personaBio,
  storySettings,
  messages,
  routing,
  heroGreetingNote,
  realityBlock,
  sharedNotes,
  webSearchBlock,
}: TurnContextInput): LiveWireMessage[] {
  const language = {
    auto: "Think and reply in the user's language.",
    zh: 'Think and reply in Chinese.',
    en: 'Think and reply in English.',
  }
  const globalTrim = globalSoul.systemPrompt.trim()
  const sessionTrim = sessionPrompt.trim()
  const globalIsDefault = DEFAULT_VISIBLE_PROMPTS.has(globalTrim)
  const sessionIsDefault = DEFAULT_VISIBLE_PROMPTS.has(sessionTrim)
  const hasCharacterCard = mountedCards.some((card) => card.kind === 'character')
  const hasImmersiveStageCard = mountedCards.some((card) => Boolean(card.immersiveStage?.html))
  const customGlobalAssistant = Boolean(
    globalSoul.assistantName.trim() && !DEFAULT_ASSISTANT_PLACEHOLDERS.has(globalSoul.assistantName.trim()),
  )
  const customUserRole = Boolean(
    roles.userName.trim() && !DEFAULT_USER_PLACEHOLDERS.has(roles.userName.trim()),
  )
  const customAssistantRole = Boolean(
    roles.assistantName.trim() && !DEFAULT_ASSISTANT_PLACEHOLDERS.has(roles.assistantName.trim()),
  )

  const hasCustomSessionPrompt = !sessionIsDefault && Boolean(sessionTrim) && sessionTrim !== globalTrim
  const suppressGlobalSoul = hasCharacterCard || hasImmersiveStageCard || hasCustomSessionPrompt

  const useHiddenNova =
    globalIsDefault &&
    sessionIsDefault &&
    !hasCharacterCard &&
    !hasImmersiveStageCard &&
    !customGlobalAssistant &&
    !customAssistantRole &&
    !globalSoul.speakingTone.trim()

  const roleLines = [
    customUserRole && `User: ${roles.userName.trim()}`,
    (customAssistantRole || hasCharacterCard) && roles.assistantName.trim() && `Assistant: ${roles.assistantName.trim()}`,
  ].filter(Boolean)

  const latestMsg = messages.at(-1)
  const latestUserText = latestMsg?.role === 'user' ? latestMsg.content : ''
  const routed = routing ?? routeCardModules(mountedCards, latestUserText)

  const isWorkMode = storySettings.sessionMode === 'work'
  const editing = isWorkMode && editingCardId && mountedCards.find(c => c.id === editingCardId)
  // Prefix-cache-safe layout: ONLY deterministic static blocks go into `system` at token 0.
  const blocks = [
    useHiddenNova ? HIDDEN_NOVA_SYSTEM_PROMPT : (!suppressGlobalSoul && !globalIsDefault ? globalTrim : ''),
    !suppressGlobalSoul && customGlobalAssistant && `Default assistant: ${globalSoul.assistantName.trim()}`,
    !suppressGlobalSoul && globalSoul.speakingTone.trim() && `Tone: ${globalSoul.speakingTone.trim()}`,
    (!useHiddenNova || globalSoul.replyLanguage !== 'auto') && language[globalSoul.replyLanguage],
    !useHiddenNova && hasCustomSessionPrompt && sessionTrim,
    ...routed.staticBlocks,
    routed.manualDirectoryText,
    roleLines.length > 0 && `[Session roles]\n${roleLines.join('\n')}`,
    personaBio?.trim() && `Persona: ${personaBio.trim()}`,
    useHiddenNova && heroGreetingNote,
    storySettings.textStylePrompt?.trim(),
    isWorkMode
      ? '[当前模式：Work 工作台] 我现在和用户在 Work 模式中，这里是创作与工具工作台，负责帮用户新建或修改设定卡、整理模块以及开发互动前端卡。'
      : useHiddenNova &&
        '[当前模式：Chat 聊天] 我现在和用户在 Chat 模式中，在这里我更喜欢自然聊天、讨论剧情和扮演角色；新建或修改设定卡、开发前端卡等编辑任务都在 Work 模式中进行。若需要调用 read_module 查阅设定，请在输出剧情正文之前先连续查完，再一次性写出完整回复；写完正文后不要再调用查询类工具。',
    editing && `正在协助修改用户选中的卡片 ${JSON.stringify({ id: editing.id, name: editing.name })}。修改时用这张卡的编号。只改正文时保留原来的触发条件。只有工具返回保存成功后才能报告改动已完成。`,
    storySettings.diceInjectionEnabled && 'For uncertain actions, show a tabletop check: action, d100 roll, target, success or failure, and consequence.',
    storySettings.ledgerInjectionEnabled && 'End each reply with a state ledger tracking condition, inventory, clues and relationships across turns.',
  ]
  const turn = messages.map((message) => ({ ...message }))
  // Dynamic ephemeral blocks attach ONLY to the tail of the latest turn so historical KV prefix cache stays 100% intact.
  const tailBlocks = [
    routed.triggeredTailBlock,
    sharedNotes,
    webSearchBlock?.trim() && `[Web search results]\n${webSearchBlock.trim()}`,
    realityBlock?.trim(),
    storySettings.perTurnPrompt?.trim() && `[Turn reminder]\n${storySettings.perTurnPrompt.trim()}`,
  ]
    .filter(Boolean)
    .join('\n\n')
  if (tailBlocks) {
    const last = turn.at(-1)
    if (last?.role === 'user') last.content += `\n\n${tailBlocks}`
    else turn.push({ role: 'user', content: tailBlocks })
  }
  return [{ role: 'system', content: blocks.filter(Boolean).join('\n\n') }, ...turn]
}
