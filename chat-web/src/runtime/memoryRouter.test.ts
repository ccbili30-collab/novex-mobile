import { describe, expect, it } from 'vitest'
import type { ContextCard } from '../bridge/protocol'
import { assembleSystemAndTurnContext } from '../preview/mockHost'
import { extractCharaCardFromPng, parseImportedCardsJson } from '../utils/chatImporter'
import {
  WORK_MODE_TOOL_DEFINITIONS,
  buildActiveMemoryTreeCard,
  cloneCardSnapshot,
  expandHistoryForMode,
  filterActiveMemoryTreeNodes,
  formatManualDirectory,
  formatTriggerInput,
  hasCardStaticUpdate,
  parseDistilledMemoryJson,
  parseTriggerInput,
  readModuleByPath,
  resolveVisibleChannelSet,
  routeCardModules,
} from './memoryRouter'

function makeSampleCard(): ContextCard {
  return {
    id: 'world-mist-harbor',
    kind: 'world',
    name: '雾港纪事',
    summary: '终年被潮汐浓雾笼罩的港口城邦',
    content: '',
    modules: [
      {
        id: 'm-always',
        title: '核心地理',
        body: '雾港建在三座巨型防波堤之上，所有钟楼都以潮汐校准。',
        routing: 'always',
      },
      {
        id: 'm-triggered',
        title: '禁忌黑塔',
        body: '黑塔底层封印着旧纪元的潮汐引擎，唯有持铜钥者可入。',
        routing: 'triggered',
        triggers: ['黑塔', 'Black Tower', '铜钥'],
      },
      {
        id: 'm-manual',
        title: '商会年表',
        body: '过去三百年七大商会的更迭记录。',
        routing: 'manual',
      },
    ],
    updatedAtMs: 1,
  }
}

function buildSyntheticCharaPng(payloadJson: string): Uint8Array {
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const utf8Bytes = new TextEncoder().encode(payloadJson)
  let binary = ''
  for (const b of utf8Bytes) binary += String.fromCharCode(b)
  const b64 = btoa(binary)
  const textChunkBody = new TextEncoder().encode(`chara\u0000${b64}`)

  const makeChunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(4 + 4 + data.length + 4)
    const view = new DataView(out.buffer)
    view.setUint32(0, data.length, false)
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
    out.set(data, 8)
    return out
  }

  const textChunk = makeChunk('tEXt', textChunkBody)
  const iendChunk = makeChunk('IEND', new Uint8Array(0))
  const total = new Uint8Array(signature.length + textChunk.length + iendChunk.length)
  total.set(signature, 0)
  total.set(textChunk, signature.length)
  total.set(iendChunk, signature.length + textChunk.length)
  return total
}

