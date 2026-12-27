import { useState } from 'react'
import type { ApiProtocol, ModelDetailConfig } from '../bridge/protocol'
import type { LocaleCopy } from '../i18n/locales'
import { CheckIcon, ChevronIcon, EditIcon, StarIcon, TrashIcon } from '../components/Icons'
import { NvButton, NvSettingField } from '../ui/Primitives'
import { resolveModelCapabilities } from './liveModelClient'
import { ORDERED_PROVIDER_PRESET_IDS, PROVIDER_PROFILES, detectProviderProfile, type ProviderProfileId } from '../runtime/providerRegistry'

export function ProviderPresetGrid({
  isNew,
  expanded,
  onToggleExpanded,
  baseUrl,
  protocol,
  apiKey,
  copy,
  onSelectPreset,
}: {
  isNew: boolean
  expanded: boolean
  onToggleExpanded: () => void
  baseUrl: string
  protocol: ApiProtocol
  apiKey: string
  copy: LocaleCopy
  onSelectPreset: (patch: { name: string; protocol: ApiProtocol; baseUrl: string; apiKey: string; hostChanged: boolean }) => void
}) {
  const isZh = copy.providerNameLabel !== 'Name'
  const [pendingId, setPendingId] = useState<ProviderProfileId | null>(null)
  const currentId = detectProviderProfile(baseUrl, protocol)
  const currentProf = PROVIDER_PROFILES[currentId]

  const applyPreset = (pid: ProviderProfileId) => {
    const prof = PROVIDER_PROFILES[pid]
    const nextBase = prof.defaultBaseUrl
    const nextName = isZh ? prof.labelZh : prof.labelEn
    const hostChanged = nextBase.trim() !== baseUrl.trim()
    setPendingId(null)
    onSelectPreset({
      name: nextName,
      protocol: prof.protocol,
      baseUrl: nextBase,
      apiKey: hostChanged ? '' : apiKey,
      hostChanged,
    })
  }

  return (
    <NvSettingField label={isNew ? copy.providerPresetLabel : undefined}>
      {!isNew && (
        <button
          type="button"
          className="nv-preset-collapse-btn"
          aria-expanded={expanded}
          onClick={() => {
            onToggleExpanded()
            setPendingId(null)
          }}
        >
          <span>
            {copy.providerPresetSwitchToggle} · {isZh ? currentProf.labelZh : currentProf.labelEn}
          </span>
          <ChevronIcon size={13} rotated={expanded} />
        </button>
      )}
      {expanded && (
        <div className="nv-provider-preset-grid" style={!isNew ? { marginTop: 8 } : undefined}>
          {ORDERED_PROVIDER_PRESET_IDS.map((pid: ProviderProfileId) => {
            const prof = PROVIDER_PROFILES[pid]
            const activePreset = currentId === pid
            return (
              <button
                key={pid}
                type="button"
                className={`nv-provider-preset-card ${activePreset ? 'nv-provider-preset-card--active' : ''}`}
                onClick={() => {
                  if (activePreset) return
                  const hasExistingConfig = !isNew && Boolean(baseUrl.trim() || apiKey.trim())
                  if (hasExistingConfig) {
                    setPendingId(pid)
                    return
                  }
                  applyPreset(pid)
                }}
              >
                {activePreset && <CheckIcon size={12} />}
                <span>{isZh ? prof.labelZh : prof.labelEn}</span>
              </button>
            )
          })}
        </div>
      )}
      {pendingId && (
        <div className="nv-preset-confirm-bar">
          <div className="nv-preset-confirm-text">
            {copy.providerPresetSwitchConfirm.replace(
              '{name}',
              isZh ? PROVIDER_PROFILES[pendingId].labelZh : PROVIDER_PROFILES[pendingId].labelEn,
            )}
          </div>
          <div className="nv-preset-confirm-actions">
            <NvButton variant="ghost" onClick={() => setPendingId(null)}>
              {copy.actionCancel}
            </NvButton>
            <NvButton variant="primary" onClick={() => applyPreset(pendingId)}>
              {copy.providerPresetConfirmBtn}
            </NvButton>
          </div>
        </div>
      )}
    </NvSettingField>
  )
}

export function ProviderModelList({
  allModels,
  enabledModels,
  modelId,
  isNew,
  isBuiltin,
  liveModelId,
  liveBaseUrl,
  baseUrl,
  protocol,
  modelConfigs,
  justSetDefaultId,
  copy,
  inferWindowLabel,
  onToggleEnabled,
  onActivate,
  onEdit,
  onRemove,
}: {
  allModels: string[]
  enabledModels: string[]
  modelId: string
  isNew: boolean
  isBuiltin: boolean
  liveModelId: string
  liveBaseUrl: string
  baseUrl: string
  protocol: ApiProtocol
  modelConfigs: Record<string, ModelDetailConfig>
  justSetDefaultId: string | null
  copy: LocaleCopy
  inferWindowLabel: (m: string, protocol: ApiProtocol, cfg?: ModelDetailConfig) => string
  onToggleEnabled: (m: string) => void
  onActivate: (m: string) => void
  onEdit: (m: string) => void
  onRemove: (m: string) => void
}) {
  return (
    <div className="nv-model-config-list">
      {allModels.map((m) => {
        const isEnabled = enabledModels.includes(m)
        const isCurrent =
          (isNew ? modelId === m : liveModelId === m) &&
          (isNew || liveBaseUrl.trim().replace(/\/+$/, '') === baseUrl.trim().replace(/\/+$/, ''))
        const caps = resolveModelCapabilities(protocol, m, false, baseUrl)
        const showDefaultToast = justSetDefaultId === m
        return (
          <div key={m} className="nv-model-row">
            <button type="button" className="nv-model-row-toggle" onClick={() => onToggleEnabled(m)}>
              <span className={`nv-session-check ${isEnabled ? 'nv-session-check--checked' : ''}`}>
                {isEnabled && <CheckIcon size={10} />}
              </span>
              <span className="nv-model-item-main">
                <span className="nv-model-item-name" title={m}>
                  <bdi>{m}</bdi>
                </span>
                <span className="nv-model-tag">{inferWindowLabel(m, protocol, modelConfigs[m])}</span>
                {caps.isAlwaysReasoning && <span className="nv-model-tag">{copy.modelReasoningTag}</span>}
              </span>
            </button>
            <div className="nv-model-row-actions">
              <button
                type="button"
                className={`nv-default-star-btn ${isCurrent ? 'nv-default-star-btn--active' : ''} ${showDefaultToast ? 'nv-default-star-btn--toast' : ''}`}
                aria-label={isCurrent ? copy.statusInUse : copy.providerUseModelShort}
                title={isCurrent ? copy.statusInUse : copy.providerUseModelShort}
                onClick={() => onActivate(m)}
              >
                <StarIcon size={14} filled={isCurrent} />
                <span className="nv-default-star-label">{copy.providerDefaultSetToast}</span>
              </button>
              <NvButton
                variant="icon"
                aria-label={copy.modelEditTitle}
                title={copy.modelEditTitle}
                onClick={() => onEdit(m)}
              >
                <EditIcon size={12} />
              </NvButton>
              {!isBuiltin && allModels.length > 1 && (
                <NvButton variant="icon" aria-label={copy.modelRemoveBtn} onClick={() => onRemove(m)}>
                  <TrashIcon size={12} />
                </NvButton>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
