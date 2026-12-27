import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '../bridge/protocol'
import {
  accumulateStagePatch,
  buildStageSrcDoc,
  extractStagePatch,
  filterStageStateForChannel,
  mergeStageState,
  resolveActiveStageState,
  sanitizeStagePatchForChannel,
} from './stageProtocol'

describe('stageProtocol (generic zero-preset immersive stage runtime)', () => {
  it('extracts and strips novex-state JSON blocks while keeping normal prose clean', () => {
    const raw =
      '【抖音直播间】主播把镜头往门缝挪了半寸。\n\n```novex-state\n{"clock":"22:18","unread":{"wechat":1}}\n```'
    const res = extractStagePatch(raw, false)
    expect(res.hasStateBlock).toBe(true)
    expect(res.cleanText).toBe('【抖音直播间】主播把镜头往门缝挪了半寸。')
    expect(res.patch).toEqual({ clock: '22:18', unread: { wechat: 1 } })
  })

  it('hides incomplete trailing novex-state fence while streaming', () => {
    const raw = '正文内容。\n\n```novex-state\n{"clock":"22:'
    const res = extractStagePatch(raw, true)
    expect(res.cleanText).toBe('正文内容。')
    expect(res.patch).toBeNull()
  })

  it('supports recursive merge, $append, and $inc operators', () => {
    const base = { clock: '22:00', score: 10, feed: ['a'] }
    const next = mergeStageState(base, {
      clock: '22:05',
      score: { $inc: -3 },
      feed: { $append: ['b', 'c'] },
    })
    expect(next).toEqual({ clock: '22:05', score: 7, feed: ['a', 'b', 'c'] })
  })

  it('replays state deterministically across active branch and rolls back automatically', () => {
    const initial = { room: 'lobby', log: ['start'] }
    const branchA: ChatMessage[] = [
      {
        id: 'a1',
        parentId: null,
        role: 'assistant',
        content: '进入走廊\n```novex-state\n{"room":"hall","log":{"$append":["hall"]}}\n```',
        createdAtMs: 1,
      },
    ]
    const branchB: ChatMessage[] = [
      {
        id: 'b1',
        parentId: null,
        role: 'assistant',
        content: '留在门口\n```novex-state\n{"room":"gate"}\n```',
        createdAtMs: 2,
      },
    ]
    expect(resolveActiveStageState(initial, branchA)).toEqual({
      room: 'hall',
      log: ['start', 'hall'],
    })
    expect(resolveActiveStageState(initial, branchB)).toEqual({
      room: 'gate',
      log: ['start'],
    })
  })

  it('preserves $append via accumulateStagePatch and replays user + assistant tool patches in order', () => {
    const initial = { qq: { xiaozhou: { unread: 1, messages: [{ from: 'them', text: '旧消息' }] } } }
    const msgs: ChatMessage[] = [
      {
        id: 'u1',
        parentId: null,
        role: 'user',
        content: '[QQ · 室友小周] 你是人吗',
        stageStatePatch: { qq: { xiaozhou: { unread: 0, messages: { $append: [{ from: 'me', text: '你是人吗' }] } } } },
        createdAtMs: 1,
      },
      {
        id: 'a1',
        parentId: 'u1',
        role: 'assistant',
        content: '【QQ · 室友小周】大晚上你发什么疯？',
        stageStatePatch: { qq: { xiaozhou: { messages: { $append: [{ from: 'them', text: '大晚上你发什么疯？' }] } } } },
        createdAtMs: 2,
      },
    ]
    const localPatch = accumulateStagePatch({}, { qq: { xiaozhou: { unread: 0 } } })
    const finalState = resolveActiveStageState(initial, msgs, localPatch) as {
      qq: { xiaozhou: { unread: number; messages: Array<{ from: string; text: string }> } }
    }
    expect(finalState.qq.xiaozhou.unread).toBe(0)
    expect(finalState.qq.xiaozhou.messages).toEqual([
      { from: 'them', text: '旧消息' },
      { from: 'me', text: '你是人吗' },
      { from: 'them', text: '大晚上你发什么疯？' },
    ])
  })

  it('injects theme variables and window.NovexStage bridge with channel options into srcdoc', () => {
    const doc = buildStageSrcDoc('<div id="app"></div>', 'st-1', { '--nv-accent': 'teal' })
    expect(doc).toContain('--nv-accent: teal;')
    expect(doc).toContain('window.NovexStage')
    expect(doc).toContain('"st-1"')
    expect(doc).toContain('options.channelId')
    expect(doc).toContain('options.visibleChannels')
  })

  it('slices stage state private fields by channelId and strips internal __ keys', () => {
    const raw = {
      location: '雾港钟楼',
      __outOfStageTurns: 3,
      private: {
        linye: { trust: 80, secret: '知道真钥匙在钟楼' },
        'char:susan': { trust: 40, secret: '把密信缝在幕布里' },
      },
    }
    const forLinye = filterStageStateForChannel(raw, 'char:linye')
    expect(forLinye).toEqual({
      location: '雾港钟楼',
      private: { linye: { trust: 80, secret: '知道真钥匙在钟楼' } },
    })
    const forPublic = filterStageStateForChannel(raw, 'public')
    expect(forPublic).toEqual({ location: '雾港钟楼' })
    const forGm = filterStageStateForChannel(raw, 'gm', ['*'])
    expect(forGm).toEqual({
      location: '雾港钟楼',
      private: raw.private,
    })
  })

  it('sanitizes stage state write patches to block cross-channel private state mutation', () => {
    const patch = {
      clock: '23:10',
      private: {
        linye: { trust: 92 },
        'char:susan': { secret: 'tampered' },
      },
    }
    const linyeVisible = new Set(['public', 'char:linye'])
    const res = sanitizeStagePatchForChannel(patch, linyeVisible)
    expect(res.patch).toEqual({
      clock: '23:10',
      private: { linye: { trust: 92 } },
    })
    expect(res.blockedPrivateKeys).toEqual(['char:susan'])

    const gmRes = sanitizeStagePatchForChannel(patch, null)
    expect(gmRes.patch).toEqual(patch)
    expect(gmRes.blockedPrivateKeys).toEqual([])

    // Non-plain `private` values (e.g. arrays/strings) must be blocked/dropped for scoped channels
    const arrBypass = sanitizeStagePatchForChannel(
      { clock: '23:20', private: [{ channel: 'char:susan', secret: 'leak' }] },
      linyeVisible,
    )
    expect(arrBypass.patch).toEqual({ clock: '23:20' })
    expect(arrBypass.blockedPrivateKeys).toEqual(['private'])

    const filteredArr = filterStageStateForChannel(
      { clock: '23:20', private: [{ channel: 'char:susan', secret: 'leak' }] },
      'char:linye',
    )
    expect(filteredArr).toEqual({ clock: '23:20' })
  })
})
