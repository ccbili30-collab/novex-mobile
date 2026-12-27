import type { ApiProtocol, ModelDetailConfig, ThinkingControlDialect } from '../bridge/protocol'
import { PROVIDER_PROFILES, detectProviderProfile, getEffectiveThinkingDialect } from './providerRegistry'

export interface EffectiveModelConfig {
  contextWindow: number
  maxOutputTokens?: number
  supportsNativeWebSearch: boolean
  supportsVision: boolean
  supportsTools: boolean
  thinkingDialect?: ThinkingControlDialect
  reasoningLevels?: string[]
}

export interface ModelCapabilities {
  effectiveModelId: string
  supportsTemperature: boolean
  temperatureMax: number
  supportsThinkingToggle: boolean
  supportsThinkingEffort: boolean
  isAlwaysReasoning: boolean
  thinkingControlMode: 'toggleable' | 'always_on' | 'unsupported'
}

export interface TemperaturePreset {
  label: string
  value: number
}

function stripVendorPrefix(rawModelId: string): string {
  const lower = rawModelId.trim().toLowerCase()
  const parts = lower.split('/').filter(Boolean)
  return parts.length > 1 ? parts[parts.length - 1] : lower
}

/**
 * Official Nov 2026 flagship context window & max single-response output limits.
 * Always picks the upper official ceiling for each model family so users get full capacity.
 */
export function inferFlagshipModelLimits(
  rawModelId: string,
  protocol: ApiProtocol = 'openai-chat',
): { contextWindow: number; maxOutputTokens: number } {
  const m = stripVendorPrefix(rawModelId)
  if (protocol === 'google-gemini' || /gemini-(?:1\.5|2|3|4)/i.test(m)) {
    return { contextWindow: 1_048_576, maxOutputTokens: 65_536 }
  }
  if (m.includes('mimo')) {
    return { contextWindow: 1_048_576, maxOutputTokens: 128_000 }
  }
  if (protocol === 'anthropic' || m.includes('claude') || m.includes('fable')) {
    if (/claude-3(?:[.-]5|[.-]0|-haiku|-sonnet|-opus)/i.test(m)) {
      return { contextWindow: 200_000, maxOutputTokens: 8_192 }
    }
    if (/claude-3[.-]7/i.test(m)) {
      return { contextWindow: 200_000, maxOutputTokens: 64_000 }
    }
    return { contextWindow: 1_000_000, maxOutputTokens: 128_000 }
  }
  if (/gpt-6/i.test(m)) {
    return { contextWindow: 1_050_000, maxOutputTokens: 128_000 }
  }
  if (/gpt-4\.1/i.test(m)) {
    return { contextWindow: 1_047_576, maxOutputTokens: 32_768 }
  }
  if (/gpt-5/i.test(m)) {
    return { contextWindow: 400_000, maxOutputTokens: 128_000 }
  }
  if (/^o[134](?:[-_]|$)/i.test(m)) {
    return { contextWindow: 200_000, maxOutputTokens: 100_000 }
  }
  if (m.includes('deepseek')) {
    if (/v4|deepseek-4/i.test(m)) {
      return { contextWindow: 1_000_000, maxOutputTokens: 384_000 }
    }
    if (/v3\.2|reasoner|r1/i.test(m)) {
      return { contextWindow: 163_840, maxOutputTokens: 65_536 }
    }
    return { contextWindow: 128_000, maxOutputTokens: 65_536 }
  }
  if (m.includes('qwen')) {
    if (/qwen[34]|qwen-long|qwen-plus|qwen-max|qwen-turbo/i.test(m)) {
      return { contextWindow: 1_000_000, maxOutputTokens: 65_536 }
    }
    return { contextWindow: 262_144, maxOutputTokens: 32_768 }
  }
  if (m.includes('kimi') || m.includes('moonshot')) {
    return { contextWindow: 262_144, maxOutputTokens: 128_000 }
  }
  if (m.includes('glm')) {
    return /glm-[56]/i.test(m)
      ? { contextWindow: 200_000, maxOutputTokens: 128_000 }
      : { contextWindow: 200_000, maxOutputTokens: 96_000 }
  }
  if (m.includes('grok')) {
    return /grok-[45]/i.test(m)
      ? { contextWindow: 1_000_000, maxOutputTokens: 128_000 }
      : { contextWindow: 256_000, maxOutputTokens: 65_536 }
  }
  if (m.includes('doubao')) {
    return { contextWindow: 256_000, maxOutputTokens: 32_768 }
  }
  return { contextWindow: 200_000, maxOutputTokens: 65_536 }
}

/**
 * Single Source of Truth for resolving a model's effective runtime configuration.
 * Shared across UI badges, ModelSwitchPopover, Context Telemetry, and live API requests.
 */
