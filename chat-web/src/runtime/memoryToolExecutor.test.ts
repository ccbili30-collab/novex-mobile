import { describe, expect, it } from 'vitest'
import type { MemoryTreeNode } from '../bridge/protocol'
import { executeManageMemoryNodeTool } from './memoryToolExecutor'
import { resolveVisibleChannelSet } from './memoryRouter'
import { parseNovexCardZip } from '../utils/chatImporter'

function buildStoredZip(files: Array<{ name: string; bytes: Uint8Array }>): Uint8Array {
  const enc = new TextEncoder()
  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let offset = 0

  for (const f of files) {
    const nameBytes = enc.encode(f.name)
    const local = new Uint8Array(30 + nameBytes.length + f.bytes.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(8, 0, true)
    lv.setUint32(18, f.bytes.length, true)
    lv.setUint32(22, f.bytes.length, true)
    lv.setUint16(26, nameBytes.length, true)
    local.set(nameBytes, 30)
    local.set(f.bytes, 30 + nameBytes.length)
    localParts.push(local)

    const central = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(10, 0, true)
    cv.setUint32(20, f.bytes.length, true)
    cv.setUint32(24, f.bytes.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint32(42, offset, true)
    central.set(nameBytes, 46)
    centralParts.push(central)

    offset += local.length
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, files.length, true)
  ev.setUint16(10, files.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)

  const total = offset + centralSize + eocd.length
  const out = new Uint8Array(total)
  let pos = 0
  for (const p of localParts) {
    out.set(p, pos)
    pos += p.length
  }
  for (const p of centralParts) {
    out.set(p, pos)
    pos += p.length
  }
  out.set(eocd, pos)
  return out
}

describe('Block 4: multi-character memory tool isolation & novex.zip stage assets', () => {
  const baseNodes: MemoryTreeNode[] = [
    { id: 'm-pub', title: '钟楼停电', body: '22:00 全城停电', routing: 'triggered', createdAtMs: 1 },
    { id: 'm-linye', title: '林野的真钥匙', body: '藏在风衣内袋', routing: 'triggered', channelId: 'char:linye', createdAtMs: 2 },
    { id: 'm-susan', title: '苏珊的密信', body: '缝在舞台幕布里', routing: 'triggered', channelId: 'char:susan', createdAtMs: 3 },
  ]

  it('isolates manage_memory_node list/upsert/delete/set_channel by visibleChannelSet', () => {
    const linyeVis = resolveVisibleChannelSet('char:linye')
    let seq = 1
    const alloc = () => `mem-${seq++}`

    const listed = executeManageMemoryNodeTool({
      args: { action: 'list' },
      nodes: baseNodes,
      turnChannelId: 'char:linye',
      visibleChannelSet: linyeVis,
      locale: 'zh',
      allocateId: alloc,
    })
    const parsedList = JSON.parse(listed.resultJson) as { count: number; nodes: Array<{ id: string }> }
    expect(parsedList.count).toBe(2)
    expect(parsedList.nodes.map((n) => n.id)).toEqual(['m-pub', 'm-linye'])

    // Cannot overwrite char:susan's node
    const hijack = executeManageMemoryNodeTool({
      args: { action: 'upsert', nodeId: 'm-susan', title: '苏珊的密信', body: '篡改' },
      nodes: baseNodes,
      turnChannelId: 'char:linye',
      visibleChannelSet: linyeVis,
      locale: 'zh',
      allocateId: alloc,
    })
    expect(hijack.nextNodes).toBeUndefined()
    expect(JSON.parse(hijack.resultJson).status).toBe('forbidden_channel')

    // Cannot create node directly inside char:susan
    const crossCreate = executeManageMemoryNodeTool({
      args: { action: 'upsert', title: '新线索', body: '内容', channelId: 'char:susan' },
      nodes: baseNodes,
      turnChannelId: 'char:linye',
      visibleChannelSet: linyeVis,
      locale: 'zh',
      allocateId: alloc,
    })
    expect(crossCreate.nextNodes).toBeUndefined()
    expect(JSON.parse(crossCreate.resultJson).status).toBe('forbidden_channel')

    // New node without explicit channelId defaults to turnChannelId (char:linye), not public
    const ownCreate = executeManageMemoryNodeTool({
      args: { action: 'upsert', title: '林野笔记', body: '发现脚印' },
      nodes: baseNodes,
      turnChannelId: 'char:linye',
      visibleChannelSet: linyeVis,
      locale: 'zh',
      allocateId: alloc,
    })
    expect(ownCreate.nextNodes?.length).toBe(4)
    expect(ownCreate.nextNodes?.[3].channelId).toBe('char:linye')

    // Cannot delete char:susan's node
    const delSusan = executeManageMemoryNodeTool({
      args: { action: 'delete', nodeId: 'm-susan' },
      nodes: baseNodes,
      turnChannelId: 'char:linye',
      visibleChannelSet: linyeVis,
      locale: 'zh',
      allocateId: alloc,
    })
    expect(delSusan.nextNodes).toBeUndefined()
    expect(JSON.parse(delSusan.resultJson).status).toBe('forbidden_channel')

    // Cannot re-channel own node into char:susan
    const moveCross = executeManageMemoryNodeTool({
      args: { action: 'set_channel', nodeId: 'm-linye', channelId: 'char:susan' },
      nodes: baseNodes,
      turnChannelId: 'char:linye',
      visibleChannelSet: linyeVis,
      locale: 'zh',
      allocateId: alloc,
    })
    expect(moveCross.nextNodes).toBeUndefined()
    expect(JSON.parse(moveCross.resultJson).status).toBe('forbidden_channel')

    // Cannot hijack a visible node by passing a hidden nodeId + visible node's title
    const idTitleMismatch = executeManageMemoryNodeTool({
      args: { action: 'delete', nodeId: 'm-susan', title: '林野的真钥匙' },
      nodes: baseNodes,
      turnChannelId: 'char:linye',
      visibleChannelSet: linyeVis,
      locale: 'zh',
      allocateId: alloc,
    })
    expect(idTitleMismatch.nextNodes).toBeUndefined()
    expect(JSON.parse(idTitleMismatch.resultJson).status).toBe('forbidden_channel')

    // Wildcard GM sees all channels
    const gmList = executeManageMemoryNodeTool({
      args: { action: 'list' },
      nodes: baseNodes,
      turnChannelId: 'gm',
      visibleChannelSet: resolveVisibleChannelSet('gm', ['*']),
      locale: 'zh',
      allocateId: alloc,
    })
    expect(JSON.parse(gmList.resultJson).count).toBe(3)
  })

  it('extracts binary assets/* images into immersiveStage.assets when importing .novex.zip', async () => {
    const enc = new TextEncoder()
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])
    const zip = buildStoredZip([
      {
        name: 'structure.json',
        bytes: enc.encode(JSON.stringify({ card: { id: 'c-stage', name: '雾港舞台', kind: 'world', modules: [] } })),
      },
      {
        name: 'stage/index.html',
        bytes: enc.encode('<html><body><img src="assets/bg.png" /></body></html>'),
      },
      {
        name: 'assets/bg.png',
        bytes: pngBytes,
      },
      {
        name: 'assets/../evil.png',
        bytes: pngBytes,
      },
    ])

    const [card] = await parseNovexCardZip(zip, 'wugang.novex.zip')
    expect(card.immersiveStage?.assets?.['assets/bg.png']).toBeDefined()
    expect(card.immersiveStage?.assets?.['assets/bg.png']?.mimeType).toBe('image/png')
    expect(card.immersiveStage?.assets?.['assets/bg.png']?.dataUrl).toMatch(/^data:image\/png;base64,/)
    expect(card.immersiveStage?.assets?.['assets/../evil.png']).toBeUndefined()
  })
})
