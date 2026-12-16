import { fitViewport } from '../../../domain/canvas/geometry/transform'
import { toWorldRectInGraph } from '../../../domain/canvas/geometry/coords'
import { visualWorldRectInGraph } from '../../../domain/canvas/layout/packContainer'
import type { Rect } from '../../../domain/canvas/geometry/rect'
import type { CanvasStore } from '../../../state/workbenches/canvas/store'

/**
 * 适配视图时留出的屏幕边距。
 */
export const FIT_PADDING = 128

const FOCUS_TRANSITION_MS = 240
const FOCUS_PULSE_MS = 900

let pendingViewportDurationMs = 0
const pulseTimers = new Map<string, number>()

/** 供 FlowViewportController 消费一次性的平滑过渡时长（默认 0ms）。 */
export function consumeViewportTransitionDuration(): number {
  const duration = pendingViewportDurationMs
  pendingViewportDurationMs = 0
  return duration
}

function pulseNodeElement(nodeId: string): void {
  if (typeof document === 'undefined') return
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(nodeId)
      : nodeId.replace(/"/g, '\\"')
  const el = document.querySelector<HTMLElement>(`[data-node-id="${escaped}"]`)
  if (!el) return
  const prevTimer = pulseTimers.get(nodeId)
  if (prevTimer !== undefined) window.clearTimeout(prevTimer)
  el.removeAttribute('data-node-focus-pulse')
  // Force reflow so consecutive focus jumps to the same node replay the pulse.
  void el.offsetWidth
  el.setAttribute('data-node-focus-pulse', 'true')
  const timer = window.setTimeout(() => {
    el.removeAttribute('data-node-focus-pulse')
    pulseTimers.delete(nodeId)
  }, FOCUS_PULSE_MS)
  pulseTimers.set(nodeId, timer)
}

/** 画布可视区（屏幕矩形）；画布尚未挂载时返回 null */
export function canvasSurfaceRect(): Rect | null {
  if (typeof document === 'undefined') return null
  const el = document.querySelector<HTMLElement>('[data-canvas-surface]')
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { x: r.left, y: r.top, w: r.width, h: r.height }
}

/**
 * 重置视图（产品文档 §6.3「`Z` 键或工具栏按钮，缩放至全部节点可见」）。
 */
export function fitCanvasView(store: CanvasStore): void {
  const rect = canvasSurfaceRect()
  if (!rect) return
  const rects = store
    .getSnapshot()
    .nodes.filter((n) => !n.parentId)
    .map((n) => ({ x: n.x, y: n.y, w: n.w, h: n.h }))
  store.setViewport(fitViewport(rects, rect, FIT_PADDING))
}

/**
 * 把视图对准**某一个节点**（对账 #424）。
 */
export function focusCanvasNode(store: CanvasStore, nodeId: string): boolean {
  const rect = canvasSurfaceRect()
  if (!rect) return false
  const graph = store.getSnapshot()
  const node = graph.nodes.find((n) => n.id === nodeId)
  if (!node) return false
  store.setViewport(fitViewport([toWorldRectInGraph(node, graph)], rect, FIT_PADDING))
  return true
}

/**
 * 统一的节点定位能力（组内与组外节点均适用）：
 * 平滑将画布视口居中到目标节点、选中该节点并触发短时高亮脉冲。
 */
export function focusAndSelectCanvasNode(store: CanvasStore, nodeId: string): boolean {
  const graph = store.getSnapshot()
  const node = graph.nodes.find((n) => n.id === nodeId)
  if (!node) return false
  store.setSelection([nodeId])
  const surface = canvasSurfaceRect()
  if (surface && surface.w > 0 && surface.h > 0) {
    const world = visualWorldRectInGraph(node, graph)
    const vp = store.getViewport()
    const zoom = vp.zoom > 0 ? vp.zoom : 1
    pendingViewportDurationMs = FOCUS_TRANSITION_MS
    store.setViewport({
      x: world.x + world.w / 2 - surface.w / (2 * zoom),
      y: world.y + world.h / 2 - surface.h / (2 * zoom),
    })
  }
  pulseNodeElement(nodeId)
  return true
}
