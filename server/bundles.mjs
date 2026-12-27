import { readFileSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { extname, join } from 'node:path'
import { listZipEntryNames, readZipRawEntries } from '../chat-web/src/utils/zipAssets.ts'
import { MAX_STAGE_BUNDLE_EXTRACTED_BYTES, MAX_STAGE_BUNDLE_FILE_COUNT,
  MAX_STAGE_BUNDLE_SINGLE_FILE_BYTES, SAFE_BUNDLE_ID_RE, checkName } from '../novex-card-mcp/src/card-format.mjs'
export { checkName } from '../novex-card-mcp/src/card-format.mjs'

const asset = name => readFileSync(new URL('../android-host/app/src/main/assets/stage/' + name, import.meta.url), 'utf8')
const bridge = asset('bridge.js')
const policy = asset('policy.txt').trim()
const mime = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css',
  js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', txt: 'text/plain',
  wasm: 'application/wasm', svg: 'image/svg+xml', png: 'image/png', avif: 'image/avif',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', ico: 'image/x-icon', webp: 'image/webp', gif: 'image/gif',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4',
  mp4: 'video/mp4', webm: 'video/webm', glb: 'model/gltf-binary', gltf: 'model/gltf+json',
}
export const mimeOf = name => Object.getOwnPropertyDescriptor(mime, extname(name).slice(1).toLowerCase())?.value ?? 'application/octet-stream'
// 同一份解压逻辑、桥接脚本和离线策略。每次安装分配独立来源，包内名字不决定磁盘根目录。
export async function install(root, bytes) {
  const wanted = name => name.startsWith('stage/') && !name.endsWith('/') &&
    !/\.map$|\/\.DS_Store$|\/__MACOSX\//i.test(name)
  const names = listZipEntryNames(bytes).filter(wanted)
  if (names.length > MAX_STAGE_BUNDLE_FILE_COUNT || !names.includes('stage/index.html')) throw Error('Invalid stage or too many files')
  for (const name of names) checkName(name.slice(6))
  const files = await readZipRawEntries(bytes, wanted, {
    maxEntryBytes: () => MAX_STAGE_BUNDLE_SINGLE_FILE_BYTES, maxTotalBytes: MAX_STAGE_BUNDLE_EXTRACTED_BYTES,
  })
  if (files.size !== names.length) throw Error('Invalid file size or bundle limit exceeded')
  const bundleId = randomUUID()
  const dir = join(root, bundleId)
  let extractedBytes = 0
  try {
    for (const [name, data] of files) {
      const rel = name.slice(6)
      await mkdir(join(dir, ...rel.split('/').slice(0, -1)), { recursive: true })
      await writeFile(join(dir, rel), data, { flag: 'wx' })
      extractedBytes += data.length
    }
    return { bundleId, fileCount: files.size, extractedBytes }
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    throw error
  }
}

export async function serveBundle(root, id, name, origin, res) {
  if (!SAFE_BUNDLE_ID_RE.test(id)) throw Error('Invalid id')
  res.setHeader('Content-Security-Policy', policy.replace('__PARENT_ORIGIN__', origin))
  if (name === '__novex_bridge.js') {
    res.setHeader('Content-Type', 'text/javascript')
    return res.end(bridge.replace('__PARENT_ORIGIN__', JSON.stringify(origin)))
  }
  const dir = join(root, id)
  const clean = checkName(name ? name.replace(/\/$/, '') : 'index.html')
  for (const rel of [clean, clean + '/index.html', clean + '.html']) {
    let data
    try { data = await readFile(join(dir, rel)) } catch { continue }
    const type = mimeOf(rel)
    res.setHeader('Content-Type', type)
    if (type.startsWith('text/html')) {
      const tag = '<script src="/__novex_bridge.js"></script>'
      const html = data.toString()
      const head = /<head(?:\s[^>]*)?>/i
      return res.end(head.test(html) ? html.replace(head, match => match + tag) : tag + html)
    }
    return res.end(data)
  }
  res.writeHead(404).end()
}
