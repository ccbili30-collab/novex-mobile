/**
 * Core implementation of the 4 Novex Frontend Card MCP tools + live protocol Resources.
 *
 * Strictly aligned with the Novex Frontend Card Public Protocol (v0.3.39)
 * and the standalone browser lab.
 * Zero external dependencies — uses only Node.js built-ins.
 */
import { existsSync } from 'node:fs'
import { lstat, mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'
import {
  MAX_STAGE_BUNDLE_ZIP_BYTES, MAX_STAGE_BUNDLE_EXTRACTED_BYTES, MAX_STAGE_BUNDLE_FILE_COUNT,
  MAX_STAGE_BUNDLE_SINGLE_FILE_BYTES, MAX_CARD_ENTRY_BYTES, MAX_CARD_READ_BYTES,
  MAX_LEGACY_STAGE_HTML_BYTES, WARN_STAGE_BUNDLE_ZIP_BYTES, checkName, cardTags,
  readArchiveModules, readInitialState, readStageTools, isCardTextEntry, hasMultiFileStageEntries,
} from './card-format.mjs'
export { MAX_STAGE_BUNDLE_ZIP_BYTES, MAX_STAGE_BUNDLE_EXTRACTED_BYTES, MAX_STAGE_BUNDLE_FILE_COUNT,
  MAX_STAGE_BUNDLE_SINGLE_FILE_BYTES, SAFE_BUNDLE_ID_RE, MAX_LEGACY_STAGE_HTML_BYTES, WARN_STAGE_BUNDLE_ZIP_BYTES } from './card-format.mjs'

export const PROTOCOL_VERSION = '0.3.39'

const MCP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TEMPLATES_ROOT = join(MCP_ROOT, 'templates')
const DOCS_ROOT = join(MCP_ROOT, 'docs')

const TEXT_EXTS = new Set(['.html', '.htm', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.css', '.json', '.md', '.txt', '.svg'])
const AUDIT_CODE_EXTS = new Set(['.html', '.htm', '.js', '.mjs', '.css'])
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|esm\.sh)/i
const SERVER_API_RE = /\bfetch\(\s*['"`]\/api\//

export const LIVE_RESOURCES = [
  {
    uri: 'novex://docs/protocol',
    name: 'Novex Frontend Card Public Protocol (v0.3.39)',
    description: 'Complete public specification for single-HTML & multi-file .novex.zip frontend cards, window.NovexStage API, structure.json v2, and 6 production red lines.',
    mimeType: 'text/markdown',
    filePath: join(DOCS_ROOT, 'protocol.md'),
  },
  {
    uri: 'novex://docs/types',
    name: 'NovexStage TypeScript Declarations (v0.3.39)',
    description: 'Public TypeScript interfaces for window.NovexStage injected by Novex runtimes.',
    mimeType: 'text/typescript',
    filePath: join(DOCS_ROOT, 'novex-stage.d.ts'),
  },
  {
    uri: 'novex://docs/skill',
    name: 'Novex Card Builder Skill Guide',
    description: '4-step workflow and 6 red-line rules for building Novex frontend cards.',
    mimeType: 'text/markdown',
    filePath: join(MCP_ROOT, 'SKILL.md'),
  },
]

export async function readLiveResource(uri) {
  const normalized = uri === 'novex://docs/stage-bundle-protocol' ? 'novex://docs/protocol' : uri
  const entry = LIVE_RESOURCES.find((r) => r.uri === normalized)
  if (!entry) throw new Error(`Unknown resource URI: ${uri}`)
  const text = await readFile(entry.filePath, 'utf-8')
  return { uri: entry.uri, mimeType: entry.mimeType, text }
}

function shouldSkipRelPath(relPosix) {
  const lower = relPosix.toLowerCase()
  if (lower.endsWith('.map')) return true
  for (const part of relPosix.split('/')) {
    if (part.startsWith('.') || part === '__MACOSX' || part === 'node_modules' || /\.(?:pem|key|jks|keystore)$/i.test(part)) return true
  }
  return false
}

async function walkFiles(rootDir, relPrefix = '', out = [], skipped = []) {
  if (!relPrefix && !(await lstat(rootDir)).isDirectory()) throw Error('Select a real directory, not a link')
  const items = await readdir(rootDir, { withFileTypes: true })
  for (const item of items) {
    const full = join(rootDir, item.name)
    const st = await lstat(full)
    if (st.isSymbolicLink()) {
      skipped.push(`${relPrefix ? `${relPrefix}/` : ''}${item.name} (symlink)`)
      continue
    }
    const rel = relPrefix ? `${relPrefix}/${item.name}` : item.name
    if (shouldSkipRelPath(rel)) {
      skipped.push(rel)
      continue
    }
    if (st.isDirectory()) {
      await walkFiles(full, rel, out, skipped)
    } else if (st.isFile()) {
      out.push({ rel, full, size: st.size })
    }
  }
  return { files: out, skipped }
}

/**
 * Tool 1: novex_card_init
 * Scaffolds a new frontend card project from `single-html` or `multi-file-vite`.
 */
export async function novexCardInit({
  template = 'single-html',
  targetDir,
  cardId = 'my-novex-card',
  cardName = '我的诺文前端卡',
  overwrite = false,
}) {
  if (template !== 'single-html' && template !== 'multi-file-vite') {
    throw new Error('template must be "single-html" or "multi-file-vite"')
  }
  if (typeof targetDir !== 'string' || targetDir.trim() === '') {
    throw new Error('targetDir is required')
  }
  const srcRoot = join(TEMPLATES_ROOT, template)
  if (!existsSync(srcRoot)) throw new Error(`Template directory not found: ${srcRoot}`)

  const absTarget = resolve(targetDir)
  if (existsSync(absTarget) && !overwrite) {
    const existing = await readdir(absTarget)
    if (existing.length > 0) {
      throw new Error(`targetDir "${absTarget}" already exists and is non-empty (pass overwrite: true to overwrite)`)
    }
  }
  await mkdir(absTarget, { recursive: true })

  const { files } = await walkFiles(srcRoot)
  const written = []
  for (const f of files) {
    const dest = join(absTarget, ...f.rel.split('/'))
    await mkdir(dirname(dest), { recursive: true })
    if (TEXT_EXTS.has(extname(f.full).toLowerCase())) {
      const raw = await readFile(f.full, 'utf-8')
      const escape = value => f.rel.endsWith('.json') ? JSON.stringify(String(value)).slice(1,-1)
        : String(value).replaceAll('&', '&amp;').replaceAll('<','&lt;').replaceAll('>', '&gt;')
          .replaceAll('`', '&#96;').replaceAll('$', '&#36;').replaceAll('\\', '&#92;')
      const replaced = raw.replace(/{{CARD_(ID|NAME)}}/g, (_, key) => escape(key === 'ID' ? cardId : cardName))
      await writeFile(dest, replaced, 'utf-8')
    } else {
      const bytes = await readFile(f.full)
      await writeFile(dest, bytes)
    }
    written.push(f.rel)
  }

  return {
    ok: true,
    template,
    targetDir: absTarget,
    cardId,
    cardName,
    files: written,
    nextSteps: template === 'multi-file-vite'
      ? ['cd ' + absTarget, 'npm install && npm run build', 'Run novex_card_validate, then novex_card_pack / novex_card_preview']
      : ['Edit stage/index.html, then run novex_card_validate, novex_card_pack, and novex_card_preview'],
  }
}

/**
 * Tool 2: novex_card_validate
 * Validates structure.json (v2), stage/ files, size/count limits, and v0.3.39 pitfall rules.
 */
export async function novexCardValidate({ projectDir, stageDir }) {
  if (typeof projectDir !== 'string' || projectDir.trim() === '') {
    throw new Error('projectDir is required')
  }
  const absProject = resolve(projectDir)
  const absStage = stageDir ? resolve(stageDir) : join(absProject, 'stage')
  const errors = []
  const warnings = []

  // 1. Validate structure.json
  const structPath = join(absProject, 'structure.json')
  let cardId = ''
  let cardName = ''
  const v2ContentPaths = []
  const entries = new Map()
  let cardStructure
  let readBytes = 0
  const readEntry = async (name, path, size) => {
    if (entries.has(name)) return entries.get(name)
    if (size > MAX_CARD_ENTRY_BYTES) throw Error(name + ' exceeds 16 MB limit')
    readBytes += size
    if (readBytes > MAX_CARD_READ_BYTES) throw Error('Combined card text exceeds 48 MB')
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path))
    entries.set(name, text)
    return text
  }

  if (!existsSync(structPath) || !(await lstat(structPath)).isFile()) {
    errors.push('Missing required structure.json in projectDir')
  } else {
    try {
      const parsed = JSON.parse(await readEntry('structure.json', structPath, (await stat(structPath)).size))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        errors.push('structure.json must be a JSON object')
      } else {
        if (parsed.version !== 2) {
          warnings.push(`structure.json version is ${String(parsed.version)}; v2 is recommended`)
        }
        const card = parsed.card
        if (!card || typeof card !== 'object' || Array.isArray(card)) {
          errors.push('structure.json missing required "card" object')
        } else {
          cardStructure = parsed
          cardId = typeof card.id === 'string' ? card.id.trim() : ''
          cardName = typeof card.name === 'string' ? card.name.trim() : ''
          if (card.kind && !['world', 'character'].includes(String(card.kind).toLowerCase())) {
            errors.push('structure.json card.kind must be WORLD or CHARACTER')
          }
          if (!cardId) errors.push('structure.json card.id must be a non-empty string')
          if (!cardName) errors.push('structure.json card.name must be a non-empty string')
          if (cardId.includes('{{CARD_ID}}') || cardName.includes('{{CARD_NAME}}')) {
            errors.push('structure.json still contains unreplaced template placeholders ({{CARD_ID}} / {{CARD_NAME}})')
          }
        }
        if (parsed.contents && typeof parsed.contents === 'object') {
          for (const [k, v] of Object.entries(parsed.contents)) {
            if (v && typeof v === 'object' && typeof v.path === 'string') {
              const p = v.path.trim()
              if (!p.endsWith('.md') || p.split('/').includes('') || p.startsWith('/') || p.includes(':') || shouldSkipRelPath(p) || p.includes('..') || p.includes('\\')) {
                errors.push(`structure.json contents["${k}"].path is unsafe: "${p}"`)
              } else {
                const target = resolve(absProject, ...p.split('/'))
                if (!existsSync(target) || !(await stat(target)).isFile() ||
                    (await realpath(target)) !== join(await realpath(absProject), ...p.split('/'))) {
                  errors.push(`structure.json contents["${k}"].path target missing: "${p}"`)
                } else {
                  await readEntry(p, target, (await stat(target)).size)
                  v2ContentPaths.push(p)
                }
              }
            }
          }
        }
      }
    } catch (err) {
      errors.push(`Invalid structure.json or referenced text: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  // 2. Validate stage/ directory
  if (!existsSync(absStage) || !(await lstat(absStage)).isDirectory()) {
    errors.push(`Missing stage directory: ${absStage} (for Vite/Next projects, run build first so stage/index.html exists)`)
    return { ok: false, mode: 'unknown', cardId, cardName, errors, warnings, stats: { fileCount: 0, totalBytes: 0 } }
  }

  const { files, skipped } = await walkFiles(absStage)
  if (skipped.length > 0) {
    warnings.push(`Skipped ${skipped.length} non-packable entries (e.g. ${skipped.slice(0, 3).join(', ')}); pack will omit them`)
  }

  const indexFile = files.find((f) => f.rel === 'index.html')
  if (!indexFile || !indexFile.size) {
    errors.push('Missing or empty stage/index.html')
  }

  const multi = hasMultiFileStageEntries(files.map(f => 'stage/' + f.rel))
  const mode = multi ? 'multi-file' : 'single-html'

  // 3. Enforce size & file count limits
  let totalBytes = 0
  let largestFile = { rel: '', size: 0 }
  for (const f of files) {
    totalBytes += f.size
    if (f.size > largestFile.size) largestFile = { rel: f.rel, size: f.size }
    if (f.size > MAX_STAGE_BUNDLE_SINGLE_FILE_BYTES) {
      errors.push(`stage/${f.rel} (${f.size} bytes) exceeds 32 MB single-file limit`)
    }
  }
  if (files.length > MAX_STAGE_BUNDLE_FILE_COUNT) {
    errors.push(`stage/ has ${files.length} files, exceeding 2,000 file count limit`)
  }
  if (totalBytes > MAX_STAGE_BUNDLE_EXTRACTED_BYTES) {
    errors.push(`stage/ total size (${totalBytes} bytes) exceeds 256 MB extracted limit`)
  }
  // 4. Read exactly the same card text as the mobile importer, before packing.
  for (const file of files) {
    const name = 'stage/' + file.rel
    try {
      checkName(file.rel)
      if (!isCardTextEntry(name, multi)) continue
      const raw = await readEntry(name, file.full, file.size)
      if (file.rel === 'initial-state.json') readInitialState(raw)
      if (file.rel === 'tools.json') readStageTools(raw)
      if (file.rel === 'index.html' && !raw.trim()) throw Error('Empty stage')
    } catch (err) {
      errors.push(name + ': ' + err.message)
    }
  }
  if (cardStructure) {
    try {
      cardTags(cardStructure.card.tags)
      readArchiveModules(cardStructure.card, cardStructure.contents ?? {}, entries, cardId)
    } catch (err) {
      errors.push('structure.json: ' + err.message)
    }
  }

  // 5. Static pitfall audit (v0.3.39 Section 9)
  let sawNovexStage = false
  let sawSafeArea = false
  let sawCdn = false
  let sawApiCall = false

  for (const f of files) {
    if (!AUDIT_CODE_EXTS.has(extname(f.full).toLowerCase()) || f.size > 4 * 1024 * 1024) continue
    const text = await readFile(f.full, 'utf-8')
    if (text.includes('NovexStage')) sawNovexStage = true
    if (text.includes('--nv-safe-top') || text.includes('--nv-ime-bottom') || text.includes('--nv-safe-bottom')) {
      sawSafeArea = true
    }
    if (!sawCdn && EXTERNAL_CDN_RE.test(text)) {
      sawCdn = true
      errors.push(`External CDN URL detected in stage/${f.rel} (violates strict offline CSP; bundle assets locally into stage/)`)
    }
    if (!sawApiCall && SERVER_API_RE.test(text)) {
      sawApiCall = true
      warnings.push(`fetch('/api/...') detected in stage/${f.rel}; offline sandbox has no backend server`)
    }
  }

  if (!sawNovexStage) {
    warnings.push('No window.NovexStage reference detected in stage/ code (card will not receive host updates or persist to NovexStage.storage)')
  }
  if (!sawSafeArea) {
    warnings.push('No --nv-safe-top / --nv-safe-bottom / --nv-ime-bottom CSS variable detected; check Android safe-area & soft keyboard layout')
  }

  return {
    ok: errors.length === 0,
    mode,
    cardId,
    cardName,
    errors,
    warnings,
    v2ContentPaths,
    stats: {
      fileCount: files.length,
      totalBytes,
      largestFile,
      hasInitialState: entries.has('stage/initial-state.json'),
      hasTools: entries.has('stage/tools.json'),
    },
  }
}

/* ── Pure-Node Standard ZIP Builder (CRC32 + Deflate Method 8) ── */
const CRC32_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    t[i] = c >>> 0
  }
  return t
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function buildZipBuffer(entries) {
  const localParts = []
  const centralParts = []
  let offset = 0
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf-8')
    const rawBuf = Buffer.isBuffer(data) ? data : Buffer.from(data)
    const compBuf = deflateRawSync(rawBuf, { level: 6 })
    const crc = crc32(rawBuf)

    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(0x0800, 6) // UTF-8 filename flag
    lh.writeUInt16LE(8, 8) // deflate
    lh.writeUInt32LE(crc, 14)
    lh.writeUInt32LE(compBuf.length, 18)
    lh.writeUInt32LE(rawBuf.length, 22)
    lh.writeUInt16LE(nameBuf.length, 26)
    localParts.push(lh, nameBuf, compBuf)

    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(20, 4)
    ch.writeUInt16LE(20, 6)
    ch.writeUInt16LE(0x0800, 8) // UTF-8 filename flag
    ch.writeUInt16LE(8, 10)
    ch.writeUInt32LE(crc, 16)
    ch.writeUInt32LE(compBuf.length, 20)
    ch.writeUInt32LE(rawBuf.length, 24)
    ch.writeUInt16LE(nameBuf.length, 28)
    ch.writeUInt32LE(offset, 42)
    centralParts.push(ch, nameBuf)

    offset += lh.length + nameBuf.length + compBuf.length
  }
  const cdBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cdBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localParts, cdBuf, eocd])
}

/**
 * Tool 3: novex_card_pack
 * Validates and packages project into a compliant `.novex.zip`.
 */
export async function novexCardPack({ projectDir, stageDir, outputPath }) {
  const report = await novexCardValidate({ projectDir, stageDir })
  if (!report.ok) {
    return { ok: false, error: 'VALIDATION_FAILED', errors: report.errors, warnings: report.warnings }
  }

  const absProject = resolve(projectDir)
  const absStage = stageDir ? resolve(stageDir) : join(absProject, 'stage')
  const entries = []
  const addedNames = new Set()

  const addFile = async (zipName, absPath) => {
    if (addedNames.has(zipName)) return
    addedNames.add(zipName)
    entries.push({ name: zipName, data: await readFile(absPath) })
  }

  await addFile('structure.json', join(absProject, 'structure.json'))

  for (const rel of report.v2ContentPaths ?? []) {
    await addFile(rel, resolve(absProject, ...rel.split('/')))
  }

  // Do not silently publish personal drafts or development notes.
  const rootItems = await readdir(absProject, { withFileTypes: true })
  for (const item of rootItems) {
    if (!item.isFile()) continue
    if (item.name === 'LICENSE' || item.name === 'NOTICE') {
      await addFile(item.name, join(absProject, item.name))
    }
  }

  const { files: stageFiles } = await walkFiles(absStage)
  for (const f of stageFiles) {
    await addFile(`stage/${f.rel}`, f.full)
  }

  const zipBuf = buildZipBuffer(entries)
  if (zipBuf.length > MAX_STAGE_BUNDLE_ZIP_BYTES) {
    return {
      ok: false,
      error: `Packaged ZIP (${zipBuf.length} bytes) exceeds 128 MB hard limit`,
      zipBytes: zipBuf.length,
    }
  }

  const warnings = [...report.warnings]
  if (zipBuf.length > WARN_STAGE_BUNDLE_ZIP_BYTES) {
    warnings.push(`Packaged ZIP is ${(zipBuf.length / (1024 * 1024)).toFixed(1)} MB (> 50 MB import warning threshold)`)
  }

  const safeSlug = (report.cardId || 'novex-card').replace(/[^a-zA-Z0-9._-]+/g, '-')
  const absOut = outputPath ? resolve(outputPath) : join(absProject, `${safeSlug}.novex.zip`)
  if (!/\.novex\.zip$/i.test(absOut)) throw Error('Output filename must end with .novex.zip')
  await mkdir(dirname(absOut), { recursive: true })
  const prior = await lstat(absOut).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (prior && !prior.isFile()) throw Error('Output must be a regular file')
  await writeFile(absOut, zipBuf)

  return {
    ok: true,
    outputPath: absOut,
    mode: report.mode,
    cardId: report.cardId,
    cardName: report.cardName,
    zipBytes: zipBuf.length,
    entryCount: entries.length,
    stageFileCount: report.stats.fileCount,
    extractedBytes: report.stats.totalBytes,
    warnings,
  }
}

/** Send only selected card bytes. The lab never gets a filesystem path. */
export async function novexCardPreview({
  zipPath, stageDir, htmlPath, cardId = 'preview', cardName = '前端卡预览',
  simBaseUrl = process.env.NOVEX_LAB_URL || 'http://127.0.0.1:5175', control,
}) {
  const url = new URL(simBaseUrl)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) throw Error('Simulator URL must be loopback only (http://127.0.0.1:port)')
  if ([zipPath, stageDir, htmlPath].filter(Boolean).length !== 1) throw Error('Select one of zipPath, stageDir, htmlPath')
  if (control && !['rotate', 'ime'].includes(control.action)) throw Error('Unknown preview control')
  let bytes
  if (zipPath) {
    const info = await lstat(zipPath)
    if (!/\.zip$/i.test(zipPath) || !info.isFile() || info.size > MAX_STAGE_BUNDLE_ZIP_BYTES) throw Error('Invalid ZIP file')
    bytes = await readFile(zipPath)
  } else {
    if (htmlPath && !(await lstat(htmlPath)).isFile()) throw Error('Expected an HTML file')
    const files = stageDir ? (await walkFiles(stageDir)).files : [{ rel: 'index.html', full: htmlPath, size: (await stat(htmlPath)).size }]
    if (!files.some(f => f.rel === 'index.html') || files.length > MAX_STAGE_BUNDLE_FILE_COUNT ||
        files.some(f => f.size > MAX_STAGE_BUNDLE_SINGLE_FILE_BYTES) ||
        files.reduce((n, f) => n + f.size, 0) > MAX_STAGE_BUNDLE_EXTRACTED_BYTES ||
        (htmlPath && (!/\.html?$/i.test(htmlPath) || files[0].size > MAX_LEGACY_STAGE_HTML_BYTES))) throw Error('Invalid or oversized stage')
    const structure = { version: 2, card: { id: cardId, name: cardName, kind: 'WORLD', modules: [] } }
    const entries = [{ name: 'structure.json', data: Buffer.from(JSON.stringify(structure)) }]
    for (const f of files) entries.push({ name: 'stage/' + f.rel, data: await readFile(f.full) })
    bytes = buildZipBuffer(entries)
  }
  if (bytes.length > MAX_STAGE_BUNDLE_ZIP_BYTES) throw Error('ZIP too large')
  try {
    const state = await fetch(url.origin + '/api/preview', {
      method: 'POST', body: bytes, redirect: 'error', signal: AbortSignal.timeout(25000),
      headers: { 'content-type': 'application/zip', 'x-novex-client': 'mcp',
        'x-novex-control': JSON.stringify({ landscape: control?.action === 'rotate' && control.landscape !== false,
          keyboard: control?.action === 'ime' && control.open !== false }) },
    })
    if (!state.ok) return { ok: false, error: 'LAB_HTTP_' + state.status }
    return { ...await state.json(), simBaseUrl: url.origin }
  } catch {
    return { ok: false, error: 'SIMULATOR_OFFLINE', hint: 'Start node start.mjs and open ' + url.origin }
  }
}
