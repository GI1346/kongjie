import { readReferenceImage } from '../readReferenceImage'
import { referenceImageInputsOf, MAX_IMAGE_INPUTS } from '../../../domain/shared/execution/inputs'
import type { ImageParamContext, ImageParamSpec, ImageThinkingLevel } from '../../../domain/canvas/layout/imageParams'
import { applyOutputModePrompt, imageParamsFor, resolveSupportedOutputMode } from '../../../domain/canvas/layout/imageParams'
import { mjFlags } from '../../../domain/canvas/layout/mjParams'
import { customImageSize, normalizeCustomRatio, declaredRatio, ratioOfPixels, pixelResolutionTier, parseCustomSize } from '../../../domain/canvas/layout/customSize'
import { bytesToBase64 } from '../base64'
import { prepareOriginalImageInput, prepareModelImageInput } from '../chatImageInput'
import {
  authHeader,
  fileExtensionOf,
  IMAGE_GENERATE_TIMEOUT_MS,
} from '../openaiCommon'
import { ChannelError, type ImageRunRequest } from '../types'
import type {
  ImageFile,
  InlineImage,
  OpenAiImagesCore,
} from './contracts'
import { GEMINI_DEFAULT_RATIO, openAiImageQuality, openAiImageSize, specImageSize } from './imageParams'
import { soonStudioHeaders, soonStudioRouteFor } from './soonStudioPolling'

export interface PreparedImageRequest {
  request: ImageRunRequest
  spec: ImageParamSpec | null
  openAiStyle: boolean
  count: number
  size: string | null
  specSize: string | null
  quality: string | null
  background: string | null
  files: ImageFile[]
}

export interface GeminiNativeRequestShape {
  url: string
  headers: Record<string, string>
  body: Record<string, unknown>
  timeoutMs: number
}

export function imageParamContextOf(config?: Partial<Pick<OpenAiImagesCore['config'], 'id' | 'protocol' | 'baseUrl'>>): ImageParamContext | undefined {
  return config ? { protocol: config.protocol, providerId: config.id, baseUrl: config.baseUrl } : undefined
}

export function referenceImageLimitOf(model: string, context?: ImageParamContext): number {
  return Math.max(MAX_IMAGE_INPUTS, imageParamsFor(model, context)?.maxReferenceImages ?? 0)
}

export function perRequestCountOf(spec: ImageParamSpec | null | undefined, wanted: unknown): number {
  const maxCount = spec ? (spec.maxPerRequest ?? Math.max(...spec.counts)) : Number.POSITIVE_INFINITY
  return Math.min(maxCount, Math.max(1, typeof wanted === 'number' ? wanted : 1))
}

export async function readImageFiles(
  core: Pick<OpenAiImagesCore, 'deps'> & Partial<Pick<OpenAiImagesCore, 'config'>>,
  request: ImageRunRequest,
  options?: { preserveOriginal?: boolean; spec?: ImageParamSpec | null },
): Promise<ImageFile[]> {
  const context = imageParamContextOf(core.config)
  const spec = options?.spec ?? imageParamsFor(request.model, context) ?? null
  const wanted = referenceImageInputsOf(request.inputs).slice(0, referenceImageLimitOf(request.model, context))
  if (wanted.length === 0) return []
  const files: ImageFile[] = []
  for (const item of wanted) {
    const payload = await readReferenceImage(core.deps.assets, item, files.length + 1)
    const prepared = options?.preserveOriginal
      ? await prepareOriginalImageInput({ bytes: payload.bytes, mime: payload.mime || item.mime || 'image/png' })
      : await prepareModelImageInput({ bytes: payload.bytes, mime: payload.mime })
    if (spec?.maxReferenceImageBytes && Math.max(payload.bytes.byteLength, prepared.bytes.byteLength) > spec.maxReferenceImageBytes) {
      throw new ChannelError({ kind: 'validation', field: '参考图', reason: `单张参考图不能超过 ${Math.round(spec.maxReferenceImageBytes / (1024 * 1024))}MB` })
    }
    files.push({
      blob: new Blob([new Uint8Array(prepared.bytes) as BlobPart], { type: prepared.mime }),
      name: `${item.assetHash.slice(0, 12)}.${fileExtensionOf(prepared.mime)}`,
    })
  }
  return files
}

