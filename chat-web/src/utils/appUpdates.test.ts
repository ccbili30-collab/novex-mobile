import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkForUpdate, latestApkUrl, parseRelease, releasesUrl } from './appUpdates'

const apk = (tag: string) => releasesUrl + '/download/' + tag + '/Novex.apk'
const older = (tag: string) => 'https://github.com/ccbili30-collab/novex/releases/download/' + tag + '/novex-' + tag + '.apk'
const release = (tag: string, link = apk(tag)) => ({
  tag_name: tag, html_url: releasesUrl, assets: [{ name: 'Novex.apk', browser_download_url: link }],
})
const serve = (source: (url: string) => unknown) => vi.stubGlobal('fetch', vi.fn(async (url: string) =>
  new Response(JSON.stringify(source(url)))))

afterEach(() => vi.unstubAllGlobals())

describe('mobile release discovery', () => {
  it('uses exact official APK downloads, even if the first asset is a zip', () => {
    const data = release('v0.4.0')
    data.assets.unshift({ name: 'local.zip', browser_download_url: 'https://example.invalid/local.zip' })
    expect(parseRelease(data, 'android')?.url).toBe(apk('v0.4.0'))
    expect(parseRelease({ version: '0.4.0', downloadUrl: older('v0.4.0') }, 'android')?.url).toBe(older('v0.4.0'))
    expect(latestApkUrl).toBe(releasesUrl + '/latest/download/Novex.apk')
  })
  it('does not send a page, external package, mismatched tag or untrusted build to the installer', () => {
    for (const link of [releasesUrl, 'https://example.invalid/Novex.apk', apk('v0.4.1'), apk('v0.4.0') + '?mirror=1']) {
      expect(parseRelease(release('v0.4.0', link), 'android')?.url).toBeNull()
    }
    for (const data of [release('v0.4.0-beta'), { ...release('v0.4.0'), draft: true },
      { ...release('v0.4.0'), prerelease: true }, null, {}, { tag_name: 'v0.4.0' }]) {
      expect(parseRelease(data, 'android')).toBeNull()
    }
  })
  it('distinguishes desktop-only releases from phone updates and offers the website on desktop', async () => {
    serve(() => ({ tag_name: 'v0.3.51', assets: [], html_url: releasesUrl }))
    expect(await checkForUpdate('0.3.49', 'android')).toEqual({ status: 'no-apk' })
    expect(await checkForUpdate('0.3.49', 'web')).toEqual({
      status: 'available', tag: 'v0.3.51', url: releasesUrl + '/tag/v0.3.51',
    })
  })
  it('picks the highest installable version across stale and partially unavailable sources', async () => {
    serve(url => {
      if (url.includes('novex-mobile')) return { tag_name: 'v0.4.0', assets: [] }
      if (url.startsWith('https://raw.')) throw new Error('offline')
      if (url.includes('jsdelivr')) return { tag: 'v0.3.10', apkUrl: older('v0.3.10') }
      return release('v0.3.9')
    })
    expect(await checkForUpdate('0.3.8', 'android')).toEqual({
      status: 'available', tag: 'v0.3.10', url: older('v0.3.10'),
    })
  })
  it('ignores unrelated desktop releases at the shared legacy site and stale empty listings', async () => {
    serve(url => url.includes('/novex/releases/') ? { tag_name: 'v1.0.0', assets: [] } : release('v0.3.52'))
    expect(await checkForUpdate('0.3.52', 'android')).toEqual({ status: 'latest' })
    serve(() => ({ tag_name: 'v0.3.51', assets: [] }))
    expect(await checkForUpdate('0.3.52', 'android')).toEqual({ status: 'error' })
  })
  it('never proposes a downgrade, avoids duplicate updates and distinguishes offline from latest', async () => {
    serve(() => release('v0.3.52'))
    for (const local of ['0.3.52', '0.3.53']) expect(await checkForUpdate(local, 'android')).toEqual({ status: 'latest' })
    serve(() => { throw new Error('offline') })
    expect(await checkForUpdate('0.3.49', 'android')).toEqual({ status: 'error' })
  })
})
