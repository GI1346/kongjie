import type { Point, Rect } from '../../domain/canvas/geometry/rect'

/** 同 batchId 归入同一 2×2 网格的时间窗（与后端 channel_webview.rs 的 8 秒口径一致） */
export const CHANNEL_BATCH_WINDOW_MS = 8000

/** 2×2 网格列数 */
export const CHANNEL_BATCH_GRID_COLS = 2

/** 网格单元间距（世界坐标 px） */
export const CHANNEL_BATCH_GRID_GAP = 24

/** 有上游参考节点时，新批次相对上游包围盒右缘的水平间距 */
export const CHANNEL_BATCH_UPSTREAM_GAP = 80

export interface ChannelBatchItemSize { w: number; h: number }
export interface ChannelBatchAnchor { batchId: string; originX: number; originY: number; cellW: number; cellH: number; updatedAt: number }
export interface ChannelBatchPlacement { batchId: string; slotIndex: number; col: number; row: number; at: Point }

/**
 * 计算同一批次起点：
 * - 若有上游节点矩形，放在上游包围盒右侧 + gap，顶边对齐；
 * - 否则以 fallbackCenter 为首卡中心落位。
 */
export function computeChannelBatchOrigin(params: {
  upstreamRects?: readonly Rect[]
  fallbackCenter: Point
  firstCellSize: ChannelBatchItemSize
  upstreamGap?: number
}): Point {
  const { upstreamRects, fallbackCenter, firstCellSize, upstreamGap = CHANNEL_BATCH_UPSTREAM_GAP } = params
  if (upstreamRects && upstreamRects.length > 0) {
    const maxRight = Math.max(...upstreamRects.map((r) => r.x + r.w))
    const minTop = Math.min(...upstreamRects.map((r) => r.y))
    return {
      x: Math.round(maxRight + upstreamGap),
      y: Math.round(minTop),
    }
  }
  return {
    x: Math.round(fallbackCenter.x - firstCellSize.w / 2),
    y: Math.round(fallbackCenter.y - firstCellSize.h / 2),
  }
}

/**
 * 纯函数：按 2×2 网格（第 5 张起继续 2 列向下顺排）计算第 slotIndex 张卡片的左上角世界坐标。
 */
export function computeChannelBatchSlotPosition(
  anchor: Pick<ChannelBatchAnchor, 'originX' | 'originY' | 'cellW' | 'cellH'>,
  slotIndex: number,
  gap = CHANNEL_BATCH_GRID_GAP,
): { col: number; row: number; at: Point } {
  const safeIndex = Math.max(0, Math.floor(slotIndex))
  const col = safeIndex % CHANNEL_BATCH_GRID_COLS
  const row = Math.floor(safeIndex / CHANNEL_BATCH_GRID_COLS)
  return {
    col,
    row,
    at: {
      x: Math.round(anchor.originX + col * (anchor.cellW + gap)),
      y: Math.round(anchor.originY + row * (anchor.cellH + gap)),
    },
  }
}

export interface ChannelBatchLayoutTracker {
  /**
   * 为同批次的一张或一组下载素材分配顺位坐标。
   * 8 秒内同 batchId 复用首张锚点排成 2×2 网格；超过 8 秒或换新 batchId 重新起锚。
   */
  place(params: {
    batchId: string
    batchIndex: number
    itemSizes: readonly ChannelBatchItemSize[]
    upstreamRects?: readonly Rect[]
    fallbackCenter: Point
    now?: number
  }): ChannelBatchPlacement[]
  /** 清理过期锚点（可选） */
  prune(now?: number): void
  /** 清空全部批次状态 */
  clear(): void
}

