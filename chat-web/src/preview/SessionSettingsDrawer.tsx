import { memoryCopy } from '../i18n/memory'
import { NoteEditor } from './SharedMemoryPage'
import { SessionCards } from '../folio/SessionCards'
import { useEffect, useRef, useState } from 'react'
import type {
  ChatLayoutStyle,
  WallpaperMaskTone,
  WallpaperTextTone,
} from '../bridge/protocol'
import { CloseIcon, ImageIcon, PlusIcon, SparkIcon, TrashIcon, UserIcon } from '../components/Icons'
import type { LocaleCopy } from '../i18n/locales'
import { parseTriggerInput } from '../runtime/memoryRouter'
import { SessionProactiveSection } from './SessionProactiveSection'
import type { ShellStoreState } from '../state/chatStore'
import {
  NvButton,
  NvSection,
  NvSegmented,
  NvSettingField,
  NvSliderRow,
  NvSubpageBar,
  NvSwitchRow,
} from '../ui/Primitives'
import { analyzeWallpaperImage, isSafeImageUrl, resizeImageForAvatar } from '../utils/attachments'
import { defaultRealityInjectionSettings } from '../utils/realityContext'
import {
  getOfficialTemperaturePresets,
  resolveModelCapabilities,
} from './liveModelClient'
import type { PreviewController, PreviewControllerSnapshot } from './mockHost'


