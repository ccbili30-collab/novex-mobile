import type { ChatMessage } from '../bridge/protocol'

export const ROOT_KEY = '__root__'

export function parentKeyOf(parentId: string | null | undefined): string {
  return parentId ?? ROOT_KEY
}

export type InputMessageNode = Omit<ChatMessage, 'parentId'> & {
  parentId?: string | null
}

export function normalizeLinearMessages(
  messages: readonly InputMessageNode[],
): ChatMessage[] {
  let prevId: string | null = null
  return messages.map((msg) => {
    const resolvedParent = msg.parentId !== undefined ? msg.parentId : prevId
    prevId = msg.id
    return { ...msg, parentId: resolvedParent }
  })
}

function buildTreeIndex(nodes: readonly ChatMessage[]) {
  const byId = new Map<string, ChatMessage>()
  const childrenByParent = new Map<string, ChatMessage[]>()

  for (const node of nodes) {
    byId.set(node.id, node)
    const key = parentKeyOf(node.parentId)
    const list = childrenByParent.get(key)
    if (list) {
      list.push(node)
    } else {
      childrenByParent.set(key, [node])
    }
  }

  return { byId, childrenByParent }
}

function descendToLeaf(
  startKey: string,
  childrenByParent: Map<string, ChatMessage[]>,
  preferredChildByParent: Record<string, string>,
  visited: Set<string>,
): ChatMessage[] {
  const trail: ChatMessage[] = []
  let currentKey = startKey

  while (true) {
    const children = childrenByParent.get(currentKey)
    if (!children || children.length === 0) break
    const preferredId = preferredChildByParent[currentKey]
    const nextNode =
      (preferredId ? children.find((c) => c.id === preferredId) : undefined) ??
      children[children.length - 1]
    if (!nextNode || visited.has(nextNode.id)) break
    visited.add(nextNode.id)
    trail.push(nextNode)
    currentKey = nextNode.id
  }

  return trail
}

export function resolveActivePath(
  nodes: readonly ChatMessage[],
  activeLeafId: string | null,
  preferredChildByParent: Record<string, string> = {},
): ChatMessage[] {
  if (nodes.length === 0) return []
  const { byId, childrenByParent } = buildTreeIndex(nodes)

  if (activeLeafId && byId.has(activeLeafId)) {
    const upChain: ChatMessage[] = []
    const visited = new Set<string>()
    let cursor: ChatMessage | undefined = byId.get(activeLeafId)

    while (cursor && !visited.has(cursor.id)) {
      visited.add(cursor.id)
      upChain.push(cursor)
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined
    }
    upChain.reverse()

    const downChain = descendToLeaf(
      activeLeafId,
      childrenByParent,
      preferredChildByParent,
      visited,
    )
    return [...upChain, ...downChain]
  }

  return descendToLeaf(
    ROOT_KEY,
    childrenByParent,
    preferredChildByParent,
    new Set<string>(),
  )
}

export interface SiblingNavIds {
  readonly siblingIds: readonly string[]
  readonly index: number
  readonly total: number
}

export function getSiblingInfo(
  nodes: readonly ChatMessage[],
  messageId: string,
): { siblings: ChatMessage[]; index: number; total: number } {
  const target = nodes.find((n) => n.id === messageId)
  if (!target) return { siblings: [], index: 0, total: 0 }
  const targetParentKey = parentKeyOf(target.parentId)
  const siblings = nodes.filter(
    (n) => parentKeyOf(n.parentId) === targetParentKey,
  )
  const index = Math.max(
    0,
    siblings.findIndex((s) => s.id === messageId),
  )
  return { siblings, index, total: siblings.length }
}

/**
 * 单遍 O(N) 构建全部消息的同级分支索引，供超长对话稳定传入 React.memo。
 */
export function buildSiblingInfoMap(
  nodes: readonly ChatMessage[],
): Map<string, SiblingNavIds> {
  const groups = new Map<string, string[]>()
  for (const node of nodes) {
    const key = parentKeyOf(node.parentId)
    const list = groups.get(key)
    if (list) {
      list.push(node.id)
    } else {
      groups.set(key, [node.id])
    }
  }
  const result = new Map<string, SiblingNavIds>()
  for (const siblingIds of groups.values()) {
    const total = siblingIds.length
    for (let i = 0; i < total; i++) {
      result.set(siblingIds[i], { siblingIds, index: i, total })
    }
  }
  return result
}

