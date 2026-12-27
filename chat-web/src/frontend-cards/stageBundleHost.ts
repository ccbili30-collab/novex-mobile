import { useSyncExternalStore } from 'react'
import type { CardImmersiveStage, StageToolDefinition } from '../bridge/protocol'
import { hasNativeVault, nativeVaultRequest } from '../bridge/nativeHost'

import { MAX_STAGE_BUNDLE_ZIP_BYTES, SAFE_BUNDLE_ID_RE } from '../../../novex-card-mcp/src/card-format.mjs'
export { MAX_STAGE_BUNDLE_ZIP_BYTES, MAX_STAGE_BUNDLE_EXTRACTED_BYTES, MAX_STAGE_BUNDLE_FILE_COUNT,
  MAX_STAGE_BUNDLE_SINGLE_FILE_BYTES, SAFE_BUNDLE_ID_RE, hasMultiFileStageEntries } from '../../../novex-card-mcp/src/card-format.mjs'

export const STAGE_BUNDLE_HTML_MARKER = '<!-- novex:stage-bundle -->'

const ANDROID_STAGE_HOST_SUFFIX = '.stage.novex.local'
const ANDROID_UPLOAD_CHUNK_BYTES = 1024 * 1024 // 1 MB binary chunks

export interface InstalledStageBundle {
  bundleId: string
  entryUrl: string
  origin: string
  fileCount: number
  extractedBytes: number
}

export interface StageBundleHost {
  readonly kind: 'android' | 'pc-simulator' | 'none'
  isAvailable(): boolean
  installBundleFromZip(
    zipBytes: Uint8Array,
    preferredId?: string,
  ): Promise<{ ok: true; bundle: InstalledStageBundle } | { ok: false; error: string }>
  deleteBundle(bundleId: string): Promise<{ ok: boolean; error?: string }>
  resolveBundleUrl(bundleId: string): { entryUrl: string; origin: string } | null
}

interface PcSimulatorBundleConfig {
  apiBase: string
  bundlePort: number
}

let cachedPcConfig: PcSimulatorBundleConfig | null = null
let pcConfigProbePromise: Promise<PcSimulatorBundleConfig | null> | null = null
let bundleImportProgress: { phase: 'uploading' | 'extracting'; pct: number } | null = null
const progressListeners = new Set<() => void>()

function setBundleImportProgress(next: { phase: 'uploading' | 'extracting'; pct: number } | null): void {
  bundleImportProgress = next
  for (const fn of progressListeners) fn()
}

export function useStageBundleImportProgress(): { phase: 'uploading' | 'extracting'; pct: number } | null {
  return useSyncExternalStore(
    (cb) => {
      progressListeners.add(cb)
      return () => progressListeners.delete(cb)
    },
    () => bundleImportProgress,
    () => null,
  )
}

export function isValidSafeBundleId(id: string): boolean {
  return SAFE_BUNDLE_ID_RE.test(id)
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = ''
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step))
  }
  return btoa(binary)
}

function isSafeLocalApiBase(raw: string): boolean {
  if (!raw) return true
  try {
    const u = new URL(raw)
    return (u.protocol === 'http:' || u.protocol === 'https:') && (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1')
  } catch {
    return false
  }
}

function readWindowPcConfig(): PcSimulatorBundleConfig | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    __NOVEX_STAGE_BUNDLE_BASE__?: string
    __NOVEX_STAGE_BUNDLE_PORT__?: number
  }
  if (typeof w.__NOVEX_STAGE_BUNDLE_PORT__ === 'number' && w.__NOVEX_STAGE_BUNDLE_PORT__ > 0) {
    const apiBase = typeof w.__NOVEX_STAGE_BUNDLE_BASE__ === 'string' ? w.__NOVEX_STAGE_BUNDLE_BASE__.replace(/\/+$/, '') : ''
    if (isSafeLocalApiBase(apiBase)) return { apiBase, bundlePort: w.__NOVEX_STAGE_BUNDLE_PORT__ }
  }
  if (window.location?.search) {
    const params = new URLSearchParams(window.location.search)
    const portNum = Number(params.get('bundlePort') ?? '')
    const rawApi = (params.get('bundleApi') ?? '').trim().replace(/\/+$/, '')
    if (Number.isInteger(portNum) && portNum > 0 && portNum <= 65535 && isSafeLocalApiBase(rawApi)) {
      return { apiBase: rawApi, bundlePort: portNum }
    }
  }
  return null
}

