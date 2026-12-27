import { readSystemTheme } from '../bridge/nativeHost'
import type { RealityInjectionSettings } from '../bridge/protocol'

export function defaultRealityInjectionSettings(): RealityInjectionSettings {
  return { enabled: false, injectTime: true, injectTimezoneLocale: true,
    injectNetworkIp: false, injectDeviceScreen: true, injectBatteryNetwork: false }
}

let cachedIpSummary: string | null = null
let pendingIp: Promise<string | null> | null = null

async function queryIp(): Promise<string | null> {
  for (const url of ['https://ipwho.is/', 'https://api.ipify.org?format=json']) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(3200), credentials: 'omit', referrerPolicy: 'no-referrer',
      })
      if (!response.ok) continue
      const { ip, country, region, city } = await response.json()
      if (typeof ip !== 'string' || !ip.trim()) continue
      if (url.includes('ipify')) return ip
      if (country || city) return `${ip} (${[country, region, city].filter(Boolean).join(' ')})`
    } catch { /* Try the address-only provider if the regional lookup is unavailable. */ }
  }
  return null
}

export async function probePublicIpSummary(): Promise<string | null> {
  if (import.meta.env.MODE === 'test' || typeof window === 'undefined' || globalThis.navigator?.onLine === false) return null
  if (cachedIpSummary) return cachedIpSummary
  pendingIp ??= queryIp().then(result => cachedIpSummary = result).finally(() => { pendingIp = null })
  return pendingIp
}

type DeviceNavigator = Navigator & {
  getBattery?: () => Promise<{ level: number; charging: boolean }>
  connection?: { effectiveType?: string }
}
let cachedBattery: string | null = null

export async function probeBatterySummary(): Promise<string | null> {
  if (cachedBattery) return cachedBattery
  try {
    const battery = await (globalThis.navigator as DeviceNavigator | undefined)?.getBattery?.()
    if (battery && Number.isFinite(battery.level)) {
      cachedBattery = `${Math.round(battery.level * 100)}% (${battery.charging ? 'charging' : 'unplugged'})`
    }
  } catch { /* Battery access can be denied by browser policy. */ }
  return cachedBattery
}

function platform(nav?: Navigator): string {
  const ua = `${nav?.platform ?? ''} ${nav?.userAgent ?? ''}`
  if (/iPhone|iPod|iPad/i.test(ua) || (/Mac/i.test(ua) && (nav?.maxTouchPoints ?? 0) > 1)) return 'iOS'
  if (/Android/i.test(ua)) return 'Android'
  if (/Mac/i.test(ua)) return 'macOS'
  if (/Win/i.test(ua)) return 'Windows'
  return nav?.maxTouchPoints ? 'Touch' : 'Desktop'
}

type RealityOptions = {
  now?: Date
  ipSummary?: string | null
  batterySummary?: string | null
  theme?: 'light' | 'dark'
  locale?: 'zh' | 'en'
}

export function buildRealityContextBlock(settings: RealityInjectionSettings | undefined, opts?: RealityOptions): {
  block: string; previewLine: string
} {
  if (!settings?.enabled) return { block: '', previewLine: '' }
  const zh = opts?.locale !== 'en'
  const now = opts?.now ?? new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const nav = globalThis.navigator as DeviceNavigator | undefined
  const lines: string[] = []
  if (settings.injectTime) {
    const hour = now.getHours()
    const period = [5, 8, 11, 14, 18, 20, 23].filter(start => hour >= start).length
    const periods = zh ? ['深夜','清晨','上午','中午','下午','傍晚','夜晚','深夜']
      : ['late night','dawn','morning','midday','afternoon','dusk','night','late night']
    const weekday = zh ? '星期' + '日一二三四五六'[now.getDay()] : ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][now.getDay()]
    lines.push(`${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())} ${weekday} ${pad(hour)}:${pad(now.getMinutes())} ${periods[period]}`)
  }
  if (settings.injectTimezoneLocale) {
    const offset = -now.getTimezoneOffset()
    const utc = `UTC${offset < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offset)/60))}:${pad(Math.abs(offset)%60)}`
    lines.push([Intl.DateTimeFormat().resolvedOptions().timeZone, utc, nav?.language].filter(Boolean).join(' '))
  }
  if (settings.injectNetworkIp) lines.push(opts?.ipSummary || (zh ? '公网地址获取中或当前受限' : 'IP unavailable/restricted'))
  if (settings.injectDeviceScreen) {
    const viewport = globalThis.window?.innerWidth && window.innerHeight ? `${window.innerWidth}×${window.innerHeight}` : ''
    const theme = opts?.theme ?? readSystemTheme()
    lines.push([platform(nav), viewport, zh ? (theme === 'dark' ? '深色' : '浅色') : theme].filter(Boolean).join(' '))
  }
  if (settings.injectBatteryNetwork) {
    const online = typeof nav?.onLine === 'boolean' ? (nav.onLine ? (zh ? '在线' : 'online') : (zh ? '离线' : 'offline')) : ''
    const status = [online, nav?.connection?.effectiveType, opts?.batterySummary].filter(Boolean).join(' ')
    if (status) lines.push(status)
  }
  return { block: lines.length ? ['[Real-World Environment Context]', ...lines].join('\n') : '', previewLine: lines.join(' · ') }
}
