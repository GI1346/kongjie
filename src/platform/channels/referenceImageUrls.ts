import { referenceImageInputsOf } from '../../domain/shared/execution/inputs'
import type { NodeInput } from '../../domain/shared/execution/types'
import { bytesToBase64 } from './base64'
import { prepareModelImageInput } from './chatImageInput'
import { fileExtensionOf } from './openaiCommon'
import { readReferenceImage } from './readReferenceImage'
import type { ChannelDeps } from './types'

/** 接受图片 URL 列表的渠道。配置了图床时使用直链，其余情况内联文件。 */
export async function referenceImageUrls(deps: ChannelDeps, inputs: readonly NodeInput[]): Promise<string[]> {
  const urls: string[] = []
  for (const input of referenceImageInputsOf(inputs)) {
    const original = await readReferenceImage(deps.assets, input, urls.length + 1)
    const { bytes, mime } = await prepareModelImageInput(original)
    const hosted = await deps.hosting?.upload({
      blob: new Blob([new Uint8Array(bytes)], { type: mime }),
      name: `${input.assetHash.slice(0, 12)}.${fileExtensionOf(mime)}`,
    }).catch(() => null)
    urls.push(hosted?.url ?? `data:${mime};base64,${bytesToBase64(bytes)}`)
  }
  return urls
}
