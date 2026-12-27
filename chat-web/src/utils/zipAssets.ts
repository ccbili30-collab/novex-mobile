import type { StageAssetEntry } from '../bridge/protocol'

const STAGE_ASSET_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
}

export const MAX_STAGE_ASSET_BYTES = 8 * 1024 * 1024
export const MAX_STAGE_ASSETS_TOTAL_BYTES = 32 * 1024 * 1024
const DEFAULT_MAX_ZIP_ENTRY_BYTES = 128 * 1024 * 1024
const nameDecoder = new TextDecoder('utf-8')

export interface ReadZipRawOptions {
  /** Optional per-entry byte cap; entries exceeding this cap are skipped before inflation. */
  maxEntryBytes?: (name: string) => number
  /** Optional cumulative byte cap across all selected entries (throws if exceeded). */
  maxTotalBytes?: number
}

export function getStageAssetMimeType(path: string): string | null {
  const clean = path.replace(/^\/+/, '')
  if (!clean.startsWith('assets/') || clean.endsWith('/') || clean.includes('..') || clean.startsWith('__MACOSX/')) {
    return null
  }
  const dotIdx = clean.lastIndexOf('.')
  if (dotIdx < 0) return null
  const ext = clean.slice(dotIdx).toLowerCase()
  return STAGE_ASSET_MIME_BY_EXT[ext] ?? null
}

export function isStageAssetPath(path: string): boolean {
  return getStageAssetMimeType(path) !== null
}

async function inflateZipBytes(
  data: Uint8Array,
  method: number,
  size: number,
  maxBytes: number,
): Promise<Uint8Array> {
  if (size > maxBytes) throw new Error('ZIP entry too large')
  if (method === 0 && data.byteLength === size) return data
  if (method !== 8 || typeof DecompressionStream === 'undefined') throw new Error('Unsupported ZIP compression')
  const input = new Blob([new Uint8Array(data)])
  const reader = input.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      total += next.value.byteLength
      if (total > size || total > maxBytes) throw new Error('Invalid ZIP entry size')
      chunks.push(next.value)
    }
    if (total !== size) throw new Error('Truncated ZIP entry')
    const merged = new Uint8Array(total)
    let offset = 0
    for (const c of chunks) {
      merged.set(c, offset)
      offset += c.byteLength
    }
    return merged
  } finally {
    await reader.cancel()
  }
}

export function listZipEntryNames(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (pos: number) => view.getUint16(pos, true)
  const u32 = (pos: number) => view.getUint32(pos, true)
  let end = bytes.length - 22
  const limit = Math.max(0, end - 65535)
  while (end >= limit && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--
  if (end < limit) throw new Error('Invalid ZIP directory')
  const count = u16(end + 10)
  let pos = u32(end + 16)
  const names: string[] = []
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || u32(pos) !== 0x02014b50) throw new Error('Invalid ZIP entry')
    const nameLength = u16(pos + 28), extra = u16(pos + 30), comment = u16(pos + 32)
    const name = nameDecoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLength))
    pos += 46 + nameLength + extra + comment
    if (pos > end) throw new Error('Truncated ZIP directory')
    names.push(name)
  }
  return names
}

export async function readZipRawEntries(
  bytes: Uint8Array,
  want: (name: string) => boolean,
  opts?: ReadZipRawOptions,
): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (pos: number) => view.getUint16(pos, true)
  const u32 = (pos: number) => view.getUint32(pos, true)
  let end = bytes.length - 22
  const limit = Math.max(0, end - 65535)
  while (end >= limit && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--
  if (end < limit) throw new Error('Invalid ZIP directory')
  const count = u16(end + 10)
  let pos = u32(end + 16)
  const entries = new Map<string, Uint8Array>()
  const pending: Array<{ name: string; data: Uint8Array; method: number; size: number; cap: number }> = []
  const seen = new Set<string>()
  let declaredTotal = 0
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || u32(pos) !== 0x02014b50) throw new Error('Invalid ZIP entry')
    const flags = u16(pos + 8), method = u16(pos + 10), compressed = u32(pos + 20), size = u32(pos + 24)
    const nameLength = u16(pos + 28), extra = u16(pos + 30), comment = u16(pos + 32), offset = u32(pos + 42)
    const name = nameDecoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLength))
    pos += 46 + nameLength + extra + comment
    if (pos > end) throw new Error('Truncated ZIP directory')
    if (!want(name)) continue
    if (seen.has(name) || (flags & 1) || offset + 30 > end || u32(offset) !== 0x04034b50) {
      throw new Error('Invalid ZIP entry')
    }
    seen.add(name)
    const cap = opts?.maxEntryBytes ? opts.maxEntryBytes(name) : DEFAULT_MAX_ZIP_ENTRY_BYTES
    if (size > cap) continue
    if (opts?.maxTotalBytes && declaredTotal + size > opts.maxTotalBytes) {
      continue
    }
    declaredTotal += size
    const start = offset + 30 + u16(offset + 26) + u16(offset + 28)
    if (start + compressed > end) throw new Error('Truncated ZIP entry')
    pending.push({ name, data: bytes.subarray(start, start + compressed), method, size, cap })
  }
  const batchSize = 8
  for (let i = 0; i < pending.length; i += batchSize) {
    const chunk = pending.slice(i, i + batchSize)
    const decoded = await Promise.all(
      chunk.map(async (item) => [item.name, await inflateZipBytes(item.data, item.method, item.size, item.cap)] as const),
    )
    for (const [name, raw] of decoded) entries.set(name, raw)
  }
  return entries
}

export function bytesToBase64DataUrl(bytes: Uint8Array, mimeType: string): string {
  const chunkSize = 0x8000
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)))
  }
  return `data:${mimeType};base64,${btoa(parts.join(''))}`
}

export function extractStageAssetsFromZipEntries(
  rawEntries: Map<string, Uint8Array>,
): Record<string, StageAssetEntry> | undefined {
  const assets: Record<string, StageAssetEntry> = {}
  for (const [rawPath, rawBytes] of rawEntries.entries()) {
    const mimeType = getStageAssetMimeType(rawPath)
    if (!mimeType || rawBytes.byteLength === 0 || rawBytes.byteLength > MAX_STAGE_ASSET_BYTES) continue
    const normPath = rawPath.replace(/^\/+/, '')
    assets[normPath] = {
      path: normPath,
      mimeType,
      dataUrl: bytesToBase64DataUrl(rawBytes, mimeType),
    }
  }
  return Object.keys(assets).length > 0 ? assets : undefined
}
