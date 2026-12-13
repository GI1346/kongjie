import { customImageSize, parseCustomSize } from '../../../domain/canvas/layout/customSize'
import { imageParamsFor } from '../../../domain/canvas/layout/imageParams'
import { classifyError, upstreamAuthFailureOf } from '../openaiCommon'
import { ChannelError, type GeneratedAsset, type ImageRunRequest } from '../types'
import type { AssetWriter, OpenAiImagesCore, SoonStudioSubmissionInput } from './contracts'
import { generateChatImage } from './chatImageProtocol'
import {
  acceptedAfterSubmit,
  readNetworkDetail,
} from './errorNormalization'
import {
  generateGeminiNativeImage,
} from './geminiImageProtocol'
import {
  geminiImageSize,
  geminiRequestOptions,
  imageParamContextOf,
  perRequestCountOf,
  postEdits,
  postGenerations,
  postSpecGenerations,
  prepareImageRequest,
  readImageFiles,
  toDataUris,
} from './requestConstruction'
import { sizeToDimensions } from './imageParams'
import { generateSoonStudioImage } from './soonStudioPolling'

export async function generateImage(
  core: OpenAiImagesCore,
  assets: AssetWriter,
  request: ImageRunRequest,
  signal: AbortSignal,
): Promise<GeneratedAsset[]> {
  const pixel = request.params.size ?? request.params.resolution
  if (parseCustomSize(pixel) && !customImageSize(pixel)) throw new ChannelError({kind:'validation',field:'自定义像素',reason:'尺寸不符合范围、比例或 16 倍数要求'})
  const spec = imageParamsFor(request.model, imageParamContextOf(core.config))
  if (spec?.dialect === 'gemini') {
    const options = geminiRequestOptions(spec, request)
    if (core.config.protocol === 'soonstudio') {
      const files = await readImageFiles(core, request, { spec })
      const count = perRequestCountOf(spec, request.params.count)
      const input: SoonStudioSubmissionInput = {
        request,
        count,
        size: geminiImageSize(spec, request),
        quality: options.quality,
        background: options.background,
        spec,
        files,
      }
      return generateSoonStudioImage(
        core,
        assets,
        {
          nativeGeminiFallback: (nextRequest, nextSpec, nextSignal) =>
            generateGeminiNativeImage(core, assets, nextRequest, nextSpec, nextSignal),
        },
        input,
        signal,
      )
    }
    const nativeAssets = await generateGeminiNativeImage(core, assets, request, spec, signal)
    if (nativeAssets) return nativeAssets
  }

  if (spec?.dialect === 'chat' || spec?.dialect === 'gemini') {
    return generateChatImage(core, assets, request, signal)
  }

  const prepared = await prepareImageRequest(core, request, true)
  /** SoonStudio 文生图与图生图都走异步任务（图生图交 `/images/edits?async=true`），绝不落入同步 postEdits。 */
  if (core.config.protocol === 'soonstudio') {
    return generateSoonStudioImage(
      core,
      assets,
      {
        nativeGeminiFallback: (nextRequest, nextSpec, nextSignal) =>
          generateGeminiNativeImage(core, assets, nextRequest, nextSpec, nextSignal),
      },
      {
        request: prepared.request,
        count: prepared.count,
        size: prepared.size,
        quality: prepared.quality,
        background: prepared.background,
        spec: prepared.spec,
        files: prepared.files,
      } satisfies SoonStudioSubmissionInput,
      signal,
    )
  }
  const res = await core.submitNetwork('生图提交', signal, async () =>
    !prepared.openAiStyle && prepared.specSize
      ? postSpecGenerations(
          core,
          request,
          prepared.specSize,
          prepared.spec!,
          await toDataUris(core, request),
          signal,
        )
      : prepared.files.length > 0
        ? postEdits(
            core,
            prepared.request,
            prepared.count,
            prepared.size,
            prepared.quality,
            prepared.background,
            prepared.files,
            signal,
          )
        : postGenerations(
            core,
            prepared.request,
            prepared.count,
            prepared.size,
            prepared.quality,
            prepared.background,
            signal,
          ),
  )
  if (res.status < 200 || res.status >= 300) {
    const detail = await readNetworkDetail(res)
    if (
      res.status !== 401 &&
      res.status !== 403 &&
      !upstreamAuthFailureOf(detail) &&
      (res.status === 408 || res.status >= 500)
    ) {
      throw acceptedAfterSubmit(`生图提交结果未知：HTTP ${res.status} ${detail}`)
    }
    const { error } = classifyError(null, res.status, detail)
    throw new ChannelError(error)
  }
  return assets.toAssets(res, sizeToDimensions(prepared.size), signal)
}
