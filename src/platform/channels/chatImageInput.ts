import { ChannelError } from './types'
import { jpegOrientation, imageSizeFromHeader, type ImageSize } from '../../domain/shared/imageSize'

/**
 * 模型请求里的图片输入上限（对话、生图参考图、视频参考图共用）。
 *
 * 20MB 原图直接转 Base64 会再膨胀约 33%，还没到模型就先超过网关请求体上限。
 * 这里只压缩“发给模型看”的那一份；素材库仍保留原图，生图请求也从原图读取。
 */
export const CHAT_IMAGE_MAX_PX = 2048
export const CHAT_IMAGE_MAX_BYTES = 2 * 1024 * 1024
export const CHAT_IMAGE_MIME = 'image/webp'

/** 生成侧与对话侧共用同一套请求体保护，不再维护两套压缩阈值。 */
export const MODEL_IMAGE_MAX_PX = CHAT_IMAGE_MAX_PX
export const MODEL_IMAGE_MAX_BYTES = CHAT_IMAGE_MAX_BYTES
export const MODEL_IMAGE_MIME = CHAT_IMAGE_MIME

export interface ChatImageInput {
  bytes: Uint8Array
  mime: string
}

export function chatImageNeedsPrepare(
  byteLength: number,
  size: ImageSize | null,
): boolean {
  if (byteLength > MODEL_IMAGE_MAX_BYTES) return true
  return !!size && Math.max(size.width, size.height) > MODEL_IMAGE_MAX_PX
}

export function chatImageTargetSize(size: ImageSize): ImageSize {
  const longest = Math.max(size.width, size.height)
  if (longest <= MODEL_IMAGE_MAX_PX) return size
  const scale = MODEL_IMAGE_MAX_PX / longest
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  }
}

/** 原尺寸上传也要把相机方向烘进像素，防止网关忽略 EXIF。 */
export async function prepareOriginalImageInput(input: ChatImageInput): Promise<ChatImageInput> {
  if (jpegOrientation(input.bytes) === 1) return input
  try {
    const bitmap = await createImageBitmap(new Blob([input.bytes.slice().buffer], { type: 'image/jpeg' }), { imageOrientation: 'from-image' })
    try {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('canvas')
      ctx.drawImage(bitmap, 0, 0)
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.97 })
      if (!blob.size || blob.type !== 'image/jpeg') throw new Error('jpeg')
      return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type }
    } finally {
      bitmap.close()
    }
  } catch {
    throw new ChannelError({ kind: 'validation', field: '参考图', reason: '无法校正照片方向，请转为 PNG 后重新上传' })
  }
}

export async function prepareModelImageInput(input: ChatImageInput): Promise<ChatImageInput> {
  const size = imageSizeFromHeader(input.bytes)
  if (!chatImageNeedsPrepare(input.bytes.byteLength, size)) return prepareOriginalImageInput(input)
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') {
    return prepareOriginalImageInput(input)
  }

  try {
    const source = new Blob([input.bytes as unknown as BlobPart], {
      type: input.mime || 'application/octet-stream',
    })
    const target = size ? chatImageTargetSize(size) : null
    const bitmap = await createImageBitmap(
      source,
      target && jpegOrientation(input.bytes) === 1
        ? {
            resizeWidth: target.width,
            resizeHeight: target.height,
            resizeQuality: 'high',
          }
        : undefined,
    )
    try {
      const width = target?.width ?? bitmap.width
      const height = target?.height ?? bitmap.height
      const canvas = new OffscreenCanvas(width, height)
      const ctx = canvas.getContext('2d')
      if (!ctx) return prepareOriginalImageInput(input)
      ctx.drawImage(bitmap, 0, 0, width, height)
      for (const quality of [0.88, 0.76, 0.64, 0.52]) {
        const encoded = await canvas.convertToBlob({
          type: MODEL_IMAGE_MIME,
          quality,
        })
        if (encoded.size <= MODEL_IMAGE_MAX_BYTES || quality === 0.52) {
          return {
            bytes: new Uint8Array(await encoded.arrayBuffer()),
            mime: encoded.type,
          }
        }
      }
    } finally {
      bitmap.close()
    }
  } catch {
    return prepareOriginalImageInput(input)
  }
  return prepareOriginalImageInput(input)
}

/** 兼容既有对话调用点：对话与生成现在共用同一个实现。 */
export const prepareChatImage = prepareModelImageInput

/** 网页端参考图统一把 WebP 无损转为 PNG，避免 ChatGPT 等站点拒绝或限流 WebP 上传。 */
export async function normalizeWebUploadImage(bytes: Uint8Array, mime: string): Promise<{ bytes: Uint8Array; mime: string }> {
  if (!/webp/i.test(mime) || typeof document === 'undefined' || typeof Blob === 'undefined' || typeof Image === 'undefined') {
    return { bytes, mime }
  }
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer], { type: mime }))
  try {
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => resolve(null)
      el.src = url
    })
    if (!img || !img.naturalWidth || !img.naturalHeight) return { bytes, mime }
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return { bytes, mime }
    ctx.drawImage(img, 0, 0)
    const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!pngBlob || pngBlob.size === 0) return { bytes, mime }
    return { bytes: new Uint8Array(await pngBlob.arrayBuffer()), mime: 'image/png' }
  } catch {
    return { bytes, mime }
  } finally {
    URL.revokeObjectURL(url)
  }
}