export function resolveEffectiveModelConfig(
  cfg: ModelDetailConfig | undefined,
  baseUrl = '',
  modelId = '',
  protocol: ApiProtocol = 'openai-chat',
): EffectiveModelConfig {
  const providerProfile = detectProviderProfile(baseUrl, protocol)
  const useProbed = Boolean(cfg?.probedSnapshot && cfg.smartConfig !== false)
  const snap = useProbed ? cfg!.probedSnapshot! : undefined
  const inferred = modelId.trim() ? inferFlagshipModelLimits(modelId, protocol) : null

  const rawCtx = snap?.contextWindow ?? cfg?.contextWindow
  const contextWindow =
    typeof rawCtx === 'number' && Number.isFinite(rawCtx) && rawCtx >= 4096
      ? Math.floor(rawCtx)
      : (inferred?.contextWindow ?? 128_000)

  const rawOut = snap?.maxOutputTokens ?? cfg?.maxOutputTokens
  const maxOutputTokens =
    typeof rawOut === 'number' && Number.isFinite(rawOut) && rawOut >= 256 && rawOut <= 512_000
      ? Math.floor(rawOut)
      : undefined

  const supportsNativeWebSearch =
    snap !== undefined
      ? snap.supportsNativeWebSearch
      : typeof cfg?.supportsNativeWebSearch === 'boolean'
        ? cfg.supportsNativeWebSearch
        : Boolean(PROVIDER_PROFILES[providerProfile].supportsNativeWebSearchByDefault)

  const supportsVision =
    snap !== undefined
      ? snap.inputModalities.includes('image')
      : typeof cfg?.supportsVision === 'boolean'
        ? cfg.supportsVision
        : Array.isArray(cfg?.inputModalities)
          ? cfg.inputModalities.includes('image')
          : true

  const supportsTools =
    snap !== undefined
      ? snap.supportsTools
      : cfg?.supportsTools !== false

  const rawDialect = snap?.thinkingDialect ?? cfg?.thinkingDialect
  const thinkingDialect =
    cfg?.smartConfig === false
      ? rawDialect
      : getEffectiveThinkingDialect(rawDialect, baseUrl)
  const reasoningLevels =
    snap?.reasoningLevels && snap.reasoningLevels.length > 0
      ? snap.reasoningLevels
      : Array.isArray(cfg?.reasoningLevels) && cfg.reasoningLevels.length > 0
        ? cfg.reasoningLevels
        : undefined

  return {
    contextWindow,
    maxOutputTokens,
    supportsNativeWebSearch,
    supportsVision,
    supportsTools,
    thinkingDialect,
    reasoningLevels,
  }
}

export function resolveModelCapabilities(
  protocol: ApiProtocol = 'openai-chat',
  rawModelId: string,
  thinkingEnabled = false,
  baseUrl = '',
): ModelCapabilities {
  const m = stripVendorPrefix(rawModelId)
  const isOfficialDeepSeekHost = detectProviderProfile(baseUrl, protocol) === 'deepseek'
  const isDeepSeekReasoner = m.includes('reasoner') || m.includes('deepseek-r1')
  const isOpenAiOSeries = /^o[134](?:[-_]|$)/.test(m)
  const isQwqSeries = /^qwq(?:[-_]|$)/.test(m)

  let effectiveModelId = rawModelId.trim()
  const isOfficialDeepSeekModelPair =
    isOfficialDeepSeekHost &&
    (effectiveModelId === 'deepseek-chat' || effectiveModelId === 'deepseek-reasoner')
  if (isOfficialDeepSeekModelPair) {
    effectiveModelId = thinkingEnabled ? 'deepseek-reasoner' : 'deepseek-chat'
  }

  const isAlwaysReasoning = !isOfficialDeepSeekModelPair && (isDeepSeekReasoner || isOpenAiOSeries || isQwqSeries)
  const activeReasoning = isAlwaysReasoning || thinkingEnabled

  if (protocol === 'anthropic') {
    return {
      effectiveModelId,
      supportsTemperature: !activeReasoning,
      temperatureMax: 1,
      supportsThinkingToggle: true,
      supportsThinkingEffort: true,
      isAlwaysReasoning: false,
      thinkingControlMode: 'toggleable',
    }
  }

  if (protocol === 'google-gemini') {
    return {
      effectiveModelId,
      supportsTemperature: true,
      temperatureMax: 2,
      supportsThinkingToggle: true,
      supportsThinkingEffort: true,
      isAlwaysReasoning: false,
      thinkingControlMode: 'toggleable',
    }
  }

  if (isOfficialDeepSeekModelPair) {
    return {
      effectiveModelId,
      supportsTemperature: !activeReasoning,
      temperatureMax: 2,
      supportsThinkingToggle: true,
      supportsThinkingEffort: false,
      isAlwaysReasoning: isDeepSeekReasoner && effectiveModelId !== 'deepseek-chat',
      thinkingControlMode: 'toggleable',
    }
  }

  return {
    effectiveModelId,
    supportsTemperature: !activeReasoning,
    temperatureMax: 2,
    supportsThinkingToggle: !isAlwaysReasoning,
    supportsThinkingEffort: true,
    isAlwaysReasoning,
    thinkingControlMode: isAlwaysReasoning ? 'always_on' : 'toggleable',
  }
}

