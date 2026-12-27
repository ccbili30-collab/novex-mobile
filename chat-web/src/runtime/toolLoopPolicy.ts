import type { MessageSegment } from '../bridge/protocol'

export interface ToolLoopDecisionInput {
  sessionMode: 'chat' | 'work'
  toolNames: readonly string[]
  stageToolNames: ReadonlySet<string>
  roundText: string
  stopForAskQuestion: boolean
}

const TERMINAL_SIDE_EFFECT_TOOLS = new Set(['update_stage_state', 'ask_question'])

/**
 * Standard protocol-driven agent tool-loop policy:
 * - Never continues after `ask_question` (waiting for user choice) or empty tool calls.
 * - Never wakes the model up for a redundant round when the model ALREADY wrote prose
 *   and only invoked terminal side-effect tools (`update_stage_state` or card-declared
 *   stage tools).
 * - For all other tools (e.g. `read_module`, workspace edits), continues the standard
 *   tool-use loop so tool results are fed back to the model cleanly without magic
 *   character-count heuristics.
 */
export function shouldContinueToolLoop(input: ToolLoopDecisionInput): boolean {
  const { toolNames, stageToolNames, roundText, stopForAskQuestion } = input
  if (stopForAskQuestion || toolNames.length === 0) return false

  const trimmedLen = roundText.trim().length
  const allTerminal = toolNames.every(
    (name) => TERMINAL_SIDE_EFFECT_TOOLS.has(name) || stageToolNames.has(name),
  )
  if (allTerminal && trimmedLen > 0) {
    return false
  }

  return true
}

export function appendThinkingSegment(
  segments: readonly MessageSegment[] | undefined,
  delta: string,
): MessageSegment[] {
  if (!delta) return segments ? [...segments] : []
  const next = segments ? [...segments] : []
  const last = next[next.length - 1]
  if (last && last.type === 'thinking') {
    next[next.length - 1] = { type: 'thinking', text: last.text + delta }
  } else {
    next.push({ type: 'thinking', text: delta })
  }
  return next
}

export function appendTextSegment(
  segments: readonly MessageSegment[] | undefined,
  delta: string,
): MessageSegment[] {
  if (!delta) return segments ? [...segments] : []
  const next = segments ? [...segments] : []
  const last = next[next.length - 1]
  if (last && last.type === 'text') {
    next[next.length - 1] = { type: 'text', text: last.text + delta }
  } else {
    next.push({ type: 'text', text: delta })
  }
  return next
}

export function appendToolSegment(
  segments: readonly MessageSegment[] | undefined,
  stepId: string,
): MessageSegment[] {
  if (!stepId) return segments ? [...segments] : []
  const next = segments ? [...segments] : []
  if (next.some((seg) => seg.type === 'tool' && seg.stepId === stepId)) {
    return next
  }
  next.push({ type: 'tool', stepId })
  return next
}

/**
 * Splits a leading `<think>...</think>` block out of streaming `delta.content`
 * without touching literal `<think>` mentions inside normal prose or holding back
 * trailing characters of regular answers.
 */
export function createLeadingThinkTagFilter(
  onThinking: (delta: string) => void,
  onText: (delta: string) => void,
): (chunk: string, flushEnd?: boolean) => void {
  let state: 'start' | 'in_think' | 'prose' = 'start'
  let buf = ''
  return (chunk: string, flushEnd = false) => {
    if (state === 'prose') {
      if (chunk) onText(chunk)
      return
    }
    buf += chunk
    while (buf.length > 0) {
      if (state === 'start') {
        const trimmed = buf.replace(/^\s+/, '')
        if (!trimmed) {
          if (flushEnd) {
            onText(buf)
            buf = ''
            state = 'prose'
          }
          break
        }
        if (/^<think>/i.test(trimmed)) {
          const openIdx = buf.search(/<think>/i)
          buf = buf.slice(openIdx + 7)
          state = 'in_think'
          continue
        }
        if (!flushEnd && '<think>'.startsWith(trimmed.toLowerCase())) {
          break
        }
        onText(buf)
        buf = ''
        state = 'prose'
        break
      }
      const closeIdx = buf.search(/<\/think>/i)
      if (closeIdx >= 0) {
        const before = buf.slice(0, closeIdx)
        if (before) onThinking(before)
        buf = buf.slice(closeIdx + 8)
        state = 'prose'
        if (buf) {
          onText(buf)
          buf = ''
        }
        break
      }
      const ltIdx = buf.lastIndexOf('<')
      if (!flushEnd && ltIdx >= 0 && buf.length - ltIdx < 8) {
        const safe = buf.slice(0, ltIdx)
        if (safe) onThinking(safe)
        buf = buf.slice(ltIdx)
        break
      }
      onThinking(buf)
      buf = ''
      break
    }
  }
}
