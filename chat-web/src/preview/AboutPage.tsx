import { useEffect, useRef, useState } from 'react'
import { version } from '../../package.json'
import {
  isAndroidNativeHost, nativeDownloadAndInstallApk, nativeOpenExternalUrl, nativeSupportsInAppUpdate,
  type InstallStatus,
} from '../bridge/nativeHost'
import type { LocaleCopy } from '../i18n/locales'
import { NvButton, NvSection, NvSettingField } from '../ui/Primitives'
import { checkForUpdate, latestApkUrl, projectUrl, releasesUrl, type UpdateResult } from '../utils/appUpdates'

export function AboutPage({ copy }: { copy: LocaleCopy }) {
  const android = isAndroidNativeHost()
  const labUrl = typeof document !== 'undefined' && document.querySelector<HTMLMetaElement>('meta[name=novex-lab]')?.content
  const [copiedLink, setCopiedLink] = useState<{ url: string; ok: boolean }>()
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<UpdateResult>()
  const [install, setInstall] = useState<{ status: InstallStatus; progress: number }>()
  const request = useRef<AbortController | null>(null)
  const copyTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => {
    request.current?.abort()
    window.clearTimeout(copyTimer.current)
  }, [])

  const copyText = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopiedLink({ url, ok: true })
    } catch {
      setCopiedLink({ url, ok: false })
    }
    window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopiedLink(undefined), 2200)
  }

  const checkUpdates = async () => {
    if (request.current) return
    const ctrl = new AbortController()
    request.current = ctrl
    setChecking(true)
    setInstall(undefined)
    setResult(undefined)
    try {
      const next = await checkForUpdate(version, android ? 'android' : 'web', ctrl.signal)
      if (!ctrl.signal.aborted) setResult(next)
    } finally {
      request.current = null
      if (!ctrl.signal.aborted) setChecking(false)
    }
  }

  const startUpdate = (url: string) => {
    if (!nativeSupportsInAppUpdate()) {
      nativeOpenExternalUrl(url)
      return
    }
    setInstall({ status: 'downloading', progress: 0 })
    if (!nativeDownloadAndInstallApk(url, (status, progress) => setInstall({ status, progress }))) {
      setInstall({ status: 'error', progress: 0 })
    }
  }

  const updateLabel = result?.status === 'latest' ? copy.aboutUpToDate
    : result?.status === 'available' ? copy.aboutNewVersionFound.replace('{tag}', result.tag)
    : 'v' + version
  const busy = install?.status === 'downloading' || install?.status === 'installing'
  const actionLabel = install?.status === 'downloading'
    ? copy.aboutDownloadingPct.replace('{pct}', String(install.progress))
    : install?.status === 'installing' ? copy.aboutInstallingLabel
    : install?.status === 'permission_needed' ? copy.aboutGrantInstall
    : install?.status === 'retry' ? copy.aboutInstallRetry
    : nativeSupportsInAppUpdate() ? copy.aboutInAppUpdateBtn
    : android ? copy.aboutApkBtn : copy.aboutDownloadApkBtn

  const links = (label: string, url: string, apk = false) => (
    <NvSettingField label={label} hint={apk ? copy.aboutApkHint : undefined}>
      <div className="nv-console-row">
        <NvButton variant="secondary" onClick={() => nativeOpenExternalUrl(url)}>
          {apk ? copy.aboutApkBtn : copy.aboutOpenLinkBtn}
        </NvButton>
        <NvButton variant="secondary" onClick={() => void copyText(url)}>
          {copiedLink?.url === url && copiedLink.ok ? copy.aboutCopiedLinkBtn : copy.aboutCopyLinkBtn}
        </NvButton>
      </div>
      {copiedLink?.url === url && !copiedLink.ok && <span className="nv-inline-error">{copy.aboutCopyFailed}</span>}
    </NvSettingField>
  )
  return (
    <NvSection>
      <NvSettingField label={copy.versionLabel} valueLabel={updateLabel}
        hint={install?.status === 'permission_needed' ? copy.aboutInstallPermHint : undefined}>
        <div className="nv-console-row">
          <NvButton variant="primary" disabled={checking || busy} onClick={() => void checkUpdates()}>
            {checking ? copy.aboutCheckingUpdate : copy.aboutCheckUpdateBtn}
          </NvButton>
          {result?.status === 'available' && (
            <NvButton variant="secondary" disabled={busy} onClick={() => startUpdate(result.url)}>
              {actionLabel}
            </NvButton>
          )}
        </div>
        {result?.status === 'error' && <span className="nv-inline-error">{copy.aboutCheckFailed}</span>}
        {result?.status === 'no-apk' && <span className="nv-inline-error">{copy.aboutApkMissing}</span>}
        {install?.status === 'error' && <span className="nv-inline-error">{copy.aboutInstallFailed}</span>}
      </NvSettingField>
      {links(copy.aboutApkLabel, latestApkUrl, true)}
      {labUrl && <NvSettingField label={copy.aboutLabLabel} valueLabel={labUrl}>
        <NvButton variant="secondary" onClick={() => nativeOpenExternalUrl(labUrl)}>
          {copy.aboutOpenLinkBtn}
        </NvButton>
      </NvSettingField>}
      {links(copy.aboutReleasesLabel, releasesUrl)}
      {links(copy.aboutRepoLabel, projectUrl)}
    </NvSection>
  )
}
