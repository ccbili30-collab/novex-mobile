// This module runs unchanged in the mobile importer, local server and standalone MCP.
export const MAX_STAGE_BUNDLE_ZIP_BYTES = 134_217_728 // 128 MB
export const WARN_STAGE_BUNDLE_ZIP_BYTES = 52_428_800 // 50 MB
export const MAX_STAGE_BUNDLE_EXTRACTED_BYTES = 268_435_456 // 256 MB
export const MAX_STAGE_BUNDLE_FILE_COUNT = 2_000
export const MAX_STAGE_BUNDLE_SINGLE_FILE_BYTES = 33_554_432 // 32 MB
export const MAX_CARD_ENTRY_BYTES = 16 * 1024 * 1024
export const MAX_CARD_READ_BYTES = 48 * 1024 * 1024
export const MAX_LEGACY_STAGE_HTML_BYTES = MAX_CARD_ENTRY_BYTES
export const SAFE_BUNDLE_ID_RE = /^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/

export function checkName(name) {
  if (!name || name.length > 1024 || /[\\:\x00-\x1f<>|"?*]/.test(name) ||
      name.split('/').some(part => !part || /[. ]$/.test(part) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))) {
    throw Error('Invalid filename')
  }
  return name
}

export function hasMultiFileStageEntries(entryNames) {
  let hasIndex = false
  let hasExtraStageFiles = false
  for (const raw of entryNames) {
    const clean = raw.replace(/\\/g, '/').replace(/^\/+/, '')
    if (!clean.startsWith('stage/') || clean.endsWith('/')) continue
    const rel = clean.slice('stage/'.length)
    if (!rel || rel.startsWith('__MACOSX/') || rel.endsWith('/.DS_Store') || rel === '.DS_Store' || rel.endsWith('.map')) {
      continue
    }
    if (rel === 'index.html') {
      hasIndex = true
      continue
    }
    if (rel === 'initial-state.json' || rel === 'tools.json') continue
    hasExtraStageFiles = true
  }
  return hasIndex && hasExtraStageFiles
}

const isRow = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const absent = v => v === null || v === undefined
const text = v => typeof v === 'string' ? v : ''

export function cardModules(value) {
  if (absent(value)) return undefined
  if (!Array.isArray(value)) throw new Error('Invalid modules')
  const ids = new Set()
  return value.map((m, i) => {
    if (!isRow(m) || !['id', 'title', 'body'].some(k => typeof m[k] === 'string') ||
        ['title', 'body'].some(k => !absent(m[k]) && typeof m[k] !== 'string')) throw new Error('Invalid module')
    const id = text(m.id).trim() ? text(m.id) : 'm-' + (i + 1)
    if (ids.has(id)) throw new Error('Duplicate module')
    ids.add(id)
    const route = m.routing
    if (!absent(route) && route !== 'always' && route !== 'manual' && route !== 'triggered') throw new Error('Invalid routing')
    if (!absent(m.triggers) && (!Array.isArray(m.triggers) || m.triggers.some(v => typeof v !== 'string'))) throw new Error('Invalid triggers')
    return {
      id, title: text(m.title), body: text(m.body),
      ...(route === 'always' || route === 'triggered' || route === 'manual' ? { routing: route } : {}),
      ...(Array.isArray(m.triggers) ? { triggers: m.triggers } : {}),
    }
  })
}

export function cardTags(value) {
  if (absent(value)) return undefined
  if (!Array.isArray(value) || value.some(tag => typeof tag !== 'string')) throw new Error('Invalid tags')
  return value
}

export function cardTools(value) {
  if (absent(value)) return undefined
  if (!Array.isArray(value)) throw new Error('Invalid tools')
  return value.map(t => {
    if (!isRow(t) || !text(t.name).trim() || (!absent(t.parameters) && !isRow(t.parameters)) ||
        (!absent(t.description) && typeof t.description !== 'string')) throw new Error('Invalid tool')
    return { name: text(t.name), description: text(t.description), parameters: isRow(t.parameters) ? t.parameters : {} }
  })
}

export function readArchiveModules(cardObj, contentsMap, entries, cardId) {
  const resolveContentEntry = (entry) => {
    if (typeof entry === 'string') return entry
    if (isRow(entry)) {
      const filePath = text(entry.path).replace(/\\/g, '/').replace(/^\/+/, '')
      if (filePath) {
        const fromZip = entries.get(filePath)
        if (typeof fromZip === 'string') return fromZip
      }
      const inline = text(entry.content) || text(entry.text)
      if (inline) return inline
    }
    return ''
  }

  const resolveContentRef = (ref) => {
    const refKey = text(ref)
    if (!refKey) return ''
    if (refKey in contentsMap) {
      const resolved = resolveContentEntry(contentsMap[refKey])
      if (resolved) return resolved
    }
    const direct = entries.get(refKey.replace(/\\/g, '/').replace(/^\/+/, ''))
    if (typeof direct === 'string') return direct
    return refKey
  }

  const modules = []
  const collectModules = (list, prefix = '', parentId = '') => {
    if (list == null) return
    if (!Array.isArray(list)) throw new Error('Invalid modules')
    for (const item of list) {
      if (!isRow(item) || !['id','name','title','text','content','body'].some(k => typeof item[k] === 'string')) throw new Error('Invalid module')
      const mid = text(item.id) || `m-${modules.length + 1}`
      const mname = text(item.name) || text(item.title) || mid
      const fullTitle = prefix ? `${prefix} / ${mname}` : mname
      const blockTexts = []
      if (Array.isArray(item.blocks)) {
        for (const blk of item.blocks) {
          if (!isRow(blk)) continue
          const resolved = resolveContentRef(blk.content)
          if (resolved.trim()) blockTexts.push(resolved.trim())
        }
      }
      const directBody =
        blockTexts.join('\n\n') ||
        resolveContentEntry(contentsMap[`${parentId}/${mid}`]) ||
        resolveContentEntry(contentsMap[`${cardId}/${mid}`]) ||
        resolveContentEntry(contentsMap[mid]) ||
        text(item.text) || text(item.body) || text(item.content)
      const hasChildren = [item.children, item.modules].some(v => Array.isArray(v) && v.length)
      if (directBody.trim() || !hasChildren) {
        const legacy = text(item.temporality).trim().toLowerCase()
        const routing = item.routing ?? (legacy === 'constant' ? 'always' : legacy || undefined)
        modules.push({ id: mid, title: fullTitle, body: directBody.trim(), routing, triggers: item.triggers })
      }
      collectModules(item.children, fullTitle, mid)
      collectModules(item.modules, fullTitle, mid)
    }
  }
  collectModules(cardObj.modules, '', cardId)
  return cardModules(modules)
}

export function readInitialState(raw) {
  const value = JSON.parse(raw)
  if (!isRow(value)) throw new Error('stage/initial-state.json must be a JSON object')
  return value
}

export function readStageTools(raw) {
  const value = JSON.parse(raw)
  if (!Array.isArray(value)) throw new Error('stage/tools.json must be a JSON array')
  return cardTools(value)
}

export function isCardTextEntry(name, multi) {
  return name === 'structure.json' || name === 'stage/initial-state.json' ||
    name === 'stage/tools.json' || (!multi && name === 'stage/index.html') || name.endsWith('.md')
}
