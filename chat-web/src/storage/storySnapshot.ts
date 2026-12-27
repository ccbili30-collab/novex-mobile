import type { PersistedSessionRecord } from './localDb'

/**
 * [设计意图] 用户保存卡片或新开故事时，其他回复可以正在进行。
 * 存档保留已经写出的文字。重开不能恢复原连接，尚未结束的回复只能显示为中断。
 * 只复制正在运行的那条消息，绝不改动屏幕上的回复或终态。正常结束后再保存完整结果。
 * 只有能重新连接到原任务时，存档才可以保留运行中状态。
 */
export function storiesAtRest(
  stories: PersistedSessionRecord[],
  runs: ReadonlyMap<string, { assistantId: string }>,
): PersistedSessionRecord[] {
  if (!runs.size) return stories
  return stories.map(story => {
    const run = runs.get(story.id)
    if (!run) return story
    const index = story.messages.findIndex(m => m.id === run.assistantId)
    const message = story.messages[index]
    if (message?.role !== 'assistant' || !message.phase || ['done', 'stopped', 'error'].includes(message.phase)) return story
    const messages = story.messages.slice()
    messages[index] = {
      ...message, phase: 'stopped', phaseDetail: undefined,
      tools: message.tools?.map(step => step.status === 'running' || step.status === 'awaiting_approval'
        ? { ...step, status: 'error' as const } : step),
    }
    return { ...story, messages }
  })
}
