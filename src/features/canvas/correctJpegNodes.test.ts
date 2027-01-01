import { expect, it, vi } from 'vitest'
import { registerAllSpecs, resetSpecs } from '../../domain/canvas/nodeSpecs'
import { createMemoryPlatform } from '../../platform/memory'
import { createCanvasStore } from '../../state/workbenches/canvas/store'
import { createAssetNode } from './importAsset'
import { correctJpegNodes } from './correctJpegNodes'

it('灯箱按同图原始像素校正多个旧节点，跳过其他素材、预览尺寸和重复加载', () => {
  resetSpecs()
  registerAllSpecs()
  const platform = createMemoryPlatform()
  const projectId = 'old-jpeg'
  const store = createCanvasStore({ platform, projectId })
  for (const hash of ['photo', 'photo', 'other']) {
    createAssetNode({ platform, store, projectId },
      { hash, mime: 'image/jpeg', width: 7008, height: 4672 }, { x: 25, y: 40 })
  }
  const dispatch = vi.spyOn(store, 'dispatch')
  const naturalSize = { width: 4672, height: 7008 }
  correctJpegNodes(store, 'photo', { width: 427, height: 640 })
  expect(dispatch).not.toHaveBeenCalled()
  correctJpegNodes(store, 'photo', naturalSize)
  correctJpegNodes(store, 'photo', naturalSize)
  expect(dispatch).toHaveBeenCalledTimes(2)
  for (const [command] of dispatch.mock.calls) expect(command).toMatchObject({ transient: true })
  const nodes = store.getSnapshot().nodes
  for (const node of nodes.slice(0, 2)) {
    expect(node).toMatchObject({ x: 25, y: 40, w: 240, h: 360, data: { naturalSize } })
  }
  expect(nodes[2].data).toMatchObject({ naturalSize: { width: 7008, height: 4672 } })
})