describe('memoryRouter', () => {
  it('routes always/triggered/manual modules cleanly and matches triggers case-insensitively', () => {
    const card = makeSampleCard()
    const miss = routeCardModules([card], '我想去码头喝一杯热茶')
    expect(miss.staticBlocks.join('\n')).toContain('核心地理')
    expect(miss.staticBlocks.join('\n')).not.toContain('禁忌黑塔')
    expect(miss.staticBlocks.join('\n')).not.toContain('商会年表')
    expect(miss.triggeredHits).toHaveLength(0)
    expect(miss.triggeredTailBlock).toBe('')
    expect(miss.manualIndex).toEqual(['雾港纪事 / 商会年表'])

    const hit = routeCardModules([card], '听说 black tower 里藏着秘密？')
    expect(hit.triggeredHits).toHaveLength(1)
    expect(hit.triggeredHits[0].title).toBe('禁忌黑塔')
    expect(hit.triggeredHits[0].matchedKeywords).toEqual(['Black Tower'])
    expect(hit.triggeredTailBlock).toContain('潮汐引擎')
  })

  it('keeps Token 0 system prefix byte-identical when triggered modules fire and never self-triggers on AI replies', () => {
    const card = makeSampleCard()
    const baseInput = {
      globalSoul: {
        assistantName: '诺文助手',
        speakingTone: '',
        replyLanguage: 'auto' as const,
        systemPrompt: '你是一个热情的助手',
      },
      sessionPrompt: '',
      mountedCards: [card],
      roles: { userName: '你', assistantName: '助手', showRoleHeader: false },
      storySettings: {},
    }

    const noHitWire = assembleSystemAndTurnContext({
      ...baseInput,
      messages: [
        { role: 'user', content: '码头今天起雾了吗？' },
        { role: 'assistant', content: '是的，远处的黑塔和铜钥都看不清了。' },
        { role: 'user', content: '那我们先去酒馆吧。' },
      ],
    })

    const hitWire = assembleSystemAndTurnContext({
      ...baseInput,
      messages: [
        { role: 'user', content: '码头今天起雾了吗？' },
        { role: 'assistant', content: '是的，远处的黑塔和铜钥都看不清了。' },
        { role: 'user', content: '我要带铜钥去看看黑塔。' },
      ],
    })

    // Token 0 static prefix is 100% byte-identical -> zero KV prefix cache bust!
    expect(hitWire[0].content).toBe(noHitWire[0].content)
    // AI reply mentioning "黑塔" and "铜钥" must NOT trigger when latest user input does not!
    expect(noHitWire.at(-1)?.content).not.toContain('潮汐引擎')
    // Latest user input mentioning "铜钥" and "黑塔" injects ONLY into the ephemeral tail
    expect(hitWire.at(-1)?.content).toContain('潮汐引擎')
    expect(hitWire.at(-1)?.content).toContain('禁忌黑塔')
  })

  it('parses and formats trigger keyword strings cleanly', () => {
    expect(parseTriggerInput(' 黑塔，Black Tower / 铜钥；黑塔 ')).toEqual([
      '黑塔',
      'Black Tower',
      '铜钥',
    ])
    expect(formatTriggerInput(['黑塔', '铜钥'])).toBe('黑塔、铜钥')
  })

  it('maps SillyTavern character_book entries to always/triggered routing and extracts PNG chara chunk', () => {
    const rawCard = JSON.stringify({
      spec: 'chara_card_v2',
      data: {
        name: '林雾',
        description: '雾港守灯人',
        character_book: {
          entries: [
            {
              comment: '常驻法则',
              constant: true,
              keys: ['无关词'],
              content: '海雾在午夜最浓。',
            },
            {
              comment: '灯塔密室',
              constant: false,
              keys: ['密室', '旧钥匙'],
              secondary_keys: ['暗门'],
              content: '密室里放着航海日志。',
            },
          ],
        },
      },
    })

    const pngBytes = buildSyntheticCharaPng(rawCard)
    const extracted = extractCharaCardFromPng(pngBytes)
    expect(extracted).toBe(rawCard)

    const imported = parseImportedCardsJson(extracted!, 'character')
    expect(imported).toHaveLength(1)
    const mods = imported[0].modules ?? []
    const constantMod = mods.find((m) => m.title === '常驻法则')
    const triggeredMod = mods.find((m) => m.title === '灯塔密室')
    expect(constantMod?.routing).toBe('always')
    expect(triggeredMod?.routing).toBe('triggered')
    expect(triggeredMod?.triggers).toEqual(['密室', '旧钥匙', '暗门'])
  })

  it('builds hierarchical manual directory, pulls all descendants by prefix, and detects static-only card updates', () => {
    const card: ContextCard = {
      id: 'world-tree',
      kind: 'world',
      name: '雾港世界',
      summary: '多层级设定',
      content: '',
      modules: [
        { id: 'm1', title: '核心法则', body: '潮汐支配一切。', routing: 'always' },
        { id: 'm2', title: '地理/亚洲', body: '碎星海西岸。', routing: 'manual' },
        { id: 'm3', title: '地理/亚洲/雾港', body: '三座防波堤。', routing: 'manual' },
        { id: 'm4', title: '人物/苏珊', body: '盐锚酒馆老板娘，左手腕烫伤。', routing: 'manual' },
        { id: 'm5', title: '禁忌黑塔', body: '旧纪元引擎。', routing: 'triggered', triggers: ['黑塔'] },
      ],
      updatedAtMs: 1,
    }

    const dir = formatManualDirectory(['地理/亚洲', '地理/亚洲/雾港', '人物/苏珊'])
    expect(dir).toContain('- 地理 (含 2 项: 亚洲 / 亚洲/雾港)')
    expect(dir).toContain('- 人物 (含 1 项: 苏珊)')

    // Prefix pull-all: "地理" pulls both 地理/亚洲 and 地理/亚洲/雾港 in one call
    const geo = readModuleByPath([card], '地理')
    expect(geo.matched).toHaveLength(2)
    expect(geo.text).toContain('碎星海西岸')
    expect(geo.text).toContain('三座防波堤')

    // Static snapshot update detection:
    const snap = cloneCardSnapshot(card)
    const editedTriggeredOnly: ContextCard = {
      ...cloneCardSnapshot(card),
      modules: card.modules!.map((m) => (m.id === 'm5' ? { ...m, body: '改了触发词模块正文' } : m)),
    }
    expect(hasCardStaticUpdate(snap, editedTriggeredOnly)).toBe(false)

    const editedAlways: ContextCard = {
      ...cloneCardSnapshot(card),
      modules: card.modules!.map((m) => (m.id === 'm1' ? { ...m, body: '改了常驻设定' } : m)),
    }
    expect(hasCardStaticUpdate(snap, editedAlways)).toBe(true)
  })

  it('preserves multi-turn tool transcripts in Work mode and keeps Work prose while stripping raw tool JSON in Chat', () => {
    const history = [
      { id: 'u1', parentId: null, role: 'user' as const, content: '我们进酒馆吧', sessionMode: 'chat' as const, createdAtMs: 1 },
      { id: 'a1', parentId: 'u1', role: 'assistant' as const, content: '苏珊给你倒了姜茶。', sessionMode: 'chat' as const, createdAtMs: 2 },
      { id: 'u2', parentId: 'a1', role: 'user' as const, content: '帮我新建一个势力模块', sessionMode: 'work' as const, createdAtMs: 3 },
      {
        id: 'a2',
        parentId: 'u2',
        role: 'assistant' as const,
        content: '已经把黑潮帮写入世界卡了。',
        sessionMode: 'work' as const,
        workToolTranscript: [
          {
            reasoningContent: '先检查卡片结构再写入黑潮帮',
            toolCalls: [
              {
                id: 'call_work_1',
                type: 'function' as const,
                function: { name: 'write_module', arguments: '{"path":"势力/黑潮帮","body":"港口暗帮"}' },
              },
            ],
            toolResults: [{ toolCallId: 'call_work_1', content: '{"status":"created"}' }],
          },
        ],
        createdAtMs: 4,
      },
      { id: 'u3', parentId: 'a2', role: 'user' as const, content: '好，继续剧情，我问苏珊黑潮帮的事', sessionMode: 'chat' as const, createdAtMs: 5 },
    ]

    // In Work mode: full chat + work history AND raw tool_calls/tool results + reasoning_content are replayed!
    const workView = expandHistoryForMode(history, 'work')
    expect(workView.isolatedWorkCount).toBe(0)
    expect(workView.messages.some((m) => m.role === 'tool' && m.tool_call_id === 'call_work_1')).toBe(true)
    expect(workView.messages.some((m) => m.role === 'assistant' && m.tool_calls?.[0]?.function.name === 'write_module' && m.reasoning_content === '先检查卡片结构再写入黑潮帮')).toBe(true)

    // Switching back to Chat mode: raw tool JSON is stripped, while human prose from Work stays remembered!
    const chatView = expandHistoryForMode(history, 'chat')
    expect(chatView.isolatedWorkCount).toBe(1)
    expect(chatView.messages.map((m) => m.content)).toEqual([
      '我们进酒馆吧',
      '苏珊给你倒了姜茶。',
      '帮我新建一个势力模块',
      '已经把黑潮帮写入世界卡了。',
      '好，继续剧情，我问苏珊黑潮帮的事',
    ])
    expect(chatView.messages.some((m) => m.role === 'tool' || Boolean(m.tool_calls))).toBe(false)
  })

  it('locks Work mode toolset to the exact 8 orthogonal workshop tools and supports cardName-scoped reads', () => {
    expect(WORK_MODE_TOOL_DEFINITIONS.map((t) => t.function.name)).toEqual([
      'list_cards',
      'read_card',
      'read_module',
      'create_card_bulk',
      'write_module',
      'delete_module',
      'manage_memory_node',
      'manage_card_session',
    ])

    const cardA: ContextCard = {
      id: 'c1',
      kind: 'world',
      name: '雾港',
      summary: '',
      content: '',
      modules: [{ id: 'm1', title: '势力/黑潮', body: '雾港暗帮', routing: 'manual' }],
      updatedAtMs: 1,
    }
    const cardB: ContextCard = {
      id: 'c2',
      kind: 'world',
      name: '沙城',
      summary: '',
      content: '',
      modules: [{ id: 'm2', title: '势力/黑潮', body: '沙城商队', routing: 'manual' }],
      updatedAtMs: 1,
    }

    const scoped = readModuleByPath([cardA, cardB], '势力/黑潮', '沙城')
    expect(scoped.matched).toHaveLength(1)
    expect(scoped.matched[0].body).toBe('沙城商队')
  })

  it('auto-rolls back Live Memory Tree nodes off the active branch and keeps Token 0 prefix untouched', () => {
    const nodes = [
      {
        id: 'mem-manual',
        title: '记忆/初始约定',
        body: '与林雾约定三日后在灯塔碰头。',
        routing: 'triggered' as const,
        triggers: ['灯塔', '约定'],
        createdAtMs: 1,
      },
      {
        id: 'mem-turn-6',
        title: '记忆/断指水手',
        body: '左手少小指的水手把蚀刻铜钥塞给了玩家。',
        routing: 'triggered' as const,
        triggers: ['水手', '铜钥'],
        sourceMessageId: 'a-6',
        createdAtMs: 2,
      },
    ]

    // On Branch A (includes a-6): both manual + turn-6 nodes are active
    const branchA = new Set(['u-1', 'a-1', 'u-6', 'a-6'])
    expect(filterActiveMemoryTreeNodes(nodes, branchA)).toHaveLength(2)
    const cardA = buildActiveMemoryTreeCard(nodes, branchA)!
    const routeA = routeCardModules([cardA], '那个断指水手去哪了？')
    expect(routeA.triggeredHits).toHaveLength(1)
    expect(routeA.triggeredHits[0].title).toBe('记忆/断指水手')

    // Rolled back to Turn 5 (a-6 no longer on active path): turn-6 memory is automatically withdrawn!
    const branchRolledBack = new Set(['u-1', 'a-1', 'u-5', 'a-5'])
    const activeAfterRollback = filterActiveMemoryTreeNodes(nodes, branchRolledBack)
    expect(activeAfterRollback.map((n) => n.id)).toEqual(['mem-manual'])

    // Distilled JSON parser handles fenced blocks cleanly
    const parsed = parseDistilledMemoryJson(
      '```json\n[{"title":"记忆/盐锚密谈","body":"苏珊警告玩家别硬闯黑塔。","triggers":["苏珊","黑塔"]}]\n```',
    )
    expect(parsed).toEqual([
      { title: '记忆/盐锚密谈', body: '苏珊警告玩家别硬闯黑塔。', triggers: ['苏珊', '黑塔'] },
    ])
  })

  it('physically isolates multi-character messages and memory tree nodes by channelId + visibleChannels', () => {
    const history = [
      { id: 'u0', parentId: null, role: 'user' as const, content: '大堂广播：午夜钟声响起。', createdAtMs: 1 },
      { id: 'a0', parentId: 'u0', role: 'assistant' as const, content: '所有人停下了脚步。', createdAtMs: 2 },
      { id: 'uA', parentId: 'a0', role: 'user' as const, content: '林夜，我把真钥匙藏在钟楼里了。', channelId: 'char:A', createdAtMs: 3 },
      { id: 'aA', parentId: 'uA', role: 'assistant' as const, content: '林夜低声点头：我替你守住钟楼。', channelId: 'char:A', createdAtMs: 4 },
      { id: 'uB', parentId: 'aA', role: 'user' as const, content: '苏珊，你知道我刚才干了什么吗？', channelId: 'char:B', createdAtMs: 5 },
    ]
    const nodes = [
      { id: 'm-pub', title: '公共/钟楼', body: '午夜钟楼会封锁港口。', triggers: ['钟楼'], createdAtMs: 1 },
      { id: 'm-a', title: '林夜秘密', body: '林夜知道真钥匙藏在钟楼。', triggers: ['钟楼', '钥匙'], channelId: 'char:A', createdAtMs: 2 },
      { id: 'm-b', title: '苏珊秘密', body: '苏珊怀疑钟楼里有内鬼。', triggers: ['钟楼'], channelId: 'char:B', createdAtMs: 3 },
    ]
    const allIds = new Set(history.map((m) => m.id))

    // Character B sees ONLY public + char:B (physically excludes char:A messages & memory nodes)
    const visB = resolveVisibleChannelSet('char:B')
    const viewB = expandHistoryForMode(history, 'chat', (m) => m.content, undefined, visB)
    expect(viewB.isolatedChannelCount).toBe(2)
    expect(viewB.messages.map((m) => m.content)).toEqual([
      '大堂广播：午夜钟声响起。',
      '所有人停下了脚步。',
      '苏珊，你知道我刚才干了什么吗？',
    ])
    const memB = filterActiveMemoryTreeNodes(nodes, allIds, visB)
    expect(memB.map((n) => n.id)).toEqual(['m-pub', 'm-b'])

    // Public narrator sees ONLY public (never leaks char:A or char:B)
    const visPub = resolveVisibleChannelSet('public')
    const viewPub = expandHistoryForMode(history, 'chat', (m) => m.content, undefined, visPub)
    expect(viewPub.isolatedChannelCount).toBe(3)
    expect(viewPub.messages.map((m) => m.content)).toEqual([
      '大堂广播：午夜钟声响起。',
      '所有人停下了脚步。',
    ])

    // Sealed private room (visibleChannels: ['char:A']) sees ONLY char:A, not even public
    const visSealedA = resolveVisibleChannelSet('char:A', ['char:A'])
    const viewSealedA = expandHistoryForMode(history, 'chat', (m) => m.content, undefined, visSealedA)
    expect(viewSealedA.messages.map((m) => m.content)).toEqual([
      '林夜，我把真钥匙藏在钟楼里了。',
      '林夜低声点头：我替你守住钟楼。',
    ])
    expect(filterActiveMemoryTreeNodes(nodes, allIds, visSealedA).map((n) => n.id)).toEqual(['m-a'])

    // Omniscient GM (visibleChannels: ['*']) sees everything
    const visGm = resolveVisibleChannelSet('gm', ['*'])
    const viewGm = expandHistoryForMode(history, 'chat', (m) => m.content, undefined, visGm)
    expect(viewGm.isolatedChannelCount).toBe(0)
    expect(viewGm.messages).toHaveLength(5)
    expect(filterActiveMemoryTreeNodes(nodes, allIds, visGm)).toHaveLength(3)
  })
})

