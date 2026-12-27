import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'

const MCP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SERVER_PATH = join(MCP_ROOT, 'src', 'server.mjs')

function startMcpClient() {
  const child = spawn(process.execPath, [SERVER_PATH], { stdio: ['pipe', 'pipe', 'inherit'] })
  const pending = new Map()
  let seq = 1
  const rl = createInterface({ input: child.stdout, crlfDelay: Infinity })
  rl.on('line', (line) => {
    const trimmed = line.trim()
    if (!trimmed) return
    const msg = JSON.parse(trimmed)
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve: res } = pending.get(msg.id)
      pending.delete(msg.id)
      res(msg)
    }
  })
  const call = (method, params = {}) => new Promise((resolveCall, rejectCall) => {
    const id = seq++
    pending.set(id, { resolve: resolveCall, reject: rejectCall })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
  const close = () => {
    rl.close()
    child.kill()
  }
  return { call, close }
}

function listZipEntryNames(buf) {
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  assert.ok(eocd >= 0, 'ZIP missing EOCD')
  const count = buf.readUInt16LE(eocd + 10)
  let pos = buf.readUInt32LE(eocd + 16)
  const names = []
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(pos), 0x02014b50)
    const compSize = buf.readUInt32LE(pos + 20)
    const nameLen = buf.readUInt16LE(pos + 28)
    const extraLen = buf.readUInt16LE(pos + 30)
    const commentLen = buf.readUInt16LE(pos + 32)
    const lhOffset = buf.readUInt32LE(pos + 42)
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf-8')
    names.push(name)
    const lhNameLen = buf.readUInt16LE(lhOffset + 26)
    const lhExtraLen = buf.readUInt16LE(lhOffset + 28)
    const start = lhOffset + 30 + lhNameLen + lhExtraLen
    const raw = inflateRawSync(buf.subarray(start, start + compSize))
    assert.ok(raw.length > 0)
    pos += 46 + nameLen + extraLen + commentLen
  }
  return names
}

