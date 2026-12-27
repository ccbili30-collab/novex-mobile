import type { CardImmersiveStage, StageToolDefinition } from '../bridge/protocol'

export const STAGE_BUILDER_CONTRACT_PROMPT = `[Novex 前端卡自编程协议与硬性规范]
你正在导演/造卡模式（Build Mode）下协助用户编写或修改当前会话的前端沉浸舞台（stage/*）。
1. 唯一通信桥 window.NovexStage：
   - NovexStage.onUpdate(fn): 监听 { messages, toolCalls, state, isStreaming } 更新（每条 message 含 channelId，默认 'public'）。
   - NovexStage.send(text, patch?, options?): 玩家发消息推进剧情（可附带本地 state patch 与频道隔离参数 options）。
   - NovexStage.patchState(patch): 纯本地 UI 状态落盘（不触发 AI 回复）。
   - NovexStage.storage.{get,set,remove,keys,clear}: 异步大容量卡片专属持久化金库（落盘至宿主 IndexedDB 独立表，不受沙盒限制且不占上下文，适合相册/长记录/小手机应用数据）。
   - NovexStage.setCanGoBack(bool) / NovexStage.onBack(fn): 注册分级返回（如弹窗→子页→主页），返回 true 表示已消费。
   - NovexStage.setStatusBarStyle('light' | 'dark'): 同步手机真机状态栏图标明暗。
   - NovexStage.assetUrl('assets/xxx.jpg'): 获取卡内本地图片素材地址（也可直接在 HTML/CSS 中写 assets/xxx.jpg）。
   - NovexStage.stop() / NovexStage.exit(): 中止流式生成 / 请求退出舞台。
2. 多角色物理记忆隔离（多角色游戏卡必用）：
   - 与不同角色私聊时，传 options: { channelId: 'char:角色ID' }（如 'char:linye'、'char:susan'）。
   - 底层会自动做物理切片：'char:A' 默认只能看到 ['public', 'char:A']，发给模型时物理剔除 'char:B' 的全部私聊与私密记忆树节点，彻底杜绝角色串戏。
   - 需要密室纯隔离时可传 { channelId: 'char:A', visibleChannels: ['char:A'] }；全知旁白/导演结算可传 { channelId: 'gm', visibleChannels: ['*'] }。
   - 渲染各角色聊天窗口时，直接按 m.channelId 过滤 messages 即可。
   - 若舞台 state 中含角色私有数值/秘密，请放在 state.private['char:角色ID']（或 state.private.角色ID）下，宿主回喂舞台状态给模型时会自动按频道物理过滤，避免状态泄密。
3. 手机真机安全区与软键盘（必须适配）：
   - 顶部栏必须预留 var(--nv-safe-top, 0px)。
   - 底部输入栏/底栏必须使用 padding-bottom: calc(8px + max(var(--nv-ime-bottom, 0px), var(--nv-safe-bottom, 0px)))。
4. 三大铁律：
   - 输入框 DOM 必须独立常驻，严禁在 onUpdate 渲染时销毁重建输入框（否则打字会被打断或堆叠）。
   - 严禁引用任何外部 CDN 脚本/字体/图片（离线沙盒无法访问外网）；图片统一用 assets/ 里的素材或纯 CSS/SVG。
   - 剧情状态变更必须通过 stage/tools.json 声明语义工具；仅当用户明确要求修改/新建前端代码时才调用 stage_* 工具，修改完后调用 stage_validate 体检。若用户只是打招呼或闲聊，直接自然回复，严禁擅自调用工具。`

