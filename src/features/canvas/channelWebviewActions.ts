import { readFile } from '@tauri-apps/plugin-fs'
import { screenToWorld } from '../../domain/canvas/geometry/coords'
import type { Point } from '../../domain/canvas/geometry/rect'
import { assetNodeSize } from '../../domain/canvas/layout/assetNodeSize'
import {
  channelWebviewBridge,
  type ChannelDownloadCompletedEvent,
  type ChannelUploadImage,
  type DownloadedMediaFile,
} from '../../platform/channelWebviewBridge'
import type { PlatformKit } from '../../platform/ports'
import {
  getChannelDockState,
  openChannelDock,
  rememberChannelDockSources,
} from '../../state/ui/channelDock'
import type { CanvasStore } from '../../state/workbenches/canvas/store'
import {
  CHANNEL_DOWNLOAD_BURST_WINDOW_MS,
  CHANNEL_DOWNLOAD_DEDUPE_WINDOW_MS,
  CHANNEL_DOWNLOAD_MAX_PER_ROW,
  CHANNEL_DOWNLOAD_ROW_GAP,
  createChannelDownloadPlacementTracker,
  visibleLeftCanvasCenterScreen,
  type ChannelDownloadPlacementTracker,
} from './channelBatchLayout'
export {
  CHANNEL_DOWNLOAD_BURST_WINDOW_MS,
  CHANNEL_DOWNLOAD_DEDUPE_WINDOW_MS,
  CHANNEL_DOWNLOAD_MAX_PER_ROW,
  CHANNEL_DOWNLOAD_ROW_GAP,
  createChannelDownloadPlacementTracker,
  visibleLeftCanvasCenterScreen,
  type ChannelDownloadPlacementTracker,
}
import {
  createAssetNode,
  importAssetFile,
  isImportableMedia,
  type ImportedAsset,
} from './importAsset'

const CHUNK_SIZE = 0x8000

function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const slice = bytes.subarray(i, i + CHUNK_SIZE)
    parts.push(String.fromCharCode(...slice))
  }
  return btoa(parts.join(''))
}

function base64ToBytes(base64: string): Uint8Array {
  const comma = base64.indexOf(',')
  const clean = comma >= 0 ? base64.slice(comma + 1) : base64
  const binary = atob(clean)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

function extFromMime(mime: string): string {
  if (mime === 'image/jpeg') return 'jpg'
  if (mime === 'image/webp') return 'webp'
  if (mime === 'image/gif') return 'gif'
  if (mime === 'image/avif') return 'avif'
  if (mime === 'image/bmp') return 'bmp'
  return 'png'
}

function sanitizeFileName(raw: string | undefined, mime: string, index: number): string {
  const base = (raw ?? '').replace(/[\\/:*?"<>|]/g, '_').trim()
  const ext = extFromMime(mime)
  if (!base) return `canvas-image-${index + 1}.${ext}`
  return /\.[a-z0-9]{2,5}$/i.test(base) ? base : `${base}.${ext}`
}

async function copyFirstImageToClipboard(image: ChannelUploadImage): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    return false
  }
  try {
    const bytes = base64ToBytes(image.base64)
    const blob = new Blob([bytes as unknown as BlobPart], { type: image.mimeType || 'image/png' })
    await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })])
    return true
  } catch {
    return false
  }
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

export interface SendToChannelDeps {
  platform: Pick<PlatformKit, 'assets'>
  store: CanvasStore
}

/**
 * 将选中的图片节点发到右侧「网页渠道」附件区：
 * - 自动展开右侧网页渠道面板；
 * - 严格只上传图片，绝不自动填文字、绝不自动点发送；
 * - 记录上游节点 ID，供后续下载回传自动连线。
 */