describe('chapter visibility across explicit lookups', () => {
  const mixed: ContextCard = {
    ...makeSampleCard(),
    modules: [
      { id: 'a', title: '港口/天色', body: '大雾', routing: 'manual' },
      { id: 'b', title: '港口/铜铃', body: '一封绝密旧信', routing: 'triggered', triggers: ['雁归', 'Key'] },
      { id: 'c', title: '港口/无条件', body: '没有关键词也不能查到', routing: 'triggered', triggers: [] },
      { id: 'd', title: '北门', body: '常驻', routing: 'always' },
    ],
  }
  it('filters before directory, direct, fuzzy and card-qualified lookups', () => {
    for (const path of ['港口', '港口/铜铃', '铃', '雾港纪事/港口', '雾港纪事/港口/铜铃']) {
      const found = readModuleByPath([mixed], path)
      expect(found.text).not.toContain('绝密')
      expect(found.text).not.toContain('没有关键词')
      expect(found.matched.every(m => m.title !== '港口/铜铃')).toBe(true)
    }
    expect(readModuleByPath([mixed], '港口').matched.map(m => m.body)).toEqual(['大雾'])
    expect(readModuleByPath([mixed], '北门').text).toContain('常驻')
    expect(readModuleByPath([mixed], '港口', '不存在的卡').matched).toEqual([])
  })
  it('uses only the raw user words, even if a tool supplies a keyword in the path', () => {
    const same: ContextCard = { ...mixed, id: 'other', name: '新城',
      modules: [{ id: 'b', title: '港口/雁归', body: '另一封信', routing: 'triggered', triggers: ['独立'] }] }
    expect(readModuleByPath([mixed, same], '雁归', '新城', '雁归').matched).toEqual([])
    expect(readModuleByPath([mixed, same], '港口', undefined, 'keY').matched.map(m => m.body))
      .toEqual(['大雾', '一封绝密旧信'])
    expect(readModuleByPath([mixed, same], '铜铃', mixed.id, '雁归').matched[0]?.body).toBe('一封绝密旧信')
  })
})
