import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  STAGE_BUNDLE_HTML_MARKER,
  ensureStageBundleHostReady,
  getStageBundleHost,
  hasMultiFileStageEntries,
  isValidSafeBundleId,
  resetStageBundleHostCacheForTests,
} from './stageBundleHost'
import { parseNovexCardZip } from '../utils/chatImporter'
import { cloneCardSnapshot } from '../runtime/memoryRouter'

function buildStoredZip(files: Array<{ name: string; content: string }>): Uint8Array {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const f of files) {
    const nameBytes = enc.encode(f.name)
    const dataBytes = enc.encode(f.content)
    const lh = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(lh.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint32(18, dataBytes.length, true)
    lv.setUint32(22, dataBytes.length, true)
    lv.setUint16(26, nameBytes.length, true)
    lh.set(nameBytes, 30)
    parts.push(lh, dataBytes)

    const ch = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(ch.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint32(20, dataBytes.length, true)
    cv.setUint32(24, dataBytes.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint32(42, offset, true)
    ch.set(nameBytes, 46)
    central.push(ch)
    offset += lh.length + dataBytes.length
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, files.length, true)
  ev.setUint16(10, files.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, offset, true)
  const total = offset + cdSize + 22
  const out = new Uint8Array(total)
  let p = 0
  for (const part of [...parts, ...central, eocd]) {
    out.set(part, p)
    p += part.length
  }
  return out
}

describe('StageBundleHost & multi-file .novex.zip protocol', () => {
  afterEach(() => {
    resetStageBundleHostCacheForTests()
    vi.unstubAllGlobals()
  })

  it('validates DNS-safe safeBundleId and detects multi-file stage packages accurately', () => {
    expect(isValidSafeBundleId('vphone-a1b2c3d4')).toBe(true)
    expect(isValidSafeBundleId('ab')).toBe(true)
    expect(isValidSafeBundleId('Bad_Upper')).toBe(false)
    expect(isValidSafeBundleId('-leading')).toBe(false)
    expect(isValidSafeBundleId('a'.repeat(49))).toBe(false)

    expect(hasMultiFileStageEntries(['structure.json', 'stage/index.html', 'stage/tools.json'])).toBe(false)
    expect(hasMultiFileStageEntries(['structure.json', 'stage/index.html', 'stage/app.js.map'])).toBe(false)
    expect(hasMultiFileStageEntries(['structure.json', 'stage/index.html', 'stage/_next/static/app.js'])).toBe(true)
  })

  it('installs multi-file .novex.zip via Android NovexVaultBridge chunked upload and resolves isolated origin', async () => {
    const chunks: string[] = []
    const deleted: string[] = []
    const bridge = {
      onmessage: null as ((ev: { data: string }) => void) | null,
      postMessage(raw: string) {
        const req = JSON.parse(raw) as Record<string, unknown>
        const reply = (ok: boolean, data?: Record<string, unknown>, error?: string) => {
          queueMicrotask(() => bridge.onmessage?.({ data: JSON.stringify({ reqId: req.reqId, ok, data, error }) }))
        }
        if (req.op === 'bundleUploadBegin') return reply(true, { uploadId: 'up-1', bundleId: 'vphone-12345678' })
        if (req.op === 'bundleUploadChunk') {
          chunks.push(String(req.base64))
          return reply(true, { receivedBytes: chunks.length })
        }
        if (req.op === 'bundleUploadCommit') {
          return reply(true, {
            bundleId: 'vphone-12345678',
            entryUrl: 'https://vphone-12345678.stage.novex.local/index.html',
            origin: 'https://vphone-12345678.stage.novex.local',
            fileCount: 3,
            extractedBytes: 1024,
          })
        }
        if (req.op === 'bundleDelete') {
          deleted.push(String(req.bundleId))
          return reply(true, { deleted: true })
        }
        return reply(false, undefined, 'unknown')
      },
    }
    vi.stubGlobal('window', { NovexVaultBridge: bridge })

    const zipBytes = buildStoredZip([
      { name: 'structure.json', content: JSON.stringify({ card: { id: 'vphone', name: 'Virtual Phone', kind: 'world' } }) },
      { name: 'stage/index.html', content: '<html><head></head><body><script src="/_next/app.js"></script></body></html>' },
      { name: 'stage/_next/app.js', content: 'console.log("ok")' },
    ])

    const cards = await parseNovexCardZip(zipBytes, 'vphone.novex.zip')
    expect(cards).toHaveLength(1)
    expect(cards[0]?.immersiveStage?.bundleId).toBe('vphone-12345678')
    expect(cards[0]?.immersiveStage?.html).toBe(STAGE_BUNDLE_HTML_MARKER)
    const cloned = cloneCardSnapshot(cards[0]!)
    expect(cloned.immersiveStage?.bundleId).toBe('vphone-12345678')
    expect(chunks.length).toBeGreaterThan(0)

    const host = getStageBundleHost()
    expect(host.kind).toBe('android')
    expect(host.resolveBundleUrl('vphone-12345678')).toEqual({
      entryUrl: 'https://vphone-12345678.stage.novex.local/index.html',
      origin: 'https://vphone-12345678.stage.novex.local',
    })
    expect((await host.deleteBundle('vphone-12345678')).ok).toBe(true)
    expect(deleted).toEqual(['vphone-12345678'])
  })

  it('auto-detects PC simulator bundle host from window globals and URL bundleApi/bundlePort query params', async () => {
    vi.stubGlobal('window', {
      location: { hostname: '127.0.0.1', search: '?bundleApi=http%3A%2F%2F127.0.0.1%3A3083&bundlePort=41234' },
    })
    const host = await ensureStageBundleHostReady()
    expect(host.kind).toBe('pc-simulator')
    expect(host.resolveBundleUrl('vphone-abcdef12')).toEqual({
      entryUrl: 'http://vphone-abcdef12.stage.localhost:41234/index.html',
      origin: 'http://vphone-abcdef12.stage.localhost:41234',
    })
  })
})