export function switchSiblingBranch(
  nodes: readonly ChatMessage[],
  targetSiblingId: string,
  preferredChildByParent: Record<string, string>,
): { activeLeafId: string; preferredChildByParent: Record<string, string> } {
  const target = nodes.find((n) => n.id === targetSiblingId)
  if (!target) {
    return { activeLeafId: targetSiblingId, preferredChildByParent }
  }
  const nextPreferred: Record<string, string> = {
    ...preferredChildByParent,
    [parentKeyOf(target.parentId)]: targetSiblingId,
  }
  const { childrenByParent } = buildTreeIndex(nodes)
  const visited = new Set<string>([targetSiblingId])
  const down = descendToLeaf(
    targetSiblingId,
    childrenByParent,
    nextPreferred,
    visited,
  )
  const leafId = down.length > 0 ? down[down.length - 1].id : targetSiblingId
  return { activeLeafId: leafId, preferredChildByParent: nextPreferred }
}

export function computeInContextIds(
  path: readonly ChatMessage[],
  maxContextMessages: number,
): Set<string> {
  let lastDividerIndex = -1
  for (let i = 0; i < path.length; i++) {
    if (path[i].isContextDivider) {
      lastDividerIndex = i
    }
  }
  const afterDivider = (
    lastDividerIndex >= 0 ? path.slice(lastDividerIndex + 1) : path
  ).filter((m) => !m.isContextDivider)

  const retained =
    maxContextMessages > 0
      ? afterDivider.slice(-maxContextMessages)
      : afterDivider

  return new Set(retained.map((m) => m.id))
}

export function deleteMessageNodes(
  nodes: readonly ChatMessage[],
  messageId: string,
  mode: 'single' | 'subtree',
  preferredChildByParent: Record<string, string>,
): {
  messages: ChatMessage[]
  activeLeafId: string | null
  preferredChildByParent: Record<string, string>
} {
  const target = nodes.find((n) => n.id === messageId)
  if (!target) {
    const path = resolveActivePath(nodes, null, preferredChildByParent)
    return {
      messages: nodes.slice(),
      activeLeafId: path.length > 0 ? path[path.length - 1].id : null,
      preferredChildByParent,
    }
  }

  const parentKey = parentKeyOf(target.parentId)

  if (mode === 'subtree') {
    const { childrenByParent } = buildTreeIndex(nodes)
    const removed = new Set<string>([messageId])
    const queue = [messageId]
    while (queue.length > 0) {
      const current = queue.shift()!
      const kids = childrenByParent.get(current) ?? []
      for (const kid of kids) {
        if (!removed.has(kid.id)) {
          removed.add(kid.id)
          queue.push(kid.id)
        }
      }
    }

    const oldSiblings = nodes.filter(
      (n) => parentKeyOf(n.parentId) === parentKey,
    )
    const oldSiblingIndex = oldSiblings.findIndex((s) => s.id === messageId)
    const nextNodes = nodes.filter((n) => !removed.has(n.id))

    const nextPreferred: Record<string, string> = {}
    for (const [k, v] of Object.entries(preferredChildByParent)) {
      if (!removed.has(k) && !removed.has(v)) {
        nextPreferred[k] = v
      }
    }

    const remainingSiblings = nextNodes.filter(
      (n) => parentKeyOf(n.parentId) === parentKey,
    )
    let fallbackAnchor: string | null = target.parentId
    if (remainingSiblings.length > 0) {
      const pickIdx = Math.min(
        Math.max(0, oldSiblingIndex - 1),
        remainingSiblings.length - 1,
      )
      const picked = remainingSiblings[pickIdx]
      nextPreferred[parentKey] = picked.id
      fallbackAnchor = picked.id
    }

    const resolvedPath = resolveActivePath(
      nextNodes,
      fallbackAnchor,
      nextPreferred,
    )
    return {
      messages: nextNodes,
      activeLeafId:
        resolvedPath.length > 0
          ? resolvedPath[resolvedPath.length - 1].id
          : null,
      preferredChildByParent: nextPreferred,
    }
  }

  // mode === 'single': reparent direct children to target.parentId
  const directChildren = nodes.filter((n) => n.parentId === messageId)
  const nextNodes = nodes
    .filter((n) => n.id !== messageId)
    .map((n) =>
      n.parentId === messageId ? { ...n, parentId: target.parentId } : n,
    )

  const nextPreferred: Record<string, string> = {}
  for (const [k, v] of Object.entries(preferredChildByParent)) {
    if (k === messageId) continue
    if (v === messageId) {
      if (directChildren.length > 0) {
        const preferredGrandchild = preferredChildByParent[messageId]
        const chosen =
          (preferredGrandchild
            ? directChildren.find((c) => c.id === preferredGrandchild)
            : undefined) ?? directChildren[0]
        nextPreferred[k] = chosen.id
      }
      continue
    }
    nextPreferred[k] = v
  }

  const anchorId =
    directChildren.length > 0
      ? (nextPreferred[parentKey] ?? directChildren[0].id)
      : target.parentId

  const resolvedPath = resolveActivePath(nextNodes, anchorId, nextPreferred)
  return {
    messages: nextNodes,
    activeLeafId:
      resolvedPath.length > 0 ? resolvedPath[resolvedPath.length - 1].id : null,
    preferredChildByParent: nextPreferred,
  }
}

