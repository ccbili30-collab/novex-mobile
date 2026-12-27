import { useState } from 'react'
import { CheckIcon, CpuIcon, ImageIcon, PlusIcon, VolumeIcon } from '../components/Icons'
import type { Locale } from '../i18n/locales'
import { getMediaServicesCopy } from '../i18n/mediaServicesCopy'
import {
  deleteMediaProvider,
  getActiveMediaProvider,
  saveMediaProvider,
  setActiveMediaProvider,
  updateMediaServicesConfig,
  useMediaServicesConfig,
  type MediaProviderProfile,
  type MediaRouteKind,
} from '../runtime/mediaServices'
import {
  NvButton,
  NvInputRow,
  NvListGroup,
  NvListRow,
  NvSection,
  NvSettingField,
  NvSubpageBar,
  NvSwitchRow,
} from '../ui/Primitives'
import { fetchProviderModels } from './liveModelClient'
import type { PreviewControllerSnapshot } from './mockHost'

export type { MediaRouteKind }

export function QuietHoursSection({ locale }: { locale: Locale }) {
  const cfg = useMediaServicesConfig()
  const c = getMediaServicesCopy(locale)
  const quietRange = (
    <span className="nv-inline-range">
      <input
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={2}
        className="nv-inline-num"
        aria-label={c.quietStartLabel}
        value={cfg.quietHours.startHour}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D+/g, '')
          if (digits) updateMediaServicesConfig({ quietHours: { startHour: Math.min(23, Math.max(0, Number(digits))) } })
        }}
      />
      <span>:00</span>
      <span className="nv-inline-sep">–</span>
      <input
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={2}
        className="nv-inline-num"
        aria-label={c.quietEndLabel}
        value={cfg.quietHours.endHour}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D+/g, '')
          if (digits) updateMediaServicesConfig({ quietHours: { endHour: Math.min(23, Math.max(0, Number(digits))) } })
        }}
      />
      <span>:00</span>
    </span>
  )
  return (
    <NvSection caption={c.quietSection}>
      <NvSwitchRow
        title={c.quietEnableTitle}
        description={c.quietEnableDesc}
        checked={cfg.quietHours.enabled}
        onChange={(enabled) => updateMediaServicesConfig({ quietHours: { enabled } })}
      />
      {cfg.quietHours.enabled && (
        <NvSettingField label={`${c.quietStartLabel} – ${c.quietEndLabel}`} valueLabel={quietRange}>
          <span />
        </NvSettingField>
      )}
    </NvSection>
  )
}

export function MediaModelRoutingSection({
  locale,
  onOpenRoute,
}: {
  locale: Locale
  sim?: PreviewControllerSnapshot
  onOpenRoute: (kind: MediaRouteKind) => void
}) {
  useMediaServicesConfig()
  const c = getMediaServicesCopy(locale)
  const imgActive = getActiveMediaProvider('image')
  const ttsActive = getActiveMediaProvider('tts')
  const imgReady = Boolean(imgActive?.apiKey.trim() && imgActive?.modelId.trim())
  const ttsReady = Boolean(ttsActive?.apiKey.trim() && ttsActive?.modelId.trim())

  return (
    <NvSection caption={c.mediaSection} card={false}>
      <NvListGroup>
        <NvListRow
          icon={<ImageIcon size={15} />}
          title={c.imgRowTitle}
          showStatusDot={imgReady}
          statusText={imgReady ? imgActive!.modelId : c.notConfigured}
          onClick={() => onOpenRoute('image')}
        />
        <NvListRow
          icon={<VolumeIcon size={15} />}
          title={c.ttsRowTitle}
          showStatusDot={ttsReady}
          statusText={ttsReady ? ttsActive!.modelId : c.notConfigured}
          onClick={() => onOpenRoute('tts')}
        />
      </NvListGroup>
    </NvSection>
  )
}