export const STAGE_BUILDER_TOOL_DEFINITIONS = [
  {
    type: 'function' as const,
    function: {
      name: 'stage_list_files',
      description:
        'List files in the current session card frontend workspace (stage/index.html, stage/initial-state.json, stage/tools.json, and assets/* images with dimensions).',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'stage_read_file',
      description:
        'Read lines from stage/index.html, stage/initial-state.json, or stage/tools.json in the current session card.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            enum: ['stage/index.html', 'stage/initial-state.json', 'stage/tools.json'],
          },
          startLine: {
            type: 'number',
            description: 'Optional 1-based inclusive start line.',
          },
          endLine: {
            type: 'number',
            description: 'Optional 1-based inclusive end line.',
          },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'stage_write_file',
      description:
        'Create or replace stage/index.html, stage/initial-state.json, or stage/tools.json in the current session card. Prefer stage_patch_file for small edits.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            enum: ['stage/index.html', 'stage/initial-state.json', 'stage/tools.json'],
          },
          content: {
            type: 'string',
            description: 'Full file content (HTML string or valid JSON string).',
          },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'stage_patch_file',
      description:
        'Surgically replace an exact substring in stage/index.html, stage/initial-state.json, or stage/tools.json without rewriting the whole file.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            enum: ['stage/index.html', 'stage/initial-state.json', 'stage/tools.json'],
          },
          target: {
            type: 'string',
            description: 'Exact existing text to replace.',
          },
          replacement: {
            type: 'string',
            description: 'Replacement text.',
          },
        },
        required: ['path', 'target', 'replacement'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'stage_validate',
      description:
        'Run static validation on the current session card frontend (HTML/JS syntax, JSON schemas, NovexStage bridge hooks, safe-area vars, missing assets, external CDN warnings).',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
] as const

export const STAGE_BUILDER_TOOL_NAMES = new Set<string>(
  STAGE_BUILDER_TOOL_DEFINITIONS.map((t) => t.function.name),
)

export interface StageValidationReport {
  ok: boolean
  errors: string[]
  warnings: string[]
}

/**
 * Pure CSP-safe JS structural balance checker (handles strings, template literals, comments,
 * and nested (), [], {}). Never invokes eval or new Function.
 */
function checkJsStaticBalance(code: string): string | null {
  const stack: Array<{ ch: string; line: number }> = []
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' }
  let line = 1
  let i = 0
  const n = code.length
  while (i < n) {
    const ch = code[i]
    const next = code[i + 1]
    if (ch === '\n') {
      line += 1
      i += 1
      continue
    }
    // Single-line comment
    if (ch === '/' && next === '/') {
      i += 2
      while (i < n && code[i] !== '\n') i += 1
      continue
    }
    // Multi-line comment
    if (ch === '/' && next === '*') {
      const startLine = line
      i += 2
      let closed = false
      while (i < n) {
        if (code[i] === '\n') line += 1
        if (code[i] === '*' && code[i + 1] === '/') {
          i += 2
          closed = true
          break
        }
        i += 1
      }
      if (!closed) return `第 ${startLine} 行存在未闭合的多行注释 /*`
      continue
    }
    // Regex literal heuristic: `/` after operator/keyword/start-of-expr (avoids misreading quotes inside /["']/g)
    if (ch === '/' && next !== '/' && next !== '*') {
      let prevIdx = i - 1
      while (prevIdx >= 0 && /\s/.test(code[prevIdx])) prevIdx -= 1
      const prevChar = prevIdx >= 0 ? code[prevIdx] : ''
      if (!prevChar || '(=,:[!&|?{};+-*%^~<>'.includes(prevChar)) {
        let j = i + 1
        let inClass = false
        let closedRegex = false
        while (j < n && code[j] !== '\n') {
          if (code[j] === '\\') {
            j += 2
            continue
          }
          if (code[j] === '[') inClass = true
          else if (code[j] === ']') inClass = false
          else if (code[j] === '/' && !inClass) {
            j += 1
            while (j < n && /[a-z]/i.test(code[j])) j += 1
            closedRegex = true
            break
          }
          j += 1
        }
        if (closedRegex) {
          i = j
          continue
        }
      }
    }
    // Single / double quoted string
    if (ch === "'" || ch === '"') {
      const quote = ch
      const startLine = line
      i += 1
      let closed = false
      while (i < n) {
        if (code[i] === '\\') {
          if (code[i + 1] === '\n') line += 1
          i += 2
          continue
        }
        if (code[i] === '\n') break
        if (code[i] === quote) {
          i += 1
          closed = true
          break
        }
        i += 1
      }
      if (!closed) return `第 ${startLine} 行存在未闭合的字符串 ${quote}`
      continue
    }
    // Template literal (simplified: skips escaped chars & nested ${...} via brace stack)
    if (ch === '`') {
      const startLine = line
      i += 1
      let closed = false
      let exprDepth = 0
      while (i < n) {
        if (code[i] === '\\') {
          if (code[i + 1] === '\n') line += 1
          i += 2
          continue
        }
        if (code[i] === '\n') line += 1
        if (exprDepth === 0 && code[i] === '$' && code[i + 1] === '{') {
          exprDepth = 1
          i += 2
          continue
        }
        if (exprDepth > 0) {
          if (code[i] === '{') exprDepth += 1
          else if (code[i] === '}') exprDepth -= 1
          i += 1
          continue
        }
        if (code[i] === '`') {
          i += 1
          closed = true
          break
        }
        i += 1
      }
      if (!closed) return `第 ${startLine} 行存在未闭合的模板字符串 \``
      continue
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      stack.push({ ch, line })
    } else if (ch === ')' || ch === ']' || ch === '}') {
      const top = stack.pop()
      if (!top || top.ch !== pairs[ch]) {
        return `第 ${line} 行括号不匹配，多余的 '${ch}'`
      }
    }
    i += 1
  }
  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1]
    return `第 ${unclosed.line} 行存在未闭合的 '${unclosed.ch}'`
  }
  return null
}

