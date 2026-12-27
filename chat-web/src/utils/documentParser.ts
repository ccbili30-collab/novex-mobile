import type { DocumentFormat } from '../bridge/protocol'

const MAX_EXTRACTED_TEXT_CHARS = 120_000
const MAX_PREVIEW_SNIPPET_CHARS = 800

const TEXT_EXTENSION_RE =
  /\.(?:md|markdown|txt|json|csv|ts|tsx|js|jsx|mjs|cjs|kt|kts|java|py|rb|go|rs|css|scss|html|xml|yaml|yml|toml|sh|sql|log|ini|conf)$/i

export interface ParsedDocumentResult {
  docFormat: DocumentFormat
  extractedText?: string
  textPreview?: string
  extractedCharCount?: number
  pageCount?: number
}

function readUInt16LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8)
}

function readUInt32LE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  )
}

async function decompressBytes(
  data: Uint8Array,
  format: 'deflate' | 'deflate-raw',
): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null
  try {
    const ds = new DecompressionStream(format)
    const writer = ds.writable.getWriter()
    const copy = new Uint8Array(data.byteLength)
    copy.set(data)
    void writer.write(copy).catch(() => {})
    void writer.close().catch(() => {})

    const reader = ds.readable.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        chunks.push(value)
        total += value.byteLength
      }
    }
    const out = new Uint8Array(total)
    let pos = 0
    for (const c of chunks) {
      out.set(c, pos)
      pos += c.byteLength
    }
    return out
  } catch {
    return null
  }
}

export function decodeXmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const cp = parseInt(hex, 16)
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : ''
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const cp = parseInt(dec, 10)
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : ''
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

export function extractTextFromWordXml(xml: string): {
  text: string
  paragraphCount: number
} {
  // Convert Word tabs, breaks, table cells, and table rows into clean readable lines
  const withTableRows = xml.replace(/<w:tr\b[\s\S]*?<\/w:tr>/g, (tr) => {
    const joinedCells = tr
      .replace(/<\/w:p>/g, '<w:t> </w:t>')
      .replace(/<\/w:tc>\s*<w:tc\b[^>]*>/g, '<w:t> | </w:t>')
    return `${joinedCells}</w:p>`
  })

  const normalized = withTableRows
    .replace(/<w:tab\b[^>]*\/>/g, '<w:t>\t</w:t>')
    .replace(/<w:(?:br|cr)\b[^>]*\/>/g, '<w:t>\n</w:t>')
    .replace(/<\/w:tc>\s*<w:tc\b[^>]*>/g, '<w:t> | </w:t>')

  const paragraphs: string[] = []
  const pParts = normalized.split(/<\/w:p>/)
  for (const part of pParts) {
    let line = ''
    for (const m of part.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)) {
      line += decodeXmlEntities(m[1])
    }
    const trimmed = line.replace(/[ \t]+/g, ' ').trim()
    if (trimmed) {
      paragraphs.push(trimmed)
    }
  }

  return {
    text: paragraphs.join('\n'),
    paragraphCount: paragraphs.length,
  }
}

async function readZipEntryText(
  bytes: Uint8Array,
  targetPath: string,
): Promise<string | null> {
  // Locate End of Central Directory (0x06054b50)
  let eocd = -1
  const minPos = Math.max(0, bytes.length - 65557)
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (readUInt32LE(bytes, i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) return null

  const totalEntries = readUInt16LE(bytes, eocd + 10)
  const cdOffset = readUInt32LE(bytes, eocd + 16)
  const decoder = new TextDecoder('utf-8')
  let pos = cdOffset

  for (let i = 0; i < totalEntries && pos + 46 <= bytes.length; i++) {
    if (readUInt32LE(bytes, pos) !== 0x02014b50) break
    const method = readUInt16LE(bytes, pos + 10)
    const compSize = readUInt32LE(bytes, pos + 20)
    const nameLen = readUInt16LE(bytes, pos + 28)
    const extraLen = readUInt16LE(bytes, pos + 30)
    const commentLen = readUInt16LE(bytes, pos + 32)
    const localOffset = readUInt32LE(bytes, pos + 42)
    const entryName = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen))
    pos += 46 + nameLen + extraLen + commentLen

    if (entryName !== targetPath) continue
    if (localOffset + 30 > bytes.length) return null
    if (readUInt32LE(bytes, localOffset) !== 0x04034b50) return null

    const localNameLen = readUInt16LE(bytes, localOffset + 26)
    const localExtraLen = readUInt16LE(bytes, localOffset + 28)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    const compData = bytes.subarray(dataStart, dataStart + compSize)

    if (method === 0) {
      return decoder.decode(compData)
    }
    if (method === 8) {
      const inflated = await decompressBytes(compData, 'deflate-raw')
      return inflated ? decoder.decode(inflated) : null
    }
    return null
  }
  return null
}

