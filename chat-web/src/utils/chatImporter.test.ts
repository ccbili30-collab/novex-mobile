import { describe, expect, it } from 'vitest'
import { resolveActivePath } from '../state/messageTree'
import { cleanExtractedSystemPrompt, parseImportedCardsJson, parseLegacyConversations, parseNovexCardZip } from './chatImporter'

const encoder = new TextEncoder()
const prompt = '你是雾港的守夜人。\n故事始于 2042-02-03，请保留日期。'
const rawPrompt = [
  'Current date: 2026-10-01',
  'Knowledge cutoff: 2024-01',
  '<tools>\n旧平台工具定义\n</tools>',
  prompt,
].join('\n')
const question = 'Current date: 2026-10-01\n\n请保留  两处空格。'
const answer = '第一段。\n\n    第二段保留缩进。'
const thinking = '先检查两个出口，\n再比较风向。'

function parseText(name: string, text: string) {
  return parseLegacyConversations({ name, bytes: encoder.encode(text) })
}

function jsonLines(records: unknown[]) {
  return records.map(record => JSON.stringify(record)).join('\n') + '\n'
}

type Conversation = Awaited<ReturnType<typeof parseLegacyConversations>>[number]

function activeTexts(chat: Conversation) {
  return resolveActivePath(chat.messages, chat.activeLeafId, chat.preferredChildByParent)
    .map(message => message.content)
}

// Only built-in Node modules are used in tests. The browser app has no Node typings.
async function builtin<T>(name: string): Promise<T> {
  return import(/* @vite-ignore */ name)
}

function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.byteLength
  }
  return out
}

// Construct a real, multi-entry ZIP (DEFLATE, independent CRCs, central directory).
async function zip(entries: Record<string, string>): Promise<Uint8Array> {
  const zlib = await builtin<{
    deflateRawSync(data: Uint8Array): Uint8Array
    crc32(data: Uint8Array): number
  }>('node:zlib')
  const files: Uint8Array[] = []
  const directory: Uint8Array[] = []
  let offset = 0
  for (const [name, value] of Object.entries(entries)) {
    const path = encoder.encode(name)
    const raw = encoder.encode(value)
    const compressed = zlib.deflateRawSync(raw)
    const crc = zlib.crc32(raw)
    const local = new Uint8Array(30)
    const lh = new DataView(local.buffer)
    lh.setUint32(0, 0x04034b50, true)
    lh.setUint16(4, 20, true)
    lh.setUint16(8, 8, true)
    lh.setUint32(14, crc, true)
    lh.setUint32(18, compressed.byteLength, true)
    lh.setUint32(22, raw.byteLength, true)
    lh.setUint16(26, path.byteLength, true)
    files.push(local, path, compressed)

    const central = new Uint8Array(46)
    const ch = new DataView(central.buffer)
    ch.setUint32(0, 0x02014b50, true)
    ch.setUint16(4, 20, true)
    central.set(local.subarray(4, 28), 6)
    ch.setUint32(42, offset, true)
    directory.push(central, path)
    offset += local.byteLength + path.byteLength + compressed.byteLength
  }
  const central = concat(directory)
  const end = new Uint8Array(22)
  const eh = new DataView(end.buffer)
  eh.setUint32(0, 0x06054b50, true)
  eh.setUint16(8, directory.length / 2, true)
  eh.setUint16(10, directory.length / 2, true)
  eh.setUint32(12, central.byteLength, true)
  eh.setUint32(16, offset, true)
  return concat([...files, central, end])
}

