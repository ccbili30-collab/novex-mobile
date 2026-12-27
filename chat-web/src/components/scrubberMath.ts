export const MIN_SCROLL_OVERFLOW_PX = 36
export const EDGE_MARGIN_PX = 10
export const THIN_THUMB_MIN_PX = 28
export const THIN_THUMB_MAX_PX = 84
export const HANDLE_HEIGHT_PX = 44

export interface ScrubberOverflow {
  floor: number
  hasOverflow: boolean
}

export interface ScrubberMetrics {
  floor: number
  hasOverflow: boolean
  ratio: number
  thinSize: number
  thinY: number
  handleY: number
}

/**
 * Pure overflow calculation independent of whether the scrubber DOM track is mounted yet.
 */
export function computeOverflow(
  scrollHeight: number,
  clientHeight: number,
): ScrubberOverflow {
  const floor = Math.max(0, scrollHeight - clientHeight)
  return {
    floor,
    hasOverflow: floor > MIN_SCROLL_OVERFLOW_PX,
  }
}

/**
 * Computes normalized ratio plus thin-thumb and draggable-handle coordinates along the rail.
 */
export function computeScrubberMetrics(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
  trackClientHeight: number,
): ScrubberMetrics | null {
  const { floor, hasOverflow } = computeOverflow(scrollHeight, clientHeight)
  if (!hasOverflow) return null

  const trackHeight = Math.max(0, trackClientHeight - EDGE_MARGIN_PX * 2)
  if (trackHeight <= 0) return null

  const ratio = floor > 0 ? Math.max(0, Math.min(1, scrollTop / floor)) : 1
  const safeScrollHeight = Math.max(1, scrollHeight)
  const thinSize = Math.max(
    THIN_THUMB_MIN_PX,
    Math.min(THIN_THUMB_MAX_PX, (clientHeight / safeScrollHeight) * trackHeight),
  )
  const thinTravel = Math.max(0, trackHeight - thinSize)
  const thinY = EDGE_MARGIN_PX + ratio * thinTravel

  const handleTravel = Math.max(0, trackHeight - HANDLE_HEIGHT_PX)
  const handleY = EDGE_MARGIN_PX + ratio * handleTravel

  return {
    floor,
    hasOverflow,
    ratio,
    thinSize,
    thinY,
    handleY,
  }
}

/**
 * Maps a pointer clientY coordinate within the rail rect to a clamped 0..1 scroll ratio.
 */
export function computeRatioFromClientY(
  clientY: number,
  trackTop: number,
  trackBottom: number,
): number {
  const usableTop = trackTop + EDGE_MARGIN_PX + HANDLE_HEIGHT_PX / 2
  const usableBottom = trackBottom - EDGE_MARGIN_PX - HANDLE_HEIGHT_PX / 2
  const span = Math.max(1, usableBottom - usableTop)
  return Math.max(0, Math.min(1, (clientY - usableTop) / span))
}
