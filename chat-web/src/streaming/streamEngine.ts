export interface MarkdownBlockSplit {
  stableBlocks: string[]
  activeTail: string
}

interface OpenFence {
  char: '`' | '~'
  length: number
}

function matchFenceLine(trimmedLine: string): { char: '`' | '~'; length: number; rest: string } | null {
  const m = trimmedLine.match(/^(`{3,}|~{3,})(.*)$/)
  if (!m) return null
  return {
    char: m[1][0] as '`' | '~',
    length: m[1].length,
    rest: m[2] ?? '',
  }
}

function updateFenceState(current: OpenFence | null, rawLine: string): OpenFence | null {
  const trimmed = rawLine.trim()
  const fence = matchFenceLine(trimmed)
  if (!fence) return current
  if (!current) {
    return { char: fence.char, length: fence.length }
  }
  if (
    fence.char === current.char &&
    fence.length >= current.length &&
    fence.rest.trim().length === 0
  ) {
    return null
  }
  return current
}

/**
 * 稳定流式输出末尾尚未闭合的 Markdown 标记，避免半截 `**`、`` ` `` 或代码块围栏造成闪烁跳变。
 */
export function stabilizeStreamingMarkdown(raw: string): string {
  if (!raw) return raw
  const lines = raw.split('\n')
  let openFence: OpenFence | null = null
  for (const line of lines) {
    openFence = updateFenceState(openFence, line)
  }

  if (openFence) {
    const needsNewline = raw.endsWith('\n') ? '' : '\n'
    return `${raw}${needsNewline}${openFence.char.repeat(openFence.length)}`
  }

  const lastNewline = raw.lastIndexOf('\n')
  const head = lastNewline >= 0 ? raw.slice(0, lastNewline + 1) : ''
  const lastLine = lastNewline >= 0 ? raw.slice(lastNewline + 1) : raw

  if (matchFenceLine(lastLine.trim()) !== null) {
    return raw
  }

  const prefixMatch = lastLine.match(/^(\s*(?:[-*+]|\d+\.|>+)?\s*(?:#{1,6}\s+)?)/)
  const prefix = prefixMatch ? prefixMatch[1] : ''
  let body = lastLine.slice(prefix.length)

  if (!body) return raw

  let inCode = false
  let boldOpen = false
  let italicOpen = false

  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (ch === '\\' && i + 1 < body.length) {
      i += 1
      continue
    }
    if (ch === '`') {
      inCode = !inCode
      continue
    }
    if (inCode) continue

    if (ch === '*') {
      if (body[i + 1] === '*') {
        boldOpen = !boldOpen
        i += 1
      } else {
        const nextChar = body[i + 1]
        const prevChar = body[i - 1]
        if (!italicOpen && nextChar && !/\s/.test(nextChar)) {
          italicOpen = true
        } else if (italicOpen && prevChar && !/\s/.test(prevChar)) {
          italicOpen = false
        }
      }
    }
  }

  if (inCode) {
    body = body.endsWith('`') ? body.slice(0, -1) : `${body}\``
    return `${head}${prefix}${body}`
  }

  if (boldOpen) {
    if (body.endsWith('**')) {
      body = body.slice(0, -2)
    } else if (body.endsWith('*')) {
      body = `${body}*`
    } else {
      body = `${body}**`
    }
  } else if (body.endsWith('**')) {
    // Handles odd edge such as `word **` where trailing opener left blank content.
  }

  if (italicOpen && !boldOpen) {
    if (body.endsWith('*')) {
      body = body.slice(0, -1)
    } else {
      body = `${body}*`
    }
  } else if (!boldOpen && !italicOpen && /(?:^|\s)\*$/.test(body)) {
    body = body.slice(0, -1)
  }

  return `${head}${prefix}${body}`
}

/**
 * 将正文按空行安全拆分为已固化的上方块与正在生长的末尾块，严格跳过代码块内部空行。
 */
export function splitMarkdownBlocks(text: string): MarkdownBlockSplit {
  if (!text) {
    return { stableBlocks: [], activeTail: '' }
  }

  const lines = text.split('\n')
  const blocks: string[] = []
  let current: string[] = []
  let openFence: OpenFence | null = null

  for (const line of lines) {
    const prevFence = openFence
    openFence = updateFenceState(openFence, line)
    const isBlankOutsideFence = prevFence === null && openFence === null && line.trim().length === 0

    if (isBlankOutsideFence) {
      if (current.length > 0) {
        blocks.push(current.join('\n'))
        current = []
      }
    } else {
      current.push(line)
    }
  }

  if (current.length > 0) {
    blocks.push(current.join('\n'))
  }

  if (blocks.length === 0) {
    return { stableBlocks: [], activeTail: '' }
  }

  if (blocks.length === 1) {
    return { stableBlocks: [], activeTail: blocks[0] }
  }

  return {
    stableBlocks: blocks.slice(0, -1),
    activeTail: blocks[blocks.length - 1],
  }
}

function avoidSurrogateSplit(pending: string, count: number): number {
  if (count <= 0 || count >= pending.length) return Math.min(count, pending.length)
  const code = pending.charCodeAt(count - 1)
  if (code >= 0xd800 && code <= 0xdbff) {
    return Math.min(pending.length, count + 1)
  }
  return count
}

/**
 * 根据积压长度与帧间隔计算本帧应释放的字符数（固定配合柔边擦除动画）。
 */
export function computeDrainCount(
  pending: string,
  elapsedMs: number,
  finishing: boolean,
): number {
  if (!pending) return 0

  const safeElapsed = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 16.67
  const scale = Math.max(0.5, Math.min(3, safeElapsed / 16.67))

  let rawCount: number
  if (finishing) {
    rawCount = Math.min(18, Math.max(3, Math.ceil(pending.length * 0.42 * scale)))
  } else {
    const base =
      pending.length <= 6 ? 1 : pending.length <= 16 ? 2 : Math.min(12, Math.ceil(pending.length * 0.22))
    rawCount = Math.min(14, Math.max(1, Math.round(base * scale)))
  }

  return avoidSurrogateSplit(pending, Math.min(pending.length, rawCount))
}
