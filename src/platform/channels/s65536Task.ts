import { customImageSize, parseCustomSize, ratioOfPixels, pixelResolutionTier } from '../../domain/canvas/layout/customSize'
import { imageParamsFor } from '../../domain/canvas/layout/imageParams'
import { imageInputsOf } from '../../domain/shared/execution/inputs'
import { fingerprintBytes } from '../../domain/shared/hash'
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
  video_url?: string
  download_url?: string
  result?: { data?: { b64_json?: string; url?: string }[] }
}

const accepted = (message: string) => new ChannelError({ kind: 'execution', detail: 'accepted', message })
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

async function imageInput(deps: ChannelDeps, request: ImageRunRequest, signal: AbortSignal) {
  const id = request.model.toLowerCase()
  const nano = id === 'gpt-image-2-n'
  const upscale = id === 'seedvr2-7b'
  const economy = /^gpt-image-.*-eco2?$/.test(id)
  const params = request.params
  const pixel = customImageSize(params.size) ?? customImageSize(params.resolution)
  if (parseCustomSize(params.size ?? params.resolution) && !pixel) throw new ChannelError({kind:'validation',field:'自定义像素',reason:'尺寸不符合范围、比例或 16 倍数要求'})
  const spec = imageParamsFor(request.model)
  const tier = nano || spec?.dialect==='gemini' || spec?.dialect==='tier'
  const size = pixel ? tier ? ratioOfPixels(pixel) : pixel : setting(params.size || params.ratio)
  const resolution = pixel ? tier ? pixelResolutionTier(pixel,nano?['1k','2k']:spec?.sizes) : '' : setting(params.resolution).toLowerCase()
  const quality = setting(params.quality)
  const n = positiveInteger(params.count)
  const refs = await references(deps, request, upscale ? 1 : 16, signal)
  return {
    prompt: request.prompt, response_format: 'url',
    ...(size ? { size } : {}),
    ...(resolution && !(nano && resolution === '4k') ? { resolution } : {}),
    ...(quality && !nano && !upscale ? { quality } : {}),
    ...(n && !nano && !economy && !upscale ? { n } : {}),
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
const textAt = (bytes: Uint8Array, from: number, length: number) => String.fromCharCode(...bytes.subarray(from, from + length))
function imageType(bytes: Uint8Array, declared = ''): string | undefined {
  if (textAt(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (textAt(bytes, 0, 4) === 'RIFF' && textAt(bytes, 8, 4) === 'WEBP') return 'image/webp'
  if (['GIF87a', 'GIF89a'].includes(textAt(bytes, 0, 6))) return 'image/gif'
  return ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(declared) ? declared : undefined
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

  async function download(url: URL, authorized: boolean, signal: AbortSignal): Promise<{ bytes: Uint8Array; mime: string }> {
    const request = { url: url.href, method: 'GET' as const, ...(authorized ? { headers } : {}), timeoutMs: 60_000 }
    try {
      const res = await deps.network.request(request, signal)
      if (res.status < 200 || res.status >= 300) throw new ChannelError(classifyError(null, res.status, await res.text().catch(() => '')).error)
      return { bytes: new Uint8Array(await res.arrayBuffer()), mime: contentTypeOf(res.headers) }
    } catch (error) {
      abortIfNeeded(signal)
      const app = asAppError(error)
      if (app?.kind !== 'network' || !['cors', 'dns'].includes(app.detail) || !deps.remoteBytes?.request) throw error
      const native = await deps.remoteBytes.request({ ...request, ...(url.origin !== new URL(root).origin ? { publicOnly: true } : {}) }, signal)
      if (native.status < 200 || native.status >= 300 || !native.bodyBase64) throw error
      return { bytes: Uint8Array.from(atob(native.bodyBase64), (char) => char.charCodeAt(0)), mime: contentTypeOf(native.headers) }
    }
  }

  async function imageResults(task: TaskResult, signal: AbortSignal): Promise<GeneratedAsset[]> {
    const urls = Array.isArray(task.result_urls) ? task.result_urls : []
    const items = Array.isArray(task.result?.data) ? task.result.data : []
    const assets: GeneratedAsset[] = []
    const failures: string[] = []
    const length = Math.max(urls.length, items.length)
    for (let index = 0; index < length; index++) {
      abortIfNeeded(signal)
      try {
        const item = items[index]
        const url = mediaUrl(urls[index] ?? item?.url, root)
        let payload: { bytes: Uint8Array; mime: string } | undefined
        if (url) {
          try { payload = await download(url, false, signal) }
          catch (error) { if (!item?.b64_json) throw error }
        }
        if ((!payload?.bytes.length || !imageType(payload.bytes, payload.mime)) && item?.b64_json) {
          payload = { bytes: Uint8Array.from(atob(item.b64_json), (char) => char.charCodeAt(0)), mime: '' }
        }
        abortIfNeeded(signal)
        if (!payload?.bytes.length) throw Error('图片为空')
        const mime = imageType(payload.bytes, payload.mime)
        if (!mime) throw Error('图片格式无法识别')
        const { bytes } = payload
        assets.push({ hash: await fingerprintBytes(bytes), bytes, mime, ...imageSizeFromHeader(bytes) })
      } catch {
        abortIfNeeded(signal)
        failures.push(`第 ${index + 1} 张图片未下载或无法识别`)
      }
    }
    if (!assets[0]) throw accepted('图片任务已完成，但未取得可识别的产物')
    if (failures.length) assets[0].materialization = { requested: length, materialized: assets.length, failedItems: failures }
    return assets
  }

  async function videoResults(task: TaskResult, signal: AbortSignal): Promise<GeneratedAsset[]> {
    const result = Array.isArray(task.result_urls) ? task.result_urls[0] : undefined
    let playable: URL | undefined
    for (const [raw, protectedDownload] of [[task.video_url, false], [result, false], [task.download_url, true]] as const) {
      abortIfNeeded(signal)
      const url = mediaUrl(raw, root)
      if (!url || (protectedDownload && url.origin !== new URL(root).origin)) continue
      try {
        const { bytes, mime } = await download(url, protectedDownload, signal)
        if (bytes.length && (mime.startsWith('video/') || !mime || mime === 'application/octet-stream')) {
          return [{ hash: await fingerprintBytes(bytes), bytes, mime: mime.startsWith('video/') ? mime : 'video/mp4' }]
        }
      } catch (error) {
        abortIfNeeded(signal)
        const app = asAppError(error)
        if (!protectedDownload && app?.kind === 'network' && ['cors', 'dns'].includes(app.detail)) playable ??= url
      }
    }
    if (!playable) throw accepted('视频任务已完成，但无法下载产物')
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
        throw accepted(`任务 ${taskId} 已受理，轮询连接中断`)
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
    const input = request.kind === 'image' ? await imageInput(deps, request, signal) : await videoInput(deps, request, signal)
    abortIfNeeded(signal)
    let res
    try {
      res = await s65536Request(deps, {
        url: `${base}/tasks`, method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: { kind: request.kind, ...(request.kind === 'video' ? { operation: 'generate' } : {}), model: request.model, input },
        timeoutMs: 30_000,
      }, signal)
    } catch {
      abortIfNeeded(signal)
      throw accepted('提交任务时连接中断，无法确认上游是否已受理')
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