function MediaProviderEditor({
  kind,
  provider,
  isActive,
  locale,
  onDone,
}: {
  kind: MediaRouteKind
  provider: MediaProviderProfile | null
  isActive: boolean
  locale: Locale
  onDone: () => void
}) {
  const c = getMediaServicesCopy(locale)
  const isNew = provider === null
  const [name, setName] = useState(provider?.name ?? '')
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? '')
  const [apiKey, setApiKey] = useState(provider?.apiKey ?? '')
  const [modelId, setModelId] = useState(provider?.modelId ?? '')
  const [voiceId, setVoiceId] = useState(provider?.voiceId ?? '')
  const [fetchedModels, setFetchedModels] = useState<string[]>(provider?.fetchedModels ?? [])
  const [fetching, setFetching] = useState(false)
  const [fetchErr, setFetchErr] = useState<string | null>(null)

  const canSave = Boolean(baseUrl.trim() && apiKey.trim())

  const handleSave = () => {
    if (!canSave) return
    const id = provider?.id ?? `${kind}-${Date.now().toString(36)}`
    saveMediaProvider(
      kind,
      {
        id,
        name: name.trim() || c.providerNamePlaceholder,
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
        modelId: modelId.trim() || fetchedModels[0] || '',
        ...(kind === 'tts' ? { voiceId: voiceId.trim() } : {}),
        fetchedModels,
      },
      isNew || isActive,
    )
    onDone()
  }

  const handleFetch = async () => {
    if (!baseUrl.trim() || !apiKey.trim()) return
    setFetching(true)
    setFetchErr(null)
    try {
      const list = await fetchProviderModels({
        protocol: 'openai-chat',
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
        modelId: modelId.trim(),
      })
      setFetchedModels(list.filter(Boolean))
    } catch (err) {
      setFetchErr(err instanceof Error ? err.message : String(err))
    } finally {
      setFetching(false)
    }
  }

  return (
    <div className="nv-card-detail-view nv-settings-subview">
      <NvSubpageBar
        backLabel={c.backBtn}
        onBack={onDone}
        title={name.trim() || (kind === 'image' ? c.imgRowTitle : c.ttsRowTitle)}
        trailing={
          <NvButton variant="primary" disabled={!canSave} onClick={handleSave}>
            {c.saveBtn}
          </NvButton>
        }
      />
      <div className="nv-stage-body nv-settings-scroll">
        <NvSection>
          <NvInputRow label={c.providerNameLabel} value={name} placeholder={c.providerNamePlaceholder} onChange={setName} />
          <NvInputRow label="API URL" value={baseUrl} placeholder="https://..." onChange={setBaseUrl} />
          <NvInputRow label="API Key" type="password" value={apiKey} placeholder="sk-..." onChange={setApiKey} />
          {kind === 'tts' && (
            <NvInputRow label={c.ttsVoiceLabel} value={voiceId} placeholder={c.ttsVoicePlaceholder} onChange={setVoiceId} />
          )}
        </NvSection>

        <NvSection
          caption={c.modelSection}
          trailing={
            <NvButton
              variant="ghost"
              disabled={fetching || !baseUrl.trim() || !apiKey.trim()}
              onClick={() => void handleFetch()}
            >
              {fetching ? c.modelFetchingBtn : c.modelFetchBtn}
            </NvButton>
          }
        >
          {fetchErr && <div className="nv-inline-error">{fetchErr}</div>}
          {fetchedModels.length > 0 && (
            <NvSettingField>
              <div className="nv-model-edit-pills">
                {fetchedModels.map((id) => {
                  const selected = modelId === id
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`nv-cap-pill${selected ? ' nv-cap-pill--on' : ''}`}
                      onClick={() => setModelId(id)}
                    >
                      {selected && <CheckIcon size={12} />}
                      <span>{id}</span>
                    </button>
                  )
                })}
              </div>
            </NvSettingField>
          )}
          <NvInputRow label="Model ID" value={modelId} placeholder={c.modelInputPlaceholder} onChange={setModelId} />
        </NvSection>

        {!isNew && provider && (
          <NvSection>
            <NvSettingField>
              <div className="nv-console-row">
                {!isActive && (
                  <NvButton
                    variant="secondary"
                    onClick={() => {
                      setActiveMediaProvider(kind, provider.id)
                      onDone()
                    }}
                  >
                    {c.setActiveBtn}
                  </NvButton>
                )}
                <NvButton
                  variant="ghost"
                  onClick={() => {
                    deleteMediaProvider(kind, provider.id)
                    onDone()
                  }}
                >
                  {c.deleteProviderBtn}
                </NvButton>
              </div>
            </NvSettingField>
          </NvSection>
        )}
      </div>
    </div>
  )
}

export function MediaRouteDetailPage({
  kind,
  locale,
  onDone,
}: {
  kind: MediaRouteKind
  locale: Locale
  sim?: PreviewControllerSnapshot
  onDone: () => void
}) {
  const cfg = useMediaServicesConfig()
  const c = getMediaServicesCopy(locale)
  const providers = kind === 'image' ? cfg.imageProviders : cfg.ttsProviders
  const activeId = kind === 'image' ? cfg.activeImageProviderId : cfg.activeTtsProviderId
  const [editingId, setEditingId] = useState<string | null>(null)

  if (editingId !== null) {
    const target = editingId === '__new__' ? null : providers.find((p) => p.id === editingId) ?? null
    return (
      <MediaProviderEditor
        kind={kind}
        provider={target}
        isActive={target !== null && target.id === activeId}
        locale={locale}
        onDone={() => setEditingId(null)}
      />
    )
  }

  return (
    <div className="nv-card-detail-view nv-settings-subview">
      <NvSubpageBar backLabel={c.backBtn} onBack={onDone} title={kind === 'image' ? c.imgRowTitle : c.ttsRowTitle} />
      <div className="nv-stage-body nv-settings-scroll">
        <NvSection
          caption={c.providerSection}
          card={false}
          trailing={
            <NvButton variant="secondary" onClick={() => setEditingId('__new__')}>
              <PlusIcon size={12} />
              <span>{c.addProviderBtn}</span>
            </NvButton>
          }
        >
          {providers.length === 0 ? (
            <div className="nv-reality-preview-text">{c.providerEmptyHint}</div>
          ) : (
            <NvListGroup>
              {providers.map((p) => {
                const active = p.id === activeId
                const hasKey = Boolean(p.apiKey.trim())
                const status = !hasKey ? c.notConfigured : p.modelId || c.activeBadge
                return (
                  <NvListRow
                    key={p.id}
                    icon={<CpuIcon size={15} />}
                    title={p.name}
                    showStatusDot={active && hasKey}
                    statusText={status}
                    onClick={() => setEditingId(p.id)}
                  />
                )
              })}
            </NvListGroup>
          )}
        </NvSection>
      </div>
    </div>
  )
}