export function postEdits(
  core: Pick<
    OpenAiImagesCore,
    'config' | 'deps' | 'editsUrl' | 'imageResponseFormat'
  >,
  request: ImageRunRequest,
  count: number,
  size: string | null,
  quality: string | null,
  background: string | null,
  files: readonly ImageFile[],
  signal: AbortSignal,
) {
  const form = new FormData()
  form.append('model', request.model)
  form.append('prompt', request.prompt)
  form.append('n', String(count))
  if (size) form.append('size', size)
  if (quality) form.append('quality', quality)
  if (background) form.append('background', background)
  form.append('response_format', core.imageResponseFormat)
  for (const f of files) form.append('image', f.blob, f.name)
  return core.deps.network.request(
    {
      url: core.editsUrl,
      method: 'POST',
      headers: { ...authHeader(core.config.apiKey) },
      body: form,
      timeoutMs: IMAGE_GENERATE_TIMEOUT_MS,
    },
    signal,
  )
}

export function postGenerations(
  core: Pick<
    OpenAiImagesCore,
    'config' | 'deps' | 'imagesUrl' | 'imageResponseFormat'
  >,
  request: ImageRunRequest,
  count: number,
  size: string | null,
  quality: string | null,
  background: string | null,
  signal: AbortSignal,
) {
  return core.deps.network.request(
    {
      url: core.imagesUrl,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeader(core.config.apiKey),
      },
      body: {
        model: request.model,
        prompt: request.prompt,
        n: count,
        ...(size ? { size } : {}),
        ...(quality ? { quality } : {}),
        ...(background ? { background } : {}),
        response_format: core.imageResponseFormat,
      },
      timeoutMs: IMAGE_GENERATE_TIMEOUT_MS,
    },
    signal,
  )
}

export function postSpecGenerations(
  core: Pick<OpenAiImagesCore, 'config' | 'deps' | 'imagesUrl' | 'imageResponseFormat'>,
  request: ImageRunRequest,
  size: string,
  spec: ImageParamSpec,
  images: readonly string[],
  signal: AbortSignal,
) {
  const wantedRatio = ratioOfPixels(request.params.size ?? request.params.resolution) ?? (typeof request.params.ratio === 'string' ? request.params.ratio : '')
  const ratio = declaredRatio(wantedRatio, spec.ratios) ?? spec.ratios[0]
  const isAgnes = /^agnes-image/i.test(request.model) || core.config.protocol === 'agnes'
  const baseBody = { model: request.model, prompt: request.prompt, size, ...(spec.dialect === 'tier' && ratio ? { ratio } : {}) }
  const body = isAgnes
    ? { ...baseBody, extra_body: { response_format: core.imageResponseFormat, ...(images.length > 0 ? { image: images } : {}) } }
    : { ...baseBody, ...(images.length > 0 ? { image: images } : {}), response_format: core.imageResponseFormat }
  return core.deps.network.request(
    { url: core.imagesUrl, method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader(core.config.apiKey) }, body, timeoutMs: IMAGE_GENERATE_TIMEOUT_MS },
    signal,
  )
}

export async function toDataUris(
  core: Pick<OpenAiImagesCore, 'deps'>,
  request: ImageRunRequest,
): Promise<string[]> {
  const out: string[] = []
  for (const item of referenceImageInputsOf(request.inputs).slice(0, referenceImageLimitOf(request.model))) {
    const payload = await readReferenceImage(core.deps.assets, item, out.length + 1)
    const prepared = await prepareModelImageInput({
      bytes: payload.bytes,
      mime: payload.mime || item.mime,
    })
    out.push(`data:${prepared.mime};base64,${bytesToBase64(prepared.bytes)}`)
  }
  return out
}

