import { customImageSize, parseCustomSize, ratioOfPixels, pixelResolutionTier } from '../../domain/canvas/layout/customSize'
import { applyOutputModePrompt, imageParamsFor, resolveSupportedOutputMode } from '../../domain/canvas/layout/imageParams'
import { imageInputsOf } from '../../domain/shared/execution/inputs'
import { fingerprintBytes } from '../../domain/shared/hash'
import { decodeImageDataUri, imageMimeFromBytes } from '../../domain/shared/imageMime'
import { imageSizeFromHeader } from '../../domain/shared/imageSize'
import { isPublicHttpUrl } from '../../domain/shared/publicUrl'
import { asAppError } from '../../shared/result'
import type { NetworkResponse } from '../ports'
import { bytesToBase64 } from './base64'
import { authHeader, classifyError, fileExtensionOf, httpMessage, openAiBaseUrl } from './openaiCommon'
import { videoModeOf } from './openaiVideo'
import { abortIfNeeded, s65536Catalog, s65536Delay, s65536Request } from './s65536Common'
import { ChannelError, type ChannelAdapter, type ChannelDeps, type GeneratedAsset, type ImageRunRequest, type VideoRunRequest } from './types'
import type { ResolvedChannelConfig } from './registry'

interface TaskResult {
  id?: string | number
  task_id?: string | number
  status?: string
  error_code?: string | number
  error_message?: string
  result_urls?: unknown[]
  output_urls?: unknown[]
  image_url?: string
  url?: string
  video_url?: string
  download_url?: string
  result?: { data?: { b64_json?: string; url?: string }[]; urls?: unknown[]; url?: string }
}

const PROXY_RETRY_STATUSES = [403, 502, 503, 504] as const

function canFallbackDownload(error: unknown): boolean {
  const app = asAppError(error)
  if (!app) return false
  if (app.kind === 'network') return app.detail !== 'aborted'
  return app.kind === 'http' && (PROXY_RETRY_STATUSES as readonly number[]).includes(app.status)
}

function describeDownloadError(error: unknown): string {
  const app = asAppError(error)
  if (app) {
    if (app.kind === 'http') return `HTTP ${app.status}${app.body ? ` (${app.body.slice(0, 80)})` : ''}`
    if (app.kind === 'network') return `网络错误(${app.detail})`
    if ('message' in app && typeof app.message === 'string' && app.message) return app.message
  }
  if (error instanceof Error && error.message) return error.message
  return String(error || '未知错误')
}

function responseFieldSummary(task: TaskResult): string {
  const top = Object.keys(task).filter((key) => task[key as keyof TaskResult] != null)
  const nested = task.result && typeof task.result === 'object'
    ? Object.keys(task.result).map((key) => `result.${key}`)
    : []
  return [...top, ...nested].join(', ') || '空响应'
}

const accepted = (message: string, retryableUrls?: readonly string[]) =>
  new ChannelError({ kind: 'execution', detail: 'accepted', message, ...(retryableUrls?.length ? { retryableUrls: [...new Set(retryableUrls)] } : {}) })
const unsupported = () => new ChannelError({ kind: 'channel', detail: 'unsupported' })
const setting = (value: unknown) => typeof value === 'string' && value.trim().toLowerCase() !== 'auto' ? value.trim() : ''
const positiveInteger = (value: unknown) => {
  if (typeof value !== 'number' && typeof value !== 'string') return undefined
  const n = Number(value)
  return Number.isSafeInteger(n) && n > 0 ? n : undefined
}

async function references(deps: ChannelDeps, request: ImageRunRequest | VideoRunRequest, limit: number, signal: AbortSignal): Promise<string[]> {
  const refs: string[] = []
  for (const ref of imageInputsOf(request.inputs, limit)) {
    abortIfNeeded(signal)
    const source = await deps.assets.read(ref.assetHash)
    if (!source?.bytes.length) throw new ChannelError({ kind: 'validation', field: '参考图', reason: '找不到本地素材' })
    const mime = source.mime || ref.mime
    abortIfNeeded(signal)
    const hosted = await deps.hosting?.upload({
      blob: new Blob([new Uint8Array(source.bytes)], { type: mime }),
      name: `${ref.assetHash.slice(0, 12)}.${fileExtensionOf(mime)}`,
    }).catch(() => null)
    abortIfNeeded(signal)
    refs.push(hosted?.url ?? `data:${mime};base64,${bytesToBase64(source.bytes)}`)
  }
  return refs
}

