import { describe, expect, it } from 'vitest'
import {
  REATTACH_THRESHOLD_PX,
  ScrollPhysicsController,
  SHOW_PILL_STREAMING_PX,
  SHOW_PILL_THRESHOLD_PX,
} from './scrollPhysics'

describe('ScrollPhysicsController', () => {
  it('anchors new user turn at top and promotes seamlessly to pinned once viewport fills', () => {
    const ctrl = new ScrollPhysicsController()
    expect(ctrl.mode).toBe('pinned')

    ctrl.onNewUserTurn(320)
    expect(ctrl.mode).toBe('anchored_turn')
    expect(ctrl.shouldAutoFollow()).toBe(true)

    // Still short of filling a 600px viewport -> stays anchored.
    expect(ctrl.promoteAnchorIfFilled(280, 600)).toBe('anchored_turn')
    // Once turn height reaches viewportHeight - 56 -> hands off to magnetic pinned follow.
    expect(ctrl.promoteAnchorIfFilled(548, 600)).toBe('pinned')
  })

  it('detaches immediately on upward gesture or touch hold without fighting the user', () => {
    const ctrl = new ScrollPhysicsController()
    ctrl.markProgrammaticScroll(500)
    expect(ctrl.onScroll({ top: 500, floor: 500, height: 600 })).toBe('pinned')

    // Reader wheels or drags upward slightly -> instant unlock.
    expect(ctrl.onScroll({ top: 488, floor: 500, height: 600 })).toBe('free')
    expect(ctrl.shouldAutoFollow()).toBe(false)

    // Holding finger prevents auto-follow even near bottom until lifted.
    ctrl.onTouchStart()
    expect(ctrl.shouldAutoFollow()).toBe(false)
    expect(ctrl.onScroll({ top: 492, floor: 500, height: 600 })).toBe('free')

    // Releasing inside REATTACH_THRESHOLD_PX (20px) magnetically snaps back to pinned.
    const bottomDistance = REATTACH_THRESHOLD_PX - 5
    expect(ctrl.onTouchEnd({ top: 500 - bottomDistance, floor: 500, height: 600 })).toBe('pinned')
    expect(ctrl.shouldAutoFollow()).toBe(true)
  })

  it('uses distinct pill thresholds when streaming vs idle and supports upward gesture reset', () => {
    const ctrl = new ScrollPhysicsController()
    ctrl.onUpwardGesture()
    expect(ctrl.mode).toBe('free')

    expect(
      ctrl.shouldShowBottomPill({ top: 500 - (SHOW_PILL_STREAMING_PX + 10), floor: 500, height: 600 }, true),
    ).toBe(true)
    expect(
      ctrl.shouldShowBottomPill({ top: 500 - (SHOW_PILL_STREAMING_PX + 10), floor: 500, height: 600 }, false),
    ).toBe(false)
    expect(
      ctrl.shouldShowBottomPill({ top: 500 - (SHOW_PILL_THRESHOLD_PX + 10), floor: 500, height: 600 }, false),
    ).toBe(true)

    ctrl.pinToBottom()
    expect(ctrl.mode).toBe('pinned')
    expect(ctrl.shouldShowBottomPill({ top: 100, floor: 500, height: 600 }, true)).toBe(false)
  })
})
