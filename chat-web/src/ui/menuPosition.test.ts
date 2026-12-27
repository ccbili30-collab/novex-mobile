import { expect, it } from 'vitest'
import { panelHeight, placeMenu } from './menuPosition'

const phone = { width: 304, height: 576 }
const menu = { width: 184, height: 184 }

it('opens toward free space for old messages at opposite screen edges', () => {
  expect(placeMenu({ left: 270, right: 298, top: 40, bottom: 68 }, phone, menu, 'bottom-right'))
    .toEqual({ left: 114, top: 74, origin: 'top-right' })
  expect(placeMenu({ left: 6, right: 34, top: 470, bottom: 498 }, phone, menu, 'top-left'))
    .toEqual({ left: 6, top: 280, origin: 'bottom-left' })
})

it('keeps the actual measured menu inside a narrow or rotated phone', () => {
  for (const area of [phone, { width: 660, height: 222 }, { width: 208, height: 185 }]) {
    for (const x of [0, 60, area.width - 23]) for (const y of [4, 95, area.height - 24]) {
      const anchor = { left: x, top: y, right: x + 24, bottom: y + 24 }
      const { left, top } = placeMenu(anchor, area, menu, 'bottom-right')
      expect(left).toBeGreaterThanOrEqual(0)
      expect(top).toBeGreaterThanOrEqual(0)
      expect(left + menu.width).toBeLessThanOrEqual(area.width)
      expect(top + menu.height).toBeLessThanOrEqual(area.height)
    }
  }
})

it('leaves the input or its trigger reachable without exceeding the visible height', () => {
  expect(panelHeight(800, 630, 680)).toBe(622)
  expect(panelHeight(264, 115, 162)).toBe(156)
  expect(panelHeight(330, 70, 180)).toBe(174)
  expect(panelHeight(96, -18, 72)).toBe(96)
})