describe('旧对话导入', () => {
  it('只清理系统元数据和工具定义，正文中提到的日期及换行原样保留', () => {
    expect(cleanExtractedSystemPrompt(rawPrompt)).toBe(prompt)
    expect(cleanExtractedSystemPrompt('Current date: 2026-10-01')).toBe('')
    expect(cleanExtractedSystemPrompt('')).toBe('')
  })

  const native = {
    id: 'session-1', title: '雾港', config: { systemPrompt: rawPrompt },
    storySettings: {
      userDisplayName: '旅人', assistantDisplayName: '守夜人', textStylePrompt: '用短句。',
      perTurnPrompt: '附上天气。', diceInjectionEnabled: true, ledgerInjectionEnabled: false,
      compactionKeepRecent: 16,
    },
    messages: [
      { id: 'q', role: 'user', content: question, parentId: null, createdAtMs: 1700000000000 },
      { id: 'a', role: 'assistant', content: answer, thinking, parentId: 'q', createdAtMs: 1700000001000 },
      { id: 'b', role: 'assistant', content: '备选路线', parentId: 'q', createdAtMs: 1700000002000 },
    ],
    activeLeafId: 'a', preferredChildByParent: { __root__: 'q', q: 'a' },
  }
  it.each(['noven-chats', 'noven-full-backup'])('从 %s 还原多个会话、思考和已选分支', async type => {
    const sessions = [native, { ...native, id: 'session-2', title: '第二册' }]
    const body = type === 'noven-chats' ? { sessions } : { snapshot: { sessions, cards: [] } }
    const chats = await parseText('noven.json', JSON.stringify({ type, version: 1, ...body }))
    expect(chats.map(chat => chat.title)).toEqual(['雾港', '第二册'])
    const [chat] = chats
    expect(chat.systemPrompt).toBe(prompt)
    expect(chat.storySettings).toMatchObject(native.storySettings)
    expect(activeTexts(chat)).toEqual([question, answer])
    const selected = chat.messages.find(m => m.content === answer)!
    const branch = chat.messages.find(m => m.content === '备选路线')!
    expect(selected.thinking).toBe(thinking)
    expect(branch.parentId).toBe(selected.parentId)
    expect(chat.activeLeafId).toBe(selected.id)
    expect(chat.preferredChildByParent[selected.parentId!]).toBe(selected.id)
  })

  it('按 ChatGPT 的当前节点选路，保留另一条回答并跨过无正文根节点', async () => {
    const node = (id: string, parent: string, role: string, text: string, children: string[] = []) => ({
      id, parent, children, message: { id, author: { role }, content: { content_type: 'text', parts: [text] } },
    })
    const mapping = {
      root: { id: 'root', parent: null, message: null, children: ['s'] },
      s: node('s', 'root', 'system', rawPrompt, ['q']),
      q: node('q', 's', 'user', question, ['a', 'b']),
      a: node('a', 'q', 'assistant', answer),
      b: node('b', 'q', 'assistant', '备选路线'),
    }
    const [chat] = await parseText('conversations.json', JSON.stringify([
      { title: '分岔口', mapping, current_node: 'a' },
    ]))
    expect(chat.title).toBe('分岔口')
    expect(chat.systemPrompt).toBe(prompt)
    expect(chat.messages).toHaveLength(3)
    expect(activeTexts(chat)).toEqual([question, answer])
    const root = chat.messages.find(m => m.content === question)!
    expect(root.parentId).toBeNull()
    expect(chat.messages.filter(m => m.parentId === root.id).map(m => m.content).sort())
      .toEqual([answer, '备选路线'].sort())
  })

  it.each(['wrapped', 'bare'])('识别通用消息 %s，提取深度求索思考并原样保留正文', async form => {
    const messages = [
      { role: 'system', content: rawPrompt }, { role: 'user', content: question },
      { role: 'assistant', content: answer, reasoning_content: thinking },
    ]
    const json = form === 'bare' ? messages : { title: '雾港', model: 'deepseek-reasoner', messages }
    const [chat] = await parseText('history.json', JSON.stringify(json))
    expect(chat.systemPrompt).toBe(prompt)
    expect(chat.messages.map(m => m.role)).toEqual(['user', 'assistant'])
    expect(activeTexts(chat)).toEqual([question, answer])
    expect(chat.messages[1].thinking).toBe(thinking)
  })

  it('酒馆逐行导出的元数据不会变成消息，正确区分玩家和角色', async () => {
    const [chat] = await parseText('port.jsonl', jsonLines([
      { user_name: 'unused', character_name: '守夜人', create_date: '2025-06-01' },
      { name: '旅人', is_user: true, mes: question, send_date: '2025-06-01T00:00:00Z' },
      { name: '守夜人', is_user: false, mes: answer, send_date: '2025-6-1 @12h 03m 01s 005ms' },
    ]))
    expect(chat.messages.map(m => m.role)).toEqual(['user', 'assistant'])
    expect(activeTexts(chat)).toEqual([question, answer])
    expect(chat.storySettings).toMatchObject({ userDisplayName: '旅人', assistantDisplayName: '守夜人' })
    expect(chat.messages.map(m => m.createdAtMs)).toEqual([
      Date.parse('2025-06-01T00:00:00Z'), new Date(2025, 5, 1, 12, 3, 1, 5).getTime(),
    ])
  })

  it.each(['heading', 'bold'])('识别标记文本的 %s 角色，保留正文和代码缩进', async format => {
    const mark = (label: string) => format === 'heading' ? '### ' + label : '**' + label + '**:'
    const [chat] = await parseText('port.md', [
      '# 雾港', mark('System'), rawPrompt, mark('User'), question, mark('Assistant'), answer,
    ].join('\n\n'))
    expect(chat.title).toBe('雾港')
    expect(chat.systemPrompt).toBe(prompt)
    expect(chat.messages.map(m => m.role)).toEqual(['user', 'assistant'])
    expect(activeTexts(chat)).toEqual([question, answer])
  })

  it('读取旧版诺文压缩档中的嵌套消息片段、分支、角色名、启用和停用的运行设置', async () => {
    const records = [
      { id: 'q', role: 'user', parent_message_id: null, active_child_id: 'a', sort_order: 0,
        parts_json: JSON.stringify([{ type: 'text', value: question }]) },
      { id: 'a', role: 'assistant', parent_message_id: 'q', active_child_id: null, sort_order: 1,
        reasoning_content: thinking, parts_json: JSON.stringify([
          { type: 'toolResult', value: '工具返回的内部数据' }, { type: 'text', value: answer },
        ]) },
      { id: 'b', role: 'assistant', parent_message_id: 'q', active_child_id: null, sort_order: 2,
        parts_json: JSON.stringify([{ type: 'text', value: '备选路线' }]) },
    ].map(record => ({ ...record, session_id: 'session-1', created_at: 1700000000000 + record.sort_order }))
    const session = {
      id: 'session-1', title: '雾港', conversation_prompt: rawPrompt, active_root_message_id: 'q',
      active_leaf_message_id: 'a', runtime_dice_enabled: 0, runtime_ledger_enabled: 1,
      player_display_name: '旅人', assistant_display_name: '守夜人', text_style_prompt: '用短句。',
      per_turn_prompt: '附上天气。', role_presentation_enabled: 1,
    }
    const bytes = await zip({
      'database/session.jsonl': jsonLines([session]), 'database/messages.jsonl': jsonLines(records),
      'database/context-usage.jsonl': jsonLines([{ type: 'context', irrelevant: true }]),
    })
    const [chat] = await parseLegacyConversations({ name: 'conversation.zip', bytes })
    expect(chat.title).toBe('雾港')
    expect(chat.systemPrompt).toBe(prompt)
    expect(chat.storySettings).toMatchObject({
      diceInjectionEnabled: false, ledgerInjectionEnabled: true,
      userDisplayName: '旅人', assistantDisplayName: '守夜人', textStylePrompt: '用短句。',
      perTurnPrompt: '附上天气。',
    })
    expect(chat.messages).toHaveLength(3)
    expect(activeTexts(chat)).toEqual([question, answer])
    const selected = chat.messages.find(m => m.content === answer)!
    expect(selected.thinking).toBe(thinking)
    expect(chat.messages.find(m => m.content === '备选路线')?.parentId).toBe(selected.parentId)
    expect(chat.activeLeafId).toBe(selected.id)
    expect(chat.preferredChildByParent[selected.parentId!]).toBe(selected.id)
  })

  it.each([
    ['broken.json', '{"messages":'], ['unknown.json', '{"type":"noven-cards","cards":[]}'],
  ])('拒绝 %s，避免悄悄导入空会话', async (name, content) => {
    await expect(parseText(name, content)).rejects.toThrow()
  })

  it('解析 DeepSeek v3 导出压缩包（保留思考、分支与索引顺序）', async () => {
    const bytes = await zip({
      'manifest.json': JSON.stringify({ export_format_version: 3 }),
      'chat_session_index.json': JSON.stringify([
        { id: 's-new', title: '较新会话', updated_at: '2026-11-25T03:00:00Z' },
        { id: 's-old', title: '较旧会话', updated_at: '2026-11-20T03:00:00Z' },
      ]),
      'chat_sessions/s-old.json': JSON.stringify({
        id: 's-old',
        title: '较旧会话',
        current_message_id: 2,
        updated_at: '2026-11-20T03:00:00Z',
        messages: [
          { id: 1, parent_id: null, role: 'USER', inserted_at: '2026-11-20T02:00:00Z', fragments: [{ type: 'REQUEST', content: '你好' }] },
          { id: 2, parent_id: 1, role: 'ASSISTANT', inserted_at: '2026-11-20T02:00:05Z', fragments: [{ type: 'RESPONSE', content: '世界' }] },
        ],
      }),
      'chat_sessions/s-new.json': JSON.stringify({
        id: 's-new',
        title: '较新会话',
        current_message_id: 3,
        updated_at: '2026-11-25T03:00:00Z',
        messages: [
          { id: 1, parent_id: null, role: 'USER', inserted_at: '2026-11-25T02:00:00Z', fragments: [{ type: 'REQUEST', content: '怎么修？' }] },
          {
            id: 2,
            parent_id: 1,
            role: 'ASSISTANT',
            thinking_enabled: true,
            inserted_at: '2026-11-25T02:00:05Z',
            fragments: [
              { type: 'THINK', content: '先分析第一条方案' },
              { type: 'RESPONSE', content: '方案一' },
              { type: 'CONTENT_RISK', content: 'ignore me' },
            ],
          },
          {
            id: 3,
            parent_id: 1,
            role: 'ASSISTANT',
            thinking_enabled: true,
            inserted_at: '2026-11-25T02:01:05Z',
            fragments: [
              { type: 'THINK', content: '换一个更稳的方案' },
              { type: 'RESPONSE', content: '方案二' },
            ],
          },
        ],
      }),
    })
    const chats = await parseLegacyConversations({ name: 'deepseek_data-2026-11-26.zip', bytes })
    expect(chats).toHaveLength(2)
    expect(chats.map(c => c.title)).toEqual(['较新会话', '较旧会话'])
    expect(chats[0].messages).toHaveLength(3)
    expect(activeTexts(chats[0])).toEqual(['怎么修？', '方案二'])
    expect(chats[0].messages.find(m => m.content === '方案二')?.thinking).toBe('换一个更稳的方案')
  })

  it('从 .novex.zip 卡包还原世界卡结构与模块内容', async () => {
    const archive = await zip({
      'structure.json': JSON.stringify({
        card: {
          id: 'world-demo',
          name: '雾港长卷',
          kind: 'world',
          modules: [
            { id: 'm1', name: '地理', children: [{ id: 'm1-1', name: '灯塔区' }] },
          ],
        },
        contents: {
          'world-demo/m1': '雾港位于海峡南岸。',
          'm1/m1-1': '灯塔常年燃着薄荷色火焰。',
        },
      }),
    })
    const cards = await parseNovexCardZip(archive, '雾港长卷.novex.zip')
    expect(cards).toHaveLength(1)
    expect(cards[0]?.name).toBe('雾港长卷')
    expect(cards[0]?.kind).toBe('world')
    expect(cards[0]?.modules).toHaveLength(2)
    expect(cards[0]?.content).toContain('灯塔常年燃着薄荷色火焰')
  })

  it('保留空章节、触发条件和工具默认值，拒绝无法识别的压缩包', async () => {
    const file = (card: unknown) => zip({
      'structure.json': JSON.stringify({ card }),
      'stage/index.html': '<main>北关</main>',
      'stage/tools.json': JSON.stringify([{ name: 'read' }]),
    })
    const name = '关山.novex.zip'
    await expect(parseNovexCardZip(await file({}), name)).rejects.toThrow()
    const [card] = await parseNovexCardZip(await file({ name: '关山', kind: 'world', modules: [
      { id: 'a', title: '未完成' }, { id: 'b', title: '归期', routing: 'triggered', triggers: ['杏花'], content: '秋天' },
    ] }), name)
    expect(card.modules).toMatchObject([{ id: 'a', body: '' }, { id: 'b', body: '秋天', routing: 'triggered', triggers: ['杏花'] }])
    expect(card.immersiveStage?.tools).toEqual([{ name: 'read', description: '', parameters: {} }])
    const [old] = await parseNovexCardZip(await file({ name: '旧卡', modules: [
      { id: 'story', name: '旧章节', temporality: 'TRIGGERED', content: '尚无触发词' },
    ] }), name)
    expect(old.modules?.[0]).toMatchObject({ routing: 'triggered', body: '尚无触发词' })
    await expect(parseNovexCardZip(await file({ name: '坏卡', modules: [{ title: '归期', routing: 'unknown' }] }), name)).rejects.toThrow()
  })

  it('支持导入 SillyTavern chara_card_v2 格式并清理 HTML 与世界书条目', () => {
    const raw = JSON.stringify({
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: {
        name: '假面骑士：多元宇宙叙事引擎',
        description: '<!DOCTYPE html><html><head><style>.a{color:red}</style></head><body><h1>开局向导</h1><script>const x=1;</script></body></html>',
        extensions: { missai: { characterID: 'char-kr', originalSummary: '骑士跨宇宙 TRPG' } },
        character_book: {
          entries: [
            { keys: ['核心协议'], comment: '核心规则', content: '<p>变身必须有代价</p>', enabled: true },
            { keys: ['核心协议'], comment: '核心规则', content: '<p>变身必须有代价</p>', enabled: true },
            { keys: ['禁用'], comment: '停用项', content: '不应导入', enabled: false },
          ],
        },
      },
    })
    const cards = parseImportedCardsJson(raw)
    expect(cards).toHaveLength(1)
    expect(cards[0]?.id).toBe('char-kr')
    expect(cards[0]?.name).toBe('假面骑士：多元宇宙叙事引擎')
    expect(cards[0]?.summary).toBe('骑士跨宇宙 TRPG')
    expect(cards[0]?.content).toContain('开局向导')
    expect(cards[0]?.content).toContain('变身必须有代价')
    expect(cards[0]?.content).not.toContain('const x=1')
    expect(cards[0]?.modules).toHaveLength(3)
    const disabledMod = cards[0]?.modules?.find((m) => m.title === '停用项')
    expect(disabledMod?.routing).toBe('manual')
    expect(disabledMod?.triggers).toEqual(['禁用'])
  })

  it('refuses malformed or oversized state and tools instead of silently dropping them', async () => {
    for (const [name, content] of [
      ['initial-state.json', '[]'], ['initial-state.json', '{'], ['tools.json', 'null'],
      ['tools.json', '[{"name":"go","parameters":[]}]'],
      ['initial-state.json', '{}' + ' '.repeat(16 * 1024 * 1024)],
    ]) {
      const bytes = await zip({
        'structure.json': '{"card":{"name":"State"}}', 'stage/index.html': '<p>Ready</p>', ['stage/' + name]: content,
      })
      await expect(parseNovexCardZip(bytes, 'broken.novex.zip')).rejects.toThrow()
    }
  })

  it('支持独立酒馆世界书 JSON（对象型 entries + 默认关闭条目保留为按需）', () => {
    const raw = JSON.stringify({
      entries: {
        '0': { key: ['言灵'], comment: '言灵体系', content: '青铜与火之王', constant: false, disable: false },
        '1': { key: ['修仙'], keysecondary: ['灵气'], comment: 'DLC·修仙篇', content: '可选修仙线', disable: true },
      },
    })
    const cards = parseImportedCardsJson(raw, 'world', '龙族v7.7')
    expect(cards).toHaveLength(1)
    expect(cards[0]?.kind).toBe('world')
    expect(cards[0]?.name).toBe('龙族v7.7')
    expect(cards[0]?.modules).toHaveLength(2)
    expect(cards[0]?.modules?.[0]?.routing).toBe('triggered')
    expect(cards[0]?.modules?.[1]?.title).toBe('DLC·修仙篇')
    expect(cards[0]?.modules?.[1]?.routing).toBe('manual')
    expect(cards[0]?.modules?.[1]?.triggers).toEqual(['修仙', '灵气'])
  })
})

it('keeps a rejected stage entry from becoming an ordinary imported card', async () => {
  for (const entry of [' ', 'x'.repeat(16 * 1024 * 1024 + 1)]) {
    const archive = await zip({ 'structure.json': '{"card":{"id":"big","name":"Test"}}', 'stage/index.html': entry })
    await expect(parseNovexCardZip(archive, 'too-big.novex.zip')).rejects.toThrow('stage/index.html')
  }
})
