import { resolveMediaMime } from '../../domain/shared/mimeSniff'
import { freshAssetOf } from '../freshAssets'
import type { AssetPayload, AssetPort } from '../ports'
import { ChannelError } from './types'

/** A newly imported canvas image can be visible before the original finishes persisting. */
export async function readReferenceImage(
  assets: AssetPort,
  input: { assetHash: string; mime: string },
  position: number,
): Promise<AssetPayload> {
  const fresh = freshAssetOf(input.assetHash)
  const payload = fresh
    ? { bytes: new Uint8Array(await fresh.arrayBuffer()), mime: fresh.type }
    : await assets.read(input.assetHash)
  if (payload?.bytes.length) {
    const mime = resolveMediaMime(payload.bytes, payload.mime || input.mime)
    if (mime.startsWith('image/')) return { bytes: payload.bytes, mime }
    throw new ChannelError({ kind: 'validation', field: '参考图',
      reason: `无法识别参考图 ${position} 的图片格式，请重新导入该图` })
  }
  throw new ChannelError({
    kind: 'validation', field: '参考图',
    reason: `无法读取画布参考图 ${position} 的原图，请重新关联该素材后再生成`,
  })
}
