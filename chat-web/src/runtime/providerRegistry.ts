import type { ApiProtocol, ThinkingControlDialect } from '../bridge/protocol'

export type ProviderProfileId =
  | 'custom'
  | 'deepseek'
  | 'mimo'
  | 'dashscope'
  | 'moonshot'
  | 'zhipu'
  | 'siliconflow'
  | 'volcengine'
  | 'openrouter'
  | 'openai'
  | 'anthropic'
  | 'google-gemini'

export interface ProviderProfile {
  id: ProviderProfileId
  labelZh: string
  labelEn: string
  protocol: ApiProtocol
  defaultBaseUrl: string
  defaultThinkingDialect: ThinkingControlDialect
  supportsNativeWebSearchByDefault?: boolean
}

/** UI display order ranked by real-world usage: universal OpenAI relay first, domestic/popular direct APIs next, overseas direct last. */
export const ORDERED_PROVIDER_PRESET_IDS: readonly ProviderProfileId[] = [
  'custom',
  'deepseek',
  'mimo',
  'dashscope',
  'moonshot',
  'zhipu',
  'siliconflow',
  'volcengine',
  'openrouter',
  'openai',
  'anthropic',
  'google-gemini',
]

export const PROVIDER_PROFILES: Record<ProviderProfileId, ProviderProfile> = {
  custom: {
    id: 'custom',
    labelZh: 'OpenAI 通用兼容（中转）',
    labelEn: 'OpenAI Compatible (Relay)',
    protocol: 'openai-chat',
    defaultBaseUrl: '',
    defaultThinkingDialect: 'auto',
  },
  deepseek: {
    id: 'deepseek',
    labelZh: 'DeepSeek 官方',
    labelEn: 'DeepSeek',
    protocol: 'openai-chat',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    defaultThinkingDialect: 'auto',
    supportsNativeWebSearchByDefault: true,
  },
  mimo: {
    id: 'mimo',
    labelZh: '小米 MiMo',
    labelEn: 'Xiaomi MiMo',
    protocol: 'openai-chat',
    defaultBaseUrl: 'https://api.xiaomimimo.com/v1',
    defaultThinkingDialect: 'thinking_disabled',
  },
  dashscope: {
    id: 'dashscope',
    labelZh: '通义千问 / 阿里百炼',
    labelEn: 'Qwen / DashScope',
    protocol: 'openai-chat',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultThinkingDialect: 'enable_thinking',
  },
  moonshot: {
    id: 'moonshot',
    labelZh: 'Kimi (月之暗面)',
    labelEn: 'Kimi (Moonshot)',
    protocol: 'openai-chat',
    defaultBaseUrl: 'https://api.moonshot.cn/v1',
    defaultThinkingDialect: 'thinking_disabled',
  },
  zhipu: {
    id: 'zhipu',
    labelZh: '智谱 GLM',
    labelEn: 'Zhipu GLM',
    protocol: 'openai-chat',
    defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultThinkingDialect: 'thinking_disabled',
  },
  siliconflow: {
    id: 'siliconflow',
    labelZh: '硅基流动',
    labelEn: 'SiliconFlow',
    protocol: 'openai-chat',
    defaultBaseUrl: 'https://api.siliconflow.cn/v1',
    defaultThinkingDialect: 'enable_thinking',
  },
  volcengine: {
    id: 'volcengine',
    labelZh: '火山方舟',
    labelEn: 'Volcengine Ark',
    protocol: 'openai-chat',
    defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultThinkingDialect: 'thinking_disabled',
  },
  openrouter: {
    id: 'openrouter',
    labelZh: 'OpenRouter',
    labelEn: 'OpenRouter',
    protocol: 'openai-chat',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultThinkingDialect: 'openrouter_reasoning',
  },
  openai: {
    id: 'openai',
    labelZh: 'OpenAI 官方',
    labelEn: 'OpenAI',
    protocol: 'openai-chat',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultThinkingDialect: 'reasoning_effort',
  },
  anthropic: {
    id: 'anthropic',
    labelZh: 'Anthropic (Claude)',
    labelEn: 'Anthropic (Claude)',
    protocol: 'anthropic',
    defaultBaseUrl: 'https://api.anthropic.com',
    defaultThinkingDialect: 'thinking_disabled',
  },
  'google-gemini': {
    id: 'google-gemini',
    labelZh: 'Google Gemini',
    labelEn: 'Google Gemini',
    protocol: 'google-gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultThinkingDialect: 'auto',
    supportsNativeWebSearchByDefault: true,
  },
}

