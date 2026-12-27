export type NvPopoverOrigin = 'top-right' | 'top-left' | 'bottom-left' | 'bottom-right' | 'bottom-center'
type Area = { width: number; height: number }
type Anchor = Pick<DOMRect, 'top' | 'right' | 'bottom' | 'left'>

const fit = (value: number, limit: number) => Math.max(0, Math.min(value, limit))

// 坐标以手机可用区域为准。默认方向放不下才翻转，横屏两边都窄时整份菜单优先。
export function placeMenu(anchor: Anchor, area: Area, menu: Area, preference: NvPopoverOrigin) {
  const gap = 6
  const above = anchor.top - gap
  const below = area.height - anchor.bottom - gap
  const down = preference.startsWith('top')
    ? below >= menu.height || below >= above
    : above < menu.height && below > above
  const preferred = preference.endsWith('left') ? anchor.left : anchor.right - menu.width
  const left = fit(preferred, area.width - menu.width)
  const top = fit(down ? anchor.bottom + gap : above - menu.height, area.height - menu.height)
  const edge = (anchor.left + anchor.right) / 2 <= left + menu.width / 2 ? 'left' : 'right'
  return { left, top, origin: (down ? 'top-' : 'bottom-') + edge }
}

// 工具面板通常在输入区上方。横屏或键盘挤压时，优先保留触发按钮，面板内部滚动。
// 空间连一行也放不下时仍留一块可操作区域，允许用系统返回收起。
export function panelHeight(areaHeight: number, dockTop: number, buttonTop: number) {
  const aboveDock = dockTop - 8
  const room = aboveDock >= 240 ? aboveDock : buttonTop - 6
  return fit(Math.max(128, room), areaHeight)
}