const MAX_STAGE_READ_CHARS = 12_000
const DATA_URL_RE = /data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]{200,}/gi

function sanitizeStageLineForRead(line: string): string {
  return line.replace(DATA_URL_RE, (m) => `${m.slice(0, 48)}...[base64 omitted: ${m.length} chars]`)
}

export function validateStageFiles(stage: CardImmersiveStage | undefined): StageValidationReport {
  const errors: string[] = []
  const warnings: string[] = []
  if (!stage || !stage.html.trim()) {
    errors.push('stage/index.html 为空，尚未编写前端舞台界面。')
    return { ok: false, errors, warnings }
  }

  const html = stage.html
  if (!html.includes('NovexStage')) {
    errors.push('stage/index.html 未调用 window.NovexStage 通信桥，界面无法接收状态更新。')
  } else if (!html.includes('onUpdate')) {
    warnings.push('建议调用 NovexStage.onUpdate(...) 监听状态与消息流。')
  }

  // CSP-safe static JS structural validation (ZERO eval / new Function; safe under Android WebView CSP)
  const scriptRe = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi
  let scriptIdx = 0
  let match: RegExpExecArray | null
  while ((match = scriptRe.exec(html)) !== null) {
    scriptIdx += 1
    const code = match[1]?.trim() ?? ''
    if (!code) continue
    const balanceErr = checkJsStaticBalance(code)
    if (balanceErr) {
      errors.push(`第 ${scriptIdx} 个 <script> 存在 JS 结构错误: ${balanceErr}`)
    }
  }

  if (/<(?:script|link)[^>]+(?:src|href)=["']https?:\/\//i.test(html)) {
    warnings.push('检测到外链 CDN 脚本或样式表；手机离线沙盒可能无法加载，请改用纯原生内联代码。')
  }

  if (!html.includes('--nv-safe-top') && !html.includes('--nv-safe-bottom') && !html.includes('--nv-ime-bottom')) {
    warnings.push('未检测到安全区/键盘变量（--nv-safe-top / --nv-safe-bottom / --nv-ime-bottom），建议适配手机刘海屏与软键盘。')
  }

  // Verify assets/* references exist in stage.assets
  const knownAssets = new Set(Object.keys(stage.assets ?? {}))
  const assetRefRe = /["'(](?:\.\/|\/)?(assets\/[a-zA-Z0-9._-]+)["')]/g
  const missingAssets = new Set<string>()
  let assetMatch: RegExpExecArray | null
  while ((assetMatch = assetRefRe.exec(html)) !== null) {
    const ref = assetMatch[1]
    if (ref && !knownAssets.has(ref)) {
      missingAssets.add(ref)
    }
  }
  if (missingAssets.size > 0) {
    errors.push(`引用了不存在的图片素材: ${Array.from(missingAssets).join(', ')}`)
  }

  if (stage.tools) {
    if (!Array.isArray(stage.tools)) {
      errors.push('stage/tools.json 必须是工具定义数组。')
    } else {
      for (const [i, t] of stage.tools.entries()) {
        if (!t || typeof t.name !== 'string' || !t.name.trim()) {
          errors.push(`stage/tools.json 第 ${i + 1} 项缺少有效的 name 字段。`)
        }
        if (!t || typeof t.description !== 'string' || !t.description.trim()) {
          warnings.push(`stage/tools.json 工具 ${t?.name || `#${i + 1}`} 缺少 description 说明。`)
        }
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings }
}

function serializeStageFile(stage: CardImmersiveStage | undefined, path: string): string {
  if (path === 'stage/index.html') return stage?.html ?? ''
  if (path === 'stage/initial-state.json') {
    return JSON.stringify(stage?.initialState ?? {}, null, 2)
  }
  if (path === 'stage/tools.json') {
    return JSON.stringify(stage?.tools ?? [], null, 2)
  }
  return ''
}

function applyStageFileContent(
  prev: CardImmersiveStage | undefined,
  path: string,
  content: string,
): { next: CardImmersiveStage } | { error: string } {
  const base: CardImmersiveStage = prev
    ? { ...prev }
    : { html: '', initialState: {}, tools: [] }
  if (path === 'stage/index.html') {
    return { next: { ...base, html: content, updatedAtMs: Date.now() } }
  }
  if (path === 'stage/initial-state.json') {
    try {
      const parsed: unknown = JSON.parse(content)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { error: 'stage/initial-state.json 必须是 JSON 对象（{ ... }）。' }
      }
      return {
        next: {
          ...base,
          initialState: parsed as Record<string, unknown>,
          updatedAtMs: Date.now(),
        },
      }
    } catch (err) {
      return { error: `JSON 解析失败: ${err instanceof Error ? err.message : String(err)}` }
    }
  }
  if (path === 'stage/tools.json') {
    try {
      const parsed: unknown = JSON.parse(content)
      if (!Array.isArray(parsed)) {
        return { error: 'stage/tools.json 必须是 JSON 数组（[ ... ]）。' }
      }
      return {
        next: {
          ...base,
          tools: parsed as StageToolDefinition[],
          updatedAtMs: Date.now(),
        },
      }
    } catch (err) {
      return { error: `JSON 解析失败: ${err instanceof Error ? err.message : String(err)}` }
    }
  }
  return { error: `不支持写入路径: ${path}` }
}

export interface StageBuilderToolExecResult {
  resultJson: string
  stepLabel: string
  stepSummary: string
}

export function executeStageBuilderTool(
  toolName: string,
  args: Record<string, unknown>,
  stage: CardImmersiveStage | undefined,
  onMutateStage: (nextStage: CardImmersiveStage) => void,
  locale: 'zh' | 'en',
): StageBuilderToolExecResult {
  if (toolName === 'stage_list_files') {
    const htmlLines = (stage?.html ?? '').split('\n').length
    const stateLines = JSON.stringify(stage?.initialState ?? {}, null, 2).split('\n').length
    const toolsCount = stage?.tools?.length ?? 0
    const assets = Object.values(stage?.assets ?? {}).map((a) => ({
      path: a.path,
      mimeType: a.mimeType,
      width: a.width,
      height: a.height,
    }))
    return {
      resultJson: JSON.stringify({
        hasStage: Boolean(stage?.html?.trim()),
        files: [
          { path: 'stage/index.html', lines: stage?.html ? htmlLines : 0, chars: stage?.html?.length ?? 0 },
          { path: 'stage/initial-state.json', lines: stateLines },
          { path: 'stage/tools.json', toolCount: toolsCount },
        ],
        assets,
      }),
      stepLabel: locale === 'zh' ? '查看前端卡工作区' : 'List stage files',
      stepSummary:
        locale === 'zh'
          ? `HTML ${stage?.html ? htmlLines : 0} 行 · ${toolsCount} 工具 · ${assets.length} 素材`
          : `HTML ${stage?.html ? htmlLines : 0}L · ${toolsCount} tools · ${assets.length} assets`,
    }
  }

  if (toolName === 'stage_read_file') {
    const path = typeof args.path === 'string' ? args.path.trim() : ''
    const raw = serializeStageFile(stage, path)
    const lines = raw.split('\n')
    const start =
      typeof args.startLine === 'number' && args.startLine >= 1 ? Math.floor(args.startLine) : 1
    const end =
      typeof args.endLine === 'number' && args.endLine >= start
        ? Math.min(lines.length, Math.floor(args.endLine))
        : Math.min(lines.length, start + 199)
    const outLines: string[] = []
    let chars = 0
    let truncated = false
    let actualEnd = start - 1
    for (let idx = start - 1; idx < end; idx += 1) {
      let formatted = `${idx + 1}: ${sanitizeStageLineForRead(lines[idx] ?? '')}`
      if (formatted.length > MAX_STAGE_READ_CHARS) {
        formatted = `${formatted.slice(0, MAX_STAGE_READ_CHARS)}...[line truncated]`
        truncated = true
      }
      if (chars + formatted.length + 1 > MAX_STAGE_READ_CHARS && outLines.length > 0) {
        truncated = true
        break
      }
      outLines.push(formatted)
      chars += formatted.length + 1
      actualEnd = idx + 1
      if (truncated) break
    }
    return {
      resultJson: JSON.stringify({
        path,
        totalLines: lines.length,
        startLine: start,
        endLine: actualEnd,
        truncated,
        content: outLines.join('\n'),
      }),
      stepLabel: locale === 'zh' ? `读取 ${path}` : `Read ${path}`,
      stepSummary: `L${start}-${actualEnd} / ${lines.length}${truncated ? ' (capped)' : ''}`,
    }
  }

  if (toolName === 'stage_write_file') {
    const path = typeof args.path === 'string' ? args.path.trim() : ''
    const content = typeof args.content === 'string' ? args.content : ''
    const applied = applyStageFileContent(stage, path, content)
    if ('error' in applied) {
      return {
        resultJson: JSON.stringify({ ok: false, error: applied.error }),
        stepLabel: locale === 'zh' ? `写入 ${path} 失败` : `Write ${path} failed`,
        stepSummary: applied.error,
      }
    }
    onMutateStage(applied.next)
    const lineCount = content.split('\n').length
    return {
      resultJson: JSON.stringify({ ok: true, path, lines: lineCount, chars: content.length }),
      stepLabel: locale === 'zh' ? `写入 ${path}` : `Write ${path}`,
      stepSummary: locale === 'zh' ? `${lineCount} 行` : `${lineCount} lines`,
    }
  }

  if (toolName === 'stage_patch_file') {
    const path = typeof args.path === 'string' ? args.path.trim() : ''
    const target = typeof args.target === 'string' ? args.target : ''
    const replacement = typeof args.replacement === 'string' ? args.replacement : ''
    const current = serializeStageFile(stage, path)
    if (!target || !current.includes(target)) {
      return {
        resultJson: JSON.stringify({
          ok: false,
          error: `在 ${path} 中未找到完全匹配的 target 片段，请先 stage_read_file 核对原文后再修改。`,
        }),
        stepLabel: locale === 'zh' ? `局部修改 ${path} 失败` : `Patch ${path} failed`,
        stepSummary: locale === 'zh' ? '未匹配到目标片段' : 'Target not found',
      }
    }
    const updated = current.replace(target, () => replacement)
    const applied = applyStageFileContent(stage, path, updated)
    if ('error' in applied) {
      return {
        resultJson: JSON.stringify({ ok: false, error: applied.error }),
        stepLabel: locale === 'zh' ? `局部修改 ${path} 失败` : `Patch ${path} failed`,
        stepSummary: applied.error,
      }
    }
    onMutateStage(applied.next)
    return {
      resultJson: JSON.stringify({ ok: true, path, lines: updated.split('\n').length }),
      stepLabel: locale === 'zh' ? `局部修改 ${path}` : `Patch ${path}`,
      stepSummary: locale === 'zh' ? '已精准替换' : 'Patched',
    }
  }

  if (toolName === 'stage_validate') {
    const report = validateStageFiles(stage)
    return {
      resultJson: JSON.stringify(report),
      stepLabel: locale === 'zh' ? '前端卡静态体检' : 'Validate stage',
      stepSummary: report.ok
        ? locale === 'zh'
          ? `通过（${report.warnings.length} 条建议）`
          : `Passed (${report.warnings.length} warnings)`
        : locale === 'zh'
          ? `发现 ${report.errors.length} 个错误`
          : `${report.errors.length} error(s)`,
    }
  }

  return {
    resultJson: JSON.stringify({ ok: false, error: `Unknown stage tool: ${toolName}` }),
    stepLabel: toolName,
    stepSummary: 'Unknown tool',
  }
}
