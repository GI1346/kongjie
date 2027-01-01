import type { GenerationData } from '../../domain/canvas/model/node'
import { assetBoxCorrection, hasSwappedAxes, type LearnedSize } from '../../domain/canvas/layout/assetBoxCorrection'
import type { CanvasStore } from '../../state/workbenches/canvas/store'

/** 旧项目只在灯箱已解码原图时校准，避免启动时逐张读取原图。保留节点位置和缩放。 */
export function correctJpegNodes(store: CanvasStore, hash: string | undefined, naturalSize: LearnedSize) {
  if (!hash || naturalSize.width === naturalSize.height) return
  for (const node of store.getSnapshot().nodes) {
    if (node.type !== 'generation') continue
    const data = node.data as GenerationData
    if (data.assetHash !== hash || !hasSwappedAxes(data.naturalSize, naturalSize)) continue
    const fix = assetBoxCorrection(node, naturalSize, 'generation', Math.max(node.w, node.h))
    store.dispatch({
      kind: 'node.updateData', id: node.id, patch: { naturalSize }, transient: true,
      ...(fix?.size ? { size: fix.size } : {}),
    })
  }
}
