import { describe, expect, it } from 'vitest'
import {
  EDGE_MARGIN_PX,
  HANDLE_HEIGHT_PX,
  MIN_SCROLL_OVERFLOW_PX,
  THIN_THUMB_MAX_PX,
  THIN_THUMB_MIN_PX,
  computeOverflow,
  computeRatioFromClientY,
  computeScrubberMetrics,
} from './scrubberMath'

describe('scrubberMath', () => {
  it('detects overflow independently of whether a track DOM element exists yet', () => {
    expect(computeOverflow(600, 600)).toEqual({ floor: 0, hasOverflow: false })
    expect(computeOverflow(600 + MIN_SCROLL_OVERFLOW_PX, 600)).toEqual({
      floor: MIN_SCROLL_OVERFLOW_PX,
      hasOverflow: false,
    })
    expect(computeOverflow(600 + MIN_SCROLL_OVERFLOW_PX + 1, 600)).toEqual({
      floor: MIN_SCROLL_OVERFLOW_PX + 1,
      hasOverflow: true,
    })
  })

  it('computes clamped ratio, thinSize bounds, and top-to-bottom handleY span', () => {
    const trackHeight = 520
    const top = computeScrubberMetrics(-40, 2400, 600, trackHeight)
    const mid = computeScrubberMetrics(900, 2400, 600, trackHeight)
    const bot = computeScrubberMetrics(2500, 2400, 600, trackHeight)

    expect(top).not.toBeNull()
    expect(mid).not.toBeNull()
    expect(bot).not.toBeNull()

    expect(top!.ratio).toBe(0)
    expect(top!.handleY).toBe(EDGE_MARGIN_PX)

    expect(mid!.ratio).toBeCloseTo(0.5, 4)
    expect(mid!.thinSize).toBeGreaterThanOrEqual(THIN_THUMB_MIN_PX)
    expect(mid!.thinSize).toBeLessThanOrEqual(THIN_THUMB_MAX_PX)

    expect(bot!.ratio).toBe(1)
    expect(bot!.handleY).toBe(trackHeight - EDGE_MARGIN_PX - HANDLE_HEIGHT_PX)

    // Ultra-long 200k chat clamps thinSize to THIN_THUMB_MIN_PX; short overflow clamps to THIN_THUMB_MAX_PX
    const ultraLong = computeScrubberMetrics(0, 180000, 600, trackHeight)
    const shortOverflow = computeScrubberMetrics(0, 720, 600, trackHeight)
    expect(ultraLong!.thinSize).toBe(THIN_THUMB_MIN_PX)
    expect(shortOverflow!.thinSize).toBe(THIN_THUMB_MAX_PX)
  })

  it('returns null when overflow is insufficient or usable track height is empty', () => {
    expect(computeScrubberMetrics(0, 610, 600, 500)).toBeNull()
    expect(computeScrubberMetrics(0, 1200, 600, EDGE_MARGIN_PX * 2)).toBeNull()
  })

  it('maps pointer clientY cleanly from top usable edge to bottom usable edge with clamping', () => {
    const trackTop = 100
    const trackBottom = 600
    const usableTop = trackTop + EDGE_MARGIN_PX + HANDLE_HEIGHT_PX / 2
    const usableBottom = trackBottom - EDGE_MARGIN_PX - HANDLE_HEIGHT_PX / 2

    expect(computeRatioFromClientY(usableTop - 50, trackTop, trackBottom)).toBe(0)
    expect(computeRatioFromClientY(usableTop, trackTop, trackBottom)).toBe(0)
    expect(computeRatioFromClientY((usableTop + usableBottom) / 2, trackTop, trackBottom)).toBeCloseTo(0.5, 5)
    expect(computeRatioFromClientY(usableBottom, trackTop, trackBottom)).toBe(1)
    expect(computeRatioFromClientY(usableBottom + 80, trackTop, trackBottom)).toBe(1)
  })
})