export async function sendNodesToChannelWebview(
  deps: SendToChannelDeps,
  nodeIds: readonly string[],
): Promise<boolean> {
  const snapshot = deps.store.getSnapshot()
  const picked = nodeIds
    .map((id) => snapshot.nodes.find((n) => n.id === id))
    .filter((n): n is NonNullable<typeof n> => Boolean(n))

  const images: ChannelUploadImage[] = []
  const validNodeIds: string[] = []

  for (let i = 0; i < picked.length; i += 1) {
    const node = picked[i]!
    const hash = (node.data as { assetHash?: string } | undefined)?.assetHash
    if (!hash) continue
    const payload = await deps.platform.assets.read(hash).catch(() => null)
    if (!payload || !payload.mime.startsWith('image/') || payload.bytes.length === 0) continue
    validNodeIds.push(node.id)
    images.push({
      fileName: sanitizeFileName(node.title, payload.mime, images.length),
      mimeType: payload.mime,
      base64: bytesToBase64(payload.bytes),
    })
  }

  if (images.length === 0) {
    deps.store.notify('选中的节点里没有可发送的图片素材', 'error')
    return false
  }

  const wasOpen = getChannelDockState().open
  rememberChannelDockSources(snapshot.projectId, validNodeIds)
  openChannelDock()

  const { activeSite, profileBySite } = getChannelDockState()
  const profileId = profileBySite[activeSite] ?? 'default'

  // 若侧栏刚展开，留出短暂帧时间让 ChannelWebviewDock 创建/显示对应子 WebView
  if (!wasOpen) {
    await waitMs(220)
  }

  let result = await channelWebviewBridge.uploadImages({
    site: activeSite,
    profileId,
    images,
  })

  if (!result.ok && result.reason?.includes('尚未打开')) {
    await waitMs(400)
    result = await channelWebviewBridge.uploadImages({
      site: activeSite,
      profileId,
      images,
    })
  }

  if (result.ok) {
    deps.store.notify(`已发送 ${images.length} 张图片到右侧网页附件区`)
    return true
  }

  if (result.fallbackClipboard) {
    const copied = await copyFirstImageToClipboard(images[0]!)
    if (copied) {
      deps.store.notify('未能直接注入附件区，已复制图片到剪贴板，请在右侧网页按 Ctrl+V 粘贴')
      return false
    }
  }

  deps.store.notify(result.reason ?? '发送到右侧网页失败，请确认网页已加载输入框', 'error')
  return false
}

async function downloadedFileToFile(file: DownloadedMediaFile): Promise<File | null> {
  if (!isImportableMedia(file.mimeType)) return null
  try {
    let bytes: Uint8Array
    if (file.base64) {
      bytes = base64ToBytes(file.base64)
    } else if (file.path) {
      bytes = await readFile(file.path)
    } else {
      return null
    }
    if (bytes.length === 0) return null
    return new File([bytes as unknown as BlobPart], file.fileName || 'download.png', {
      type: file.mimeType,
    })
  } catch {
    return null
  }
}

function resolveDockWidthForSurface(surfaceRight: number): number {
  if (typeof document !== 'undefined') {
    const dockEl = document.querySelector<HTMLElement>('[data-channel-webview-dock]')
    if (dockEl) {
      const dockRect = dockEl.getBoundingClientRect()
      if (dockRect.width > 0) {
        return Math.max(0, Math.min(dockRect.width, surfaceRight - dockRect.left))
      }
    }
  }
  const dock = getChannelDockState()
  return dock.open ? dock.width : 0
}