export function insertDividerAfter(
  nodes: readonly ChatMessage[],
  afterMessageId: string,
  dividerId: string,
  createdAtMs = Date.now(),
): {
  messages: ChatMessage[]
  dividerNode: ChatMessage
  activeLeafId: string
} {
  const dividerNode: ChatMessage = {
    id: dividerId,
    parentId: afterMessageId,
    role: 'assistant',
    content: '',
    isContextDivider: true,
    createdAtMs,
  }

  const afterIdx = nodes.findIndex((n) => n.id === afterMessageId)
  if (afterIdx < 0) {
    return {
      messages: [...nodes, dividerNode],
      dividerNode,
      activeLeafId: dividerId,
    }
  }

  const hadChildren = nodes.some((n) => n.parentId === afterMessageId)
  const nextNodes: ChatMessage[] = []
  for (let i = 0; i < nodes.length; i++) {
    const item = nodes[i]
    nextNodes.push(
      item.parentId === afterMessageId
        ? { ...item, parentId: dividerId }
        : item,
    )
    if (i === afterIdx) {
      nextNodes.push(dividerNode)
    }
  }

  const activeLeafId = hadChildren
    ? (resolveActivePath(nextNodes, null).slice(-1)[0]?.id ?? dividerId)
    : dividerId

  return {
    messages: nextNodes,
    dividerNode,
    activeLeafId,
  }
}

export function clonePathUpTo(
  nodes: readonly ChatMessage[],
  targetMessageId: string,
  idPrefix: string,
): { nodes: ChatMessage[]; activeLeafId: string | null } {
  const byId = new Map<string, ChatMessage>()
  for (const node of nodes) {
    byId.set(node.id, node)
  }
  const path: ChatMessage[] = []
  const visited = new Set<string>()
  let cursor = byId.get(targetMessageId)

  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id)
    path.push(cursor)
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined
  }
  path.reverse()

  let prevId: string | null = null
  const cloned = path.map((item, idx) => {
    const nextId = `${idPrefix}-${idx + 1}`
    const copy: ChatMessage = {
      ...item,
      id: nextId,
      parentId: prevId,
      tools: item.tools ? item.tools.map((t) => ({ ...t })) : undefined,
      frames: item.frames ? item.frames.map((f) => ({ ...f })) : undefined,
    }
    prevId = nextId
    return copy
  })

  return {
    nodes: cloned,
    activeLeafId: cloned.length > 0 ? cloned[cloned.length - 1].id : null,
  }
}

const wordCountCache = new WeakMap<ChatMessage, number>()

export function estimateWordCount(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) return 0
  const cjkMatches = trimmed.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g)
  const cjkCount = cjkMatches ? cjkMatches.length : 0
  const nonCjk = trimmed
    .replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, ' ')
    .trim()
  const nonCjkWords = nonCjk ? nonCjk.split(/\s+/).length : 0
  return cjkCount + nonCjkWords
}

export function estimateWordCountCached(message: ChatMessage): number {
  const cached = wordCountCache.get(message)
  if (cached !== undefined) return cached
  const computed = estimateWordCount(message.content)
  wordCountCache.set(message, computed)
  return computed
}

export function estimateTokens(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) return 0
  const cjkMatches = trimmed.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g)
  const cjkCount = cjkMatches ? cjkMatches.length : 0
  const otherCount = Math.max(0, trimmed.length - cjkCount)
  return Math.max(1, Math.ceil(cjkCount * 1.15 + otherCount / 4))
}

export function exportPathToMarkdown(
  title: string,
  path: readonly ChatMessage[],
): string {
  const lines: string[] = [`# ${title}`, '']
  for (const msg of path) {
    if (msg.isContextDivider) {
      lines.push('---', '')
      continue
    }
    const heading =
      msg.role === 'user'
        ? '## User'
        : `## Assistant${msg.modelName ? ` (${msg.modelName})` : ''}`
    lines.push(heading, '')
    if (msg.quotedText) {
      lines.push(`> ${msg.quotedText.replace(/\n/g, '\n> ')}`, '')
    }
    if (msg.thinking) {
      lines.push('<details>', '<summary>Thinking</summary>', '', msg.thinking, '', '</details>', '')
    }
    if (msg.content) {
      lines.push(msg.content, '')
    }
  }
  return lines.join('\n')
}

export function exportSessionToJson(
  title: string,
  nodes: readonly ChatMessage[],
  activeLeafId: string | null,
): string {
  return JSON.stringify(
    {
      title,
      activeLeafId,
      exportedAt: new Date().toISOString(),
      messages: nodes,
    },
    null,
    2,
  )
}
