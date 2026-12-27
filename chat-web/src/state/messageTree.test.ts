import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '../bridge/protocol'
import {
  buildSiblingInfoMap,
  clonePathUpTo,
  computeInContextIds,
  deleteMessageNodes,
  estimateTokens,
  estimateWordCount,
  estimateWordCountCached,
  exportPathToMarkdown,
  getSiblingInfo,
  insertDividerAfter,
  normalizeLinearMessages,
  resolveActivePath,
  switchSiblingBranch,
} from './messageTree'

function makeMsg(
  id: string,
  parentId: string | null,
  role: 'user' | 'assistant',
  content: string,
  extra: Partial<ChatMessage> = {},
): ChatMessage {
  return {
    id,
    parentId,
    role,
    content,
    createdAtMs: 1000,
    ...extra,
  }
}

describe('messageTree', () => {
  it('resolves active branches and remembers preferred child per parent', () => {
    const nodes: ChatMessage[] = [
      makeMsg('u1', null, 'user', '问题 1'),
      makeMsg('a1-1', 'u1', 'assistant', '回答 1-1'),
      makeMsg('u2-on-1', 'a1-1', 'user', '追问 1'),
      makeMsg('a1-2', 'u1', 'assistant', '回答 1-2'),
    ]

    // Default resolves to latest branch (a1-2)
    expect(resolveActivePath(nodes, null).map((m) => m.id)).toEqual(['u1', 'a1-2'])
    expect(getSiblingInfo(nodes, 'a1-2')).toMatchObject({ index: 1, total: 2 })
    const siblingMap = buildSiblingInfoMap(nodes)
    expect(siblingMap.get('a1-1')).toEqual({ siblingIds: ['a1-1', 'a1-2'], index: 0, total: 2 })
    expect(siblingMap.get('a1-2')).toEqual({ siblingIds: ['a1-1', 'a1-2'], index: 1, total: 2 })

    // Switch back to first branch -> automatically descends to u2-on-1!
    const switched = switchSiblingBranch(nodes, 'a1-1', {})
    expect(switched.activeLeafId).toBe('u2-on-1')
    expect(
      resolveActivePath(nodes, switched.activeLeafId, switched.preferredChildByParent).map(
        (m) => m.id,
      ),
    ).toEqual(['u1', 'a1-1', 'u2-on-1'])
  })

  it('computes in-context messages honoring divider and maxContextMessages', () => {
    const path: ChatMessage[] = [
      makeMsg('u1', null, 'user', '旧消息 1'),
      makeMsg('a1', 'u1', 'assistant', '旧回答 1'),
      makeMsg('div1', 'a1', 'assistant', '', { isContextDivider: true }),
      makeMsg('u2', 'div1', 'user', '新消息 2'),
      makeMsg('a2', 'u2', 'assistant', '新回答 2'),
      makeMsg('u3', 'a2', 'user', '新消息 3'),
    ]

    const inCtx = computeInContextIds(path, 2)
    expect([...inCtx]).toEqual(['a2', 'u3'])

    const unlimitedAfterDivider = computeInContextIds(path, 0)
    expect([...unlimitedAfterDivider]).toEqual(['u2', 'a2', 'u3'])
  })

  it('supports single-node delete (reparenting children) and subtree delete', () => {
    const nodes: ChatMessage[] = [
      makeMsg('u1', null, 'user', '1'),
      makeMsg('a1', 'u1', 'assistant', '2'),
      makeMsg('u2', 'a1', 'user', '3'),
    ]

    const single = deleteMessageNodes(nodes, 'a1', 'single', {})
    expect(single.messages.map((m) => [m.id, m.parentId])).toEqual([
      ['u1', null],
      ['u2', 'u1'],
    ])
    expect(single.activeLeafId).toBe('u2')

    const subtree = deleteMessageNodes(nodes, 'a1', 'subtree', {})
    expect(subtree.messages.map((m) => m.id)).toEqual(['u1'])
    expect(subtree.activeLeafId).toBe('u1')
  })

  it('inserts context divider cleanly and clones path when forking', () => {
    const base = normalizeLinearMessages([
      { id: 'u1', role: 'user', content: 'A', createdAtMs: 1 },
      { id: 'a1', role: 'assistant', content: 'B', createdAtMs: 2 },
    ])
    const inserted = insertDividerAfter(base, 'u1', 'div-1', 3)
    expect(inserted.messages.map((m) => [m.id, m.parentId, Boolean(m.isContextDivider)])).toEqual([
      ['u1', null, false],
      ['div-1', 'u1', true],
      ['a1', 'div-1', false],
    ])

    const forked = clonePathUpTo(inserted.messages, 'a1', 'f')
    expect(forked.nodes.map((m) => [m.id, m.parentId])).toEqual([
      ['f-1', null],
      ['f-2', 'f-1'],
      ['f-3', 'f-2'],
    ])
    expect(forked.activeLeafId).toBe('f-3')
  })

  it('estimates words/tokens and exports readable markdown', () => {
    expect(estimateWordCount('你好 world')).toBe(3)
    const msg = makeMsg('m-cache', null, 'user', '你好 world')
    expect(estimateWordCountCached(msg)).toBe(3)
    expect(estimateWordCountCached(msg)).toBe(3)
    expect(estimateTokens('你好 world')).toBeGreaterThan(0)
    const md = exportPathToMarkdown('测试会话', [
      makeMsg('u1', null, 'user', '提问', { quotedText: '引文' }),
      makeMsg('div1', 'u1', 'assistant', '', { isContextDivider: true }),
      makeMsg('a1', 'div1', 'assistant', '回答', {
        modelName: 'DeepSeek-V3',
        thinking: '思路',
      }),
    ])
    expect(md).toContain('# 测试会话')
    expect(md).toContain('> 引文')
    expect(md).toContain('---')
    expect(md).toContain('## Assistant (DeepSeek-V3)')
    expect(md).toContain('<summary>Thinking</summary>')
  })
})