export function SessionSettingsDrawer({
  open,
  state,
  sim,
  copy,
  controller,
  onClose,
}: {
  open: boolean
  state: ShellStoreState
  sim: PreviewControllerSnapshot
  copy: LocaleCopy
  controller: PreviewController
  onClose: () => void
}) {
  const [tab, setTab] = useState<'role' | 'model'>('role')
  const [purifying, setPurifying] = useState(false)
  const [purifyPreview, setPurifyPreview] = useState<{ purifiedPrompt: string; extractedStyle: string } | null>(null)
  const [promptDraft, setPromptDraft] = useState(state.config.systemPrompt)
  const [promptSavedFlag, setPromptSavedFlag] = useState(false)
  const [memoryPageOpen, setMemoryPageOpen] = useState(false)
  const t = memoryCopy[state.locale]
  const [sharing, setSharing] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  useEffect(() => { setSharing(null); setCopied(null) }, [state.sessionId, memoryPageOpen, open])
  const [addingMemory, setAddingMemory] = useState(false)
  const [memTitle, setMemTitle] = useState('')
  const [memTriggers, setMemTriggers] = useState('')
  const [memBody, setMemBody] = useState('')
  const userAvatarRef = useRef<HTMLInputElement | null>(null)
  const peerAvatarRef = useRef<HTMLInputElement | null>(null)
  const bgRef = useRef<HTMLInputElement | null>(null)
  const drawerRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const el = drawerRef.current
    if (!el) return
    ;(el as HTMLElement & { inert: boolean }).inert = !open
    if (!open && typeof document !== 'undefined') {
      const active = document.activeElement
      if (active instanceof HTMLElement && el.contains(active)) {
        active.blur()
      }
    }
  }, [open])

  const story = sim.activeStorySettings
  const roles = sim.resolvedRoleDisplay
  const update = controller.updateSessionStorySettings

  useEffect(() => {
    setPromptDraft(state.config.systemPrompt)
    setPromptSavedFlag(false)
  }, [state.sessionId, state.config.systemPrompt])

  const promptDirty = promptDraft !== state.config.systemPrompt
  const isUsingGlobalPrompt =
    state.config.systemPrompt.trim() === sim.globalSoul.systemPrompt.trim()

  const activeProvider = sim.savedProviders.find(
    (p) => p.baseUrl.trim().replace(/\/+$/, '') === sim.liveEndpoint.baseUrl.trim().replace(/\/+$/, ''),
  )
  const activeModelId = sim.liveEndpoint.modelId.trim() || state.config.modelName
  const activeModelLabel = activeProvider ? `${activeProvider.name} · ${activeModelId}` : activeModelId

  const caps = resolveModelCapabilities(
    sim.liveEndpoint.protocol,
    activeModelId,
    story.thinkingEnabled,
    sim.liveEndpoint.baseUrl,
  )
  const reality = story.realityInjection ?? defaultRealityInjectionSettings()
  const setReality = (patch: Partial<typeof reality>) =>
    update({ realityInjection: { ...reality, ...patch } })

  const pickAvatar = async (
    files: FileList | null,
    key: 'userAvatarOverride' | 'assistantAvatarOverride',
  ) => {
    const file = files?.[0]
    if (!file) return
    const url = await resizeImageForAvatar(file)
    if (url) update({ [key]: url })
  }

  const pickBg = async (files: FileList | null) => {
    const file = files?.[0]
    if (!file) return
    const res = await analyzeWallpaperImage(file)
    if (res) update({ sessionBgUrl: res.dataUrl, sessionBgLuminance: res.luminance })
  }

  const userAvatar = isSafeImageUrl(story.userAvatarOverride) ? story.userAvatarOverride : roles.userAvatarUrl
  const peerAvatar = isSafeImageUrl(story.assistantAvatarOverride)
    ? story.assistantAvatarOverride
    : roles.assistantAvatarUrl
  const sessionBg = isSafeImageUrl(story.sessionBgUrl) ? story.sessionBgUrl : undefined

  const layouts: { id: ChatLayoutStyle; label: string }[] = [
    { id: 'bubble', label: copy.craftLayoutBubble },
    { id: 'editorial', label: copy.craftLayoutEditorial },
  ]
  const maskTones: { id: WallpaperMaskTone; label: string }[] = [
    { id: 'white', label: copy.maskWhite },
    { id: 'dark', label: copy.maskDark },
  ]
  const textTones: { id: WallpaperTextTone; label: string }[] = [
    { id: 'auto', label: copy.textToneAuto },
    { id: 'dark', label: copy.textToneDark },
    { id: 'light', label: copy.textToneLight },
  ]
  const sessionMaskOn = story.sessionBgMaskEnabled !== false

  return (
    <aside
      ref={drawerRef}
      className="nv-drawer nv-session-drawer"
      data-open={open ? 'true' : 'false'}
      aria-hidden={!open}
    >
      <input
        ref={userAvatarRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void pickAvatar(e.target.files, 'userAvatarOverride')
          e.target.value = ''
        }}
      />
      <input
        ref={peerAvatarRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void pickAvatar(e.target.files, 'assistantAvatarOverride')
          e.target.value = ''
        }}
      />
      <input
        ref={bgRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void pickBg(e.target.files)
          e.target.value = ''
        }}
      />

      <div className="nv-drawer-tabs">
        <span className="nv-sidebar-title">{copy.topSessionSettings}</span>
        <NvButton variant="icon" aria-label={copy.searchClose} onClick={onClose}>
          <CloseIcon size={14} />
        </NvButton>
      </div>

      {memoryPageOpen ? (
        <div className="nv-drawer-body">
          <NvSubpageBar
            backLabel={copy.meBackBtn}
            onBack={() => {
              setAddingMemory(false)
              setMemoryPageOpen(false)
            }}
            title={`${copy.memoryTreeCaption} (${sim.activeMemoryTreeNodes.length})`}
          />
          {sim.activeMemoryTreeNodes.length === 0 && !addingMemory ? (
            <div className="nv-pick-empty">{copy.memoryTreeEmptyHint}</div>
          ) : (
            <div className="nv-memory-tree-list">
              {sim.activeMemoryTreeNodes.map((node) => (
                <div key={node.id} className="nv-memory-tree-item">
                  <div className="nv-memory-tree-head">
                    <strong>{node.title}</strong>
                    <button
                      type="button"
                      className="nv-icon-btn"
                      aria-label={copy.actionDeleteSingle}
                      onClick={() => controller.deleteSessionMemoryNode(node.id)}
                    >
                      <TrashIcon size={12} />
                    </button>
                  </div>
                  {node.triggers && node.triggers.length > 0 && (
                    <div className="nv-module-trigger-row">
                      {node.triggers.map((kw) => (
                        <span key={kw} className="nv-module-trigger-chip">
                          {kw}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="nv-memory-tree-body">{node.body}</div>
                  {sharing === node.id ? <NoteEditor sim={sim} controller={controller} locale={state.locale}
                    initial={{ body: node.body, keywords: node.triggers?.join('、') ?? '' }}
                    onClose={saved => { setSharing(null); if (saved) setCopied(node.id) }} />
                    : copied === node.id ? <p className="nv-setting-hint" role="status">{t.copied}</p>
                    : <NvButton variant="ghost" disabled={sharing !== null} onClick={() => setSharing(node.id)}>{t.share}</NvButton>}
                </div>
              ))}
            </div>
          )}
          {addingMemory ? (
            <div className="nv-module-edit-box">
              <input
                type="text"
                className="nv-field-input"
                value={memTitle}
                placeholder={copy.cardModuleTitlePlaceholder}
                onChange={(e) => setMemTitle(e.target.value)}
              />
              <input
                type="text"
                className="nv-field-input"
                value={memTriggers}
                placeholder={copy.cardTriggersPlaceholder}
                onChange={(e) => setMemTriggers(e.target.value)}
              />
              <textarea
                className="nv-console-input"
                rows={3}
                value={memBody}
                placeholder={copy.cardModuleBodyPlaceholder}
                onChange={(e) => setMemBody(e.target.value)}
              />
              <div className="nv-console-row">
                <NvButton
                  variant="primary"
                  onClick={() => {
                    if (!memTitle.trim() || !memBody.trim()) return
                    controller.upsertSessionMemoryNode({
                      title: memTitle,
                      body: memBody,
                      routing: 'triggered',
                      triggers: parseTriggerInput(memTriggers),
                    })
                    setMemTitle('')
                    setMemTriggers('')
                    setMemBody('')
                    setAddingMemory(false)
                  }}
                >
                  {copy.cardSaveBtn}
                </NvButton>
                <NvButton variant="secondary" onClick={() => setAddingMemory(false)}>
                  {copy.actionCancel}
                </NvButton>
              </div>
            </div>
          ) : (
            <NvButton variant="secondary" onClick={() => setAddingMemory(true)}>
              <PlusIcon size={12} />
              <span>{copy.memoryTreeAddBtn}</span>
            </NvButton>
          )}
        </div>
      ) : (
        <div className="nv-drawer-body">
        <NvSegmented
          options={[
            { id: 'role', label: copy.sessionTabRole },
            { id: 'model', label: copy.sessionTabModel },
          ]}
          value={tab}
          onChange={setTab}
        />

        {tab === 'role' ? (
          <>
            {open && <SessionCards key={sim.activeSessionId} sim={sim} controller={controller} copy={copy} />}
            <NvSection caption={copy.memoryTreeCaption}>
              <NvSettingField label={copy.memoryTreeIntervalLabel} hint={copy.memoryTreeIntervalHint}>
                <input
                  type="number"
                  min={0}
                  step={1}
                  className="nv-field-input"
                  value={story.autoMemoryEveryTurns ?? 0}
                  onChange={(e) => {
                    const parsed = Math.max(0, Math.floor(Number(e.target.value) || 0))
                    update({ autoMemoryEveryTurns: parsed })
                  }}
                />
              </NvSettingField>
              <button
                type="button"
                className="nv-pick-row"
                onClick={() => setMemoryPageOpen(true)}
              >
                <span className="nv-pick-main">
                  <strong>{copy.memoryTreeCaption}</strong>
                  <span>{copy.memoryTreeNodesCount.replace('{count}', String(sim.activeMemoryTreeNodes.length))}</span>
                </span>
                <span className="nv-pick-kind">{copy.memoryTreeManageBtn}</span>
              </button>
            </NvSection>

            <NvSection caption={copy.sessionMyRole}>
              <div className="nv-role-head">
                <button
                  type="button"
                  className="nv-role-avatar"
                  aria-label={copy.sessionAvatarLabel}
                  onClick={() => userAvatarRef.current?.click()}
                >
                  {userAvatar ? <img src={userAvatar} alt={roles.userName} decoding="async" /> : <UserIcon size={16} />}
                </button>
                <input
                  className="nv-role-name-input"
                  value={story.userDisplayName ?? ''}
                  placeholder={roles.userName}
                  aria-label={copy.sessionNameLabel}
                  onChange={(e) => update({ userDisplayName: e.target.value })}
                />
              </div>
              <NvSettingField label={copy.sessionBioLabel}>
                <textarea
                  className="nv-console-input"
                  rows={3}
                  value={story.userPersonaBio ?? ''}
                  aria-label={copy.sessionBioLabel}
                  onChange={(e) => update({ userPersonaBio: e.target.value })}
                />
              </NvSettingField>
            </NvSection>

            <NvSection caption={copy.sessionPeerRole}>
              <div className="nv-role-head">
                <button
                  type="button"
                  className="nv-role-avatar nv-role-avatar--peer"
                  aria-label={copy.sessionAvatarLabel}
                  onClick={() => peerAvatarRef.current?.click()}
                >
                  {peerAvatar ? (
                    <img src={peerAvatar} alt={roles.assistantName} decoding="async" />
                  ) : (
                    <SparkIcon size={16} />
                  )}
                </button>
                <input
                  className="nv-role-name-input"
                  value={story.assistantDisplayName ?? ''}
                  placeholder={roles.assistantName === copy.avatarAssistantName ? 'Nova' : roles.assistantName}
                  aria-label={copy.sessionNameLabel}
                  onChange={(e) => update({ assistantDisplayName: e.target.value })}
                />
              </div>
            </NvSection>

            <NvSection caption={copy.sessionAppearanceCaption}>
              <NvSettingField label={copy.craftLayoutHeading}>
                <NvSegmented
                  options={layouts}
                  value={story.chatLayout ?? state.display.chatLayout}
                  onChange={(chatLayout) => update({ chatLayout })}
                />
              </NvSettingField>
              <NvSettingField label={copy.sessionBgLabel}>
                <div className="nv-bg-row">
                  <div className="nv-bg-thumb">
                    {sessionBg ? <img src={sessionBg} alt={copy.sessionBgLabel} decoding="async" /> : <ImageIcon size={16} />}
                  </div>
                  <div className="nv-console-row">
                    <NvButton onClick={() => bgRef.current?.click()}>{copy.sessionBgUpload}</NvButton>
                    {sessionBg && (
                      <NvButton
                        variant="ghost"
                        onClick={() => update({ sessionBgUrl: undefined, sessionBgLuminance: undefined })}
                      >
                        {copy.sessionBgClear}
                      </NvButton>
                    )}
                  </div>
                </div>
              </NvSettingField>
              {sessionBg && (
                <>
                  <NvSettingField label={copy.wallpaperTextTone}>
                    <NvSegmented
                      options={textTones}
                      value={story.sessionBgTextTone ?? 'auto'}
                      onChange={(sessionBgTextTone) => update({ sessionBgTextTone })}
                    />
                  </NvSettingField>
                  <NvSwitchRow
                    title={copy.wallpaperMaskToggle}
                    checked={sessionMaskOn}
                    onChange={(sessionBgMaskEnabled) => update({ sessionBgMaskEnabled })}
                  />
                  {sessionMaskOn && (
                    <>
                      <NvSettingField label={copy.wallpaperMaskTone}>
                        <NvSegmented
                          options={maskTones}
                          value={story.sessionBgMaskTone ?? 'white'}
                          onChange={(sessionBgMaskTone) => update({ sessionBgMaskTone })}
                        />
                      </NvSettingField>
                      <NvSliderRow
                        label={copy.wallpaperFogDepth}
                        valueLabel={`${Math.round((story.sessionBgScrim ?? 0.72) * 100)}%`}
                        min={0}
                        max={0.95}
                        step={0.01}
                        value={story.sessionBgScrim ?? 0.72}
                        onChange={(sessionBgScrim) => update({ sessionBgScrim })}
                      />
                    </>
                  )}
                  <NvSliderRow
                    label={copy.wallpaperBlur}
                    valueLabel={`${story.sessionBgBlur ?? 4}px`}
                    min={0}
                    max={24}
                    step={1}
                    value={story.sessionBgBlur ?? 4}
                    onChange={(sessionBgBlur) => update({ sessionBgBlur })}
                  />
                </>
              )}
            </NvSection>
          </>
        ) : (
          <>
            <NvSection
              caption={copy.systemPromptLabel}
              hint={copy.cacheBustShort}
              trailing={
                <NvButton
                  variant="secondary"
                  disabled={purifying}
                  onClick={() => {
                    setPurifying(true)
                    void controller
                      .purifyCurrentSessionPrompt()
                      .then((res) => {
                        if (res.ok && (res.purifiedPrompt || res.extractedStyle)) {
                          setPurifyPreview({
                            purifiedPrompt: res.purifiedPrompt,
                            extractedStyle: res.extractedStyle,
                          })
                        }
                      })
                      .finally(() => setPurifying(false))
                  }}
                >
                  {purifying ? copy.promptPurifyingBtn : copy.promptPurifyBtn}
                </NvButton>
              }
            >
              <div className="nv-prompt-status-bar">
                <span
                  className={`nv-prompt-origin-pill ${isUsingGlobalPrompt ? 'is-global' : 'is-custom'}`}
                >
                  {isUsingGlobalPrompt ? copy.promptStatusGlobal : copy.promptStatusCustom}
                </span>
                {!isUsingGlobalPrompt && (
                  <button
                    type="button"
                    className="nv-prompt-restore-btn"
                    onClick={() => {
                      const next = sim.globalSoul.systemPrompt
                      setPromptDraft(next)
                      controller.updateConfig({ systemPrompt: next })
                      setPromptSavedFlag(true)
                      window.setTimeout(() => setPromptSavedFlag(false), 2200)
                    }}
                  >
                    {copy.promptRestoreGlobalBtn}
                  </button>
                )}
              </div>
              <NvSettingField>
                <textarea
                  className="nv-console-input"
                  rows={5}
                  value={promptDraft}
                  aria-label={copy.systemPromptLabel}
                  onChange={(e) => {
                    setPromptDraft(e.target.value)
                    setPromptSavedFlag(false)
                  }}
                />
              </NvSettingField>
              <div className="nv-prompt-save-row">
                <NvButton
                  variant="primary"
                  disabled={!promptDirty}
                  onClick={() => {
                    controller.updateConfig({ systemPrompt: promptDraft })
                    setPromptSavedFlag(true)
                    window.setTimeout(() => setPromptSavedFlag(false), 2200)
                  }}
                >
                  {copy.previewPromptApply}
                </NvButton>
                <span className="nv-list-row-status">
                  {promptSavedFlag
                    ? copy.promptSavedToast
                    : promptDirty
                      ? copy.promptUnsavedHint
                      : ''}
                </span>
              </div>
              {purifyPreview && (
                <div className="nv-purify-preview">
                  <div className="nv-purify-label">{copy.promptPurifyPreviewTitle}</div>
                  <div className="nv-purify-text">{purifyPreview.purifiedPrompt}</div>
                  {purifyPreview.extractedStyle && (
                    <>
                      <div className="nv-purify-label">{copy.promptPurifyStyleTitle}</div>
                      <div className="nv-purify-text">{purifyPreview.extractedStyle}</div>
                    </>
                  )}
                  <div className="nv-console-row">
                    <NvButton
                      variant="primary"
                      onClick={() => {
                        if (purifyPreview.purifiedPrompt) {
                          setPromptDraft(purifyPreview.purifiedPrompt)
                          controller.updateConfig({ systemPrompt: purifyPreview.purifiedPrompt })
                          setPromptSavedFlag(true)
                          window.setTimeout(() => setPromptSavedFlag(false), 2200)
                        }
                        if (purifyPreview.extractedStyle) {
                          update({ textStylePrompt: purifyPreview.extractedStyle })
                        }
                        setPurifyPreview(null)
                      }}
                    >
                      {copy.promptPurifyApplyBtn}
                    </NvButton>
                    <NvButton variant="secondary" onClick={() => setPurifyPreview(null)}>
                      {copy.actionCancel}
                    </NvButton>
                  </div>
                </div>
              )}
            </NvSection>

            <NvSection
              caption={copy.sessionGenCaption}
              trailing={<span className="nv-active-tag">{activeModelLabel}</span>}
            >
              <NvSliderRow
                label={copy.sessionTempLabel}
                valueLabel={
                  caps.supportsTemperature ? state.config.temperature.toFixed(1) : copy.tempLockedByModel
                }
                min={0}
                max={caps.temperatureMax}
                step={0.1}
                value={Math.min(caps.temperatureMax, state.config.temperature)}
                disabled={!caps.supportsTemperature}
                onChange={(temperature) => controller.updateConfig({ temperature })}
              />
              {caps.supportsTemperature && (
                <NvSettingField>
                  <div className="nv-temp-presets-grid">
                    {getOfficialTemperaturePresets(
                      activeModelLabel,
                      sim.liveEndpoint.protocol ?? 'openai-chat',
                      state.locale,
                    ).presets.map((preset) => {
                      const active = Math.abs(state.config.temperature - preset.value) < 0.04
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          className={`nv-cap-pill nv-temp-pill ${active ? 'nv-cap-pill--on' : ''}`}
                          onClick={() => controller.updateConfig({ temperature: preset.value })}
                        >
                          <span>{preset.label}</span>
                        </button>
                      )
                    })}
                  </div>
                </NvSettingField>
              )}
            </NvSection>

            <NvSection caption={copy.sessionStyleLabel}>
              <NvSettingField>
                <textarea
                  className="nv-console-input"
                  rows={4}
                  value={story.textStylePrompt ?? ''}
                  aria-label={copy.sessionStyleLabel}
                  onChange={(e) => update({ textStylePrompt: e.target.value })}
                />
              </NvSettingField>
            </NvSection>

            <NvSection caption={copy.sessionRemindLabel} hint={t.reminder}>
              <NvSettingField>
                <textarea
                  className="nv-console-input"
                  rows={4}
                  value={story.perTurnPrompt ?? ''}
                  aria-label={copy.sessionRemindLabel}
                  onChange={(e) => update({ perTurnPrompt: e.target.value })}
                />
              </NvSettingField>
            </NvSection>

            <NvSection caption={copy.sessionRulesSection}>
              <NvSwitchRow
                title={copy.storyDice}
                checked={Boolean(story.diceInjectionEnabled)}
                onChange={(diceInjectionEnabled) => update({ diceInjectionEnabled })}
              />
              <NvSwitchRow
                title={copy.storyLedger}
                checked={Boolean(story.ledgerInjectionEnabled)}
                onChange={(ledgerInjectionEnabled) => update({ ledgerInjectionEnabled })}
              />
            </NvSection>

            <NvSection caption={copy.realitySection}>
              <NvSwitchRow
                title={copy.realityMasterTitle}
                checked={reality.enabled}
                onChange={(enabled) => setReality({ enabled })}
              />
              {reality.enabled && (
                <>
                  <NvSwitchRow
                    title={copy.realityTimeTitle}
                    checked={reality.injectTime}
                    onChange={(injectTime) => setReality({ injectTime })}
                  />
                  <NvSwitchRow
                    title={copy.realityTimezoneTitle}
                    checked={reality.injectTimezoneLocale}
                    onChange={(injectTimezoneLocale) => setReality({ injectTimezoneLocale })}
                  />
                  <NvSwitchRow
                    title={copy.realityDeviceTitle}
                    checked={reality.injectDeviceScreen}
                    onChange={(injectDeviceScreen) => setReality({ injectDeviceScreen })}
                  />
                  <NvSwitchRow
                    title={copy.realityBatteryTitle}
                    checked={reality.injectBatteryNetwork}
                    onChange={(injectBatteryNetwork) => setReality({ injectBatteryNetwork })}
                  />
                  <NvSwitchRow
                    title={copy.realityIpTitle}
                    checked={reality.injectNetworkIp}
                    onChange={(injectNetworkIp) => setReality({ injectNetworkIp })}
                  />
                  {sim.realityPreviewLine && (
                    <div className="nv-reality-preview-text">{sim.realityPreviewLine}</div>
                  )}
                </>
              )}
            </NvSection>
            <SessionProactiveSection sessionId={sim.activeSessionId} locale={state.locale} controller={controller} />
          </>
        )}
        </div>
      )}
    </aside>
  )
}
