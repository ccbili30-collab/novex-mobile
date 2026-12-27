#!/usr/bin/env node
/**
 * 诺文移动端 chat-web 防腐化与统一设计体系门禁：
 * 1. 除 src/styles/tokens.css 外，禁止出现硬编码色号 (#RGB/#RRGGBB/rgb/rgba)；
 * 2. 除 src/i18n/locales.ts、src/preview/mockHost.ts 与测试文件外，禁止 .tsx 文件出现硬编码中文文案；
 * 3. 全 src/ 禁止使用 dangerouslySetInnerHTML；
 * 4. 除动态物理计算白名单外，禁止在业务 .tsx 中手写静态 style={{ ... }} 内联样式；
 * 5. 风格和明暗仅在共用色表切换，控件配色与关键帧归共用样式；检查未定义的外观变量。
 * 6. 除统一原语层 src/ui/Primitives.tsx 外，禁止在业务页面重复拼装 nv-segmented / nv-subpage-bar 等设计原语类名。
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const projectRoot = resolve(scriptDir, '..')
const srcRoot = join(projectRoot, 'src')

const DISCRIMINATORY_RE = /傻瓜|傻子|白痴|弱智|蠢货|笨蛋|小白/
const COLOR_RE = /rgba?\([^)]*\)|#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g
const CJK_RE = /[\u4e00-\u9fff]/
const DANGEROUS_HTML_RE = /\bdangerouslySetInnerHTML\b/
const UNSAFE_EVAL_RE = /\b(?:new\s+Function|eval)\s*\(/
const PC_CMD_RE = /['"]novex:pc_(?:studio|sim)_cmd['"]/
const PARENT_SOURCE_GUARD_RE = /\b(?:ev|event)\.source\s*!==\s*window\.parent\b/
const INLINE_STYLE_RE = /\bstyle=\{\{/
const RAW_PRIMITIVE_RE = /\b(?:nv-segmented|nv-subpage-bar|nv-option-card|nv-nested-micro|nv-switch-row|nv-setting-section|nv-setting-field|nv-nested-subpanel|nv-primary-action|nv-action-row|nv-action-wide|nv-action-danger|nv-chip-btn|nv-btn-ghost-sm|nv-doc-import-pill)\b/

// Ratchet caps for existing large files (strictly non-increasing; lower whenever refactored)
const LEGACY_LINE_RATCHET = new Map([
  ['src/preview/mockHost.ts', 5210],
  ['src/i18n/locales.ts', 2700],
  ['src/preview/MeProfileView.tsx', 2200],
  ['src/preview/liveModelClient.ts', 1690],
  ['src/preview/PreviewShell.tsx', 1600],
  ['src/preview/CardBookView.tsx', 1500],
  ['src/components/ChatStreamView.tsx', 1200],
  ['src/components/MessageItem.tsx', 1200],
  ['src/preview/SessionSettingsDrawer.tsx', 1200],
  ['src/utils/chatImporter.ts', 1040],
  ['src/runtime/memoryRouter.ts', 810],
  ['src/state/chatStore.ts', 800],
  ['src/components/Icons.tsx', 800],
  ['src/i18n/manualData.ts', 800],
  ['src/components/MarkdownView.tsx', 640],
  ['src/bridge/protocol.ts', 610],
])
const NEW_TS_FILE_MAX_LINES = 600

const DYNAMIC_STYLE_ALLOWLIST = new Set([
  'src/components/ChatStreamView.tsx',
  'src/components/Icons.tsx',
])

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      walk(full, out)
    } else if (entry.isFile()) {
      out.push(full)
    }
  }
  return out
}

function stripCommentLines(text) {
  let inBlock = false
  const kept = []
  for (const raw of text.split('\n')) {
    const trimmed = raw.trim()
    if (inBlock) {
      if (trimmed.includes('*/')) inBlock = false
      kept.push('')
      continue
    }
    if (trimmed.startsWith('/*')) {
      if (!trimmed.includes('*/')) inBlock = true
      kept.push('')
      continue
    }
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) {
      kept.push('')
      continue
    }
    kept.push(raw)
  }
  return kept
}

const files = walk(srcRoot).sort()
const errors = []

// 允许业务页面决定控件尺寸、内容和位置，整体外观只在共用样式中定义。
const palette = 'src/styles/tokens.css'
const controls = 'src/styles/controls.css'
const motion = 'src/styles/motion.css'
const declared = text => [...text.matchAll(/(--nv-[\w-]+)\s*:/g)].map(match => match[1])
const globalNames = new Set(declared(readFileSync(join(projectRoot, palette), 'utf8')))
const defined = new Set(globalNames)
const required = new Map()
const sharedControl = /\b(?:nv-primary-action|nv-seg-btn|nv-seg-thumb|nv-segmented|nv-bottom-nav|nv-bottom-nav-item|nv-bottom-nav-pill|nv-subpage-bar)(?![\w-])/
const paint = /(?:^|;)\s*(?:color|background(?:-color)?|box-shadow|border-radius|font-family)\s*:/

