/** 浮层与所点 chip 之间的空隙（与 CSS 里 `.above` / `.below` 的 6px 对齐） */
const POPUP_OFFSET = 6
/** 浮层与视口边缘之间至少留的空白（**屏幕像素**） */
export const POPUP_EDGE = 12
/**
 * 浮层高度下限（**面板内部单位**）。
 *
 * 窗口极端矮的时候别把它压成一条缝 —— 那种尺寸下「装不下就滚」也是可接受的，
 * 而一条只剩 20px 的浮层连点都点不准。
 */
const MIN_POPUP_H = 96

/**
 * 浮层水平方向收进边界框所需的**屏幕像素位移**（2026-11-12）。
 *
 * 浮层默认以 chip 中线居中；Agent 输入框左侧的 @ 按钮离面板左边缘不到半个浮层宽，
 * 居中后会越过 Agent 面板盖到画布上。这里只算「往里推多少」：放得下就 0，
 * 比边界框还宽时优先贴左边（与阅读起点对齐）。
 */
export function popupShiftIntoBounds(
  pop: { left: number; right: number },
  bounds: { left: number; right: number },
  edge = 8,
): number {
  const minLeft = bounds.left + edge
  const maxRight = bounds.right - edge
  if (pop.left < minLeft) return minLeft - pop.left
  if (pop.right > maxRight) return Math.max(minLeft - pop.left, maxRight - pop.right)
  return 0
}

/** 计算浮层上下展开方向与视口剩余高度上限（屏幕像素输入，面板内单位输出）。 */
export function resolvePopupPlacement(input: {
  anchorTop: number
  anchorBottom: number
  viewportTop?: number
  viewportHeight: number
  popupHeight: number
  scale?: number
  capHeight?: number
  preferredPlacement?: 'above' | 'below'
}): { below: boolean; maxHeight: number } {
  const top = input.viewportTop ?? 0
  const roomAbove = input.anchorTop - top - POPUP_OFFSET
  const roomBelow = top + input.viewportHeight - input.anchorBottom - POPUP_OFFSET
  const below =
    input.preferredPlacement === 'below'
      ? !(roomBelow < input.popupHeight + POPUP_EDGE && roomAbove > roomBelow)
      : roomAbove < input.popupHeight + POPUP_EDGE && roomBelow > roomAbove
  const room = Math.max(0, (below ? roomBelow : roomAbove) - POPUP_EDGE)
  const capped = input.capHeight ? Math.min(room, input.viewportHeight * input.capHeight) : room
  const scale = input.scale || 1
  return { below, maxHeight: Math.max(MIN_POPUP_H, Math.round(capped / scale)) }
}