/**
 * Zero-GPL pure Web API DOCX extractor: unpacks word/document.xml from ZIP and extracts paragraphs & tables.
 */
export async function parseDocxBuffer(buffer: ArrayBuffer): Promise<{
  text: string
  paragraphCount: number
}> {
  const bytes = new Uint8Array(buffer)
  const xml = await readZipEntryText(bytes, 'word/document.xml')
  if (!xml) {
    return { text: '', paragraphCount: 0 }
  }
  return extractTextFromWordXml(xml)
}

interface PdfFontCMap {
  cmap: Map<number, string>
  hexDigits: number
}

function decodeHexToUnicode(dstHex: string): string {
  let str = ''
  for (let i = 0; i < dstHex.length; i += 4) {
    const cp = parseInt(dstHex.slice(i, i + 4), 16)
    if (Number.isFinite(cp) && cp > 0) {
      str += String.fromCharCode(cp)
    }
  }
  return str
}

function parsePdfToUnicodeCMap(text: string): PdfFontCMap {
  const cmap = new Map<number, string>()
  let hexDigits = 4
  const csr = /begincodespacerange\s*<([0-9a-fA-F]+)>/i.exec(text)
  if (csr && csr[1].length > 0) {
    hexDigits = csr[1].length
  }

  for (const bm of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of bm[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      if (!csr && pair[1].length > 0) {
        hexDigits = pair[1].length
      }
      const src = parseInt(pair[1], 16)
      const decoded = decodeHexToUnicode(pair[2])
      if (decoded) {
        cmap.set(src, decoded)
      }
    }
  }

  for (const rm of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const line of rm[1].trim().split(/\r?\n/)) {
      const arrMatch =
        /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\[([\s\S]*?)\]/.exec(line)
      if (arrMatch) {
        const start = parseInt(arrMatch[1], 16)
        const end = parseInt(arrMatch[2], 16)
        const targets = [...arrMatch[3].matchAll(/<([0-9a-fA-F]+)>/g)].map(
          (x) => x[1],
        )
        for (let c = start; c <= end && c - start < targets.length; c++) {
          const decoded = decodeHexToUnicode(targets[c - start])
          if (decoded) cmap.set(c, decoded)
        }
        continue
      }
      const rng =
        /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/.exec(line)
      if (rng) {
        const start = parseInt(rng[1], 16)
        const end = parseInt(rng[2], 16)
        let dst = parseInt(rng[3], 16)
        for (let c = start; c <= end && c - start < 4096; c++) {
          if (dst > 0) {
            cmap.set(c, String.fromCharCode(dst))
          }
          dst++
        }
      }
    }
  }

  return { cmap, hexDigits }
}

function bytesToLatin1(bytes: Uint8Array): string {
  const CHUNK = 32768
  let out = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + CHUNK))
    out += String.fromCharCode(...slice)
  }
  return out
}

/**
 * Zero-GPL pure Web API PDF text extractor: decompresses FlateDecode page & ToUnicode CMap streams
 * and decodes both 1-byte TrueType and 2-byte CID Type0 Chinese/Latin text blocks.
 */