/** Headers that prevent OkHttp, Nginx, Cloudflare, and relays from gzip-buffering SSE streams. */
export const STREAM_ANTI_BUFFER_HEADERS: Record<string, string> = {
  Accept: 'text/event-stream',
  'Cache-Control': 'no-cache',
  'Accept-Encoding': 'identity',
}

function parseHostname(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/#$/, '')
  if (!clean) return ''
  try {
    return new URL(/^https?:\/\//i.test(clean) ? clean : `https://${clean}`).hostname.toLowerCase()
  } catch {
    return ''
  }
}

export function detectProviderProfile(
  baseUrl: string,
  protocol: ApiProtocol = 'openai-chat',
): ProviderProfileId {
  const host = parseHostname(baseUrl)
  if (host === 'openrouter.ai' || host.endsWith('.openrouter.ai')) return 'openrouter'
  if (host === 'deepseek.com' || host.endsWith('.deepseek.com')) return 'deepseek'
  if (host === 'xiaomimimo.com' || host.endsWith('.xiaomimimo.com')) return 'mimo'
  if (host === 'api.openai.com' || host.endsWith('.openai.com')) return 'openai'
  if (host === 'api.anthropic.com' || host.endsWith('.anthropic.com')) return 'anthropic'
  if (host === 'generativelanguage.googleapis.com') return 'google-gemini'
  if (host === 'api.siliconflow.cn' || host === 'api.siliconflow.com' || host.endsWith('.siliconflow.cn')) {
    return 'siliconflow'
  }
  if (host.endsWith('.volces.com') || host === 'volces.com') return 'volcengine'
  if (host.endsWith('.aliyuncs.com')) return 'dashscope'
  if (host === 'open.bigmodel.cn' || host.endsWith('.bigmodel.cn')) return 'zhipu'
  if (host === 'api.moonshot.cn' || host === 'api.moonshot.ai' || host.endsWith('.moonshot.cn')) {
    return 'moonshot'
  }
  if (protocol === 'anthropic') return 'anthropic'
  if (protocol === 'google-gemini') return 'google-gemini'
  return 'custom'
}

export function getEffectiveThinkingDialect(
  explicitDialect: ThinkingControlDialect | undefined,
  baseUrl: string,
  protocol: ApiProtocol = 'openai-chat',
  modelId = '',
): ThinkingControlDialect {
  if (explicitDialect && explicitDialect !== 'auto') return explicitDialect
  const profileId = detectProviderProfile(baseUrl, protocol)
  const providerDefault = PROVIDER_PROFILES[profileId].defaultThinkingDialect
  if (providerDefault !== 'auto') return providerDefault
  // For unprobed custom relays (OpenAI compatible), infer best off-thinking dialect by model family
  // so turning off thinking works out of the box even before running a manual probe.
  if (profileId === 'custom' && protocol === 'openai-chat' && modelId.trim()) {
    const clean = modelId.trim().toLowerCase().split('/').pop() ?? ''
    if (clean.startsWith('qwen')) return 'enable_thinking'
    if (
      clean.startsWith('glm') ||
      clean.startsWith('kimi') ||
      clean.startsWith('mimo') ||
      clean.startsWith('doubao') ||
      (clean.startsWith('deepseek') && !clean.includes('r1') && !clean.includes('reasoner'))
    ) {
      return 'thinking_disabled'
    }
  }
  return providerDefault
}

/**
 * Strips trailing slashes; if the user appends `#` (Cherry Studio / NewAPI convention),
 * signals that the exact URL must be used verbatim without auto-appending `/v1` or endpoints.
 */
function splitVerbatimUrl(baseUrl: string): { raw: string; verbatim: boolean } {
  const trimmed = baseUrl.trim()
  if (trimmed.endsWith('#')) {
    return { raw: trimmed.slice(0, -1).replace(/\/+$/, ''), verbatim: true }
  }
  return { raw: trimmed.replace(/\/+$/, ''), verbatim: false }
}

function hasVersionSegment(url: string): boolean {
  try {
    const pathname = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).pathname.replace(/\/+$/, '')
    return /\/v\d+(?:alpha|beta)?$/i.test(pathname) || /\/v\d+(?:alpha|beta)?\//i.test(pathname)
  } catch {
    return /\/v\d+(?:alpha|beta)?(?:\/|$)/i.test(url)
  }
}