function visibleLeftCanvasCenterWorld(
  store: CanvasStore,
  screenToFlowPosition?: (point: Point) => Point,
  dockWidthOverride?: number,
): Point {
  if (typeof document !== 'undefined') {
    const surface = document.querySelector<HTMLElement>('[data-canvas-surface]')
    if (surface) {
      const r = surface.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) {
        const dockWidth = dockWidthOverride ?? resolveDockWidthForSurface(r.right)
        const screenCenter = visibleLeftCanvasCenterScreen(r, dockWidth)
        if (screenToFlowPosition) return screenToFlowPosition(screenCenter)
        return screenToWorld(screenCenter, store.getViewport(), {
          x: r.left,
          y: r.top,
          w: r.width,
          h: r.height,
        })
      }
    }
  }
  const vp = store.getViewport()
  if (screenToFlowPosition) {
    const fallbackWidth = typeof window !== 'undefined' ? window.innerWidth : 1280
    const fallbackHeight = typeof window !== 'undefined' ? window.innerHeight : 800
    const dockWidth = dockWidthOverride ?? (getChannelDockState().open ? getChannelDockState().width : 0)
    return screenToFlowPosition(
      visibleLeftCanvasCenterScreen(
        { left: 0, top: 0, width: fallbackWidth, height: fallbackHeight },
        dockWidth,
      ),
    )
  }
  return { x: vp.x + 320, y: vp.y + 200 }
}

const defaultDownloadTracker = createChannelDownloadPlacementTracker()

export interface ImportChannelDownloadDeps {
  platform: PlatformKit
  store: CanvasStore
  projectId: string
  tracker?: ChannelDownloadPlacementTracker
  screenToFlowPosition?: (point: Point) => Point
  dockWidth?: number
  now?: () => number
}

/**
 * 接收 `channel-webview://download-completed` 事件并独立纯净地落画布：
 * - 严禁自动连线：忽略当前画布选中节点与历史发送记录，不创建任何 edge；
 * - 固定落在左侧可见画布正中间（扣除右侧网页栏宽度，经坐标换算居中放置）；
 * - 3 秒内连下按行水平间隔 24px、每行最多 4 张换行；同路径 500ms 去重。
 */
export async function importChannelDownloadToCanvas(
  deps: ImportChannelDownloadDeps,
  event: ChannelDownloadCompletedEvent,
): Promise<string[]> {
  if (!event.files || event.files.length === 0) return []
  const now = deps.now?.() ?? Date.now()
  const tracker = deps.tracker ?? defaultDownloadTracker
  const uniqueFiles = tracker.dedupeFiles(event.files, now)
  if (uniqueFiles.length === 0) return []

  const importedList = await Promise.all(
    uniqueFiles.map(async (raw) => {
      const file = await downloadedFileToFile(raw)
      if (!file) return null
      const asset = await importAssetFile(
        { platform: deps.platform, store: deps.store, projectId: deps.projectId },
        file,
      )
      return asset && isImportableMedia(asset.mime) ? asset : null
    }),
  )
  const imported = importedList.filter((item): item is ImportedAsset => item !== null)
  if (imported.length === 0) return []

  const itemSizes = imported.map((asset) =>
    assetNodeSize({ width: asset.width, height: asset.height }),
  )
  const center = visibleLeftCanvasCenterWorld(
    deps.store,
    deps.screenToFlowPosition,
    deps.dockWidth,
  )
  const positions = tracker.placeNext(itemSizes, center, deps.now?.() ?? now)

  const createdIds: string[] = []
  deps.store.beginPlan(`channel-dl:${event.batchId}:${event.batchIndex}`, '导入网页渠道素材')
  try {
    for (let i = 0; i < imported.length; i += 1) {
      const asset = imported[i]!
      const at = positions[i]
      const nodeId = createAssetNode(
        { platform: deps.platform, store: deps.store, projectId: deps.projectId },
        asset,
        at,
        false,
      )
      if (!nodeId) continue
      createdIds.push(nodeId)
    }
  } finally {
    deps.store.endPlan()
  }

  if (createdIds.length > 0) {
    deps.store.setSelection(createdIds)
    deps.store.notify(
      createdIds.length === 1
        ? '已将右侧网页下载结果落到画布'
        : `已将右侧网页 ${createdIds.length} 张下载结果排入画布`,
    )
  }

  return createdIds
}