async function imageInput(config: ResolvedChannelConfig, deps: ChannelDeps, request: ImageRunRequest, signal: AbortSignal) {
  const id = request.model.toLowerCase(), nano = id === 'gpt-image-2-n', upscale = id === 'seedvr2-7b', economy = /^gpt-image-.*-eco2?$/.test(id)
  const params = request.params
  const pixel = customImageSize(params.size) ?? customImageSize(params.resolution)
  if (parseCustomSize(params.size ?? params.resolution) && !pixel) throw new ChannelError({kind:'validation',field:'自定义像素',reason:'尺寸不符合范围、比例或 16 倍数要求'})
  const spec = imageParamsFor(request.model, { protocol: config.protocol, providerId: config.id, baseUrl: config.baseUrl })
  const tier = nano || spec?.dialect==='gemini' || spec?.dialect==='tier'
  const size = pixel ? tier ? ratioOfPixels(pixel) : pixel : setting(params.size || params.ratio)
  const resolution = pixel ? tier ? pixelResolutionTier(pixel,nano?['1k','2k']:spec?.sizes) : '' : (setting(params.resolution) || spec?.defaultSize || '').toLowerCase()
  const quality = setting(params.quality), n = spec?.maxPerRequest === 1 ? undefined : positiveInteger(params.count)
  const refs = await references(deps, request, upscale ? 1 : (spec?.maxReferenceImages ?? 0) > 4 ? Math.min(16, spec!.maxReferenceImages) : 16, signal)
  const background = typeof params.background === 'string' && params.background.trim().toLowerCase() === 'transparent' && spec?.backgrounds.includes('transparent') ? 'transparent' : ''
  const rawThinking = typeof params.thinkingLevel === 'string' ? params.thinkingLevel.trim().toLowerCase() : ''
  const thinkingLevel = spec?.thinkingLevels?.length ? (spec.thinkingLevels.find((l) => l === rawThinking) ?? spec.defaultThinkingLevel ?? spec.thinkingLevels[0]) : undefined
  const outputMode = resolveSupportedOutputMode(spec, params.outputMode)
  const prompt = applyOutputModePrompt(request.prompt, outputMode)
  const rawGen = params.generationConfig && typeof params.generationConfig === 'object' && !Array.isArray(params.generationConfig) ? params.generationConfig as Record<string, unknown> : {}
  const rawImg = rawGen.imageConfig && typeof rawGen.imageConfig === 'object' && !Array.isArray(rawGen.imageConfig) ? rawGen.imageConfig as Record<string, unknown> : {}
  const generationConfig = outputMode === 'svg_layer' ? { ...rawGen, imageConfig: { ...rawImg, task: 'SVG_LAYERING' } } : undefined
  return {
    prompt, response_format: 'url',
    ...(size ? { size } : {}), ...(resolution && !(nano && resolution === '4k') ? { resolution } : {}),
    ...(quality && !nano && !upscale ? { quality } : {}), ...(background ? { background } : {}),
    ...(thinkingLevel ? { thinking_level: thinkingLevel, include_thoughts: Boolean(params.includeThoughts) } : {}),
    ...(generationConfig ? { generationConfig } : {}), ...(n && !nano && !economy && !upscale ? { n } : {}),
    ...(refs.length === 1 ? { image: refs[0] } : refs.length > 1 ? { image_urls: refs } : {}),
  }
}

