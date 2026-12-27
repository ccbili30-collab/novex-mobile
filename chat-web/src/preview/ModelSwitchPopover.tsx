import { useState } from 'react'
import type { SavedProviderProfile, SessionStorySettings, ThinkingEffort } from '../bridge/protocol'
import { CheckIcon, ChevronIcon } from '../components/Icons'
import type { LocaleCopy } from '../i18n/locales'
import { NvPopover, NvSegmented, NvSwitchRow } from '../ui/Primitives'
import { resolveEffectiveModelConfig, resolveEffectiveThinkingOptions, type LiveEndpointConfig } from './liveModelClient'

export function ModelSwitchPopover({
  providers,
  liveEndpoint,
  activeModelName,
  storySettings,
  webSearchApiKey,
  copy,
  onSelectModel,
  onUpdateStory,
}: {
  providers: SavedProviderProfile[]
  liveEndpoint: LiveEndpointConfig
  activeModelName: string
  storySettings: SessionStorySettings
  webSearchApiKey?: string
  copy: LocaleCopy
  onSelectModel: (providerId: string, modelId: string) => void
  onUpdateStory: (patch: Partial<SessionStorySettings>) => void
  onOpenConnect?: () => void
}) {
  const [open, setOpen] = useState(false)

  const normUrl = (url: string) => url.trim().replace(/\/+$/, '')
  const activeProvider = providers.find((p) => normUrl(p.baseUrl) === normUrl(liveEndpoint.baseUrl))
  const currentModelId = liveEndpoint.modelId || activeModelName
  const customCfg = activeProvider?.modelConfigs?.[currentModelId]
  const { caps, supportsToggle, effortOptions } = resolveEffectiveThinkingOptions(
    liveEndpoint.protocol,
    currentModelId,
    liveEndpoint.baseUrl,
    storySettings.thinkingEnabled,
    customCfg,
  )
  const supportsEffort = effortOptions.length > 0
  const thinkingOn = caps.isAlwaysReasoning || (supportsToggle && Boolean(storySettings.thinkingEnabled))
  const effortLabelMap: Record<string, string> = {
    low: copy.effortLow,
    medium: copy.effortMedium,
    high: copy.effortHigh,
  }
  const efforts: { id: ThinkingEffort; label: string }[] = effortOptions.map((id) => ({
    id,
    label: effortLabelMap[id] ?? id,
  }))
  const activeEffort =
    storySettings.thinkingEffort && effortOptions.includes(storySettings.thinkingEffort)
      ? storySettings.thinkingEffort
      : effortOptions.includes('medium')
        ? 'medium'
        : (effortOptions[0] ?? 'medium')
  const nativeSearchCapable = resolveEffectiveModelConfig(
    customCfg,
    liveEndpoint.baseUrl,
    liveEndpoint.modelId,
    liveEndpoint.protocol,
  ).supportsNativeWebSearch
  const hasAnySearchKey =
    Boolean(webSearchApiKey?.trim()) ||
    providers.some((p) => /deepseek\.com/i.test(p.baseUrl) && Boolean(p.apiKey.trim()))
  const canUseWebSearch = nativeSearchCapable || hasAnySearchKey

  return (
    <NvPopover
      open={open}
      onOpenChange={setOpen}
      origin="bottom-left"
      wrapperClassName="nv-ctx-ring-wrap"
      panelClassName="nv-ctx-popover nv-model-popover"
      panelRole="dialog"
      panelLabel={copy.composerModelSwitchLabel}
      trigger={
        <button
          type="button"
          className={`nv-model-trigger ${open ? 'nv-model-trigger--open' : ''}`}
          aria-label={copy.composerModelSwitchLabel}
          aria-expanded={open}
          onClick={(e) => {
            e.stopPropagation()
            setOpen((v) => !v)
          }}
        >
          <span className="nv-model-trigger-name">{activeModelName}</span>
          {thinkingOn && <span className="nv-status-dot" aria-hidden="true" />}
          <ChevronIcon size={12} rotated={open} />
        </button>
      }
    >
      <div className="nv-model-pop-groups">
            {providers.map((p) => {
              const models = p.enabledModels?.length ? p.enabledModels : p.modelId ? [p.modelId] : []
              if (models.length === 0) return null
              const hasKey = Boolean(p.apiKey.trim())
              return (
                <div key={p.id} className="nv-model-pop-group">
                  <div className="nv-model-pop-head">
                    <span>{p.name}</span>
                    {!hasKey && <span className="nv-model-pop-nokey">{copy.providerNotConfigured}</span>}
                  </div>
                  {models.map((m) => {
                    const isCurrent =
                      m === liveEndpoint.modelId && normUrl(p.baseUrl) === normUrl(liveEndpoint.baseUrl)
                    return (
                      <button
                        key={`${p.id}-${m}`}
                        type="button"
                        className={`nv-model-pop-item ${isCurrent ? 'nv-model-pop-item--active' : ''}`}
                        onClick={() => onSelectModel(p.id, m)}
                      >
                        <span className="nv-model-pop-item-name">{m}</span>
                        {isCurrent && <CheckIcon size={13} />}
                      </button>
                    )
                  })}
                </div>
              )
            })}
          </div>

          <div className="nv-model-pop-controls">
            {(supportsToggle || caps.isAlwaysReasoning) && (
              <NvSwitchRow
                title={copy.thinkingToggle}
                checked={thinkingOn}
                disabled={caps.isAlwaysReasoning}
                onChange={(thinkingEnabled) => onUpdateStory({ thinkingEnabled })}
              />
            )}
            {thinkingOn && supportsEffort && (
              <div className="nv-model-pop-effort">
                <span className="nv-ctx-compact-title">{copy.thinkingEffortLabel}</span>
                <NvSegmented
                  options={efforts}
                  value={activeEffort}
                  onChange={(thinkingEffort) => onUpdateStory({ thinkingEffort })}
                />
              </div>
            )}
            <NvSwitchRow
              title={copy.sessionWebSearch}
              checked={canUseWebSearch && Boolean(storySettings.webSearchEnabled)}
              disabled={!canUseWebSearch}
              onChange={(webSearchEnabled) => onUpdateStory({ webSearchEnabled })}
            />
          </div>
    </NvPopover>
  )
}