export async function toInlineImages(
  core: Pick<OpenAiImagesCore, 'deps'>,
  request: ImageRunRequest,
): Promise<InlineImage[]> {
  /**
   * Gemini 原生端点要求每个参考图都是独立 inlineData part。这里少一段
   * 就会静默变成「只按提示词重画」，且耗时更短，极难从 UI 发现。
   */
  const out: InlineImage[] = []
  for (const item of referenceImageInputsOf(request.inputs).slice(0, referenceImageLimitOf(request.model))) {
    const payload = await readReferenceImage(core.deps.assets, item, out.length + 1)
    const prepared = await prepareModelImageInput({
      bytes: payload.bytes,
      mime: payload.mime || item.mime,
    })
    out.push({ mimeType: prepared.mime, data: bytesToBase64(prepared.bytes) })
  }
  return out
}

export function geminiThinkingConfigOf(spec: ImageParamSpec, request: ImageRunRequest): { thinkingLevel: ImageThinkingLevel; includeThoughts: boolean } | null {
  if (!spec.thinkingLevels?.length) return null
  const raw = typeof request.params.thinkingLevel === 'string' ? request.params.thinkingLevel.trim().toLowerCase() : ''
  const thinkingLevel = (spec.thinkingLevels.find((l) => l === raw) ?? spec.defaultThinkingLevel ?? spec.thinkingLevels[0]) as ImageThinkingLevel
  return { thinkingLevel, includeThoughts: Boolean(request.params.includeThoughts) }
}

export function geminiNativeRequestShape(core: Pick<OpenAiImagesCore, 'base' | 'config'>, request: ImageRunRequest, spec: ImageParamSpec, inlineImages: readonly InlineImage[]): GeminiNativeRequestShape {
  const wantedRatio = ratioOfPixels(request.params.size ?? request.params.resolution) ?? (typeof request.params.ratio === 'string' ? request.params.ratio : '')
  const ratio = declaredRatio(wantedRatio,spec.ratios) ?? GEMINI_DEFAULT_RATIO
  const sendRatio = ratio === GEMINI_DEFAULT_RATIO ? null : ratio
  const wantedSize = String(parseCustomSize(request.params.size ?? request.params.resolution) ? pixelResolutionTier(request.params.size ?? request.params.resolution,spec.sizes) : request.params.resolution ?? '').toUpperCase()
  const imageSize = spec.sizes.find((candidate) => candidate.toUpperCase() === wantedSize) ?? spec.defaultSize ?? spec.sizes[0]
  const transparentBackground = typeof request.params.background === 'string' && request.params.background.trim().toLowerCase() === 'transparent' && spec.backgrounds.includes('transparent') ? 'transparent' : null
  const thinkingConfig = geminiThinkingConfigOf(spec, request)
  const outputMode = resolveSupportedOutputMode(spec, request.params.outputMode)
  const prompt = applyOutputModePrompt(request.prompt, outputMode)
  const svgTask = outputMode === 'svg_layer' ? 'SVG_LAYERING' : null
  const root = core.base.replace(/\/v1$/, '')
  const headers = core.config.protocol === 'soonstudio'
    ? soonStudioHeaders(core.config.apiKey, request.model, { 'Content-Type': 'application/json' })
    : { 'Content-Type': 'application/json', ...authHeader(core.config.apiKey) }
  return {
    url: `${root}/v1beta/models/${encodeURIComponent(request.model)}:generateContent`,
    headers,
    body: {
      contents: [{ parts: [{ text: prompt }, ...inlineImages.map((image) => ({ inlineData: image }))] }],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        ...(sendRatio || imageSize || transparentBackground || svgTask ? { imageConfig: { ...(sendRatio ? { aspectRatio: sendRatio } : {}), ...(imageSize ? { imageSize } : {}), ...(transparentBackground ? { background: transparentBackground } : {}), ...(svgTask ? { task: svgTask } : {}) } } : {}),
        ...(thinkingConfig ? { thinkingConfig } : {}),
      },
    },
    timeoutMs: IMAGE_GENERATE_TIMEOUT_MS,
  }
}

