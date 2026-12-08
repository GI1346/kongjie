import { useCallback } from 'react'
import type { PlatformKit } from '../../platform/ports'
import type { CanvasStore } from '../../state/workbenches/canvas/store'
import { downloadAsset, downloadAssetsToFolder } from '../shared/assets/downloadAsset'

/**
 * 单节点下载（节点跟随栏单选时使用）。
 */
export function useNodeDownload(platform: PlatformKit, store: CanvasStore) {
  return useCallback(
    (nodeId: string) => {
      const node = store.getSnapshot().nodes.find((n) => n.id === nodeId)
      const hash = (node?.data as { assetHash?: string } | undefined)?.assetHash
      if (!hash) return
      void downloadAsset(
        { assets: platform.assets, files: platform.files },
        hash,
        node?.title,
      ).then((r) => {
        if (!r.ok) {
          store.notify(r.reason === 'missing' ? '这张素材已不在素材库里' : '下载失败', 'error')
          return
        }
        if (r.via === 'tab') store.notify('远端素材已在新标签页打开：用浏览器自带的下载保存')
      })
    },
    [platform, store],
  )
}

/**
 * 批量节点下载（多选浮层 / 分组功能栏共用）：
 * - 仅 1 张可下载素材 → 保持单文件另存为（1:1 画布节点名）；
 * - ≥ 2 张可下载素材 → 只弹一次目录选择框，自动新建独立子文件夹并按传入视觉顺序写入。
 */
export function useBatchNodeDownload(platform: PlatformKit, store: CanvasStore) {
  const downloadOne = useNodeDownload(platform, store)
  return useCallback(
    (nodeIds: readonly string[], folderLabel?: string) => {
      const graph = store.getSnapshot()
      const items: { id: string; hash: string; title?: string }[] = []
      for (const id of nodeIds) {
        const node = graph.nodes.find((n) => n.id === id)
        const hash = (node?.data as { assetHash?: string } | undefined)?.assetHash
        if (node && hash) items.push({ id: node.id, hash, title: node.title })
      }
      if (items.length === 0) {
        store.notify('选中的节点里没有可下载的素材', 'error')
        return
      }
      if (items.length === 1) {
        downloadOne(items[0]!.id)
        return
      }
      void downloadAssetsToFolder(
        { assets: platform.assets, files: platform.files },
        items,
        folderLabel,
      ).then((r) => {
        if (!r.ok) {
          store.notify(r.reason === 'missing' ? '选中的素材已不在素材库里' : '批量导出失败', 'error')
          return
        }
        if (r.status === 'cancelled') return
        const extras: string[] = []
        if (r.openedCount > 0) extras.push(`${r.openedCount} 个远端素材已交给浏览器`)
        if (r.missingCount > 0) extras.push(`${r.missingCount} 张缺失已跳过`)
        const suffix = extras.length > 0 ? `（${extras.join('，')}）` : ''
        store.notify(`已导出 ${r.savedCount} 张素材到文件夹「${r.folderName}」${suffix}`)
      })
    },
    [downloadOne, platform, store],
  )
}