async function run() {
  const workDir = await mkdtemp(join(tmpdir(), 'novex-card-mcp-test-'))
  const mcp = startMcpClient()
  try {
    // 1. Initialize + list resources & tools
    const initRes = await mcp.call('initialize', { protocolVersion: '2024-11-05', clientInfo: { name: 'test', version: '1.0' } })
    assert.equal(initRes.result.serverInfo.name, 'novex-card-mcp')
    assert.equal(initRes.result.serverInfo.version, JSON.parse(await readFile(join(MCP_ROOT, 'package.json'), 'utf8')).version)

    const resList = await mcp.call('resources/list')
    assert.equal(resList.result.resources.length, 3)

    for (const r of resList.result.resources) {
      const readRes = await mcp.call('resources/read', { uri: r.uri })
      assert.ok(readRes.result.contents[0].text.length > 100, `Resource ${r.uri} should be non-empty`)
    }

    const toolsList = await mcp.call('tools/list')
    assert.deepEqual(
      toolsList.result.tools.map((t) => t.name),
      [
        'novex_card_init',
        'novex_card_validate',
        'novex_card_pack',
        'novex_card_preview',
      ],
    )

    // 2. Init single-html card
    const singleDir = join(workDir, 'single-demo')
    const initSingle = await mcp.call('tools/call', {
      name: 'novex_card_init',
      arguments: { template: 'single-html', targetDir: singleDir, cardId: 'demo-single', cardName: '单文件演示卡' },
    })
    assert.equal(initSingle.result.isError, false)
    const initSingleData = JSON.parse(initSingle.result.content[0].text)
    assert.equal(initSingleData.ok, true)

    // 3. Validate single-html card
    const valSingle = await mcp.call('tools/call', {
      name: 'novex_card_validate',
      arguments: { projectDir: singleDir },
    })
    assert.equal(valSingle.result.isError, false)
    const valSingleData = JSON.parse(valSingle.result.content[0].text)
    assert.equal(valSingleData.ok, true)
    assert.equal(valSingleData.mode, 'single-html')

    // 4. Pack single-html card & verify ZIP entries decompress cleanly
    const packSingle = await mcp.call('tools/call', {
      name: 'novex_card_pack',
      arguments: { projectDir: singleDir },
    })
    assert.equal(packSingle.result.isError, false)
    const packData = JSON.parse(packSingle.result.content[0].text)
    assert.equal(packData.ok, true)
    const zipEntries = listZipEntryNames(await readFile(packData.outputPath))
    assert.ok(zipEntries.includes('structure.json'))
    assert.ok(zipEntries.includes('stage/index.html'))

    if (process.env.NOVEX_LAB_URL) {
      const live = await mcp.call('tools/call', {
        name: 'novex_card_preview',
        arguments: { zipPath: packData.outputPath },
      })
      const status = JSON.parse(live.result.content[0].text)
      assert.equal(status.ok, true, JSON.stringify(status))
      assert.deepEqual(status.stageErrors, [])
    }

    const tool = async (name, args) => {
      const result = await mcp.call('tools/call', { name, arguments: args })
      assert.ok(!result.error)
      return JSON.parse(result.result.content[0].text)
    }
    const multiDir = join(workDir, 'multi')
    const title = '一封 “信” "晴" <north> & 月'
    assert.ok((await tool('novex_card_init', {
      template: 'multi-file-vite', targetDir: multiDir, cardId: 'north', cardName: title,
    })).ok)
    assert.equal((await tool('novex_card_init', { targetDir: multiDir })).ok, false)
    assert.equal(JSON.parse(await readFile(join(multiDir, 'structure.json'), 'utf8')).card.name, title)
    assert.ok(!(await readFile(join(multiDir, 'index.html'), 'utf8')).includes('<north>'))
    assert.equal((await tool('novex_card_validate', { projectDir: multiDir })).ok, false)

    // Contents outside the published page are opt-in. A linked or private file is never implied.
    const extra = join(singleDir, 'stage', 'assets')
    await mkdir(extra)
    await writeFile(join(extra, 'main.js'), 'window.NovexStage.getState()')
    await writeFile(join(extra, '.env.local'), 'private')
    await writeFile(join(extra, 'main.js.map'), 'source')
    await writeFile(join(singleDir, 'draft.md'), 'not for publication')
    if (process.platform !== 'win32') await symlink(join(singleDir, 'draft.md'), join(extra, 'link.md'))
    const multi = await tool('novex_card_validate', { projectDir: singleDir })
    assert.equal(multi.mode, 'multi-file')
    assert.ok(multi.ok)
    const packed = await tool('novex_card_pack', { projectDir: singleDir })
    const files = listZipEntryNames(await readFile(packed.outputPath))
    assert.ok(files.includes('stage/assets/main.js'))
    assert.ok(!files.some(file => /draft|link|[.]env|[.]map/.test(file)))
    assert.equal((await tool('novex_card_pack', {
      projectDir: singleDir, outputPath: join(singleDir, 'structure.json'),
    })).ok, false)
    const metadata = JSON.parse(await readFile(join(singleDir, 'structure.json'), 'utf8'))
    // The same malformed archives must fail here and in the phone importer.
    const validate = () => tool('novex_card_validate', { projectDir: singleDir })
    const statePath = join(singleDir, 'stage', 'initial-state.json')
    const toolsPath = join(singleDir, 'stage', 'tools.json')
    await writeFile(statePath, '{}')
    await truncate(statePath, 16 * 1024 * 1024 + 1)
    assert.ok((await validate()).errors.some(e => e.includes('initial-state.json') && e.includes('16 MB')))
    await writeFile(statePath, '[]')
    assert.equal((await validate()).ok, false)
    await writeFile(statePath, '{"count":2}')
    await writeFile(toolsPath, '[{"name":"pick","parameters":[]}]')
    assert.equal((await validate()).ok, false)
    await writeFile(toolsPath, '[{"name":"pick","parameters":{}}]')
    assert.ok((await validate()).ok)
    const original = [...metadata.card.modules]
    metadata.card.modules.push({ name: 'Nested', children: [{ id: original[0].id, title: 'Duplicate' }] })
    await writeFile(join(singleDir, 'structure.json'), JSON.stringify(metadata))
    assert.ok((await validate()).errors.some(e => e.includes('Duplicate module')))
    metadata.card.modules = original
    metadata.contents.private = { path: '../draft.md' }
    await writeFile(join(singleDir, 'structure.json'), JSON.stringify(metadata))
    assert.equal((await tool('novex_card_validate', { projectDir: singleDir })).ok, false)

    // 5. Validate catches external CDN violation
    const badDir = join(workDir, 'bad-cdn')
    await mcp.call('tools/call', {
      name: 'novex_card_init',
      arguments: { template: 'single-html', targetDir: badDir, cardId: 'bad-cdn', cardName: '坏卡' },
    })
    await writeFile(join(badDir, 'stage', 'index.html'), '<html><head><script src="https://unpkg.com/vue"></script></head><body></body></html>')
    const badVal = await mcp.call('tools/call', {
      name: 'novex_card_validate',
      arguments: { projectDir: badDir },
    })
    assert.equal(badVal.result.isError, true)
    const badValData = JSON.parse(badVal.result.content[0].text)
    assert.ok(badValData.errors.some((e) => e.includes('External CDN')))

    // 6. Preview handles offline simulator gracefully
    const offlinePreview = await mcp.call('tools/call', {
      name: 'novex_card_preview',
      arguments: { zipPath: packData.outputPath, simBaseUrl: 'http://127.0.0.1:1' },
    })
    const offlineData = JSON.parse(offlinePreview.result.content[0].text)
    assert.equal(offlineData.ok, false)
    assert.equal(offlineData.error, 'SIMULATOR_OFFLINE')

    // 9a. novex_card_preview enforces loopback-only SSRF guard
    const previewSsrf = await mcp.call('tools/call', {
      name: 'novex_card_preview',
      arguments: { zipPath: packData.outputPath, simBaseUrl: 'http://169.254.169.254' },
    })
    assert.equal(previewSsrf.result.isError, true)
    assert.ok(JSON.parse(previewSsrf.result.content[0].text).error.includes('loopback only'))

    console.log('novex-card-mcp standalone stdio tests passed!')
  } finally {
    mcp.close()
    await rm(workDir, { recursive: true, force: true })
  }
}

await run()