export function geminiImageSize(spec: ImageParamSpec, request: ImageRunRequest): string {
  const wantedSize = String(parseCustomSize(request.params.size ?? request.params.resolution) ? pixelResolutionTier(request.params.size ?? request.params.resolution,spec.sizes) : request.params.resolution ?? '').toUpperCase()
  return spec.sizes.find((candidate) => candidate.toUpperCase() === wantedSize) ?? spec.defaultSize ?? spec.sizes[0]
}

export function geminiRequestOptions(
  spec: ImageParamSpec,
  request: ImageRunRequest,
): {
  ratio: string
  sendRatio: string | null
  imageSize: string
  quality: string | null
  background: string | null
} {
  const wantedRatio = ratioOfPixels(request.params.size ?? request.params.resolution) ?? (typeof request.params.ratio === 'string' ? request.params.ratio : '')
  const ratio = declaredRatio(wantedRatio,spec.ratios) ?? GEMINI_DEFAULT_RATIO
  const sendRatio = ratio === GEMINI_DEFAULT_RATIO ? null : ratio
  const rawBackground =
    typeof request.params.background === 'string' ? request.params.background : ''
  const background =
    rawBackground &&
    rawBackground !== 'auto' &&
    spec.backgrounds.includes(rawBackground)
      ? rawBackground
      : null
  return {
    ratio,
    sendRatio,
    imageSize: geminiImageSize(spec, request),
    quality: openAiImageQuality(request.params.quality, spec.qualities),
    background,
  }
}

export async function prepareImageRequest(
  core: Pick<OpenAiImagesCore, 'deps' | 'config'>,
  request: ImageRunRequest,
  readFiles: boolean,
): Promise<PreparedImageRequest> {
  const context = imageParamContextOf(core.config)
  const spec = imageParamsFor(request.model, context) ?? null
  const openAiStyle =
    !spec || spec.dialect === 'openai-images' || spec.dialect === 'midjourney'
  const count = perRequestCountOf(spec, request.params.count)
  const lockedSingleTier = spec?.dialect === 'openai-images' && spec.sizes.length === 1 ? spec.sizes[0] : null
  const pixel = lockedSingleTier ? null : (customImageSize(request.params.size) ?? customImageSize(request.params.resolution))
  const effectiveResolution = lockedSingleTier
    ?? (pixel ? pixelResolutionTier(pixel, spec?.sizes) : request.params.resolution)
  const specSize = spec && spec.dialect !== 'openai-images'
    ? spec.dialect === 'pixel' ? pixel ?? (normalizeCustomRatio(request.params.ratio) ? openAiImageSize(request.params.ratio,effectiveResolution,4) : null) ?? specImageSize(effectiveResolution,spec)
      : specImageSize(effectiveResolution,spec)
    : pixel ?? openAiImageSize(request.params.ratio,effectiveResolution)
  if (!specSize && normalizeCustomRatio(request.params.ratio) && openAiStyle) throw new ChannelError({kind:'validation',field:'比例',reason:'OpenAI 像素尺寸仅支持长短边比 3:1 以内'})
  const size = specSize === 'auto' ? null : specSize
  const rawBackground =
    typeof request.params.background === 'string' ? request.params.background : ''
  const background =
    rawBackground &&
    rawBackground !== 'auto' &&
    (spec ? spec.backgrounds : ['transparent']).includes(rawBackground)
      ? rawBackground
      : null
  const quality = spec
    ? openAiImageQuality(request.params.quality, openAiStyle ? spec.qualities : [])
    : openAiImageQuality(request.params.quality)
  const mjSuffix = spec?.dialect === 'midjourney' ? mjFlags(request.params.mj) : ''
  const outbound: ImageRunRequest = mjSuffix
    ? { ...request, prompt: `${request.prompt} ${mjSuffix}`.trim() }
    : request
  const preserveOriginal =
    core.config.protocol === 'soonstudio' &&
    soonStudioRouteFor(request.model, true).preserveOriginalFiles
  const files =
    readFiles && openAiStyle
      ? await readImageFiles(core, request, { preserveOriginal, spec })
      : []
  return {
    request: outbound,
    spec,
    openAiStyle,
    count,
    size,
    specSize,
    quality,
    background,
    files,
  }
}
