import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAllSpecs } from '../../domain/canvas/nodeSpecs'
import { createCanvasStore } from '../../state/workbenches/canvas/store'
import { createMemoryPlatform } from '../../platform/memory'
import { rememberChannelDockSources } from '../../state/ui/channelDock'
import {
  CHANNEL_DOWNLOAD_ROW_GAP,
  createChannelDownloadPlacementTracker,
  importChannelDownloadToCanvas,
  visibleLeftCanvasCenterScreen,
} from './channelWebviewActions'

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII='

describe('channelWebviewActions · 右侧网页栏下载落画布', () => {
  beforeEach(() => {
    registerAllSpecs()
  })

  it('扣除右侧网页栏宽度计算左侧可见画布正中', () => {
    const center = visibleLeftCanvasCenterScreen(
      { left: 0, top: 0, width: 1400, height: 900 },
      400,
    )
    expect(center).toEqual({ x: 500, y: 450 })
  })

  it('3 秒内连下按行水平间隔 24px、每行最多 4 张换行；超过 3 秒重新居中', () => {
    const tracker = createChannelDownloadPlacementTracker()
    const center = { x: 500, y: 400 }
    const box = { w: 200, h: 100 }

    const p1 = tracker.placeNext([box], center, 1_000)[0]!
    const p2 = tracker.placeNext([box], center, 1_500)[0]!
    const p3 = tracker.placeNext([box], center, 2_000)[0]!
    const p4 = tracker.placeNext([box], center, 2_500)[0]!
    const p5 = tracker.placeNext([box], center, 3_000)[0]!

    expect(p1).toEqual({ x: 400, y: 350 })
    expect(p2).toEqual({ x: 400 + 200 + CHANNEL_DOWNLOAD_ROW_GAP, y: 350 })
    expect(p3).toEqual({ x: 400 + (200 + CHANNEL_DOWNLOAD_ROW_GAP) * 2, y: 350 })
    expect(p4).toEqual({ x: 400 + (200 + CHANNEL_DOWNLOAD_ROW_GAP) * 3, y: 350 })
    // 第 5 张换行
    expect(p5).toEqual({ x: 400, y: 350 + 100 + CHANNEL_DOWNLOAD_ROW_GAP })

    // 超过 3 秒后回到新中心
    const p6 = tracker.placeNext([box], { x: 800, y: 600 }, 7_000)[0]!
    expect(p6).toEqual({ x: 700, y: 550 })
  })

  it('同路径 500ms 内去重，超过 500ms 允许再次导入', () => {
    const tracker = createChannelDownloadPlacementTracker()
    const file = {
      fileName: 'a.png',
      mimeType: 'image/png',
      path: 'C:/Downloads/a.png',
      size: 123,
      base64: TINY_PNG_BASE64,
    }
    expect(tracker.dedupeFiles([file], 1_000)).toHaveLength(1)
    expect(tracker.dedupeFiles([file], 1_300)).toHaveLength(0)
    expect(tracker.dedupeFiles([file], 1_500)).toHaveLength(1)
  })

  it('下载落画布严禁自动连线（忽略当前选中节点与历史发送节点），并固定落在左侧可见画布居中位置', async () => {
    const platform = createMemoryPlatform()
    const store = createCanvasStore({ platform, projectId: 'proj-1' })
    // 预先创建一个已选中的旧节点，并记为发送来源
    store.dispatch({
      kind: 'node.create',
      projectId: 'proj-1',
      type: 'generation',
      id: 'node_existing',
      at: { x: 5000, y: 5000 },
      size: { w: 240, h: 240 },
      data: { mode: 'image' },
    })
    store.setSelection(['node_existing'])
    rememberChannelDockSources('proj-1', ['node_existing'])

    const tracker = createChannelDownloadPlacementTracker()
    const screenToFlowPosition = vi.fn((pt: { x: number; y: number }) => pt)
    const created = await importChannelDownloadToCanvas(
      {
        platform,
        store,
        projectId: 'proj-1',
        tracker,
        dockWidth: 400,
        screenToFlowPosition,
        now: () => 10_000,
      },
      {
        site: 'gemini',
        profileId: 'default',
        batchId: 'b1',
        batchIndex: 0,
        fromZip: false,
        files: [
          {
            fileName: 'result.png',
            mimeType: 'image/png',
            path: 'C:/Downloads/result.png',
            size: 68,
            base64: TINY_PNG_BASE64,
          },
        ],
      },
    )

    expect(created).toHaveLength(1)
    const snap = store.getSnapshot()
    // 严禁创建任何自动连线
    expect(snap.edges).toEqual([])
    // 不锚定在旧节点 (5000, 5000) 附近，而是落在左侧可见画布居中
    const createdNode = snap.nodes.find((n) => n.id === created[0])!
    expect(createdNode.x).toBeLessThan(1000)
    expect(createdNode.y).toBeLessThan(1000)
    expect(screenToFlowPosition).toHaveBeenCalledTimes(1)
  })
})