export function createChannelBatchLayoutTracker(options?: {
  windowMs?: number
  gap?: number
}): ChannelBatchLayoutTracker {
  const windowMs = options?.windowMs ?? CHANNEL_BATCH_WINDOW_MS
  const gap = options?.gap ?? CHANNEL_BATCH_GRID_GAP
  const anchors = new Map<string, ChannelBatchAnchor>()

  const prune = (now = Date.now()) => {
    for (const [id, anchor] of anchors) {
      if (now - anchor.updatedAt > windowMs) {
        anchors.delete(id)
      }
    }
  }

  const place: ChannelBatchLayoutTracker['place'] = ({
    batchId,
    batchIndex,
    itemSizes,
    upstreamRects,
    fallbackCenter,
    now = Date.now(),
  }) => {
    if (itemSizes.length === 0) return []
    prune(now)

    let anchor = anchors.get(batchId)
    if (!anchor || now - anchor.updatedAt > windowMs) {
      const firstCellSize = {
        w: Math.max(...itemSizes.map((s) => s.w)),
        h: Math.max(...itemSizes.map((s) => s.h)),
      }
      const origin = computeChannelBatchOrigin({
        upstreamRects,
        fallbackCenter,
        firstCellSize,
      })
      anchor = {
        batchId,
        originX: origin.x,
        originY: origin.y,
        cellW: firstCellSize.w,
        cellH: firstCellSize.h,
        updatedAt: now,
      }
      anchors.set(batchId, anchor)
    } else {
      anchor.updatedAt = now
    }

    const placements: ChannelBatchPlacement[] = []
    for (let i = 0; i < itemSizes.length; i += 1) {
      const slotIndex = Math.max(0, Math.floor(batchIndex)) + i
      const { col, row, at } = computeChannelBatchSlotPosition(anchor, slotIndex, gap)
      placements.push({
        batchId,
        slotIndex,
        col,
        row,
        at,
      })
    }
    return placements
  }

  return {
    place,
    prune,
    clear: () => anchors.clear(),
  }
}

export const CHANNEL_DOWNLOAD_BURST_WINDOW_MS = 3_000, CHANNEL_DOWNLOAD_DEDUPE_WINDOW_MS = 500, CHANNEL_DOWNLOAD_ROW_GAP = 24, CHANNEL_DOWNLOAD_MAX_PER_ROW = 4
export interface ChannelDownloadDedupeFile { fileName: string; path: string; size: number }
export interface ChannelDownloadPlacementTracker {
  dedupeFiles<T extends ChannelDownloadDedupeFile>(files: readonly T[], now?: number): T[]
  placeNext(sizes: readonly { w: number; h: number }[], center: Point, now?: number): Point[]
  reset(): void
}
export function visibleLeftCanvasCenterScreen(surfaceRect: { left: number; top: number; width: number; height: number }, dockWidth: number): Point {
  return { x: surfaceRect.left + Math.max(1, surfaceRect.width - Math.max(0, dockWidth)) / 2, y: surfaceRect.top + surfaceRect.height / 2 }
}
export function createChannelDownloadPlacementTracker(): ChannelDownloadPlacementTracker {
  const seen = new Map<string, number>()
  let burst: { lastAt: number; count: number; rowStartX: number; rowTopY: number; nextX: number; rowMaxH: number } | null = null
  const keyOf = (f: ChannelDownloadDedupeFile) => f.path.trim() ? f.path.trim().toLowerCase() : `${f.fileName.trim().toLowerCase()}:${f.size}`
  return {
    dedupeFiles(files, now = Date.now()) {
      for (const [k, ts] of seen) if (now - ts >= CHANNEL_DOWNLOAD_DEDUPE_WINDOW_MS) seen.delete(k)
      return files.filter((file) => { const key = keyOf(file), prev = seen.get(key); if (prev !== undefined && now - prev < CHANNEL_DOWNLOAD_DEDUPE_WINDOW_MS) return false; seen.set(key, now); return true })
    },
    placeNext(sizes, center, now = Date.now()) {
      if (!sizes.length) return []
      if (!burst || now - burst.lastAt > CHANNEL_DOWNLOAD_BURST_WINDOW_MS) burst = null
      return sizes.map((s) => {
        if (!burst) { const x = Math.round(center.x - s.w / 2), y = Math.round(center.y - s.h / 2); burst = { lastAt: now, count: 1, rowStartX: x, rowTopY: y, nextX: x + s.w + CHANNEL_DOWNLOAD_ROW_GAP, rowMaxH: s.h }; return { x, y } }
        const newRow = burst.count % CHANNEL_DOWNLOAD_MAX_PER_ROW === 0
        if (newRow) burst.rowTopY += burst.rowMaxH + CHANNEL_DOWNLOAD_ROW_GAP
        const x = newRow ? burst.rowStartX : burst.nextX, y = burst.rowTopY
        burst.nextX = x + s.w + CHANNEL_DOWNLOAD_ROW_GAP; burst.rowMaxH = newRow ? s.h : Math.max(burst.rowMaxH, s.h); burst.count += 1; burst.lastAt = now
        return { x, y }
      })
    },
    reset() { seen.clear(); burst = null },
  }
}
