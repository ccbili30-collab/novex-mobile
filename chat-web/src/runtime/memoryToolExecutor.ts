import type { MemoryTreeNode } from '../bridge/protocol'
import { isChannelVisible, normalizeChannelId } from './memoryRouter'

export interface ManageMemoryNodeParams {
  args: Record<string, unknown>
  nodes: readonly MemoryTreeNode[]
  turnChannelId: string | undefined
  visibleChannelSet: ReadonlySet<string> | null
  locale: 'zh' | 'en'
  allocateId: () => string
}

export interface ManageMemoryNodeResult {
  nextNodes?: MemoryTreeNode[]
  resultJson: string
  stepLabel: string
  stepSummary: string
}

function isTargetChannelAllowed(
  channelId: string,
  visibleChannelSet: ReadonlySet<string> | null,
): boolean {
  if (visibleChannelSet === null) return true
  return visibleChannelSet.has(normalizeChannelId(channelId))
}

/**
 * Executes the `manage_memory_node` tool with strict multi-character channel isolation.
 * A private-channel turn can only list, create, update, delete, or re-channel nodes
 * within its `visibleChannelSet` (or all nodes when `visibleChannelSet === null` / wildcard).
 */
export function executeManageMemoryNodeTool(params: ManageMemoryNodeParams): ManageMemoryNodeResult {
  const { args, nodes, turnChannelId, visibleChannelSet, locale, allocateId } = params
  const memAction = typeof args.action === 'string' ? args.action.trim() : 'list'
  const nodeIdArg = typeof args.nodeId === 'string' ? args.nodeId.trim() : ''
  const titleArg = typeof args.title === 'string' ? args.title.trim() : ''
  const bodyArg = typeof args.body === 'string' ? args.body.trim() : ''
  const channelArg = typeof args.channelId === 'string' ? args.channelId.trim() : ''
  const triggersArg = Array.isArray(args.triggers)
    ? args.triggers.map((t) => String(t).trim()).filter(Boolean)
    : undefined

  const list = [...nodes]
  const visibleNodes = list.filter((n) => isChannelVisible(n.channelId, visibleChannelSet))

  // When nodeId is explicitly given, match strictly by id so a mismatched title
  // cannot silently redirect the operation onto a different visible node.
  const matchNode = (n: MemoryTreeNode): boolean =>
    nodeIdArg
      ? n.id === nodeIdArg
      : Boolean(titleArg && n.title.trim().toLowerCase() === titleArg.toLowerCase())

  const findMatchedIdx = (): { idx: number; forbidden: boolean } => {
    const visibleIdx = list.findIndex((n) => isChannelVisible(n.channelId, visibleChannelSet) && matchNode(n))
    if (visibleIdx >= 0) return { idx: visibleIdx, forbidden: false }
    const hiddenIdx = list.findIndex((n) => !isChannelVisible(n.channelId, visibleChannelSet) && matchNode(n))
    return { idx: -1, forbidden: hiddenIdx >= 0 }
  }

  if (memAction === 'list') {
    return {
      resultJson: JSON.stringify({
        count: visibleNodes.length,
        nodes: visibleNodes.map((n) => ({
          id: n.id,
          title: n.title,
          body: n.body,
          channelId: n.channelId ?? 'public',
          triggers: n.triggers ?? [],
        })),
      }),
      stepLabel: locale === 'zh' ? '查看本局记忆树' : 'List memory tree',
      stepSummary: locale === 'zh' ? `共 ${visibleNodes.length} 条记忆` : `${visibleNodes.length} nodes`,
    }
  }

  if (memAction === 'upsert' && titleArg && bodyArg) {
    const { idx, forbidden } = findMatchedIdx()
    if (forbidden) {
      return {
        resultJson: JSON.stringify({ status: 'forbidden_channel', title: titleArg }),
        stepLabel: locale === 'zh' ? '无权写入其他频道记忆' : 'Forbidden memory channel',
        stepSummary: titleArg,
      }
    }
    const defaultChannel =
      idx >= 0
        ? list[idx].channelId
        : turnChannelId && normalizeChannelId(turnChannelId) !== 'public'
          ? normalizeChannelId(turnChannelId)
          : undefined
    const resolvedChannel = channelArg
      ? normalizeChannelId(channelArg) === 'public'
        ? undefined
        : normalizeChannelId(channelArg)
      : defaultChannel
    if (!isTargetChannelAllowed(resolvedChannel ?? 'public', visibleChannelSet)) {
      return {
        resultJson: JSON.stringify({
          status: 'forbidden_channel',
          channelId: resolvedChannel ?? 'public',
        }),
        stepLabel: locale === 'zh' ? '无权写入目标频道' : 'Forbidden target channel',
        stepSummary: resolvedChannel ?? 'public',
      }
    }
    const nextNode: MemoryTreeNode = {
      id: idx >= 0 ? list[idx].id : allocateId(),
      title: titleArg,
      body: bodyArg,
      routing: 'triggered',
      triggers: triggersArg && triggersArg.length > 0 ? triggersArg : idx >= 0 ? list[idx].triggers : [titleArg],
      sourceMessageId: idx >= 0 ? list[idx].sourceMessageId : undefined,
      ...(resolvedChannel ? { channelId: resolvedChannel } : {}),
      createdAtMs: idx >= 0 ? list[idx].createdAtMs : Date.now(),
    }
    if (idx >= 0) list[idx] = nextNode
    else list.push(nextNode)
    return {
      nextNodes: list,
      resultJson: JSON.stringify({ status: idx >= 0 ? 'updated' : 'created', node: nextNode }),
      stepLabel: locale === 'zh' ? `写入记忆 · ${titleArg}` : `Upsert memory · ${titleArg}`,
      stepSummary: nextNode.channelId ? `频道 ${nextNode.channelId}` : 'public',
    }
  }

  if (memAction === 'delete') {
    const { idx, forbidden } = findMatchedIdx()
    if (forbidden) {
      return {
        resultJson: JSON.stringify({ status: 'forbidden_channel' }),
        stepLabel: locale === 'zh' ? '无权删除其他频道记忆' : 'Forbidden memory delete',
        stepSummary: nodeIdArg || titleArg,
      }
    }
    if (idx >= 0) {
      const [removed] = list.splice(idx, 1)
      return {
        nextNodes: list,
        resultJson: JSON.stringify({ status: 'deleted', id: removed.id, title: removed.title }),
        stepLabel: locale === 'zh' ? `删除记忆 · ${removed.title}` : `Delete memory · ${removed.title}`,
        stepSummary: removed.id,
      }
    }
    return {
      resultJson: JSON.stringify({ status: 'not_found' }),
      stepLabel: locale === 'zh' ? '删除记忆未命中' : 'Memory not found',
      stepSummary: nodeIdArg || titleArg,
    }
  }

  if (memAction === 'set_channel' && channelArg) {
    const { idx, forbidden } = findMatchedIdx()
    if (forbidden) {
      return {
        resultJson: JSON.stringify({ status: 'forbidden_channel' }),
        stepLabel: locale === 'zh' ? '无权修改其他频道记忆' : 'Forbidden memory channel',
        stepSummary: nodeIdArg || titleArg,
      }
    }
    const normalizedTarget = normalizeChannelId(channelArg)
    if (!isTargetChannelAllowed(normalizedTarget, visibleChannelSet)) {
      return {
        resultJson: JSON.stringify({ status: 'forbidden_channel', channelId: normalizedTarget }),
        stepLabel: locale === 'zh' ? '无权切换到目标频道' : 'Forbidden target channel',
        stepSummary: normalizedTarget,
      }
    }
    if (idx >= 0) {
      const updated: MemoryTreeNode = {
        ...list[idx],
        channelId: normalizedTarget === 'public' ? undefined : normalizedTarget,
      }
      list[idx] = updated
      return {
        nextNodes: list,
        resultJson: JSON.stringify({
          status: 'updated',
          id: updated.id,
          title: updated.title,
          channelId: updated.channelId ?? 'public',
        }),
        stepLabel: locale === 'zh' ? `切换记忆频道 · ${updated.title}` : `Set memory channel · ${updated.title}`,
        stepSummary: updated.channelId ?? 'public',
      }
    }
    return {
      resultJson: JSON.stringify({ status: 'not_found' }),
      stepLabel: locale === 'zh' ? '记忆节点未找到' : 'Memory not found',
      stepSummary: nodeIdArg || titleArg,
    }
  }

  return {
    resultJson: JSON.stringify({ status: 'invalid_args' }),
    stepLabel: locale === 'zh' ? '记忆树操作参数不足' : 'Invalid memory args',
    stepSummary: memAction,
  }
}