function checkAppearance(rel, raw) {
  const text = raw.replace(/\/\*[\s\S]*?\*\//g, '')
  if (rel === 'src/main.tsx') {
    for (const [, name] of text.matchAll(/\.setProperty\(['"](--nv-[\w-]+)['"]/g)) defined.add(name)
  }
  if (!rel.endsWith('.css')) return
  for (const name of declared(text)) {
    if (rel !== palette && globalNames.has(name) && !name.startsWith('--nv-safe-')) {
      errors.push('[local-theme-token] ' + rel + ' ' + name)
    }
    defined.add(name)
  }
  for (const [, name] of text.matchAll(/var\(\s*(--nv-[\w-]+)\s*\)/g)) required.set(name, rel)
  if (rel !== palette && /\[data-(?:style|collection|prologue|accent|theme)\b/.test(text)) {
    errors.push('[local-theme-selector] ' + rel)
  }
  if (rel !== motion && /@keyframes\b/.test(text)) errors.push('[local-motion] ' + rel)
  if (rel !== controls) {
    for (const [, selector, body] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (sharedControl.test(selector) && paint.test(body)) {
        errors.push('[local-control-paint] ' + rel + ' ' + selector.trim())
      }
    }
  }
}

for (const abs of files) {
  const rel = relative(projectRoot, abs).split('\\').join('/')
  const isSource = rel.endsWith('.ts') || rel.endsWith('.tsx') || rel.endsWith('.css')
  if (!isSource) continue

  const raw = readFileSync(abs, 'utf8')
  checkAppearance(rel, raw)
  raw.split('\n').forEach((line, idx) => {
    if (DISCRIMINATORY_RE.test(line) || line.includes('蠢')) {
      errors.push(`[disrespectful-copy] ${rel}:${idx + 1}`)
    }
  })
  const lines = stripCommentLines(raw)

  if (rel !== 'src/styles/tokens.css') {
    lines.forEach((line, idx) => {
      const matches = line.match(COLOR_RE)
      if (matches) {
        errors.push(`[hardcoded-color] ${rel}:${idx + 1} -> ${matches.join(', ')}`)
      }
    })
  }

  const allowChinese =
    rel === 'src/i18n/locales.ts' ||
    rel === 'src/preview/mockHost.ts' ||
    rel.endsWith('.test.ts') ||
    rel.endsWith('.test.tsx')

  if (rel.endsWith('.tsx') && !allowChinese) {
    lines.forEach((line, idx) => {
      if (CJK_RE.test(line)) {
        errors.push(`[hardcoded-zh-ui] ${rel}:${idx + 1} -> ${line.trim()}`)
      }
    })
  }

  if (rel.endsWith('.tsx') && !DYNAMIC_STYLE_ALLOWLIST.has(rel)) {
    lines.forEach((line, idx) => {
      if (INLINE_STYLE_RE.test(line)) {
        errors.push(`[inline-style-bypass] ${rel}:${idx + 1} -> ${line.trim()}`)
      }
    })
  }

  if (rel.endsWith('.tsx') && rel !== 'src/ui/Primitives.tsx') {
    lines.forEach((line, idx) => {
      if (RAW_PRIMITIVE_RE.test(line)) {
        errors.push(`[duplicate-primitive] ${rel}:${idx + 1} -> use src/ui/Primitives.tsx instead`)
      }
    })
  }

  lines.forEach((line, idx) => {
    if (DANGEROUS_HTML_RE.test(line)) {
      errors.push(`[dangerous-html] ${rel}:${idx + 1}`)
    }
    if (!rel.endsWith('.test.ts') && !rel.endsWith('.test.tsx') && UNSAFE_EVAL_RE.test(line)) {
      errors.push(`[csp-unsafe-eval] ${rel}:${idx + 1} -> Android WebView CSP forbids eval/new Function`)
    }
  })

  if (!rel.endsWith('.test.ts') && !rel.endsWith('.test.tsx') && PC_CMD_RE.test(raw)) {
    if (!PARENT_SOURCE_GUARD_RE.test(raw)) {
      errors.push(`[postmessage-source-guard] ${rel} -> pc_*_cmd listener must check ev.source !== window.parent`)
    }
  }

  if ((rel.endsWith('.ts') || rel.endsWith('.tsx')) && !rel.endsWith('.test.ts') && !rel.endsWith('.test.tsx')) {
    const lineCount = raw.split('\n').length
    const cap = LEGACY_LINE_RATCHET.get(rel) ?? NEW_TS_FILE_MAX_LINES
    if (lineCount > cap) {
      errors.push(`[file-size-ratchet] ${rel} has ${lineCount} lines (cap: ${cap}; split instead of growing)`)
    }
  }
}

for (const [name, rel] of required) {
  if (!defined.has(name)) errors.push('[undefined-theme-token] ' + rel + ' ' + name)
}

if (errors.length > 0) {
  console.error(`chat-web anti-rot check failed (${errors.length} violation(s)):`)
  for (const err of errors) {
    console.error(`  - ${err}`)
  }
  process.exit(1)
}

console.log(`chat-web anti-rot check passed (${files.length} files scanned, 0 violations).`)
