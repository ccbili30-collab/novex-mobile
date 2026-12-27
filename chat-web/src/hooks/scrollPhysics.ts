export type ScrollFollowMode = 'pinned' | 'anchored_turn' | 'free'

export const REATTACH_THRESHOLD_PX = 20
export const DETACH_GESTURE_DELTA_PX = 6
export const SHOW_PILL_THRESHOLD_PX = 96
export const SHOW_PILL_STREAMING_PX = 44

export interface ViewportGeometry {
  readonly top: number
  readonly floor: number
  readonly height: number
}

export function readViewportGeometry(el: HTMLElement): ViewportGeometry {
  const height = el.clientHeight
  const floor = Math.max(0, el.scrollHeight - height)
  return { top: el.scrollTop, floor, height }
}

/**
 * 长输出滚动吸附与拉拽物理状态机：
 * - `anchored_turn`: 新发消息置顶留白，回复在视口内自然向下生长；
 * - `pinned`: 底部磁吸跟随，内容生长贴底同步；
 * - `free`: 用户上滑/回拨/按住后立即放权解锁，直至滑回底部磁吸区（<=20px）重新吸附。
 */
export class ScrollPhysicsController {
  private _mode: ScrollFollowMode = 'pinned'
  private lastProgrammaticTop: number | null = null
  private _touchActive = false
  private _anchorOffsetTop: number | null = null

  get mode(): ScrollFollowMode {
    return this._mode
  }

  get touchActive(): boolean {
    return this._touchActive
  }

  get anchorOffsetTop(): number | null {
    return this._anchorOffsetTop
  }

  distanceFromBottom(g: ViewportGeometry): number {
    return Math.max(0, g.floor - g.top)
  }

  isNearBottom(g: ViewportGeometry): boolean {
    return this.distanceFromBottom(g) <= REATTACH_THRESHOLD_PX
  }

  shouldAutoFollow(): boolean {
    return !this._touchActive && this._mode !== 'free'
  }

  markProgrammaticScroll(targetTop: number): void {
    this.lastProgrammaticTop = targetTop
  }

  onTouchStart(): void {
    this._touchActive = true
  }

  onTouchEnd(g: ViewportGeometry): ScrollFollowMode {
    this._touchActive = false
    if (this._mode === 'free' && this.isNearBottom(g)) {
      this._mode = 'pinned'
      this._anchorOffsetTop = null
    }
    return this._mode
  }

  onUpwardGesture(): ScrollFollowMode {
    this._mode = 'free'
    this._anchorOffsetTop = null
    return this._mode
  }

  onScroll(g: ViewportGeometry): ScrollFollowMode {
    if (
      this.lastProgrammaticTop !== null &&
      Math.abs(g.top - this.lastProgrammaticTop) <= 1.5
    ) {
      return this._mode
    }

    if (
      this.lastProgrammaticTop !== null &&
      g.top < this.lastProgrammaticTop - DETACH_GESTURE_DELTA_PX
    ) {
      this._mode = 'free'
      this._anchorOffsetTop = null
      this.lastProgrammaticTop = g.top
      return this._mode
    }

    if (this._mode === 'free') {
      if (!this._touchActive && this.isNearBottom(g)) {
        this._mode = 'pinned'
        this._anchorOffsetTop = null
      }
    } else if (this._mode === 'pinned') {
      if (this.distanceFromBottom(g) > SHOW_PILL_STREAMING_PX) {
        this._mode = 'free'
        this._anchorOffsetTop = null
      }
    }

    this.lastProgrammaticTop = g.top
    return this._mode
  }

  onNewUserTurn(anchorOffsetTop: number): ScrollFollowMode {
    this._mode = 'anchored_turn'
    this._anchorOffsetTop = anchorOffsetTop
    return this._mode
  }

  promoteAnchorIfFilled(
    turnBottomRelativeToAnchor: number,
    viewportHeight: number,
  ): ScrollFollowMode {
    if (this._mode !== 'anchored_turn') return this._mode
    if (turnBottomRelativeToAnchor >= Math.max(0, viewportHeight - 56)) {
      this._mode = 'pinned'
      this._anchorOffsetTop = null
    }
    return this._mode
  }

  pinToBottom(): ScrollFollowMode {
    this._mode = 'pinned'
    this._anchorOffsetTop = null
    return this._mode
  }

  resetForSession(): ScrollFollowMode {
    this._mode = 'pinned'
    this._anchorOffsetTop = null
    this._touchActive = false
    this.lastProgrammaticTop = null
    return this._mode
  }

  shouldShowBottomPill(g: ViewportGeometry, isStreaming: boolean): boolean {
    if (this._mode !== 'free') return false
    const threshold = isStreaming ? SHOW_PILL_STREAMING_PX : SHOW_PILL_THRESHOLD_PX
    return this.distanceFromBottom(g) > threshold
  }
}
