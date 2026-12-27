import { useEffect, useMemo, useRef, useState } from 'react'
import type { LocaleCopy } from '../i18n/locales'

export type HeroArtPeriod = 'dawn' | 'day' | 'dusk' | 'night'
export type HeroEnergy = 'sleepy' | 'awake'
type SlackMode = 'idle' | 'sing' | 'dino'

interface HeroMoment {
  readonly art: HeroArtPeriod
  readonly energy: HeroEnergy
  readonly slacking: readonly (keyof LocaleCopy)[]
  readonly proper: readonly (keyof LocaleCopy)[]
}

const SONG_KEYS: readonly (keyof LocaleCopy)[] = [
  'heroSong0',
  'heroSong1',
  'heroSong2',
  'heroSong3',
  'heroSong4',
  'heroSong5',
]

const PROPER_SUFFIXES: readonly string[] = [
  ':P', ':D', ':)', ';)', ':3', 'XD', '=w=', '>:)', ':v', ':-)',
  '👋', '👍', '🫡', '✨', '☕', '🐟', '🦆', '🫠', '👀', '✌️', '🦖', '🎉', '👌', '🤸',
]

const GAME_HAPPY_KAOMOJI: readonly string[] = ['(ﾉ>ω<)ﾉ', '(๑•̀ㅂ•́)و✧', '(≧▽≦)']
const GAME_SAD_KAOMOJI: readonly string[] = ['(；´Д｀)', '(´；ω；`)', '(╥﹏╥)']

const AWAKE_SLACKING_KEYS: readonly (keyof LocaleCopy)[] = [
  'heroSlackAwake0',
  'heroSlackAwake1',
  'heroSlackAwake2',
  'heroSlackSleepy0',
  'heroSlackSleepy1',
]

export function resolveHeroMoment(hour: number): HeroMoment {
  if (hour >= 5 && hour < 9) {
    return {
      art: 'dawn',
      energy: 'sleepy',
      slacking: ['heroSlackSleepy0', 'heroSlackSleepy1', 'heroSlackNight1'],
      proper: ['heroProperDawn0', 'heroProperDawn1'],
    }
  }
  if (hour >= 9 && hour < 12) {
    return {
      art: 'day',
      energy: 'awake',
      slacking: AWAKE_SLACKING_KEYS,
      proper: ['heroProperMorning'],
    }
  }
  if (hour >= 12 && hour < 14) {
    return {
      art: 'day',
      energy: 'sleepy',
      slacking: ['heroSlackSleepy1', 'heroSlackNoon0', 'heroSlackSleepy0'],
      proper: ['heroProperNoon'],
    }
  }
  if (hour >= 14 && hour < 17) {
    return {
      art: 'day',
      energy: 'awake',
      slacking: AWAKE_SLACKING_KEYS,
      proper: ['heroProperAfternoon'],
    }
  }
  if (hour >= 17 && hour < 20) {
    return {
      art: 'dusk',
      energy: 'awake',
      slacking: AWAKE_SLACKING_KEYS,
      proper: ['heroProperDusk'],
    }
  }
  if (hour >= 20 && hour < 22) {
    return {
      art: 'night',
      energy: 'awake',
      slacking: AWAKE_SLACKING_KEYS,
      proper: ['heroProperEvening0', 'heroProperEvening1'],
    }
  }
  return {
    art: 'night',
    energy: 'sleepy',
    slacking: ['heroSlackNight0', 'heroSlackNight1', 'heroSlackSleepy1'],
    proper: ['heroProperNight0', 'heroProperNight1'],
  }
}

function readCurrentHour(): number {
  return new Date().getHours()
}

interface DinoState {
  cactus: number
  score: number
  jumping: boolean
  outcome: 'run' | 'win' | 'lose'
  hold: number
  moodIdx: number
}

const TRACK_LEN = 9

