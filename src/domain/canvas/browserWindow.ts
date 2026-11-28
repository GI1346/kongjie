export interface BrowserWindowRect {
  x: number
  y: number
  width: number
  height: number
}

export interface BrowserWindowStage {
  width: number
  height: number
}

export const DEFAULT_BROWSER_ZOOM = 1
export const MIN_BROWSER_ZOOM = 0.5
export const MAX_BROWSER_ZOOM = 2
export const BROWSER_ZOOM_STEP = 0.1

const MARGIN = 12
const MIN_WIDTH = 420
const MIN_HEIGHT = 280

function limit(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

function minimums(stage: BrowserWindowStage) {
  return {
    width: Math.min(MIN_WIDTH, Math.max(1, stage.width - MARGIN * 2)),
    height: Math.min(MIN_HEIGHT, Math.max(1, stage.height - MARGIN * 2)),
  }
}

/** 将网页内容缩放夹在 0.5–2.0 并保留两位小数 */
export function clampBrowserZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return DEFAULT_BROWSER_ZOOM
  const clamped = Math.min(Math.max(zoom, MIN_BROWSER_ZOOM), MAX_BROWSER_ZOOM)
  return Math.round(clamped * 100) / 100
}

export function fitBrowserWindow(
  stage: BrowserWindowStage,
  preferred?: { width: number; height: number },
): BrowserWindowRect {
  const target = preferred ?? {
    width: Math.max(960, Math.round(stage.width * 0.86)),
    height: Math.max(660, Math.round(stage.height * 0.88)),
  }
  const min = minimums(stage)
  const maxWidth = Math.max(min.width, stage.width - MARGIN * 2)
  const maxHeight = Math.max(min.height, stage.height - MARGIN * 2)
  const width = limit(target.width, min.width, maxWidth)
  const height = limit(target.height, min.height, maxHeight)
  return {
    x: limit((stage.width - width) / 2, MARGIN, stage.width - width - MARGIN),
    y: limit((stage.height - height) / 2, MARGIN, stage.height - height - MARGIN),
    width,
    height,
  }
}

export function maximizeBrowserWindow(stage: BrowserWindowStage): BrowserWindowRect {
  const min = minimums(stage)
  return {
    x: MARGIN,
    y: MARGIN,
    width: Math.max(min.width, stage.width - MARGIN * 2),
    height: Math.max(min.height, stage.height - MARGIN * 2),
  }
}

export function clampBrowserWindow(
  rect: BrowserWindowRect,
  stage: BrowserWindowStage,
): BrowserWindowRect {
  const min = minimums(stage)
  const maxWidth = Math.max(min.width, stage.width - MARGIN * 2)
  const maxHeight = Math.max(min.height, stage.height - MARGIN * 2)
  const width = limit(rect.width, min.width, maxWidth)
  const height = limit(rect.height, min.height, maxHeight)
  return {
    x: limit(rect.x, MARGIN, stage.width - width - MARGIN),
    y: limit(rect.y, MARGIN, stage.height - height - MARGIN),
    width,
    height,
  }
}

export function moveBrowserWindow(
  start: BrowserWindowRect,
  dx: number,
  dy: number,
  stage: BrowserWindowStage,
): BrowserWindowRect {
  return {
    ...start,
    x: limit(start.x + dx, MARGIN, stage.width - start.width - MARGIN),
    y: limit(start.y + dy, MARGIN, stage.height - start.height - MARGIN),
  }
}

export function resizeBrowserWindowEdge(
  start: BrowserWindowRect,
  dx: number,
  dy: number,
  edge: 'e' | 's' | 'se',
  stage: BrowserWindowStage,
): BrowserWindowRect {
  return resizeBrowserWindow(
    start,
    edge === 's' ? 0 : dx,
    edge === 'e' ? 0 : dy,
    stage,
  )
}

export function resizeBrowserWindow(
  start: BrowserWindowRect,
  dw: number,
  dh: number,
  stage: BrowserWindowStage,
): BrowserWindowRect {
  const min = minimums(stage)
  return {
    ...start,
    width: limit(
      start.width + dw,
      min.width,
      stage.width - start.x - MARGIN,
    ),
    height: limit(
      start.height + dh,
      min.height,
      stage.height - start.y - MARGIN,
    ),
  }
}