export async function parsePdfBuffer(buffer: ArrayBuffer): Promise<{
  text: string
  pageCount: number
}> {
  const bytes = new Uint8Array(buffer)
  const latin = bytesToLatin1(bytes)

  const objMap = new Map<number, { dict: string; stream: string | null }>()
  const pageContentOrder: number[] = []
  let pageCount = 0

  const objRe = /(\d+)\s+0\s+obj\b([\s\S]*?)endobj/g
  let m: RegExpExecArray | null
  while ((m = objRe.exec(latin)) !== null) {
    const id = Number(m[1])
    const body = m[2]
    const streamKeywordIdx = body.indexOf('stream')
    const dict = streamKeywordIdx >= 0 ? body.slice(0, streamKeywordIdx) : body

    if (/\/Type\s*\/Page\b(?!s)/.test(dict)) {
      pageCount += 1
      const contentsArr = /\/Contents\s*\[([\s\S]*?)\]/.exec(dict)
      if (contentsArr) {
        for (const ref of contentsArr[1].matchAll(/(\d+)\s+0\s+R\b/g)) {
          pageContentOrder.push(Number(ref[1]))
        }
      } else {
        const singleRef = /\/Contents\s+(\d+)\s+0\s+R\b/.exec(dict)
        if (singleRef) {
          pageContentOrder.push(Number(singleRef[1]))
        }
      }
    }

    let decodedStream: string | null = null
    const isHeavyBinary = /\/Subtype\s*\/Image|\/Length1\b|\/FontFile/.test(dict)
    if (streamKeywordIdx >= 0 && !isHeavyBinary) {
      const sm = /stream\r?\n([\s\S]*?)\r?\nendstream/.exec(body)
      if (sm && sm[1].length < 524_288) {
        const streamOffsetInBody = sm.index + sm[0].indexOf('\n') + 1
        const bodyOffsetInMatch = m[0].indexOf(body)
        const absStart = m.index + bodyOffsetInMatch + streamOffsetInBody
        const rawSub = bytes.subarray(absStart, absStart + sm[1].length)

        if (/\/FlateDecode\b/.test(dict)) {
          const inflated =
            (await decompressBytes(rawSub, 'deflate')) ??
            (await decompressBytes(rawSub, 'deflate-raw'))
          decodedStream = inflated ? bytesToLatin1(inflated) : sm[1]
        } else {
          decodedStream = sm[1]
        }
      }
    }

    objMap.set(id, { dict, stream: decodedStream })
  }

  // Build Font Resource Name -> ToUnicode CMap lookup
  const cmapByName = new Map<string, PdfFontCMap>()
  for (const [id, obj] of objMap) {
    if (!obj.stream || !obj.stream.includes('begincmap')) continue
    const parsedCMap = parsePdfToUnicodeCMap(obj.stream)
    for (const [fontObjId, fontObj] of objMap) {
      if (!new RegExp(`\\/ToUnicode\\s+${id}\\s+0\\s+R\\b`).test(fontObj.dict)) {
        continue
      }
      const nm = /\/Name\s*\/([^\s/<>[\]()]+)/.exec(fontObj.dict)
      if (nm) {
        cmapByName.set(nm[1], parsedCMap)
      }
      for (const [, resObj] of objMap) {
        for (const rm of resObj.dict.matchAll(
          /\/([^\s/<>[\]()]+)\s+(\d+)\s+0\s+R\b/g,
        )) {
          if (Number(rm[2]) === fontObjId) {
            cmapByName.set(rm[1], parsedCMap)
          }
        }
      }
    }
  }

  const orderedStreamIds =
    pageContentOrder.length > 0
      ? [...new Set(pageContentOrder)]
      : [...objMap.keys()]

  const extractedBlocks: string[] = []
  let activeFont: string | null = null

  for (const id of orderedStreamIds) {
    const obj = objMap.get(id)
    if (!obj?.stream || !obj.stream.includes('BT')) continue

    for (const bt of obj.stream.matchAll(/\bBT\b([\s\S]*?)\bET\b/g)) {
      const lines: string[] = []
      let currentLine = ''

      const tokenRe =
        /\/([^\s/<>[\]()]+)\s+[\d.]+\s+Tf\b|\b(?:Tm|Td|TD|T\*)\b|<([0-9a-fA-F]+)>|\(((?:\\.|[^\\)])*)\)/g
      for (const tok of bt[1].matchAll(tokenRe)) {
        if (tok[1]) {
          activeFont = tok[1]
          continue
        }
        if (tok[0] === 'Tm' || tok[0] === 'Td' || tok[0] === 'TD' || tok[0] === 'T*') {
          if (currentLine.trim()) {
            lines.push(currentLine.trim())
            currentLine = ''
          }
          continue
        }

        const fontCMap = activeFont ? cmapByName.get(activeFont) : undefined
        if (tok[2] !== undefined) {
          const hex = tok[2]
          if (hex.toUpperCase().startsWith('FEFF') && hex.length >= 8) {
            currentLine += decodeHexToUnicode(hex.slice(4))
            continue
          }
          const step = fontCMap ? fontCMap.hexDigits : 4
          for (let i = 0; i < hex.length; i += step) {
            const code = parseInt(hex.slice(i, i + step), 16)
            const mapped = fontCMap?.cmap.get(code)
            if (mapped !== undefined) {
              currentLine += mapped
            } else if (code >= 32 && code <= 126) {
              currentLine += String.fromCharCode(code)
            }
          }
        } else if (tok[3] !== undefined) {
          const unescaped = tok[3].replace(
            /\\([nrtbf()\\]|[0-7]{1,3})/g,
            (_, esc: string) => {
              if (esc === 'n') return '\n'
              if (esc === 'r') return '\r'
              if (esc === 't') return '\t'
              if (esc === 'b') return '\b'
              if (esc === 'f') return '\f'
              if (esc === '(' || esc === ')' || esc === '\\') return esc
              return String.fromCharCode(parseInt(esc, 8))
            },
          )
          for (let i = 0; i < unescaped.length; i++) {
            const code = unescaped.charCodeAt(i)
            const mapped = fontCMap?.cmap.get(code)
            if (mapped !== undefined) {
              currentLine += mapped
            } else if (code >= 32) {
              currentLine += unescaped[i]
            }
          }
        }
      }

      if (currentLine.trim()) {
        lines.push(currentLine.trim())
      }
      if (lines.length > 0) {
        extractedBlocks.push(lines.join('\n'))
      }
    }
  }

  const fullText = extractedBlocks
    .join('\n')
    .replace(/\u00a0/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return {
    text: fullText,
    pageCount: Math.max(1, pageCount),
  }
}