export function resolveEffectiveThinkingOptions(
  protocol: ApiProtocol = 'openai-chat',
  modelId: string,
  baseUrl = '',
  thinkingEnabled = false,
  customCfg?: ModelDetailConfig,
): {
  caps: ModelCapabilities
  supportsToggle: boolean
  effortOptions: string[]
} {
  const caps = resolveModelCapabilities(protocol, modelId, thinkingEnabled, baseUrl)
  const effectiveCfg = resolveEffectiveModelConfig(customCfg, baseUrl, modelId, protocol)
  const customLevels =
    effectiveCfg.reasoningLevels && effectiveCfg.reasoningLevels.length > 0
      ? effectiveCfg.reasoningLevels
      : null

  if (!customLevels) {
    const defaultEfforts = caps.supportsThinkingEffort ? ['low', 'medium', 'high'] : []
    return {
      caps,
      supportsToggle: caps.supportsThinkingToggle,
      effortOptions: defaultEfforts,
    }
  }

  const disabledSet = new Set(['disabled', 'off', 'none'])
  const nonDisabled = customLevels.filter((lv) => !disabledSet.has(lv.trim().toLowerCase()))
  const supportsToggle = !caps.isAlwaysReasoning && nonDisabled.length > 0
  const effortOptions =
    nonDisabled.length === 1 && nonDisabled[0].trim().toLowerCase() === 'enabled'
      ? []
      : nonDisabled

  return { caps, supportsToggle, effortOptions }
}

export function getOfficialTemperaturePresets(
  rawModelId: string,
  protocol: ApiProtocol = 'openai-chat',
  locale: 'zh' | 'en' = 'zh',
): { defaultTemp: number; presets: TemperaturePreset[] } {
  const m = rawModelId.trim().toLowerCase()
  const zh = locale === 'zh'
  if (m.includes('deepseek')) {
    return {
      defaultTemp: 1.3,
      presets: [
        { label: zh ? '代码 0.0' : 'Code 0.0', value: 0.0 },
        { label: zh ? '分析 1.0' : 'Analysis 1.0', value: 1.0 },
        { label: zh ? '对话 1.3' : 'Chat 1.3', value: 1.3 },
        { label: zh ? '写作 1.5' : 'Write 1.5', value: 1.5 },
      ],
    }
  }
  if (protocol === 'google-gemini' || m.includes('gemini')) {
    return {
      defaultTemp: 1.0,
      presets: [
        { label: zh ? '严谨 0.2' : 'Precise 0.2', value: 0.2 },
        { label: zh ? '官方 1.0' : 'Official 1.0', value: 1.0 },
        { label: zh ? '灵感 1.4' : 'Creative 1.4', value: 1.4 },
      ],
    }
  }
  if (protocol === 'anthropic' || m.includes('claude')) {
    return {
      defaultTemp: 1.0,
      presets: [
        { label: zh ? '严谨 0.2' : 'Precise 0.2', value: 0.2 },
        { label: zh ? '均衡 0.7' : 'Balanced 0.7', value: 0.7 },
        { label: zh ? '官方 1.0' : 'Official 1.0', value: 1.0 },
      ],
    }
  }
  if (m.includes('qwen')) {
    return {
      defaultTemp: 0.7,
      presets: [
        { label: zh ? '严谨 0.3' : 'Precise 0.3', value: 0.3 },
        { label: zh ? '官方 0.7' : 'Official 0.7', value: 0.7 },
        { label: zh ? '创意 1.0' : 'Creative 1.0', value: 1.0 },
      ],
    }
  }
  return {
    defaultTemp: 1.0,
    presets: [
      { label: zh ? '严谨 0.2' : 'Precise 0.2', value: 0.2 },
      { label: zh ? '均衡 0.7' : 'Balanced 0.7', value: 0.7 },
      { label: zh ? '官方 1.0' : 'Official 1.0', value: 1.0 },
      { label: zh ? '灵感 1.2' : 'Creative 1.2', value: 1.2 },
    ],
  }
}

export function findProviderModelConfig(
  providers: readonly { baseUrl: string; apiKey: string; modelConfigs?: Record<string, ModelDetailConfig> }[],
  modelId: string,
  baseUrl: string,
  apiKey: string,
): ModelDetailConfig | undefined {
  const normUrl = baseUrl.trim().replace(/\/+$/, '')
  const normKey = apiKey.trim()
  const exact = normKey
    ? providers.find((p) => p.baseUrl.trim().replace(/\/+$/, '') === normUrl && p.apiKey.trim() === normKey)
    : undefined
  const matched = exact ?? providers.find((p) => p.baseUrl.trim().replace(/\/+$/, '') === normUrl)
  return matched?.modelConfigs?.[modelId]
}

export function clampThinkingEffort<T extends string>(
  effort: T | undefined,
  allowedLevels: readonly string[] | undefined,
): T | undefined {
  if (!effort || !allowedLevels || allowedLevels.length === 0) return effort
  return allowedLevels.includes(effort) ? effort : (allowedLevels[0] as T)
}
