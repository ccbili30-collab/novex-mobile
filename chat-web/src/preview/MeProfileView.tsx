import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { version } from '../../package.json'
import type {
  ApiProtocol,
  ModelDetailConfig,
  ModelInputModality,
  SavedProviderProfile,
  ThinkingControlDialect,
} from '../bridge/protocol'
import {
  nativeDownloadAndInstallApk,
  nativeOpenExternalUrl,
  nativeSupportsInAppUpdate,
  novexFetch,
  registerNativeBackHandler,
} from '../bridge/nativeHost'
import { ConversationImportPicker } from '../components/ConversationImportPicker'
import {
  BellIcon,
  BookOpenIcon,
  CheckIcon,
  ChevronIcon,
  CloseIcon,
  CpuIcon,
  DatabaseIcon,
  EditIcon,
  LayersIcon,
  PaletteIcon,
  PlusIcon,
  SparkIcon,
  TrashIcon,
  UserIcon,
} from '../components/Icons'
import type { Locale, LocaleCopy } from '../i18n/locales'
import type { ShellStoreState } from '../state/chatStore'
import { AppearancePage } from './AppearancePage'
import {
  NvButton,
  NvInputRow,
  NvListGroup,
  NvListRow,
  NvNotice,
  NvSection,
  NvSegmented,
  NvSettingField,
  NvSliderRow,
  NvSubpageBar,
  NvSwitchRow,
} from '../ui/Primitives'
import { isSafeImageUrl, resizeImageForAvatar } from '../utils/attachments'
import type { ImportedConversation } from '../utils/chatImporter'
import {
  fetchProviderModels,
  getOfficialTemperaturePresets,
  probeModelCapabilities,
  resolveEffectiveModelConfig,
  resolveModelCapabilities,
} from './liveModelClient'
import { inferFlagshipModelLimits } from '../runtime/modelConfigResolver'
import { ProviderModelList, ProviderPresetGrid } from './ProviderPresetAndModels'
import type { PreviewController, PreviewControllerSnapshot } from './mockHost'
import { MediaModelRoutingSection, MediaRouteDetailPage, QuietHoursSection, type MediaRouteKind } from './MediaServicesPage'
import { memoryCopy } from '../i18n/memory'
import { SharedMemoryPage } from './SharedMemoryPage'
import { UserManualView } from './UserManualView'


type SubPageId = 'memory' | 'connect' | 'usage' | 'defaults' | 'appearance' | 'background' | 'export' | 'guide' | 'about'

type PageProps = {
  sim: PreviewControllerSnapshot
  copy: LocaleCopy
  controller: PreviewController
}

export function MeProfileView({
  active = true,
  state,
  sim,
  copy,
  controller,
  onJumpToCards,
  onJumpToStories,
}: {
  active?: boolean
  state: ShellStoreState
  sim: PreviewControllerSnapshot
  copy: LocaleCopy
  controller: PreviewController
  onJumpToCards: (kind: 'world' | 'character') => void
  onJumpToStories: () => void
}) {
  const [subPage, setSubPage] = useState<SubPageId | null>(null)
  const [editingProviderId, setEditingProviderId] = useState<string | null>(null)
  const [editingMediaRoute, setEditingMediaRoute] = useState<MediaRouteKind | null>(null)
  const [editingProfile, setEditingProfile] = useState(false)
  const [profileNotice, setProfileNotice] = useState('')
  const [nickDraft, setNickDraft] = useState(sim.profile.nickname)
  const [bioDraft, setBioDraft] = useState(sim.profile.bio)
  const avatarRef = useRef<HTMLInputElement | null>(null)
  const subLayerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!active) return
    return registerNativeBackHandler(() => {
      if (editingMediaRoute !== null) { setEditingMediaRoute(null); return true }
      if (editingProviderId !== null) { setEditingProviderId(null); return true }
      if (subPage !== null) { setSubPage(null); return true }
      return false
    }, 20)
  }, [active, subPage, editingProviderId, editingMediaRoute])

  const [renderedSubPage, setRenderedSubPage] = useState<SubPageId | null>(null)
  const [subPageSlideOpen, setSubPageSlideOpen] = useState(false)
  useEffect(() => {
    if (subPage !== null) {
      setRenderedSubPage(subPage)
      let raf2 = 0
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setSubPageSlideOpen(true)
        })
      })
      return () => {
        window.cancelAnimationFrame(raf1)
        if (raf2) window.cancelAnimationFrame(raf2)
      }
    }
    setSubPageSlideOpen(false)
    const timer = window.setTimeout(() => setRenderedSubPage(null), 320)
    return () => window.clearTimeout(timer)
  }, [subPage])

  useEffect(() => {
    const el = subLayerRef.current
    if (!el) return
    ;(el as HTMLElement & { inert: boolean }).inert = !subPageSlideOpen
    if (!subPageSlideOpen && typeof document !== 'undefined') {
      const active = document.activeElement
      if (active instanceof HTMLElement && el.contains(active)) {
        active.blur()
      }
    }
  }, [subPageSlideOpen])

  const titles: Record<SubPageId, string> = {
    connect: copy.meRowConnectTitle,
    usage: copy.meRowUsageTitle,
    defaults: copy.meRowDefaultsTitle,
    appearance: copy.meRowAppearanceTitle,
    background: copy.meRowBackgroundTitle,
    export: copy.meRowBackupTitle,
    memory: memoryCopy[state.locale].title,
    guide: copy.meRowManualTitle,
    about: copy.meRowAboutTitle,
  }

  const worldCount = sim.cards.filter((c) => c.kind === 'world').length
  const charCount = sim.cards.filter((c) => c.kind === 'character').length

  const activeSub = subPage ?? renderedSubPage
  const safeAvatar = isSafeImageUrl(state.display.userAvatarUrl) ? state.display.userAvatarUrl : undefined
  const totalTokens = sim.usageLedger.totalInputTokens + sim.usageLedger.totalOutputTokens
  const bgActive = sim.backgroundPolicy.keepAliveEnabled || sim.backgroundPolicy.notifyOnReplyDone
  const connected = Boolean(sim.liveEndpoint.apiKey.trim())

  const renderSubpageContent = () => {
    if (activeSub === null) return null
    if (activeSub === 'connect' && editingMediaRoute !== null) {
      return <MediaRouteDetailPage kind={editingMediaRoute} locale={state.locale} sim={sim} onDone={() => setEditingMediaRoute(null)} />
    }
    if (activeSub === 'connect' && editingProviderId !== null) {
      const targetProvider =
        editingProviderId === '__new__'
          ? null
          : sim.savedProviders.find((p) => p.id === editingProviderId) ?? null
      return (
        <ProviderDetailPage
          provider={targetProvider}
          sim={sim}
          copy={copy}
          controller={controller}
          onDone={() => setEditingProviderId(null)}
        />
      )
    }
    return (
      <div className="nv-card-detail-view nv-settings-subview">
        <NvSubpageBar
          backLabel={copy.meBackBtn}
          onBack={() => {
            setEditingProviderId(null)
            setSubPage(null)
          }}
          title={titles[activeSub]}
        />
        <div className="nv-stage-body nv-settings-scroll">
          {activeSub === 'connect' && (
            <ConnectPage
              sim={sim}
              copy={copy}
              controller={controller}
              locale={state.locale}
              onOpenProvider={(id) => setEditingProviderId(id)}
              onOpenMediaRoute={(kind) => setEditingMediaRoute(kind)}
            />
          )}
          {activeSub === 'usage' && <UsagePage sim={sim} copy={copy} controller={controller} />}
          {activeSub === 'defaults' && <DefaultsPage sim={sim} copy={copy} controller={controller} />}
          {activeSub === 'appearance' && <AppearancePage state={state} copy={copy} controller={controller} />}
          {activeSub === 'background' && <BackgroundPage sim={sim} copy={copy} controller={controller} locale={state.locale} />}
          {activeSub === 'export' && (
            <ExportPage
              sim={sim}
              copy={copy}
              controller={controller}
            />
          )}
          {activeSub === 'memory' && <SharedMemoryPage sim={sim} controller={controller} locale={state.locale} />}
          {activeSub === 'guide' && <UserManualView copy={copy} locale={state.locale} />}
          {activeSub === 'about' && <AboutPage copy={copy} />}
        </div>
      </div>
    )
  }

  return (
    <div className="nv-me-stack" data-sub-open={subPageSlideOpen ? 'true' : 'false'}>
      <div className="nv-me-root">
      <input
        ref={avatarRef}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          const url = await resizeImageForAvatar(file)
          if (url) setProfileNotice(controller.updateDisplay({ userAvatarUrl: url }) ? '' : copy.saveAppearanceFailed)
        }}
      />
      <div className="nv-stage-body nv-settings-scroll">
        {profileNotice && <NvNotice error>{profileNotice}</NvNotice>}
        <section className="nv-me-hero-card">
          <div className="nv-me-hero-top">
            <button type="button" className="nv-me-avatar-btn" onClick={() => avatarRef.current?.click()}>
              {safeAvatar ? <img src={safeAvatar} alt={sim.profile.nickname} decoding="async" /> : <UserIcon size={24} />}
            </button>
            <div className="nv-me-identity">
              {editingProfile ? (
                <div className="nv-me-edit-stack">
                  <input
                    type="text"
                    className="nv-field-input"
                    value={nickDraft}
                    aria-label={copy.meNicknamePlaceholder}
                    onChange={(e) => setNickDraft(e.target.value)}
                  />
                  <input
                    type="text"
                    className="nv-field-input"
                    value={bioDraft}
                    aria-label={copy.meBioPlaceholder}
                    onChange={(e) => setBioDraft(e.target.value)}
                  />
                  <div className="nv-console-row">
                    <NvButton
                      variant="primary"
                      onClick={() => {
                        const saved = controller.updateProfile({
                          nickname: nickDraft.trim() || copy.meDefaultNickname,
                          bio: bioDraft.trim(),
                        })
                        setProfileNotice(saved ? '' : copy.saveProfileFailed)
                        if (saved) setEditingProfile(false)
                      }}
                    >
                      {copy.meSaveProfileBtn}
                    </NvButton>
                  </div>
                </div>
              ) : (
                <>
                  <div className="nv-me-name-row">
                    <span className="nv-me-nickname">{sim.profile.nickname}</span>
                    <NvButton
                      variant="icon"
                      title={copy.meEditProfileBtn}
                      onClick={() => {
                        setNickDraft(sim.profile.nickname)
                        setBioDraft(sim.profile.bio)
                        setEditingProfile(true)
                      }}
                    >
                      <EditIcon size={13} />
                    </NvButton>
                  </div>
                  {sim.profile.bio && <p className="nv-me-bio">{sim.profile.bio}</p>}
                </>
              )}
            </div>
          </div>
          <div className="nv-me-stats-grid">
            <button type="button" className="nv-me-stat-cell" onClick={() => onJumpToCards('world')}>
              <strong className="nv-me-stat-num">{worldCount}</strong>
              <span className="nv-me-stat-label">{copy.meStatWorlds}</span>
            </button>
            <button type="button" className="nv-me-stat-cell" onClick={() => onJumpToCards('character')}>
              <strong className="nv-me-stat-num">{charCount}</strong>
              <span className="nv-me-stat-label">{copy.meStatCharacters}</span>
            </button>
            <button type="button" className="nv-me-stat-cell" onClick={onJumpToStories}>
              <strong className="nv-me-stat-num">{sim.sessions.length}</strong>
              <span className="nv-me-stat-label">{copy.meStatStories}</span>
            </button>
          </div>
        </section>

        <NvSection caption={copy.meGroupConnect} card={false}>
          <NvListGroup>
            <NvListRow
              icon={<CpuIcon size={15} />}
              title={copy.meRowConnectTitle}
              showStatusDot={connected}
              statusText={sim.liveEndpoint.modelId}
              onClick={() => setSubPage('connect')}
            />
            <NvListRow
              icon={<LayersIcon size={15} />}
              title={copy.meRowUsageTitle}
              statusText={totalTokens.toLocaleString()}
              onClick={() => setSubPage('usage')}
            />
          </NvListGroup>
        </NvSection>

        <NvSection caption={copy.meGroupPersonaAppearance} card={false}>
          <NvListGroup>
            <NvListRow
              icon={<SparkIcon size={15} />}
              title={copy.meRowDefaultsTitle}
              statusText={sim.globalSoul.assistantName}
              onClick={() => setSubPage('defaults')}
            />
            <NvListRow
              icon={<LayersIcon size={15} />}
              title={memoryCopy[state.locale].title}
              showStatusDot={sim.sharedMemory.enabled}
              statusText={sim.sharedMemory.enabled ? copy.meStatusOn : copy.meStatusOff}
              onClick={() => setSubPage('memory')}
            />
            <NvListRow
              icon={<PaletteIcon size={15} />}
              title={copy.meRowAppearanceTitle}
              statusText={state.display.visualStyle === 'warm-paper' ? copy.craftStyleWarmPaper : copy.craftStylePureModern}
              onClick={() => setSubPage('appearance')}
            />
          </NvListGroup>
        </NvSection>

        <NvSection caption={copy.meGroupSystemSupport} card={false}>
          <NvListGroup>
            <NvListRow
              icon={<BellIcon size={15} />}
              title={copy.meRowBackgroundTitle}
              showStatusDot={bgActive}
              statusText={bgActive ? copy.meStatusOn : copy.meStatusOff}
              onClick={() => setSubPage('background')}
            />
            <NvListRow
              icon={<DatabaseIcon size={15} />}
              title={copy.meRowBackupTitle}
              onClick={() => setSubPage('export')}
            />
            <NvListRow
              icon={<BookOpenIcon size={15} />}
              title={copy.meRowManualTitle}
              statusText={copy.meRowManualStatus}
              onClick={() => setSubPage('guide')}
            />
            <NvListRow
              icon={<SparkIcon size={15} />}
              title={copy.meRowAboutTitle}
              statusText={`v${version}`}
              onClick={() => setSubPage('about')}
            />
          </NvListGroup>
        </NvSection>
      </div>
      </div>
      <div
        ref={subLayerRef}
        className="nv-me-subpage-layer"
        data-open={subPageSlideOpen ? 'true' : 'false'}
        aria-hidden={!subPageSlideOpen}
      >
        {renderSubpageContent()}
      </div>
    </div>
  )
}

