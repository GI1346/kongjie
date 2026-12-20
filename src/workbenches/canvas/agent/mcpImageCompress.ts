import type { PlatformKit } from '../../../platform/ports'
import { imageSizeFromHeader, type ImageSize } from '../../../domain/shared/imageSize'

export const MCP_IMAGE_MAX_EDGE = 640
export const MCP_IMAGE_JPEG_QUALITY = 0.78

const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/flac': 'flac',
}

function mediaKindOf(mime: string): string {
  if (mime.startsWith('video/')) return 'videos'
  if (mime.startsWith('audio/')) return 'audio'
  return 'images'
}

function extOf(mime: string): string {
  const clean = mime.split(';')[0]?.trim().toLowerCase() ?? ''
  return EXT_BY_MIME[clean] ?? 'bin'
}

/** 解析素材的本机磁盘文件路径（桌面共享存储目录）或回退为本机回环资源 URL。 */
export async function resolveAssetDiskPath(
  hash: string,
  mime: string,
  platform?: PlatformKit,
  cachedDataDir?: string | null,
): Promise<string | null> {
  if (!hash) return null
  const dataDir = cachedDataDir !== undefined ? (cachedDataDir ?? '') : await platform?.storageAdmin?.dataDir?.().catch(() => '')
  if (dataDir && dataDir.trim()) {
    const root = dataDir.trim().replace(/[\\/]+$/, '')
    const sep = root.includes('\\') ? '\\' : '/'
    return [root, 'media', mediaKindOf(mime), hash.slice(0, 2), `${hash}.${extOf(mime)}`].join(sep)
  }
  return platform?.assets.sourceUrl?.(hash) ?? null
}

export function mcpPreviewTargetSize(
  size: ImageSize,
  maxEdge = MCP_IMAGE_MAX_EDGE,
): ImageSize {
  const longest = Math.max(size.width, size.height)
  if (longest <= maxEdge) return { width: size.width, height: size.height }
  const scale = maxEdge / longest
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  }
}

export interface McpPreparedImage {
  bytes: Uint8Array
  mime: string
  naturalWidth: number | null
  naturalHeight: number | null
  previewWidth: number | null
  previewHeight: number | null
  compressed: boolean
}

/**
 * 为外部 MCP `readImage` 准备视觉抽检图片：
 * - 元数据始终保留原图真实尺寸 `naturalWidth` / `naturalHeight`；
 * - 默认缩放至长边 <= 640px 的 `image/jpeg`（质量 0.78）；
 * - 显式 `fullRes: true` 或 SVG 时返回原图。
 */
export async function compressImageForMcp(
  bytes: Uint8Array,
  mime: string,
  opts?: {
    fullRes?: boolean
    knownSize?: ImageSize | null
    maxEdge?: number
    quality?: number
  },
): Promise<McpPreparedImage> {
  const parsed = imageSizeFromHeader(bytes.subarray(0, 65536)) ?? opts?.knownSize ?? null
  const naturalWidth = parsed?.width ?? null
  const naturalHeight = parsed?.height ?? null

  if (opts?.fullRes === true || /^image\/svg\+xml\b/i.test(mime)) {
    return {
      bytes,
      mime,
      naturalWidth,
      naturalHeight,
      previewWidth: naturalWidth,
      previewHeight: naturalHeight,
      compressed: false,
    }
  }

  const maxEdge = opts?.maxEdge ?? MCP_IMAGE_MAX_EDGE
  const quality = opts?.quality ?? MCP_IMAGE_JPEG_QUALITY
  const target = parsed ? mcpPreviewTargetSize(parsed, maxEdge) : null

  if (typeof createImageBitmap !== 'function') {
    return {
      bytes,
      mime,
      naturalWidth,
      naturalHeight,
      previewWidth: naturalWidth,
      previewHeight: naturalHeight,
      compressed: false,
    }
  }

  try {
    const source = new Blob([bytes as unknown as BlobPart], { type: mime || 'image/png' })
    const bitmap = await createImageBitmap(
      source,
      target
        ? { resizeWidth: target.width, resizeHeight: target.height, resizeQuality: 'high' }
        : undefined,
    )
    try {
      const natural = parsed ?? { width: bitmap.width, height: bitmap.height }
      const finalTarget = mcpPreviewTargetSize(natural, maxEdge)
      const w = finalTarget.width
      const h = finalTarget.height

      if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(w, h)
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, w, h)
          ctx.drawImage(bitmap, 0, 0, w, h)
          const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality })
          return {
            bytes: new Uint8Array(await blob.arrayBuffer()),
            mime: 'image/jpeg',
            naturalWidth: natural.width,
            naturalHeight: natural.height,
            previewWidth: w,
            previewHeight: h,
            compressed: true,
          }
        }
      }
      if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, w, h)
          ctx.drawImage(bitmap, 0, 0, w, h)
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, 'image/jpeg', quality),
          )
          if (blob && blob.size > 0) {
            return {
              bytes: new Uint8Array(await blob.arrayBuffer()),
              mime: 'image/jpeg',
              naturalWidth: natural.width,
              naturalHeight: natural.height,
              previewWidth: w,
              previewHeight: h,
              compressed: true,
            }
          }
        }
      }
    } finally {
      bitmap.close?.()
    }
  } catch {
    // 解码或压缩失败时回退原图，不阻断看图
  }

  return {
    bytes,
    mime,
    naturalWidth,
    naturalHeight,
    previewWidth: naturalWidth,
    previewHeight: naturalHeight,
    compressed: false,
  }
}
