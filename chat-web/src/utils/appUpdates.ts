import { novexFetch } from '../bridge/nativeHost'

export const projectUrl = 'https://github.com/ccbili30-collab/novex-mobile'
export const releasesUrl = projectUrl + '/releases'
export const latestApkUrl = releasesUrl + '/latest/download/Novex.apk'
const legacyUrl = 'https://github.com/ccbili30-collab/novex'
const latest = 'https://api.github.com/repos/ccbili30-collab/novex-mobile/releases/latest'
const legacy = 'https://api.github.com/repos/ccbili30-collab/novex/releases/latest'
const manifest = 'https://raw.githubusercontent.com/ccbili30-collab/novex/main/mobile.json'
const mirror = 'https://cdn.jsdelivr.net/gh/ccbili30-collab/novex@main/mobile.json'

type Platform = 'android' | 'web'
type Release = { tag: string; url: string | null }
export type UpdateResult =
  | { status: 'available'; tag: string; url: string }
  | { status: 'latest' | 'error' | 'no-apk' }

const versions = /^v?((?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7}))$/
function compare(a: string, b: string) {
  const left = a.slice(1).split('.').map(Number)
  const right = b.slice(1).split('.').map(Number)
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2]
}

// 旧版手机读独立的发布清单。仅接受与版本完全对应的正式安装包，不把发布页当成安装包。
export function parseRelease(data: unknown, platform: Platform): Release | null {
  if (!data || typeof data !== 'object') return null
  const record = data as Record<string, unknown>
  const api = typeof record.tag_name === 'string'
  if (record.draft || record.prerelease || (api && !Array.isArray(record.assets))) return null
  const name = api ? record.tag_name : record.tag ?? record.version
  const version = typeof name === 'string' && versions.exec(name)?.[1]
  if (!version) return null
  const tag = 'v' + version
  if (platform === 'web') return api ? { tag, url: releasesUrl + '/tag/' + tag } : null
  const allowed = [
    releasesUrl + '/download/' + tag + '/Novex.apk',
    legacyUrl + '/releases/download/' + tag + '/novex-' + tag + '.apk',
  ]
  const assets = Array.isArray(record.assets) ? record.assets : []
  const url = allowed.find(link => api
    ? assets.some(asset => asset?.browser_download_url === link && asset.name === link.split('/').pop())
    : record.apkUrl === link || record.downloadUrl === link)
  return { tag, url: url ?? null }
}

export async function checkForUpdate(current: string, platform: Platform, signal?: AbortSignal): Promise<UpdateResult> {
  const installed = versions.exec(current)?.[1]
  if (!installed || signal?.aborted) return { status: 'error' }
  const now = '?t=' + Date.now()
  const sources = platform === 'android' ? [latest, legacy, manifest + now, mirror + now] : [latest]
  const ctrl = new AbortController()
  const abort = () => ctrl.abort()
  const timer = setTimeout(abort, 6500)
  signal?.addEventListener('abort', abort, { once: true })
  try {
    const results = await Promise.all(sources.map(async source => {
      try {
        const res = await novexFetch(source, { method: 'GET', signal: ctrl.signal, cache: 'no-store' })
        if (!res.ok) return null
        const entry = parseRelease(await res.json(), platform)
        // The legacy release site is shared with other products. Only its APKs concern this app.
        return source === legacy && !entry?.url ? null : entry
      } catch {
        return null
      }
    }))
    const releases = results.filter((item): item is Release => item !== null)
      .sort((a, b) => compare(b.tag, a.tag))
    const best = releases.find(item => item.url)
    const local = 'v' + installed
    if (best?.url && compare(best.tag, local) > 0) {
      return { status: 'available', tag: best.tag, url: best.url }
    }
    if (releases.length && compare(releases[0].tag, local) > 0) return { status: 'no-apk' }
    return { status: best ? 'latest' : 'error' }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}