function stepDino(prev: DinoState): DinoState {
  if (prev.outcome !== 'run') {
    if (prev.hold > 0) return { ...prev, hold: prev.hold - 1 }
    return {
      cactus: TRACK_LEN - 1,
      score: prev.outcome === 'win' ? prev.score : 0,
      jumping: false,
      outcome: 'run',
      hold: 0,
      moodIdx: (prev.moodIdx + 1) % 3,
    }
  }
  const nextCactus = prev.cactus - 1
  if (nextCactus === 1) {
    const bonk = Math.random() < 0.24
    if (bonk) {
      return {
        ...prev,
        cactus: 1,
        jumping: false,
        outcome: 'lose',
        hold: 6,
        moodIdx: (prev.moodIdx + 1) % 3,
      }
    }
    return { ...prev, cactus: 1, jumping: true, score: prev.score + 10 }
  }
  if (nextCactus <= 0) {
    const nextScore = prev.score + 10
    if (nextScore >= 50 && nextScore % 50 === 0) {
      return {
        cactus: TRACK_LEN - 1,
        score: nextScore,
        jumping: false,
        outcome: 'win',
        hold: 5,
        moodIdx: (prev.moodIdx + 1) % 3,
      }
    }
    return { ...prev, cactus: TRACK_LEN - 1, jumping: false, score: nextScore }
  }
  return { ...prev, cactus: nextCactus, jumping: false, score: prev.score + 2 }
}

function renderDinoLine(st: DinoState, retryLabel: string): string {
  if (st.outcome === 'lose') {
    const sad = GAME_SAD_KAOMOJI[st.moodIdx % GAME_SAD_KAOMOJI.length]
    return st.hold > 3 ? `💥🦖🌵 ${st.score} ${sad}` : `${retryLabel} ${sad}`
  }
  if (st.outcome === 'win') {
    const happy = GAME_HAPPY_KAOMOJI[st.moodIdx % GAME_HAPPY_KAOMOJI.length]
    return `🦖✨ ${st.score} ${happy}`
  }
  const cells = Array.from({ length: TRACK_LEN }, () => '_')
  if (st.cactus >= 0 && st.cactus < TRACK_LEN) cells[st.cactus] = '🌵'
  const dino = st.jumping ? '🦖^' : '🦖'
  cells[0] = dino
  return `${cells.join('')} ${st.score}`
}

interface CharPhysics {
  x: number
  y: number
  rot: number
}