export function resolveProviderChatCompletionsUrl(baseUrl: string): string {
  const { raw, verbatim } = splitVerbatimUrl(baseUrl)
  if (!raw) return ''
  if (verbatim || raw.endsWith('/chat/completions')) return raw
  const profile = detectProviderProfile(raw, 'openai-chat')
  if (profile === 'openrouter') {
    if (raw.endsWith('/api/v1')) return `${raw}/chat/completions`
    if (raw.endsWith('/api')) return `${raw}/v1/chat/completions`
    if (!hasVersionSegment(raw)) return `${raw}/api/v1/chat/completions`
    return `${raw}/chat/completions`
  }
  if (profile === 'deepseek') {
    return `${raw}/chat/completions`
  }
  if (!hasVersionSegment(raw)) {
    return `${raw}/v1/chat/completions`
  }
  return `${raw}/chat/completions`
}

export function resolveProviderResponsesUrl(baseUrl: string): string {
  const { raw, verbatim } = splitVerbatimUrl(baseUrl)
  if (!raw) return ''
  if (verbatim || raw.endsWith('/responses')) return raw
  const profile = detectProviderProfile(raw, 'openai-responses')
  if (profile === 'openrouter') {
    if (raw.endsWith('/api/v1')) return `${raw}/responses`
    if (raw.endsWith('/api')) return `${raw}/v1/responses`
    if (!hasVersionSegment(raw)) return `${raw}/api/v1/responses`
    return `${raw}/responses`
  }
  if (!hasVersionSegment(raw)) {
    return `${raw}/v1/responses`
  }
  return `${raw}/responses`
}

export function resolveProviderAnthropicUrl(baseUrl: string): string {
  const { raw, verbatim } = splitVerbatimUrl(baseUrl)
  if (!raw) return ''
  if (verbatim || raw.endsWith('/messages')) return raw
  if (hasVersionSegment(raw)) return `${raw}/messages`
  return `${raw}/v1/messages`
}

export function resolveProviderGeminiStreamUrl(
  baseUrl: string,
  modelId: string,
  apiKey: string,
): string {
  const { raw, verbatim } = splitVerbatimUrl(baseUrl)
  const clean = raw || 'https://generativelanguage.googleapis.com/v1beta'
  const modelClean = modelId.trim().replace(/^models\//, '')
  if (verbatim) {
    return clean.includes('?') ? clean : `${clean}?alt=sse&key=${encodeURIComponent(apiKey.trim())}`
  }
  const withoutModels = clean.includes('/models') ? clean.split('/models')[0] : clean
  const root = hasVersionSegment(withoutModels) ? withoutModels : `${withoutModels}/v1beta`
  return `${root}/models/${encodeURIComponent(modelClean)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey.trim())}`
}

export function resolveProviderModelsUrl(
  baseUrl: string,
  protocol: ApiProtocol,
  apiKey: string,
): string {
  const { raw, verbatim } = splitVerbatimUrl(baseUrl)
  if (protocol === 'google-gemini') {
    const clean = raw || 'https://generativelanguage.googleapis.com/v1beta'
    const withoutModels = clean.includes('/models') ? clean.split('/models')[0] : clean
    const root = verbatim || hasVersionSegment(withoutModels) ? withoutModels : `${withoutModels}/v1beta`
    return `${root}/models?key=${encodeURIComponent(apiKey.trim())}`
  }
  if (protocol === 'anthropic') {
    const base = raw.replace(/\/messages$/, '')
    const root = verbatim || hasVersionSegment(base) ? base : `${base}/v1`
    return `${root}/models`
  }
  const stripped = raw.replace(/\/chat\/completions$/, '').replace(/\/responses$/, '')
  if (verbatim) return `${stripped}/models`
  const profile = detectProviderProfile(stripped, protocol)
  if (profile === 'openrouter') {
    if (stripped.endsWith('/api/v1')) return `${stripped}/models`
    if (stripped.endsWith('/api')) return `${stripped}/v1/models`
    if (!hasVersionSegment(stripped)) return `${stripped}/api/v1/models`
  }
  const root = hasVersionSegment(stripped) ? stripped : `${stripped}/v1`
  return `${root}/models`
}