function ConnectPage({ sim, copy, controller, locale, onOpenProvider, onOpenMediaRoute }: PageProps & { locale: Locale; onOpenProvider: (id: string) => void; onOpenMediaRoute: (kind: MediaRouteKind) => void }) {
  const ep = sim.liveEndpoint
  const isProviderActive = (p: SavedProviderProfile) =>
    p.baseUrl.trim().replace(/\/+$/, '') === ep.baseUrl.trim().replace(/\/+$/, '') &&
    (p.protocol ?? 'openai-chat') === (ep.protocol ?? 'openai-chat')

  return (
    <>
      <NvSection
        caption={copy.providerListCaption}
        card={false}
        trailing={
          <NvButton variant="secondary" onClick={() => onOpenProvider('__new__')}>
            <PlusIcon size={12} />
            <span>{copy.providerAddBtn}</span>
          </NvButton>
        }
      >
        <NvListGroup>
          {sim.savedProviders.map((p) => {
            const hasKey = Boolean(p.apiKey.trim())
            const active = isProviderActive(p)
            const modelCount = (p.enabledModels?.length ? p.enabledModels : p.modelId ? [p.modelId] : []).length
            const status = !hasKey
              ? copy.providerNotConfigured
              : active && ep.modelId
                ? ep.modelId
                : copy.providerEnabledModelsCount.replace('{count}', String(modelCount))
            return (
              <NvListRow
                key={p.id}
                icon={<CpuIcon size={15} />}
                title={p.name}
                showStatusDot={active && hasKey}
                statusText={status}
                onClick={() => onOpenProvider(p.id)}
              />
            )
          })}
        </NvListGroup>
      </NvSection>

      <NvSection caption={copy.providerFallbackSection}>
        <NvSwitchRow
          title={copy.providerFallback}
          checked={sim.autoFallbackEnabled}
          onChange={controller.setAutoFallbackEnabled}
        />
      </NvSection>

      <MediaModelRoutingSection locale={locale} sim={sim} onOpenRoute={onOpenMediaRoute} />

      <NvSection caption={copy.deepseekSearchTitle}>
        <NvInputRow
          label={copy.apiKeyLabel}
          type="password"
          value={sim.webSearch.apiKey}
          onChange={(apiKey) => controller.updateWebSearch({ apiKey, enabled: Boolean(apiKey.trim()) })}
        />
      </NvSection>
    </>
  )
}

function formatWindowTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`
  }
  return `${Math.round(tokens / 1000)}K`
}

function inferWindowLabel(modelId: string, protocol: ApiProtocol, cfg?: ModelDetailConfig): string {
  const effective = resolveEffectiveModelConfig(cfg, '', modelId, protocol)
  return formatWindowTokens(effective.contextWindow)
}

function ProviderDetailPage({
  provider,
  sim,
  copy,
  controller,
  onDone,
}: PageProps & { provider: SavedProviderProfile | null; onDone: () => void }) {
  const isNew = provider === null
  const [name, setName] = useState(provider?.name ?? '')
  const [protocol, setProtocol] = useState<ApiProtocol>(provider?.protocol ?? 'openai-chat')
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? '')
  const [apiKey, setApiKey] = useState(provider?.apiKey ?? '')
  const [modelId, setModelId] = useState(provider?.modelId ?? '')
  const [enabledModels, setEnabledModels] = useState<string[]>(
    provider?.enabledModels?.length ? provider.enabledModels : provider?.modelId ? [provider.modelId] : [],
  )
  const [fetchedModels, setFetchedModels] = useState<string[]>(provider?.fetchedModels ?? [])
  const [modelConfigs, setModelConfigs] = useState<Record<string, ModelDetailConfig>>(provider?.modelConfigs ?? {})
  const [editingModelId, setEditingModelId] = useState<string | null>(null)
  const [enabledForFallback, setEnabledForFallback] = useState(provider?.enabledForFallback ?? true)
  const [modelDraft, setModelDraft] = useState('')
  const [fetching, setFetching] = useState(false)
  const [fetchFailed, setFetchFailed] = useState(false)
  const [guideCopied, setGuideCopied] = useState(false)

  const isDeepSeekProvider =
    provider?.id === 'deepseek' ||
    baseUrl.toLowerCase().includes('deepseek.com') ||
    name.toLowerCase().includes('deepseek')

  const copyGuidePrompt = async () => {
    const text = copy.deepseekGuidePromptText
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
      } else {
        throw new Error('no-clipboard')
      }
    } catch {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
    setGuideCopied(true)
    window.setTimeout(() => setGuideCopied(false), 2600)
  }

  const [justSetDefaultId, setJustSetDefaultId] = useState<string | null>(null)
  const [presetExpanded, setPresetExpanded] = useState(isNew)
  const defaultToastTimerRef = useRef<number | null>(null)
  const scrollBodyRef = useRef<HTMLDivElement | null>(null)
  const savedScrollTopRef = useRef(0)
  const pullReqSeqRef = useRef(0)

  useEffect(() => {
    return () => {
      if (defaultToastTimerRef.current !== null) {
        window.clearTimeout(defaultToastTimerRef.current)
      }
    }
  }, [])

  useLayoutEffect(() => {
    if (editingModelId !== null) return
    const target = savedScrollTopRef.current
    if (target <= 0) return
    if (scrollBodyRef.current) scrollBodyRef.current.scrollTop = target
    const raf = window.requestAnimationFrame(() => {
      if (scrollBodyRef.current) scrollBodyRef.current.scrollTop = target
    })
    return () => window.cancelAnimationFrame(raf)
  }, [editingModelId])

  useEffect(() => {
    return registerNativeBackHandler(() => {
      if (editingModelId !== null) {
        setEditingModelId(null)
        return true
      }
      return false
    }, 25)
  }, [editingModelId])

  const protocols: { id: ApiProtocol; label: string }[] = [
    { id: 'openai-chat', label: copy.protoOpenAiChat },
    { id: 'openai-responses', label: copy.protoOpenAiResponses },
    { id: 'anthropic', label: copy.protoAnthropic },
    { id: 'google-gemini', label: copy.protoGemini },
  ]
  const needsBase = protocol !== 'google-gemini'

  const persistExisting = (patch: Partial<SavedProviderProfile>) => {
    if (isNew || !provider) return
    const nextModelId = (patch.modelId ?? modelId).trim()
    const nextEnabled = patch.enabledModels ?? enabledModels
    controller.saveProviderProfile({
      ...provider,
      name: (patch.name ?? name).trim() || provider.name,
      protocol: patch.protocol ?? protocol,
      baseUrl: (patch.baseUrl ?? baseUrl).trim(),
      apiKey: (patch.apiKey ?? apiKey).trim(),
      modelId: nextModelId || nextEnabled[0] || '',
      enabledModels: nextEnabled,
      fetchedModels: patch.fetchedModels ?? fetchedModels,
      modelConfigs: patch.modelConfigs ?? modelConfigs,
      enabledForFallback: patch.enabledForFallback ?? enabledForFallback,
    })
  }

  const allModels = Array.from(
    new Set([...enabledModels, ...fetchedModels, ...(modelId.trim() ? [modelId.trim()] : [])]),
  )

  const addManualModel = () => {
    const trimmed = modelDraft.trim()
    if (!trimmed) return
    const nextEnabled = Array.from(new Set([...enabledModels, trimmed]))
    const nextModel = modelId.trim() || trimmed
    setEnabledModels(nextEnabled)
    setModelId(nextModel)
    setModelDraft('')
    persistExisting({ enabledModels: nextEnabled, modelId: nextModel })
  }

  const toggleModelEnabled = (m: string) => {
    const isEnabled = enabledModels.includes(m)
    const nextEnabled =
      isEnabled && enabledModels.length > 1
        ? enabledModels.filter((x) => x !== m)
        : Array.from(new Set([...enabledModels, m]))
    const nextModel = nextEnabled.includes(modelId) ? modelId : (nextEnabled[0] ?? modelId)
    setEnabledModels(nextEnabled)
    setModelId(nextModel)
    persistExisting({ enabledModels: nextEnabled, modelId: nextModel })
  }

  const removeModel = (m: string) => {
    const nextEnabled = enabledModels.filter((x) => x !== m)
    const nextFetched = fetchedModels.filter((x) => x !== m)
    const nextModel = modelId === m ? (nextEnabled[0] ?? nextFetched[0] ?? '') : modelId
    setEnabledModels(nextEnabled)
    setFetchedModels(nextFetched)
    setModelId(nextModel)
    persistExisting({ enabledModels: nextEnabled, fetchedModels: nextFetched, modelId: nextModel })
  }

  const activateModel = (m: string) => {
    const nextEnabled = Array.from(new Set([...enabledModels, m]))
    setEnabledModels(nextEnabled)
    setModelId(m)
    persistExisting({ enabledModels: nextEnabled, modelId: m })
    if (!isNew && provider) {
      controller.selectProviderModel(provider.id, m)
    }
    setJustSetDefaultId(m)
    if (defaultToastTimerRef.current !== null) window.clearTimeout(defaultToastTimerRef.current)
    defaultToastTimerRef.current = window.setTimeout(() => {
      setJustSetDefaultId(null)
      defaultToastTimerRef.current = null
    }, 1350)
  }

  const pullModels = async () => {
    const reqId = ++pullReqSeqRef.current
    setFetching(true)
    setFetchFailed(false)
    try {
      const list = await fetchProviderModels({
        protocol,
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
        modelId: modelId.trim(),
      })
      if (reqId !== pullReqSeqRef.current) return
      setFetchedModels(list)
      const nextModel = modelId.trim() || list[0] || ''
      const nextEnabled = enabledModels.length > 0 ? enabledModels : nextModel ? [nextModel] : []
      if (!modelId.trim() && nextModel) setModelId(nextModel)
      if (enabledModels.length === 0 && nextEnabled.length > 0) setEnabledModels(nextEnabled)
      persistExisting({ fetchedModels: list, modelId: nextModel, enabledModels: nextEnabled })
    } catch {
      if (reqId !== pullReqSeqRef.current) return
      setFetchFailed(true)
    } finally {
      if (reqId === pullReqSeqRef.current) setFetching(false)
    }
  }

  const buildProfileDraft = () => {
    const finalModel = modelId.trim() || enabledModels[0] || fetchedModels[0] || ''
    const finalEnabled = Array.from(new Set([...enabledModels, ...(finalModel ? [finalModel] : [])]))
    return {
      id: provider?.id,
      builtin: provider?.builtin,
      name: provider?.builtin ? provider.name : name.trim() || copy.providerNewDefaultName,
      protocol,
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim(),
      modelId: finalModel,
      enabledModels: finalEnabled,
      fetchedModels,
      modelConfigs,
      enabledForFallback,
    }
  }

  const saveOnly = () => {
    controller.saveProviderProfile(buildProfileDraft())
    onDone()
  }

  const saveAndActivate = () => {
    const saved = controller.saveProviderProfile(buildProfileDraft())
    controller.activateProviderProfile(saved.id)
    onDone()
  }

  const saveModelConfig = (origId: string, nextId: string, cfg: ModelDetailConfig) => {
    const trimmedId = nextId.trim() || origId
    const nextConfigs = { ...modelConfigs }
    if (trimmedId !== origId) delete nextConfigs[origId]
    nextConfigs[trimmedId] = cfg
    const nextEnabled = enabledModels.map((x) => (x === origId ? trimmedId : x))
    const nextFetched = fetchedModels.map((x) => (x === origId ? trimmedId : x))
    const nextModel = modelId === origId ? trimmedId : modelId
    setModelConfigs(nextConfigs)
    setEnabledModels(nextEnabled)
    setFetchedModels(nextFetched)
    setModelId(nextModel)
    persistExisting({
      modelConfigs: nextConfigs,
      enabledModels: nextEnabled,
      fetchedModels: nextFetched,
      modelId: nextModel,
    })
    setEditingModelId(null)
  }

  if (editingModelId !== null) {
    return (
      <ModelConfigPage
        providerName={provider?.name || name || copy.providerAddBtn}
        modelId={editingModelId}
        protocol={protocol}
        baseUrl={baseUrl}
        apiKey={apiKey}
        readonlyId={Boolean(provider?.builtin)}
        initialConfig={modelConfigs[editingModelId]}
        copy={copy}
        onBack={() => setEditingModelId(null)}
        onSave={(nextId, cfg) => saveModelConfig(editingModelId, nextId, cfg)}
      />
    )
  }

  const canSave = provider?.builtin ? true : Boolean(name.trim() || baseUrl.trim() || apiKey.trim())
  const canActivate = Boolean(
    apiKey.trim() && (modelId.trim() || enabledModels.length > 0) && (!needsBase || baseUrl.trim()),
  )

  return (
    <div className="nv-card-detail-view nv-settings-subview">
      <NvSubpageBar
        backLabel={copy.meRowConnectTitle}
        onBack={onDone}
        title={provider ? provider.name : copy.providerAddBtn}
        trailing={
          <NvButton variant="primary" disabled={!canSave} onClick={saveOnly}>
            {copy.providerSaveBtn}
          </NvButton>
        }
      />
      <div ref={scrollBodyRef} className="nv-stage-body nv-settings-scroll">
        <NvSection>
          {!provider?.builtin && (
            <ProviderPresetGrid
              isNew={isNew}
              expanded={presetExpanded}
              onToggleExpanded={() => setPresetExpanded((v) => !v)}
              baseUrl={baseUrl}
              protocol={protocol}
              apiKey={apiKey}
              copy={copy}
              onSelectPreset={({ name: nextName, protocol: nextProto, baseUrl: nextBase, apiKey: nextKey, hostChanged }) => {
                pullReqSeqRef.current++
                setFetching(false)
                setName(nextName)
                setProtocol(nextProto)
                setBaseUrl(nextBase)
                if (hostChanged) {
                  setApiKey('')
                  setModelId('')
                  setEnabledModels([])
                  setModelConfigs({})
                }
                setFetchedModels([])
                persistExisting({
                  name: nextName,
                  protocol: nextProto,
                  baseUrl: nextBase,
                  apiKey: nextKey,
                  fetchedModels: [],
                  ...(hostChanged ? { modelId: '', enabledModels: [], modelConfigs: {} } : {}),
                })
              }}
            />
          )}
          {!provider?.builtin && (
            <NvInputRow
              label={copy.providerNameLabel}
              value={name}
              placeholder={copy.providerNewDefaultName}
              onChange={(v) => {
                setName(v)
                persistExisting({ name: v })
              }}
            />
          )}
          {!provider?.builtin && (
            <NvSettingField label={copy.protocolLabel}>
              <div className="nv-proto-grid">
                {protocols.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`nv-proto-btn ${protocol === opt.id ? 'nv-proto-btn--active' : ''}`}
                    onClick={() => {
                      setProtocol(opt.id)
                      setFetchedModels([])
                      persistExisting({ protocol: opt.id, fetchedModels: [] })
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </NvSettingField>
          )}
          {needsBase && (
            <NvInputRow
              label={copy.baseUrlLabel}
              value={baseUrl}
              placeholder="https://..."
              onChange={(v) => {
                setBaseUrl(v)
                persistExisting({ baseUrl: v })
              }}
            />
          )}
          <NvInputRow
            label={copy.apiKeyLabel}
            type="password"
            value={apiKey}
            placeholder="sk-..."
            onChange={(v) => {
              setApiKey(v)
              persistExisting({ apiKey: v })
            }}
          />
          <NvSwitchRow
            title={copy.providerUseForFallback}
            checked={enabledForFallback}
            onChange={(next) => {
              setEnabledForFallback(next)
              persistExisting({ enabledForFallback: next })
            }}
          />
        </NvSection>
        {isDeepSeekProvider && (
          <div className="nv-provider-guide">
            <div className="nv-provider-guide-head">{copy.deepseekGuideHeading}</div>
            <p className="nv-provider-guide-line">
              {copy.deepseekGuideStep1Prefix}
              <button
                type="button"
                className="nv-provider-guide-link"
                onClick={() => nativeOpenExternalUrl('https://platform.deepseek.com')}
              >
                {copy.deepseekGuidePlatformLink}
              </button>
              {copy.deepseekGuideStep1Suffix}
            </p>
            <p className="nv-provider-guide-line">{copy.deepseekGuideStep2}</p>
            <p className="nv-provider-guide-line">{copy.deepseekGuideStep3}</p>
            <p className="nv-provider-guide-ask">
              <span>{copy.deepseekGuideAskPrefix}</span>
              <button
                type="button"
                className="nv-provider-guide-link"
                onClick={() => {
                  void copyGuidePrompt()
                }}
              >
                {guideCopied ? copy.deepseekGuideCopiedNotice : copy.deepseekGuideCopyPromptLink}
              </button>
            </p>
          </div>
        )}

        <NvSection
          caption={copy.providerModelsCaption}
          trailing={
            <NvButton
              variant="secondary"
              disabled={fetching || !apiKey.trim() || (needsBase && !baseUrl.trim())}
              onClick={() => {
                void pullModels()
              }}
            >
              {fetching ? copy.fetchingModelsBtn : copy.fetchModelsBtn}
            </NvButton>
          }
        >
          <NvInputRow
            label={copy.providerAddModelLabel}
            value={modelDraft}
            onChange={setModelDraft}
            trailing={
              <NvButton
                variant="secondary"
                disabled={!modelDraft.trim()}
                onClick={addManualModel}
              >
                <PlusIcon size={12} />
                <span>{copy.providerAddModelShort}</span>
              </NvButton>
            }
          />
          {fetchFailed && (
            <NvSettingField>
              <span className="nv-inline-error">{copy.phaseError}</span>
            </NvSettingField>
          )}
          {allModels.length > 0 && (
            <ProviderModelList
              allModels={allModels}
              enabledModels={enabledModels}
              modelId={modelId}
              isNew={isNew}
              isBuiltin={Boolean(provider?.builtin)}
              liveModelId={sim.liveEndpoint.modelId}
              liveBaseUrl={sim.liveEndpoint.baseUrl}
              baseUrl={baseUrl}
              protocol={protocol}
              modelConfigs={modelConfigs}
              justSetDefaultId={justSetDefaultId}
              copy={copy}
              inferWindowLabel={inferWindowLabel}
              onToggleEnabled={toggleModelEnabled}
              onActivate={activateModel}
              onEdit={(m) => {
                savedScrollTopRef.current = scrollBodyRef.current?.scrollTop ?? 0
                setEditingModelId(m)
              }}
              onRemove={removeModel}
            />
          )}
        </NvSection>

        <NvSection>
          <NvSettingField>
            <div className="nv-console-row">
              <NvButton variant="primary" disabled={!canSave} onClick={saveOnly}>
                {copy.providerSaveBtn}
              </NvButton>
              <NvButton variant="secondary" disabled={!canActivate} onClick={saveAndActivate}>
                {copy.providerSetDefault}
              </NvButton>
              {!isNew && provider && !provider.builtin && (
                <NvButton
                  variant="secondary"
                  onClick={() => {
                    controller.deleteProviderProfile(provider.id)
                    onDone()
                  }}
                >
                  <TrashIcon size={13} />
                  <span>{copy.providerDelete}</span>
                </NvButton>
              )}
            </div>
          </NvSettingField>
        </NvSection>
      </div>
    </div>
  )
}

function ExportPage({ sim, copy, controller }: PageProps) {
  const chatImportRef = useRef<HTMLInputElement | null>(null)
  const cardImportRef = useRef<HTMLInputElement | null>(null)
  const backupImportRef = useRef<HTMLInputElement | null>(null)
  const [notice, setNotice] = useState({ text: '', error: false })
  const setImportNotice = (text: string, error = false) => setNotice({ text, error })
  const [pendingImportChats, setPendingImportChats] = useState<ImportedConversation[] | null>(null)
  const [selectedChatIds, setSelectedChatIds] = useState<string[]>([sim.activeSessionId])
  const [selectedCardIds, setSelectedCardIds] = useState<string[]>(() => sim.cards.map((c) => c.id))

  const toggleChat = (id: string) =>
    setSelectedChatIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  const toggleCard = (id: string) =>
    setSelectedCardIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))

  const readJsonFile = (file: File | undefined, onText: (raw: string) => void) => {
    if (!file) return
    const reader = new FileReader()
    setImportNotice(copy.importParsingNotice)
    reader.onerror = () => setImportNotice(copy.importInvalidFile, true)
    reader.onload = () => {
      if (typeof reader.result === 'string') onText(reader.result)
    }
    reader.readAsText(file)
  }

  return (
    <>
      <input
        ref={chatImportRef}
        type="file"
        accept=".zip,.json,.jsonl,.md,.txt,application/zip,application/json,text/markdown,text/plain"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          setImportNotice(copy.importParsingNotice)
          void controller.parseLegacyConversationFile(file).then((res) => {
            if (res.ok && res.conversations.length > 0) {
              setImportNotice('')
              setPendingImportChats(res.conversations)
            } else {
              setImportNotice(copy.importInvalidFile)
            }
          })
        }}
      />
      {pendingImportChats && (
        <ConversationImportPicker
          conversations={pendingImportChats}
          copy={copy}
          onCancel={() => setPendingImportChats(null)}
          onConfirm={(selected) => {
            setPendingImportChats(null)
            void controller.commitImportedConversations(selected).then((res) => {
              setImportNotice(
                res.ok
                  ? copy.importLegacyChatsSuccess.replace('{count}', String(res.count))
                  : copy.chatImportStorageFailure,
              )
            })
          }}
        />
      )}
      <input
        ref={cardImportRef}
        type="file"
        accept=".zip,.novex.zip,.json,application/zip,application/json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          setImportNotice(`${file.name}…`)
          void controller.importCardFile(file).then((res) => {
            setImportNotice(
              res.ok
                ? `${copy.importCardsSuccess} (${res.count})`
                : res.error || copy.importInvalidFile,
            )
          })
        }}
      />
      <input
        ref={backupImportRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          readJsonFile(e.target.files?.[0], async (raw) => {
            const res = await controller.importFullBackupJson(raw)
            if (res.ok) setImportNotice(copy.importBackupSuccess)
            else if (res.preferencesError === 'preferences') setImportNotice(copy.importPreferencesFailed, true)
            else if (res.preferencesError === 'unconfirmed') setImportNotice(copy.importUnconfirmed, true)
            else if (res.preferencesError === 'rollback') setImportNotice(copy.importUndoFailed, true)
            else setImportNotice(res.storageError ? copy.importBackupWriteFailed : copy.importInvalidFile, true)
          })
          e.target.value = ''
        }}
      />
      {notice.text && <NvNotice error={notice.error}>{notice.text}</NvNotice>}

      <NvSection
        caption={copy.exportCurrentChatSection}
        trailing={
          <span className="nv-list-row-status">
            {copy.exportSelectedCount
              .replace('{selected}', String(selectedChatIds.length))
              .replace('{total}', String(sim.sessions.length))}
          </span>
        }
      >
        <div className="nv-export-toolbar">
          <NvButton variant="ghost" onClick={() => setSelectedChatIds([sim.activeSessionId])}>
            {copy.exportSelectCurrentOnly}
          </NvButton>
          <NvButton
            variant="ghost"
            onClick={() =>
              setSelectedChatIds((prev) =>
                prev.length === sim.sessions.length ? [] : sim.sessions.map((s) => s.id),
              )
            }
          >
            {copy.sessionSelectAll}
          </NvButton>
        </div>
        <div className="nv-export-pick-list">
          {sim.sessions.map((s) => {
            const checked = selectedChatIds.includes(s.id)
            return (
              <button
                key={s.id}
                type="button"
                className={`nv-export-pick-row ${checked ? 'nv-export-pick-row--on' : ''}`}
                onClick={() => toggleChat(s.id)}
              >
                <span className={`nv-session-check ${checked ? 'nv-session-check--checked' : ''}`}>
                  {checked && <CheckIcon size={10} />}
                </span>
                <span className="nv-export-pick-title">{s.title}</span>
                <span className="nv-list-row-status">{s.messageCount}</span>
              </button>
            )
          })}
        </div>
        <NvSettingField>
          <div className="nv-console-row">
            <NvButton
              variant="secondary"
              disabled={selectedChatIds.length === 0}
              onClick={() => controller.exportSelectedChats(selectedChatIds, 'markdown')}
            >
              {copy.previewExportMd}
            </NvButton>
            <NvButton
              variant="secondary"
              disabled={selectedChatIds.length === 0}
              onClick={() => controller.exportSelectedChats(selectedChatIds, 'json')}
            >
              {copy.previewExportJson}
            </NvButton>
            <NvButton variant="secondary" onClick={() => chatImportRef.current?.click()}>
              {copy.importLegacyChatsBtn}
            </NvButton>
          </div>
        </NvSettingField>
      </NvSection>

      <NvSection
        caption={copy.exportCardsSection}
        trailing={
          <span className="nv-list-row-status">
            {copy.exportSelectedCount
              .replace('{selected}', String(selectedCardIds.filter((id) => sim.cards.some((c) => c.id === id)).length))
              .replace('{total}', String(sim.cards.length))}
          </span>
        }
      >
        {sim.cards.length > 0 && (
          <>
            <div className="nv-export-toolbar">
              <NvButton
                variant="ghost"
                onClick={() =>
                  setSelectedCardIds((prev) =>
                    prev.length === sim.cards.length ? [] : sim.cards.map((c) => c.id),
                  )
                }
              >
                {copy.sessionSelectAll}
              </NvButton>
            </div>
            <div className="nv-export-pick-list">
              {sim.cards.map((c) => {
                const checked = selectedCardIds.includes(c.id)
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`nv-export-pick-row ${checked ? 'nv-export-pick-row--on' : ''}`}
                    onClick={() => toggleCard(c.id)}
                  >
                    <span className={`nv-session-check ${checked ? 'nv-session-check--checked' : ''}`}>
                      {checked && <CheckIcon size={10} />}
                    </span>
                    <span className="nv-export-pick-title">{c.name}</span>
                    <span className="nv-list-row-status">
                      {c.kind === 'world' ? copy.cardTabWorlds : copy.cardTabCharacters}
                    </span>
                  </button>
                )
              })}
            </div>
          </>
        )}
        <NvSettingField>
          <div className="nv-console-row">
            <NvButton
              variant="secondary"
              disabled={sim.cards.length === 0 || selectedCardIds.length === 0}
              onClick={() => controller.exportCardsJson(selectedCardIds)}
            >
              {copy.exportSelectedCardsBtn}
            </NvButton>
            <NvButton variant="secondary" onClick={() => cardImportRef.current?.click()}>
              {copy.importCardsJsonBtn}
            </NvButton>
          </div>
        </NvSettingField>
      </NvSection>

      <NvSection
        caption={copy.exportFullBackupSection}
        trailing={
          <span className="nv-list-row-status">
            {copy.exportSummaryCounts
              .replace('{sessions}', String(sim.sessions.length))
              .replace('{cards}', String(sim.cards.length))}
          </span>
        }
      >
        <NvSettingField>
          <div className="nv-console-row">
            <NvButton variant="primary" onClick={() => controller.exportFullBackupJson()}>
              {copy.exportFullBackupBtn}
            </NvButton>
            <NvButton variant="secondary" onClick={() => backupImportRef.current?.click()}>
              {copy.importFullBackupBtn}
            </NvButton>
          </div>
        </NvSettingField>
      </NvSection>
    </>
  )
}

function UsagePage({ sim, copy, controller }: PageProps) {
  const ledger = sim.usageLedger
  const rows = Object.entries(ledger.byProvider)
  return (
    <>
      <NvSection
        caption={copy.usageHeading}
        trailing={
          <NvButton variant="ghost" onClick={controller.resetUsageLedger}>
            {copy.usageReset}
          </NvButton>
        }
      >
        <NvSettingField>
          <div className="nv-usage-grid">
            <div className="nv-usage-cell">
              <span className="nv-usage-label">{copy.usageInput}</span>
              <strong className="nv-usage-val">{ledger.totalInputTokens.toLocaleString()}</strong>
            </div>
            <div className="nv-usage-cell">
              <span className="nv-usage-label">{copy.ctxCachedLabel}</span>
              <strong className="nv-usage-val nv-usage-val--accent">
                {ledger.totalInputTokens > 0
                  ? `${Math.round(((ledger.totalCachedInputTokens ?? 0) / ledger.totalInputTokens) * 100)}% (${(ledger.totalCachedInputTokens ?? 0).toLocaleString()})`
                  : '0%'}
              </strong>
            </div>
            <div className="nv-usage-cell">
              <span className="nv-usage-label">{copy.usageOutput}</span>
              <strong className="nv-usage-val">{ledger.totalOutputTokens.toLocaleString()}</strong>
            </div>
            <div className="nv-usage-cell">
              <span className="nv-usage-label">{copy.usageTurns}</span>
              <strong className="nv-usage-val">{ledger.totalTurns.toLocaleString()}</strong>
            </div>
          </div>
        </NvSettingField>
      </NvSection>

      {rows.length > 0 && (
        <NvSection caption={copy.usageByProvider}>
          {rows.map(([id, row]) => {
            const pct = row.inputTokens > 0 ? Math.round(((row.cachedInputTokens ?? 0) / row.inputTokens) * 100) : 0
            return (
              <NvSettingField key={id} label={row.label} valueLabel={`${row.turns}`}>
                <div className="nv-usage-inline">
                  <span>
                    {copy.usageInput} {row.inputTokens.toLocaleString()}
                  </span>
                  <span className="nv-usage-val--accent">
                    {copy.ctxCachedLabel} {pct}% ({(row.cachedInputTokens ?? 0).toLocaleString()})
                  </span>
                  <span>
                    {copy.usageOutput} {row.outputTokens.toLocaleString()}
                  </span>
                </div>
              </NvSettingField>
            )
          })}
        </NvSection>
      )}

      <NvSection caption={copy.ctxCacheRulesTitle}>
        <NvSettingField>
          <ul className="nv-ctx-rules-list">
            <li>{copy.ctxBustReasonSystemPrompt}</li>
            <li>{copy.ctxBustReasonCardsPersona}</li>
            <li>{copy.ctxBustReasonHistoryEdit}</li>
            <li>{copy.ctxBustReasonModelSwitch}</li>
          </ul>
        </NvSettingField>
      </NvSection>
    </>
  )
}

function DefaultsPage({ sim, copy, controller }: PageProps) {
  const [draft, setDraft] = useState(sim.globalSoul)
  const [savedNotice, setSavedNotice] = useState(false)
  const dirty = JSON.stringify(draft) !== JSON.stringify(sim.globalSoul)
  return (
    <NvSection hint={copy.globalPromptScopeHint}>
      <NvInputRow
        label={copy.soulAssistantName}
        value={draft.assistantName}
        onChange={(assistantName) => {
          setDraft({ ...draft, assistantName })
          setSavedNotice(false)
        }}
      />
      <NvSettingField label={copy.soulReplyLanguage}>
        <NvSegmented
          value={draft.replyLanguage}
          options={[
            { id: 'auto', label: copy.soulLanguageAuto },
            { id: 'zh', label: copy.soulLanguageZh },
            { id: 'en', label: copy.soulLanguageEn },
          ]}
          onChange={(replyLanguage) => {
            setDraft({ ...draft, replyLanguage })
            setSavedNotice(false)
          }}
        />
      </NvSettingField>
      <NvSettingField label={copy.soulSystemPrompt}>
        <textarea
          className="nv-console-input"
          rows={5}
          value={draft.systemPrompt}
          aria-label={copy.soulSystemPrompt}
          onChange={(e) => {
            setDraft({ ...draft, systemPrompt: e.target.value })
            setSavedNotice(false)
          }}
        />
      </NvSettingField>
      <NvSettingField>
        <div className="nv-prompt-save-row">
          <NvButton
            variant="primary"
            disabled={!dirty}
            onClick={() => {
              controller.updateGlobalSoul(draft)
              setSavedNotice(true)
              window.setTimeout(() => setSavedNotice(false), 2400)
            }}
          >
            {copy.previewPromptApply}
          </NvButton>
          <NvButton
            variant="ghost"
            onClick={() => {
              controller.resetGlobalSoul()
              setDraft(controller.getSnapshot().globalSoul)
              setSavedNotice(true)
              window.setTimeout(() => setSavedNotice(false), 2400)
            }}
          >
            {copy.soulReset}
          </NvButton>
          {savedNotice && <span className="nv-list-row-status">{copy.globalPromptSavedToast}</span>}
        </div>
      </NvSettingField>
    </NvSection>
  )
}

function BackgroundPage({ sim, copy, controller, locale }: PageProps & { locale: Locale }) {
  const [feedback, setFeedback] = useState<keyof LocaleCopy | null>(null)
  const permMap = {
    default: 'permissionDefault',
    denied: 'permissionDenied',
    granted: 'permissionGranted',
    unsupported: 'permissionUnsupported',
  } as const
  const test = async () => {
    const perm =
      sim.notificationPermission === 'default'
        ? await controller.requestNotificationPermission()
        : sim.notificationPermission
    if (perm !== 'granted') {
      setFeedback(permMap[perm])
      return
    }
    setFeedback(controller.sendTestNotification() ? 'permissionGranted' : 'phaseError')
  }
  const permKey = feedback ?? permMap[sim.notificationPermission]
  const permIsWarn = permKey === 'permissionDenied' || permKey === 'permissionUnsupported' || permKey === 'phaseError'
  return (
    <>
    <NvSection>
      <NvSwitchRow
        title={copy.backgroundKeepAlive}
        checked={sim.backgroundPolicy.keepAliveEnabled}
        onChange={(keepAliveEnabled) => controller.updateBackgroundPolicy({ keepAliveEnabled })}
      />
      <NvSwitchRow
        title={copy.backgroundNotify}
        checked={sim.backgroundPolicy.notifyOnReplyDone}
        onChange={(notifyOnReplyDone) => controller.updateBackgroundPolicy({ notifyOnReplyDone })}
      />
      <NvSettingField
        label={copy.notificationPermissionLabel}
        valueLabel={permIsWarn ? undefined : copy[permKey]}
      >
        {permIsWarn && <span className="nv-inline-error">{copy[permKey]}</span>}
        <div className="nv-console-row">
          <NvButton
            variant="primary"
            onClick={async () => setFeedback(permMap[await controller.requestNotificationPermission()])}
          >
            {copy.notificationRequest}
          </NvButton>
          <NvButton onClick={() => void test()}>{copy.notificationTest}</NvButton>
        </div>
      </NvSettingField>
    </NvSection>
    <QuietHoursSection locale={locale} />
    </>
  )
}

const NOVEX_REPO_URL = 'https://github.com/ccbili30-collab/novex-mobile'
const NOVEX_RELEASES_URL = 'https://github.com/ccbili30-collab/novex-mobile/releases'
const NOVEX_RELEASES_API = 'https://api.github.com/repos/ccbili30-collab/novex-mobile/releases/latest'

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0)
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

function inferSmartDefaults(modelId: string, protocol: ApiProtocol, baseUrl: string): Required<Pick<ModelDetailConfig, 'contextWindow' | 'maxOutputTokens' | 'inputModalities' | 'supportsStructuredOutput' | 'supportsNativeWebSearch' | 'supportsMidConversationSystem' | 'reasoningLevels'>> {
  const m = modelId.toLowerCase()
  const caps = resolveModelCapabilities(protocol, modelId, false, baseUrl)
  const { contextWindow, maxOutputTokens } = inferFlagshipModelLimits(modelId, protocol)
  const hasVision = m.includes('gpt-4') || m.includes('gpt-5') || m.includes('gpt-6') || m.includes('claude') || m.includes('gemini') || m.includes('vision') || m.includes('vl') || m.includes('mimo') || m.includes('kimi-k2.5')
  const inputModalities: ModelInputModality[] = hasVision ? ['text', 'image'] : ['text']
  const reasoningLevels = caps.supportsThinkingEffort
    ? ['disabled', 'low', 'medium', 'high']
    : caps.supportsThinkingToggle
      ? ['disabled', 'enabled']
      : []
  return {
    contextWindow,
    maxOutputTokens,
    inputModalities,
    supportsStructuredOutput: !m.includes('reasoner'),
    supportsNativeWebSearch: m.includes('deepseek') || protocol === 'google-gemini' || m.includes('gemini'),
    supportsMidConversationSystem: protocol !== 'anthropic',
    reasoningLevels,
  }
}

function ModelConfigPage({
  providerName,
  modelId,
  protocol,
  baseUrl,
  apiKey,
  readonlyId,
  initialConfig,
  copy,
  onBack,
  onSave,
}: {
  providerName: string
  modelId: string
  protocol: ApiProtocol
  baseUrl: string
  apiKey: string
  readonlyId: boolean
  initialConfig?: ModelDetailConfig
  copy: LocaleCopy
  onBack: () => void
  onSave: (nextModelId: string, cfg: ModelDetailConfig) => void
}) {
  const smart = inferSmartDefaults(modelId, protocol, baseUrl)
  const modelCaps = resolveModelCapabilities(protocol, modelId, false, baseUrl)
  const tempInfo = getOfficialTemperaturePresets(modelId, protocol)
  const [probedSnapshot, setProbedSnapshot] = useState<import('../bridge/protocol').ModelProbedSnapshot | undefined>(
    initialConfig?.probedSnapshot,
  )
  const [smartConfig, setSmartConfig] = useState(
    initialConfig?.smartConfig !== false,
  )
  const [idDraft, setIdDraft] = useState(modelId)
  const [ctxDraft, setCtxDraft] = useState(String(initialConfig?.contextWindow ?? smart.contextWindow))
  const [maxOutDraft, setMaxOutDraft] = useState(String(initialConfig?.maxOutputTokens ?? smart.maxOutputTokens))
  const [tempDraft, setTempDraft] = useState<number>(
    typeof initialConfig?.temperature === 'number' ? initialConfig.temperature : tempInfo.defaultTemp,
  )
  const [advOpen, setAdvOpen] = useState(false)
  const [modalities, setModalities] = useState<ModelInputModality[]>(
    initialConfig?.inputModalities ?? smart.inputModalities,
  )
  const [nativeSearch, setNativeSearch] = useState(
    initialConfig?.supportsNativeWebSearch ?? smart.supportsNativeWebSearch,
  )
  const [supportsTools, setSupportsTools] = useState(
    initialConfig?.supportsTools ?? true,
  )
  const [thinkingDialect, setThinkingDialect] = useState<ThinkingControlDialect>(
    initialConfig?.thinkingDialect ?? 'auto',
  )
  const [levels, setLevels] = useState<string[]>(initialConfig?.reasoningLevels ?? smart.reasoningLevels)
  const [levelDraft, setLevelDraft] = useState('')
  const [probing, setProbing] = useState(false)
  const [probeError, setProbeError] = useState<string | null>(null)

  const formatProbeSummary = (snap: import('../bridge/protocol').ModelProbedSnapshot): string => {
    const dialectLabelMap: Record<ThinkingControlDialect, string> = {
      auto: copy.thinkingDialectAuto,
      reasoning_effort: copy.thinkingDialectEffort,
      enable_thinking: copy.thinkingDialectEnable,
      thinking_disabled: copy.thinkingDialectDisabled,
      openrouter_reasoning: 'OpenRouter reasoning',
      none: copy.thinkingDialectNone,
    }
    const ctxK = snap.contextWindow >= 1000 ? `${Math.round(snap.contextWindow / 1000)}K` : String(snap.contextWindow)
    return [
      `${ctxK} ctx`,
      snap.inputModalities.includes('image') ? copy.modelProbeVisionYes : copy.modelProbeVisionNo,
      snap.supportsTools ? copy.modelProbeToolsYes : copy.modelProbeToolsNo,
      snap.supportsNativeWebSearch ? copy.modelProbeSearchYes : copy.modelProbeSearchNo,
      `${copy.modelThinkingDialectLabel}: ${dialectLabelMap[snap.thinkingDialect]}`,
    ].join(' · ')
  }

  const applySnapshot = (snap: import('../bridge/protocol').ModelProbedSnapshot) => {
    setCtxDraft(String(snap.contextWindow))
    setMaxOutDraft(String(snap.maxOutputTokens))
    setTempDraft(snap.temperature)
    setModalities(snap.inputModalities)
    setNativeSearch(snap.supportsNativeWebSearch)
    setSupportsTools(snap.supportsTools)
    setThinkingDialect(snap.thinkingDialect)
    setLevels(snap.reasoningLevels)
  }

  const toggleModality = (mod: ModelInputModality) => {
    if (mod === 'text') return
    setSmartConfig(false)
    setModalities((prev) => (prev.includes(mod) ? prev.filter((x) => x !== mod) : [...prev, mod]))
  }

  const addLevel = () => {
    const trimmed = levelDraft.trim()
    if (!trimmed || levels.includes(trimmed)) return
    setSmartConfig(false)
    setLevels((prev) => [...prev, trimmed])
    setLevelDraft('')
  }

  const runProbe = async () => {
    setProbing(true)
    setProbeError(null)
    const targetModelId = idDraft.trim() || modelId
    const res = await probeModelCapabilities({
      protocol,
      baseUrl,
      apiKey,
      modelId: targetModelId,
    })
    setProbing(false)
    if (!res.ok) {
      setProbeError(res.errorMessage || copy.modelProbeFailed)
      return
    }
    const probedModalities: ModelInputModality[] = res.supportsVision
      ? Array.from(new Set([...smart.inputModalities.filter((m) => m !== 'image'), 'image']))
      : smart.inputModalities.filter((m) => m !== 'image')
    const snap: import('../bridge/protocol').ModelProbedSnapshot = {
      probedAtMs: Date.now(),
      contextWindow: res.contextWindow ?? smart.contextWindow,
      maxOutputTokens: res.maxOutputTokens ?? smart.maxOutputTokens,
      temperature: tempInfo.defaultTemp,
      inputModalities: probedModalities,
      supportsNativeWebSearch: res.supportsNativeWebSearch,
      supportsTools: res.supportsTools,
      thinkingDialect: res.thinkingDialect,
      reasoningLevels: smart.reasoningLevels,
    }
    setProbedSnapshot(snap)
    applySnapshot(snap)
    setSmartConfig(true)
  }

  const handleSave = () => {
    const parsedCtx = Math.max(4096, Number(ctxDraft.replace(/[^\d]/g, '')) || smart.contextWindow)
    const parsedOut = Math.max(256, Number(maxOutDraft.replace(/[^\d]/g, '')) || smart.maxOutputTokens)
    onSave(idDraft.trim() || modelId, {
      smartConfig: Boolean(probedSnapshot && smartConfig),
      probedSnapshot,
      contextWindow: parsedCtx,
      maxOutputTokens: parsedOut,
      temperature: Number(Math.max(0, Math.min(modelCaps.temperatureMax, tempDraft)).toFixed(2)),
      inputModalities: modalities,
      supportsNativeWebSearch: nativeSearch,
      supportsVision: modalities.includes('image'),
      supportsTools,
      thinkingDialect,
      reasoningLevels: levels,
    })
  }

  const modOptions: { id: ModelInputModality; label: string; locked?: boolean }[] = [
    { id: 'text', label: copy.modalityText, locked: true },
    { id: 'image', label: copy.modalityImage },
    { id: 'pdf', label: copy.modalityPdf },
  ]

  return (
    <div className="nv-card-detail-view nv-settings-subview">
      <NvSubpageBar
        backLabel={providerName}
        onBack={onBack}
        title={copy.modelEditTitle}
        trailing={
          <NvButton variant="primary" onClick={handleSave}>
            {copy.providerSaveBtn}
          </NvButton>
        }
      />
      <div className="nv-stage-body nv-settings-scroll">
        <NvSection>
          {probedSnapshot ? (
            <>
              <NvSwitchRow
                title={copy.modelSmartConfig}
                description={smartConfig ? formatProbeSummary(probedSnapshot) : copy.modelSmartConfigCustomDesc}
                checked={smartConfig}
                onChange={(next) => {
                  setSmartConfig(next)
                  if (next) applySnapshot(probedSnapshot)
                }}
              />
              <NvSettingField>
                <div className="nv-console-row">
                  <NvButton
                    variant="ghost"
                    disabled={probing || !apiKey.trim()}
                    onClick={() => void runProbe()}
                  >
                    <SparkIcon size={12} />
                    <span>{probing ? copy.modelProbingBtn : copy.modelReprobeBtn}</span>
                  </NvButton>
                </div>
                {probeError && <span className="nv-inline-error">{probeError}</span>}
              </NvSettingField>
            </>
          ) : (
            <NvSettingField>
              <div className="nv-console-row">
                <NvButton
                  variant="primary"
                  disabled={probing || !apiKey.trim()}
                  onClick={() => void runProbe()}
                >
                  <SparkIcon size={12} />
                  <span>{probing ? copy.modelProbingBtn : copy.modelProbeBtn}</span>
                </NvButton>
              </div>
              <span className="nv-setting-hint">{copy.modelProbeHint}</span>
              {probeError && <span className="nv-inline-error">{probeError}</span>}
            </NvSettingField>
          )}
          <NvInputRow
            label={copy.modelIdLabel}
            value={idDraft}
            onChange={(v) => {
              if (!readonlyId) setIdDraft(v)
            }}
          />
          <NvInputRow
            label={copy.modelContextWindow}
            value={ctxDraft}
            onChange={(v) => {
              setSmartConfig(false)
              setCtxDraft(v)
            }}
          />
          <NvInputRow
            label={copy.modelMaxOutput}
            value={maxOutDraft}
            onChange={(v) => {
              setSmartConfig(false)
              setMaxOutDraft(v)
            }}
          />
          <NvSliderRow
            label={copy.sessionTempLabel}
            valueLabel={modelCaps.supportsTemperature ? tempDraft.toFixed(2) : copy.tempLockedByModel}
            min={0}
            max={modelCaps.temperatureMax}
            step={0.05}
            value={Math.min(modelCaps.temperatureMax, tempDraft)}
            disabled={!modelCaps.supportsTemperature}
            onChange={(next) => {
              if (!modelCaps.supportsTemperature) return
              setSmartConfig(false)
              setTempDraft(next)
            }}
          />
          {modelCaps.supportsTemperature && (
            <NvSettingField>
              <div className="nv-model-edit-pills">
                {tempInfo.presets.map((preset) => {
                  const active = Math.abs(tempDraft - preset.value) < 0.02
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      className={`nv-cap-pill ${active ? 'nv-cap-pill--on' : ''}`}
                      onClick={() => {
                        setSmartConfig(false)
                        setTempDraft(preset.value)
                      }}
                    >
                      {active && <CheckIcon size={11} />}
                      <span>{preset.label}</span>
                    </button>
                  )
                })}
              </div>
            </NvSettingField>
          )}
        </NvSection>

        <NvSection>
          <button
            type="button"
            className="nv-advanced-toggle"
            aria-expanded={advOpen}
            onClick={() => setAdvOpen((v) => !v)}
          >
            <ChevronIcon size={13} rotated={advOpen} />
            <span>{copy.modelAdvancedToggle}</span>
          </button>

          {advOpen && (
            <>
              <NvSettingField label={copy.modelInputTypes}>
                <div className="nv-model-edit-pills">
                  {modOptions.map((opt) => {
                    const on = modalities.includes(opt.id)
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={opt.locked}
                        className={`nv-cap-pill ${on ? 'nv-cap-pill--on' : ''}`}
                        onClick={() => toggleModality(opt.id)}
                      >
                        {on && <CheckIcon size={11} />}
                        <span>{opt.label}</span>
                      </button>
                    )
                  })}
                </div>
              </NvSettingField>

              <NvSettingField label={copy.modelCapabilities}>
                <div className="nv-model-edit-pills">
                  <button
                    type="button"
                    className={`nv-cap-pill ${nativeSearch ? 'nv-cap-pill--on' : ''}`}
                    onClick={() => {
                      setSmartConfig(false)
                      setNativeSearch((v) => !v)
                    }}
                  >
                    {nativeSearch && <CheckIcon size={11} />}
                    <span>{copy.capNativeWebSearch}</span>
                  </button>
                </div>
              </NvSettingField>

              <NvSettingField label={copy.modelThinkingDialectLabel}>
                <div className="nv-model-edit-pills">
                  {(
                    [
                      { id: 'auto', label: copy.thinkingDialectAuto },
                      { id: 'enable_thinking', label: copy.thinkingDialectEnable },
                      { id: 'thinking_disabled', label: copy.thinkingDialectDisabled },
                      { id: 'reasoning_effort', label: copy.thinkingDialectEffort },
                      { id: 'none', label: copy.thinkingDialectNone },
                    ] as const
                  ).map((opt) => {
                    const active = thinkingDialect === opt.id
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`nv-cap-pill ${active ? 'nv-cap-pill--on' : ''}`}
                        onClick={() => {
                          setSmartConfig(false)
                          setThinkingDialect(opt.id)
                        }}
                      >
                        {active && <CheckIcon size={11} />}
                        <span>{opt.label}</span>
                      </button>
                    )
                  })}
                </div>
              </NvSettingField>

              <NvSettingField label={copy.modelReasoningLevels}>
                <div className="nv-model-edit-pills">
                  {levels.map((lv) => (
                    <button
                      key={lv}
                      type="button"
                      className="nv-cap-pill nv-cap-pill--on"
                      onClick={() => {
                        setSmartConfig(false)
                        setLevels((prev) => prev.filter((x) => x !== lv))
                      }}
                    >
                      <span>{lv}</span>
                      <CloseIcon size={10} />
                    </button>
                  ))}
                </div>
              </NvSettingField>
              <NvInputRow
                label={copy.providerAddModelShort}
                value={levelDraft}
                placeholder={copy.modelReasoningAddPlaceholder}
                onChange={setLevelDraft}
                trailing={
                  <NvButton variant="secondary" disabled={!levelDraft.trim()} onClick={addLevel}>
                    <PlusIcon size={12} />
                  </NvButton>
                }
              />
            </>
          )}
        </NvSection>
      </div>
    </div>
  )
}

function AboutPage({ copy }: { copy: LocaleCopy }) {
  const labUrl = typeof document !== 'undefined' && document.querySelector<HTMLMetaElement>('meta[name=novex-lab]')?.content
  const [copiedKey, setCopiedKey] = useState<'repo' | 'releases' | null>(null)
  const [checking, setChecking] = useState(false)
  const [inAppUpdate, setInAppUpdate] = useState<{
    status: 'idle' | 'downloading' | 'installing' | 'permission_needed' | 'error'
    progress: number
    detail?: string
  }>({ status: 'idle', progress: 0 })
  const [updateState, setUpdateState] = useState<{
    status: 'idle' | 'latest' | 'available' | 'error'
    tag?: string
    downloadUrl?: string
    errorDetail?: string
  }>({ status: 'idle' })

  const copyText = async (key: 'repo' | 'releases', text: string) => {
    try {
      await navigator.clipboard?.writeText(text)
      setCopiedKey(key)
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600)
    } catch {
      setCopiedKey(null)
    }
  }

  const checkUpdates = async () => {
    setChecking(true)
    const errors: string[] = []
    const fetchWithTimeout = async (url: string, headers?: Record<string, string>) => {
      const ctrl = new AbortController()
      const timer = window.setTimeout(() => ctrl.abort(), 8000)
      try {
        return await novexFetch(url, { method: 'GET', headers, signal: ctrl.signal })
      } finally {
        window.clearTimeout(timer)
      }
    }

    const applyRemote = (remoteTag: string, downloadUrl: string) => {
      const cleanRemote = remoteTag.replace(/^v/i, '').trim()
      if (!cleanRemote || compareSemver(cleanRemote, version) <= 0) {
        setUpdateState({ status: 'latest', tag: remoteTag || `v${version}` })
      } else {
        setUpdateState({
          status: 'available',
          tag: remoteTag.startsWith('v') ? remoteTag : `v${cleanRemote}`,
          downloadUrl: downloadUrl || NOVEX_RELEASES_URL,
        })
      }
    }

    try {
      type Candidate = { tag: string; downloadUrl: string }
      const parseReleasesApi = async (): Promise<Candidate | null> => {
        const res = await fetchWithTimeout(NOVEX_RELEASES_API, {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Novex/${version}`,
        })
        if (!res.ok) {
          errors.push(`API HTTP ${res.status}`)
          return null
        }
        const data = (await res.json()) as {
          tag_name?: string
          html_url?: string
          assets?: Array<{ name?: string; browser_download_url?: string }>
        }
        const remoteTag = (data.tag_name ?? '').trim()
        if (!remoteTag) return null
        const apkAsset = (data.assets ?? []).find(a => a.name?.endsWith('.apk'))
        return {
          tag: remoteTag,
          downloadUrl: apkAsset?.browser_download_url || data.html_url || NOVEX_RELEASES_URL,
        }
      }

      const best = await parseReleasesApi().catch(() => null)
      if (best) {
        applyRemote(best.tag, best.downloadUrl)
        return
      }

      setUpdateState({
        status: 'error',
        errorDetail: errors[0]?.slice(0, 64),
      })
    } finally {
      setChecking(false)
    }
  }

  const updateLabel =
    updateState.status === 'latest'
      ? copy.aboutUpToDate
      : updateState.status === 'available'
        ? copy.aboutNewVersionFound.replace('{tag}', updateState.tag ?? '')
        : updateState.status === 'error'
          ? undefined
          : `v${version}`

  return (
    <NvSection>
      <NvSettingField label={copy.versionLabel} valueLabel={updateLabel}>
        {updateState.status === 'error' && (
          <span className="nv-inline-error">
            {copy.aboutCheckFailed}
            {updateState.errorDetail ? ` (${updateState.errorDetail})` : ''}
          </span>
        )}
        <div className="nv-console-row">
          <NvButton
            variant="primary"
            disabled={checking}
            onClick={() => {
              void checkUpdates()
            }}
          >
            {checking ? copy.aboutCheckingUpdate : copy.aboutCheckUpdateBtn}
          </NvButton>
          {updateState.status === 'available' && updateState.downloadUrl && (
            nativeSupportsInAppUpdate() && updateState.downloadUrl.endsWith('.apk') ? (
              <NvButton
                variant="secondary"
                disabled={inAppUpdate.status === 'downloading'}
                onClick={() => {
                  nativeDownloadAndInstallApk(updateState.downloadUrl!, (status, progress, detail) => {
                    if (status === 'downloading') {
                      setInAppUpdate({ status: 'downloading', progress })
                    } else if (status === 'installing') {
                      setInAppUpdate({ status: 'installing', progress: 100 })
                    } else if (status === 'permission_needed') {
                      setInAppUpdate({ status: 'permission_needed', progress: 100 })
                    } else {
                      setInAppUpdate({ status: 'error', progress: 0, detail })
                    }
                  })
                }}
              >
                {inAppUpdate.status === 'downloading'
                  ? copy.aboutDownloadingPct.replace('{pct}', String(inAppUpdate.progress))
                  : inAppUpdate.status === 'installing'
                    ? copy.aboutInstallingLabel
                    : copy.aboutInAppUpdateBtn}
              </NvButton>
            ) : (
              <NvButton variant="secondary" onClick={() => nativeOpenExternalUrl(updateState.downloadUrl!)}>
                {copy.aboutDownloadApkBtn}
              </NvButton>
            )
          )}
        </div>
        {inAppUpdate.status === 'permission_needed' && (
          <span className="nv-inline-error">{copy.aboutInstallPermHint}</span>
        )}
        {inAppUpdate.status === 'error' && (
          <span className="nv-inline-error">{inAppUpdate.detail || copy.aboutCheckFailed}</span>
        )}
      </NvSettingField>
      {labUrl && <NvSettingField label={copy.aboutLabLabel} valueLabel={labUrl}>
        <NvButton variant="secondary" onClick={() => nativeOpenExternalUrl(labUrl)}>
          {copy.aboutOpenLinkBtn}
        </NvButton>
      </NvSettingField>}
      <NvSettingField label={copy.aboutReleasesLabel} valueLabel="github.com/ccbili30-collab/novex-mobile/releases">
        <div className="nv-console-row">
          <NvButton variant="secondary" onClick={() => nativeOpenExternalUrl(NOVEX_RELEASES_URL)}>
            {copy.aboutOpenLinkBtn}
          </NvButton>
          <NvButton variant="secondary" onClick={() => void copyText('releases', NOVEX_RELEASES_URL)}>
            {copiedKey === 'releases' ? copy.aboutCopiedLinkBtn : copy.aboutCopyLinkBtn}
          </NvButton>
        </div>
      </NvSettingField>
      <NvSettingField label={copy.aboutRepoLabel} valueLabel="github.com/ccbili30-collab/novex-mobile">
        <div className="nv-console-row">
          <NvButton variant="secondary" onClick={() => nativeOpenExternalUrl(NOVEX_REPO_URL)}>
            {copy.aboutOpenLinkBtn}
          </NvButton>
          <NvButton variant="secondary" onClick={() => void copyText('repo', NOVEX_REPO_URL)}>
            {copiedKey === 'repo' ? copy.aboutCopiedLinkBtn : copy.aboutCopyLinkBtn}
          </NvButton>
        </div>
      </NvSettingField>
    </NvSection>
  )
}