function isLocalBrowserHost(): boolean {
  if (typeof window === 'undefined' || !window.location) return false
  const h = window.location.hostname
  return h === '127.0.0.1' || h === 'localhost' || h === '::1'
}

export async function ensureStageBundleHostReady(): Promise<StageBundleHost> {
  if (hasNativeVault()) return createAndroidStageBundleHost()
  const injected = readWindowPcConfig()
  if (injected) {
    cachedPcConfig = injected
    return createPcSimulatorStageBundleHost(injected)
  }
  if (cachedPcConfig) return createPcSimulatorStageBundleHost(cachedPcConfig)
  if (!isLocalBrowserHost() || typeof fetch !== 'function') return NONE_HOST

  if (!pcConfigProbePromise) {
    pcConfigProbePromise = fetch('/api/stage-bundle/config', { method: 'GET' })
      .then(async (res) => {
        if (!res.ok) return null
        const data = (await res.json()) as { bundlePort?: unknown; apiBase?: unknown }
        if (typeof data.bundlePort === 'number' && data.bundlePort > 0) {
          return {
            apiBase: typeof data.apiBase === 'string' ? data.apiBase.replace(/\/+$/, '') : '',
            bundlePort: data.bundlePort,
          }
        }
        return null
      })
      .catch(() => null)
  }
  const probed = await pcConfigProbePromise
  if (probed) {
    cachedPcConfig = probed
    return createPcSimulatorStageBundleHost(probed)
  }
  return NONE_HOST
}

function createAndroidStageBundleHost(): StageBundleHost {
  return {
    kind: 'android',
    isAvailable: () => hasNativeVault(),
    async installBundleFromZip(zipBytes, preferredId) {
      if (zipBytes.byteLength > MAX_STAGE_BUNDLE_ZIP_BYTES) {
        return { ok: false, error: `前端卡压缩包超过 ${Math.round(MAX_STAGE_BUNDLE_ZIP_BYTES / (1024 * 1024))} MB 上限` }
      }
      const begin = await nativeVaultRequest<{ uploadId?: string; bundleId?: string }>({
        op: 'bundleUploadBegin',
        ...(preferredId ? { preferredId } : {}),
      })
      if (!begin.ok || !begin.data?.uploadId) {
        return { ok: false, error: begin.error ?? 'bundleUploadBegin failed' }
      }
      const uploadId = begin.data.uploadId
      let seq = 0
      const totalBytes = Math.max(1, zipBytes.byteLength)
      setBundleImportProgress({ phase: 'uploading', pct: 0 })
      try {
        for (let offset = 0; offset < zipBytes.byteLength; offset += ANDROID_UPLOAD_CHUNK_BYTES) {
          const end = Math.min(offset + ANDROID_UPLOAD_CHUNK_BYTES, zipBytes.byteLength)
          const slice = zipBytes.subarray(offset, end)
          const chunkRes = await nativeVaultRequest({
            op: 'bundleUploadChunk',
            uploadId,
            seq: seq++,
            base64: uint8ToBase64(slice),
          })
          if (!chunkRes.ok) {
            return { ok: false, error: chunkRes.error ?? `bundleUploadChunk failed at #${seq - 1}` }
          }
          setBundleImportProgress({ phase: 'uploading', pct: Math.min(99, Math.round((end / totalBytes) * 100)) })
        }
        setBundleImportProgress({ phase: 'extracting', pct: 100 })
        const commit = await nativeVaultRequest<InstalledStageBundle>({
          op: 'bundleUploadCommit',
          uploadId,
        })
        if (!commit.ok || !commit.data?.bundleId) {
          return { ok: false, error: commit.error ?? 'bundleUploadCommit failed' }
        }
        return { ok: true, bundle: commit.data }
      } finally {
        setBundleImportProgress(null)
      }
    },
    async deleteBundle(bundleId) {
      if (!isValidSafeBundleId(bundleId)) return { ok: false, error: 'Invalid bundleId' }
      const resp = await nativeVaultRequest({ op: 'bundleDelete', bundleId })
      return resp.ok ? { ok: true } : { ok: false, error: resp.error ?? 'bundleDelete failed' }
    },
    resolveBundleUrl(bundleId) {
      if (!isValidSafeBundleId(bundleId)) return null
      const origin = `https://${bundleId}${ANDROID_STAGE_HOST_SUFFIX}`
      return { entryUrl: `${origin}/index.html`, origin }
    },
  }
}