export function CreateHero({
  copy,
  sessionId,
  onSyncGreeting,
}: {
  readonly copy: LocaleCopy
  readonly sessionId: string
  readonly onSyncGreeting: (
    sessionId: string,
    slackingText: string,
    properText: string,
    caught: boolean,
  ) => void
}) {
  const [hour, setHour] = useState<number>(readCurrentHour)
  const moment = resolveHeroMoment(hour)
  const [seed, setSeed] = useState<number>(() => Math.floor(Math.random() * 1000))
  const [caught, setCaught] = useState<boolean>(false)
  const prevSessionRef = useRef<string>(sessionId)

  if (prevSessionRef.current !== sessionId) {
    prevSessionRef.current = sessionId
    setCaught(false)
    setSeed(Math.floor(Math.random() * 1000))
  }

  const slackMode: SlackMode = useMemo(() => {
    if (moment.energy === 'sleepy') return 'idle'
    const roll = seed % 3
    return roll === 0 ? 'idle' : roll === 1 ? 'sing' : 'dino'
  }, [moment.energy, seed])

  const [songIdx, setSongIdx] = useState<number>(() => seed % SONG_KEYS.length)
  const [dino, setDino] = useState<DinoState>(() => ({
    cactus: TRACK_LEN - 2,
    score: 0,
    jumping: false,
    outcome: 'run',
    hold: 0,
    moodIdx: seed % 3,
  }))

  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = readCurrentHour()
      setHour((prev) => (prev === next ? prev : next))
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (caught || slackMode !== 'sing') return
    const timer = window.setInterval(() => {
      setSongIdx((i) => (i + 1) % SONG_KEYS.length)
    }, 3200)
    return () => window.clearInterval(timer)
  }, [caught, slackMode])

  useEffect(() => {
    if (caught || slackMode !== 'dino') return
    const timer = window.setInterval(() => {
      setDino(stepDino)
    }, 340)
    return () => window.clearInterval(timer)
  }, [caught, slackMode])

  const idleKey = moment.slacking[seed % moment.slacking.length] ?? moment.slacking[0]
  const properKey = moment.proper[seed % moment.proper.length] ?? moment.proper[0]
  const suffix = PROPER_SUFFIXES[seed % PROPER_SUFFIXES.length] ?? ':P'

  const properText = `${copy[properKey]} ${suffix}`
  const slackingDisplay =
    slackMode === 'sing'
      ? copy[SONG_KEYS[songIdx % SONG_KEYS.length] ?? SONG_KEYS[0]]
      : slackMode === 'dino'
        ? renderDinoLine(dino, copy.heroDinoRetry)
        : copy[idleKey]

  const slackingSummary = useMemo(() => {
    if (slackMode === 'sing') return `${copy.heroSong0} (singing the Big Fat Fish song)`
    if (slackMode === 'dino') return '🦖___🌵___ (playing a text Chrome Dino mini-game)'
    return copy[idleKey]
  }, [slackMode, idleKey, copy])

  useEffect(() => {
    onSyncGreeting(sessionId, slackingSummary, properText, caught)
  }, [sessionId, slackingSummary, properText, caught, onSyncGreeting])

  const displayText = caught ? properText : slackingDisplay
  const chars = useMemo(() => Array.from(displayText), [displayText])

  const stageRef = useRef<HTMLDivElement | null>(null)
  const charRefs = useRef<(HTMLSpanElement | null)[]>([])
  const pointerRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  })
  const physicsRef = useRef<CharPhysics[]>([])
  const ribbonPosRef = useRef<{ x: number; y: number }>({ x: 0, y: -14 })
  const caughtRef = useRef<boolean>(caught)
  caughtRef.current = caught

  useEffect(() => {
    const prev = physicsRef.current
    const n = chars.length
    const base = ribbonPosRef.current
    const next: CharPhysics[] = []
    for (let i = 0; i < n; i++) {
      const sample = prev[Math.min(i, Math.max(0, prev.length - 1))]
      next.push({
        x: sample?.x ?? base.x,
        y: sample?.y ?? base.y,
        rot: sample?.rot ?? 0,
      })
    }
    physicsRef.current = next
  }, [chars, caught])

  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) return

    let raf = 0
    const start = performance.now()
    const WIND_RADIUS = 160
    const SKY_ALTITUDE = -14

    const tick = (now: number): void => {
      const tSec = (now - start) / 1000
      const states = physicsRef.current
      const spans = charRefs.current
      const stage = stageRef.current
      const isCaught = caughtRef.current

      if (stage !== null && states.length === chars.length) {
        const stageRect = stage.getBoundingClientRect()
        const ptr = pointerRef.current

        let targetRibbonX = isCaught ? 0 : Math.sin(tSec * 0.34) * 11
        let targetRibbonY = isCaught ? 0 : SKY_ALTITUDE + Math.sin(tSec * 0.52) * 4.5

        if (!isCaught && ptr.active) {
          const midX = stageRect.width * 0.5 + ribbonPosRef.current.x
          const midY = stageRect.height + ribbonPosRef.current.y - 18
          const rdx = midX - ptr.x
          const rdy = midY - ptr.y
          const rdist = Math.hypot(rdx, rdy)
          if (rdist < 200 && rdist > 1) {
            const p = (1 - rdist / 200) ** 2
            targetRibbonX += (rdx / rdist) * p * 18
            targetRibbonY += (rdy / rdist) * p * 6 - p * 3
          }
        }

        const ribbonEase = isCaught ? 0.2 : 0.055
        ribbonPosRef.current.x += (targetRibbonX - ribbonPosRef.current.x) * ribbonEase
        ribbonPosRef.current.y += (targetRibbonY - ribbonPosRef.current.y) * ribbonEase
        const rx = ribbonPosRef.current.x
        const ry = ribbonPosRef.current.y

        let maxResidual = Math.abs(rx) + Math.abs(ry)
        for (let i = 0; i < states.length; i++) {
          const st = states[i]
          const el = spans[i]
          if (!el) continue

          const phase = tSec * 1.05 - i * 0.32
          let targetY = isCaught ? 0 : ry + Math.sin(phase) * 2

          if (!isCaught && ptr.active) {
            const rect = el.getBoundingClientRect()
            const cx = rect.left + rect.width * 0.5 - stageRect.left
            const cy = rect.top + rect.height * 0.5 - stageRect.top
            const dist = Math.hypot(cx - ptr.x, cy - ptr.y)
            if (dist < WIND_RADIUS && dist > 0.5) {
              const power = (1 - dist / WIND_RADIUS) ** 2
              const pushDir = cy >= ptr.y ? 1 : -1
              targetY += pushDir * power * 6
            }
          }

          const charEase = isCaught ? 0.22 : 0.09
          st.x += ((isCaught ? 0 : rx) - st.x) * charEase
          st.y += (targetY - st.y) * charEase
        }

        for (let i = 0; i < states.length; i++) {
          const st = states[i]
          const el = spans[i]
          if (!el) continue

          let targetRot = 0
          if (!isCaught) {
            const prevY = states[Math.max(0, i - 1)].y
            const nextY = states[Math.min(states.length - 1, i + 1)].y
            targetRot = Math.atan2(nextY - prevY, 96) * (180 / Math.PI)
            targetRot = Math.max(-4, Math.min(4, targetRot))
          }
          st.rot += (targetRot - st.rot) * (isCaught ? 0.24 : 0.12)

          maxResidual = Math.max(maxResidual, Math.abs(st.x), Math.abs(st.y), Math.abs(st.rot))
          el.style.transform = `translate3d(${st.x.toFixed(2)}px, ${st.y.toFixed(2)}px, 0) rotate(${st.rot.toFixed(2)}deg)`
        }

        if (isCaught && maxResidual < 0.06) {
          for (let i = 0; i < spans.length; i++) {
            const el = spans[i]
            if (el) el.style.transform = ''
          }
          return
        }
      }
      raf = window.requestAnimationFrame(tick)
    }

    raf = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(raf)
  }, [chars, caught])

  return (
    <div
      ref={stageRef}
      className="nv-create-intro"
      data-hero-period={moment.art}
      data-hero-energy={moment.energy}
      data-hero-slack-mode={slackMode}
      data-hero-caught={caught ? 'true' : 'false'}
      onPointerMove={(e) => {
        if (caughtRef.current || !stageRef.current) return
        const rect = stageRef.current.getBoundingClientRect()
        pointerRef.current = {
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
          active: true,
        }
      }}
      onPointerLeave={() => {
        pointerRef.current.active = false
      }}
    >
      <div className="nv-create-art" aria-hidden="true" />
      <h1
        className={`nv-create-greeting nv-hero-ribbon${caught ? ' nv-hero-ribbon-caught' : ''}`}
        data-caught={caught ? 'true' : 'false'}
        onClick={(e) => {
          e.stopPropagation()
          if (!caught) setCaught(true)
        }}
      >
        {chars.map((ch, idx) => (
          <span
            key={idx}
            ref={(el) => {
              charRefs.current[idx] = el
            }}
            className="nv-hero-char"
          >
            {ch === ' ' ? '\u00A0' : ch}
          </span>
        ))}
      </h1>
    </div>
  )
}