export async function extractDocumentFromBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  mimeType: string,
): Promise<ParsedDocumentResult> {
  const lowerName = fileName.toLowerCase()
  const lowerMime = mimeType.toLowerCase()

  const isDocx =
    lowerName.endsWith('.docx') ||
    lowerMime.includes('officedocument.wordprocessingml.document')
  if (isDocx) {
    const { text } = await parseDocxBuffer(buffer)
    const clean = text.slice(0, MAX_EXTRACTED_TEXT_CHARS).trim()
    return {
      docFormat: 'docx',
      extractedText: clean || undefined,
      textPreview: clean ? clean.slice(0, MAX_PREVIEW_SNIPPET_CHARS) : undefined,
      extractedCharCount: clean.length,
    }
  }

  const isPdf = lowerName.endsWith('.pdf') || lowerMime === 'application/pdf'
  if (isPdf) {
    const { text, pageCount } = await parsePdfBuffer(buffer)
    const clean = text.slice(0, MAX_EXTRACTED_TEXT_CHARS).trim()
    return {
      docFormat: 'pdf',
      extractedText: clean || undefined,
      textPreview: clean ? clean.slice(0, MAX_PREVIEW_SNIPPET_CHARS) : undefined,
      extractedCharCount: clean.length,
      pageCount,
    }
  }

  const isReadableText =
    lowerMime.startsWith('text/') ||
    lowerMime.includes('json') ||
    lowerMime.includes('xml') ||
    TEXT_EXTENSION_RE.test(lowerName)

  if (isReadableText) {
    const decoded = new TextDecoder('utf-8').decode(new Uint8Array(buffer))
    const clean = decoded.slice(0, MAX_EXTRACTED_TEXT_CHARS).trim()
    return {
      docFormat: 'text',
      extractedText: clean || undefined,
      textPreview: clean ? clean.slice(0, MAX_PREVIEW_SNIPPET_CHARS) : undefined,
      extractedCharCount: clean.length,
    }
  }

  return {
    docFormat: 'binary',
  }
}
