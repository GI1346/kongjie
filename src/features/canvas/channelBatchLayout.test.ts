import { describe, expect, it } from 'vitest'
import {
  CHANNEL_BATCH_GRID_GAP,
  CHANNEL_BATCH_UPSTREAM_GAP,
  CHANNEL_BATCH_WINDOW_MS,
  computeChannelBatchOrigin,
  computeChannelBatchSlotPosition,
  createChannelBatchLayoutTracker,
} from './channelBatchLayout'

describe('channelBatchLayout', () => {
  it('computes origin to the right of upstream rects when provided', () => {
    const origin = computeChannelBatchOrigin({
      upstreamRects: [
        { x: 100, y: 200, w: 300, h: 240 },
        { x: 150, y: 120, w: 320, h: 180 },
      ],
      fallbackCenter: { x: 0, y: 0 },
      firstCellSize: { w: 280, h: 280 },
    })
    expect(origin).toEqual({
      x: 470 + CHANNEL_BATCH_UPSTREAM_GAP,
      y: 120,
    })
  })

  it('falls back to centering on fallbackCenter when no upstream rects exist', () => {
    const origin = computeChannelBatchOrigin({
      fallbackCenter: { x: 500, y: 400 },
      firstCellSize: { w: 300, h: 200 },
    })
    expect(origin).toEqual({ x: 350, y: 300 })
  })

  it('lays out slots 0..3 as a 2x2 grid and 4..5 as the next 2-column row', () => {
    const anchor = { originX: 100, originY: 200, cellW: 300, cellH: 250 }
    const gap = CHANNEL_BATCH_GRID_GAP
    const slots = [0, 1, 2, 3, 4, 5].map((i) => computeChannelBatchSlotPosition(anchor, i, gap))

    expect(slots.map((s) => [s.col, s.row])).toEqual([
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
      [0, 2],
      [1, 2],
    ])
    expect(slots[0]!.at).toEqual({ x: 100, y: 200 })
    expect(slots[1]!.at).toEqual({ x: 100 + 300 + gap, y: 200 })
    expect(slots[2]!.at).toEqual({ x: 100, y: 200 + 250 + gap })
    expect(slots[3]!.at).toEqual({ x: 100 + 300 + gap, y: 200 + 250 + gap })
    expect(slots[4]!.at).toEqual({ x: 100, y: 200 + 2 * (250 + gap) })
  })

  it('reuses the same 2x2 grid anchor for sequential downloads with same batchId within 8s', () => {
    const tracker = createChannelBatchLayoutTracker()
    const t0 = 10_000
    const upstream = [{ x: 0, y: 50, w: 200, h: 200 }]
    const size = { w: 260, h: 260 }

    const [p0] = tracker.place({
      batchId: 'gemini-1',
      batchIndex: 0,
      itemSizes: [size],
      upstreamRects: upstream,
      fallbackCenter: { x: 0, y: 0 },
      now: t0,
    })
    const [p1] = tracker.place({
      batchId: 'gemini-1',
      batchIndex: 1,
      itemSizes: [size],
      upstreamRects: upstream,
      fallbackCenter: { x: 999, y: 999 },
      now: t0 + 2000,
    })
    const [p2, p3] = tracker.place({
      batchId: 'gemini-1',
      batchIndex: 2,
      itemSizes: [size, size],
      upstreamRects: upstream,
      fallbackCenter: { x: 999, y: 999 },
      now: t0 + 5000,
    })

    const ox = 200 + CHANNEL_BATCH_UPSTREAM_GAP
    const oy = 50
    const step = 260 + CHANNEL_BATCH_GRID_GAP

    expect(p0?.at).toEqual({ x: ox, y: oy })
    expect(p1?.at).toEqual({ x: ox + step, y: oy })
    expect(p2?.at).toEqual({ x: ox, y: oy + step })
    expect(p3?.at).toEqual({ x: ox + step, y: oy + step })
  })

  it('starts a new anchor after the 8s batch window expires or on a different batchId', () => {
    const tracker = createChannelBatchLayoutTracker()
    const size = { w: 200, h: 200 }

    const [first] = tracker.place({
      batchId: 'flow-1',
      batchIndex: 0,
      itemSizes: [size],
      fallbackCenter: { x: 200, y: 200 },
      now: 1000,
    })
    expect(first?.at).toEqual({ x: 100, y: 100 })

    // After > 8s, same batchId re-anchors at the new fallbackCenter
    const [expired] = tracker.place({
      batchId: 'flow-1',
      batchIndex: 0,
      itemSizes: [size],
      fallbackCenter: { x: 600, y: 600 },
      now: 1000 + CHANNEL_BATCH_WINDOW_MS + 1,
    })
    expect(expired?.at).toEqual({ x: 500, y: 500 })

    // Different batchId gets its own independent anchor
    const [other] = tracker.place({
      batchId: 'doubao-2',
      batchIndex: 0,
      itemSizes: [size],
      fallbackCenter: { x: 900, y: 300 },
      now: 1000 + CHANNEL_BATCH_WINDOW_MS + 500,
    })
    expect(other?.at).toEqual({ x: 800, y: 200 })
  })
})