function createPcSimulatorStageBundleHost(cfg: PcSimulatorBundleConfig): StageBundleHost {
  return {
    kind: 'pc-simulator',
    isAvailable: () => true,
    async installBundleFromZip(zipBytes, preferredId) {
      if (zipBytes.byteLength > MAX_STAGE_BUNDLE_ZIP_BYTES) {
        return { ok: false, error: `前端卡压缩包超过 ${Math.round(MAX_STAGE_BUNDLE_ZIP_BYTES / (1024 * 1024))} MB 上限` }
      }
      const qs = preferredId ? `?preferredId=${encodeURIComponent(preferredId)}` : ''
      try {
        const bodyBytes = new Uint8Array(zipBytes.byteLength)
        bodyBytes.set(zipBytes)
        const res = await fetch(`${cfg.apiBase}/api/stage-bundle/install${qs}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/zip' },
          body: bodyBytes.buffer,
        })
        const data = (await res.json()) as { ok?: boolean; bundle?: InstalledStageBundle; error?: string }
        if (!res.ok || !data.ok || !data.bundle?.bundleId) {
          return { ok: false, error: data.error ?? `Local bundle installation failed (${res.status})` }
        }
        return { ok: true, bundle: data.bundle }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
    async deleteBundle(bundleId) {
      if (!isValidSafeBundleId(bundleId)) return { ok: false, error: 'Invalid bundleId' }
      try {
        const res = await fetch(`${cfg.apiBase}/api/stage-bundle/${encodeURIComponent(bundleId)}`, {
          method: 'DELETE',
        })
        return res.ok ? { ok: true } : { ok: false, error: `DELETE failed (${res.status})` }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
    resolveBundleUrl(bundleId) {
      if (!isValidSafeBundleId(bundleId)) return null
      const origin = `http://${bundleId}.stage.localhost:${cfg.bundlePort}`
      return { entryUrl: `${origin}/index.html`, origin }
    },
  }
}

const NONE_HOST: StageBundleHost = {
  kind: 'none',
  isAvailable: () => false,
  async installBundleFromZip() {
    return { ok: false, error: '当前环境不支持多文件离线前端卡，请在安卓客户端或电脑本机部署版中导入' }
  },
  async deleteBundle() {
    return { ok: true }
  },
  resolveBundleUrl() {
    return null
  },
}

export function getStageBundleHost(): StageBundleHost {
  if (hasNativeVault()) return createAndroidStageBundleHost()
  const injected = readWindowPcConfig()
  if (injected) {
    cachedPcConfig = injected
    return createPcSimulatorStageBundleHost(injected)
  }
  if (cachedPcConfig) return createPcSimulatorStageBundleHost(cachedPcConfig)
  return NONE_HOST
}

export async function buildMultiFileImmersiveStage(
  zipBytes: Uint8Array,
  preferredId: string,
  initialState?: Record<string, unknown>,
  tools?: StageToolDefinition[],
): Promise<CardImmersiveStage> {
  const host = await ensureStageBundleHostReady()
  const installed = await host.installBundleFromZip(zipBytes, preferredId)
  if (!installed.ok) throw new Error(installed.error)
  return {
    html: STAGE_BUNDLE_HTML_MARKER,
    bundleId: installed.bundle.bundleId,
    bundleFileCount: installed.bundle.fileCount,
    bundleExtractedBytes: installed.bundle.extractedBytes,
    ...(initialState ? { initialState } : {}),
    ...(tools ? { tools } : {}),
  }
}

export function resetStageBundleHostCacheForTests(): void {
  cachedPcConfig = null
  pcConfigProbePromise = null
}