async function videoInput(deps: ChannelDeps, request: VideoRunRequest, signal: AbortSignal) {
  const params = request.params
  const seconds = positiveInteger(params.seconds ?? params.durationSec ?? params.duration)
  const ratio = setting(params.aspect_ratio || params.ratio)
  const resolution = setting(params.resolution || params.size).toLowerCase()
  const mode = videoModeOf(params)
  const frames = mode === 'first-last-frame' || mode === 'image-to-video'
  const multi = mode === 'all-purpose' || mode === 'image-reference'
  const refs = frames || multi ? await references(deps, request, mode === 'image-to-video' ? 1 : frames ? 2 : 16, signal) : []
  return {
    prompt: request.prompt,
    ...(seconds ? { seconds } : {}),
    ...(ratio ? { aspect_ratio: ratio } : {}),
    ...(['480p', '720p', '1080p', '4k'].includes(resolution) ? { resolution } : {}),
    ...(frames && refs.length ? {
      input_mode: 'first_frame', input_reference: { image_url: refs[0] },
      ...(refs[1] ? { last_frame_url: refs[1] } : {}),
    } : {}),
    ...(multi && refs.length ? { input_mode: 'reference', reference_image_urls: refs } : {}),
  }
}

const contentTypeOf = (headers: Record<string, string>) => Object.entries(headers).find(([name]) => name.toLowerCase() === 'content-type')?.[1]?.split(';')[0]?.trim().toLowerCase() ?? ''
function imageType(bytes: Uint8Array, declared = '', sourceUrl = ''): string | undefined {
  return imageMimeFromBytes(bytes) || (['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'].includes(declared) ? declared : /\.svg(?:[?#]|$)/i.test(sourceUrl) ? 'image/svg+xml' : undefined)
}

function mediaUrl(raw: unknown, root: string): URL | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined
  try {
    const url = new URL(raw, root)
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password &&
      (url.origin === new URL(root).origin || isPublicHttpUrl(url.href))) return url
  } catch { /* ignore malformed addresses */ }
  return undefined
}

/** Keeps transport rules here; no credential slot, route policy or alias is rewritten. */
export function createS65536TaskAdapter(config: ResolvedChannelConfig, deps: ChannelDeps): ChannelAdapter {
  const base = openAiBaseUrl(config)
  const root = new URL('/', base).href
  const headers = authHeader(config.apiKey)
  async function bodyOf(res: NetworkResponse): Promise<TaskResult> {
    const value = await res.json<unknown>().catch(() => null)
    return value && typeof value === 'object' && !Array.isArray(value) ? value as TaskResult : {}
  }

  async function download(url: URL, authorized: boolean, signal: AbortSignal, timeoutMs: number): Promise<{ bytes: Uint8Array; mime: string }> {
    const request = { url: url.href, method: 'GET' as const, ...(authorized ? { headers } : {}), timeoutMs }
    try {
      const res = await deps.network.request(request, signal)
      if (res.status < 200 || res.status >= 300) throw new ChannelError(classifyError(null, res.status, await res.text().catch(() => '')).error)
      return { bytes: new Uint8Array(await res.arrayBuffer()), mime: contentTypeOf(res.headers) }
    } catch (error) {
      abortIfNeeded(signal)
      if (!canFallbackDownload(error) || !deps.remoteBytes?.request) throw error
      const native = await deps.remoteBytes.request({ ...request, ...(url.origin !== new URL(root).origin ? { publicOnly: true } : {}) }, signal)
      if (native.status < 200 || native.status >= 300) {
        throw new ChannelError(classifyError(null, native.status, native.text).error)
      }
      if (!native.bodyBase64) throw Error('原生下载未返回有效图片字节')
      return { bytes: Uint8Array.from(atob(native.bodyBase64), (char) => char.charCodeAt(0)), mime: contentTypeOf(native.headers) }
    }
  }

  async function imageResults(task: TaskResult, signal: AbortSignal): Promise<GeneratedAsset[]> {
    const urls = Array.isArray(task.result_urls) && task.result_urls.length ? task.result_urls
      : Array.isArray(task.output_urls) && task.output_urls.length ? task.output_urls
      : Array.isArray(task.result?.urls) && task.result.urls.length ? task.result.urls
      : [task.image_url, task.result?.url, task.url].filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    const items = Array.isArray(task.result?.data) ? task.result.data : []
    const assets: GeneratedAsset[] = [], failures: string[] = [], failedUrls: string[] = []
    const length = Math.max(urls.length, items.length)
    if (length === 0) {
      throw accepted(`图片任务已完成，但未在响应中找到图片字段（响应字段：${responseFieldSummary(task)}）`)
    }
    for (let index = 0; index < length; index++) {
      abortIfNeeded(signal)
      let currentUrl: URL | undefined
      try {
        const item = items[index], rawUrl = urls[index] ?? item?.url
        const inlineData = decodeImageDataUri(rawUrl), url = inlineData ? undefined : mediaUrl(rawUrl, root)
        currentUrl = url
        let payload: { bytes: Uint8Array; mime: string } | undefined = inlineData
        if (!payload && url) { try { payload = await download(url, false, signal, 180_000) } catch (error) { if (!item?.b64_json) throw error } }
        else if (!payload && rawUrl && !item?.b64_json) throw Error(`结果地址无效（${String(rawUrl).slice(0, 80)}）`)
        const sourceHint = typeof rawUrl === 'string' ? rawUrl : ''
        if ((!payload?.bytes.length || !imageType(payload.bytes, payload.mime, sourceHint)) && item?.b64_json) payload = { bytes: Uint8Array.from(atob(item.b64_json), (char) => char.charCodeAt(0)), mime: '' }
        abortIfNeeded(signal)
        if (!payload?.bytes.length) throw Error('图片为空')
        const mime = imageType(payload.bytes, payload.mime, sourceHint)
        if (!mime) throw Error(`图片格式无法识别（${payload.mime || '未知 MIME'}）`)
        assets.push({ hash: await fingerprintBytes(payload.bytes), bytes: payload.bytes, mime, ...imageSizeFromHeader(payload.bytes) })
      } catch (error) {
        abortIfNeeded(signal); if (currentUrl) failedUrls.push(currentUrl.href)
        const reason = describeDownloadError(error)
        failures.push(currentUrl ? `下载结果图失败：${currentUrl.host} ${reason}` : `第 ${index + 1} 张图片无法识别：${reason}`)
      }
    }
    if (!assets[0]) {
      const detail = failures.slice(0, 2).join('；')
      throw accepted(detail ? `图片任务已完成，但未取得可识别的产物（${detail}）` : '图片任务已完成，但未取得可识别的产物', failedUrls)
    }
    if (failures.length) assets[0].materialization = { requested: length, materialized: assets.length, failedItems: failures }
    return assets
  }

  async function videoResults(task: TaskResult, signal: AbortSignal): Promise<GeneratedAsset[]> {
    const result = Array.isArray(task.result_urls) ? task.result_urls[0] : undefined
    let playable: URL | undefined; const failures: string[] = [], failedUrls: string[] = []
    for (const [raw, protectedDownload] of [[task.video_url, false], [result, false], [task.download_url, true]] as const) {
      abortIfNeeded(signal)
      const url = mediaUrl(raw, root)
      if (!url || (protectedDownload && url.origin !== new URL(root).origin)) continue
      try {
        const { bytes, mime } = await download(url, protectedDownload, signal, 300_000)
        if (bytes.length && (mime.startsWith('video/') || !mime || mime === 'application/octet-stream')) {
          return [{ hash: await fingerprintBytes(bytes), bytes, mime: mime.startsWith('video/') ? mime : 'video/mp4' }]
        }
        failedUrls.push(url.href); failures.push(`下载结果视频失败：${url.host} 返回非视频格式(${mime || '空'})`)
      } catch (error) {
        abortIfNeeded(signal)
        const app = asAppError(error)
        if (!protectedDownload && app?.kind === 'network' && ['cors', 'dns'].includes(app.detail)) playable ??= url
        failedUrls.push(url.href); failures.push(`下载结果视频失败：${url.host} ${describeDownloadError(error)}`)
      }
    }
    if (!playable) {
      const detail = failures.length ? failures.slice(0, 2).join('；') : `未找到视频地址（响应字段：${responseFieldSummary(task)}）`
      throw accepted(`视频任务已完成，但无法下载产物（${detail}）`, failedUrls)
    }
    const url = playable.href
    return [{ hash: await fingerprintBytes(new TextEncoder().encode(url)), bytes: new Uint8Array(), mime: 'video/mp4', url }]
  }

  async function poll(taskId: string, kind: 'image' | 'video', signal: AbortSignal): Promise<TaskResult> {
    const interval = kind === 'image' ? 2_000 : 4_000
    const deadline = Date.now() + (kind === 'image' ? 480_000 : 900_000)
    let delay = interval
    for (;;) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw accepted(`任务 ${taskId} 轮询超时`)
      await s65536Delay(Math.min(delay, remaining), signal)
      if (Date.now() >= deadline) throw accepted(`任务 ${taskId} 轮询超时`)
      let res
      try {
        res = await s65536Request(deps, { url: `${base}/tasks/${encodeURIComponent(taskId)}`, method: 'GET', headers, timeoutMs: Math.min(20_000, deadline - Date.now()) }, signal)
      } catch {
        abortIfNeeded(signal)
        if (delay >= 8_000) throw accepted(`任务 ${taskId} 已受理，多次查询连接中断，请勿重复提交`)
        delay *= 2
        continue
      }
      abortIfNeeded(signal)
      if (res.status === 402) throw accepted(`任务 ${taskId}：${httpMessage(402)}`)
      if (res.status === 429) { delay = Math.min(delay * 2, 30_000); continue }
      if (res.status >= 500) { delay = interval; continue }
      if (res.status < 200 || res.status >= 300) throw accepted(`任务 ${taskId} 查询失败：${httpMessage(res.status)}`)
      const data = await bodyOf(res)
      abortIfNeeded(signal)
      const state = String(data.status ?? '').toLowerCase()
      if (state === 'done') return data
      if (['failed', 'cancelled', 'canceled', 'error'].includes(state)) {
        const detail = [data.error_code, data.error_message].filter((value) => value != null && value !== '').join('：')
        throw accepted(`任务 ${taskId} ${state}${detail ? `：${detail}` : ''}`)
      }
      delay = interval
    }
  }

  async function run(request: ImageRunRequest | VideoRunRequest, signal: AbortSignal): Promise<GeneratedAsset[]> {
    abortIfNeeded(signal)
    if (!config.apiKey?.trim()) throw new ChannelError({ kind: 'channel', detail: 'missingKey' })
    const input = request.kind === 'image' ? await imageInput(config, deps, request, signal) : await videoInput(deps, request, signal)
    abortIfNeeded(signal)
    let res
    try {
      res = await s65536Request(deps, {
        url: `${base}/tasks`, method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: { kind: request.kind, ...(request.kind === 'video' ? { operation: 'generate' } : {}), model: request.model, input },
        timeoutMs: 120_000,
      }, signal)
    } catch (error) {
      abortIfNeeded(signal)
      const app = asAppError(error)
      const detail = app?.kind === 'network' ? app.detail : String(error)
      const reason = /timeout|timed out|超时/i.test(detail) ? '提交任务超时（等待上限 120 秒）'
        : /proxy|代理连接/i.test(detail) ? '代理连接失败，请检查 VPN 或尝试强制直连'
        : /dns|域名解析/i.test(detail) ? '中转站域名解析失败'
        : '提交任务时连接中断'
      throw accepted(`${reason}，无法确认上游是否已受理，请勿重复提交`)
    }
    abortIfNeeded(signal)
    if ([408, 429].includes(res.status) || res.status >= 500) throw accepted(`任务提交结果未知：${httpMessage(res.status)}`)
    if (res.status !== 202) {
      if (res.status >= 200 && res.status < 300) throw accepted(`任务返回 HTTP ${res.status}，未收到预期的 202 回执`)
      throw new ChannelError(classifyError(null, res.status, await res.text().catch(() => '')).error)
    }
    const response = await bodyOf(res)
    abortIfNeeded(signal)
    const id = String(response.task_id ?? response.id ?? '').trim()
    if (!id) throw accepted('任务已受理，但未返回任务 ID')
    const task = await poll(id, request.kind, signal)
    return request.kind === 'image' ? imageResults(task, signal) : videoResults(task, signal)
  }

  return {
    protocol: config.protocol,
    ...s65536Catalog(base, config.apiKey, deps, ['image', 'video']),
    generateImage: run, generateVideo: run,
    async completeText() { throw unsupported() },
  }
}
