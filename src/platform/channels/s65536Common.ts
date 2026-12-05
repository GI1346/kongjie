import type { ModelCapability } from '../../domain/shared/capability'
import { authHeader, categoryFromSiteTags, classifyError, isModelListBody, toModelCapability, VERIFY_TIMEOUT_MS } from './openaiCommon'
import { asAppError } from '../../shared/result'
import type { NetworkRequest, NetworkResponse } from '../ports'
import { ChannelError, type ChannelAdapter, type ChannelDeps } from './types'

export function abortIfNeeded(signal: AbortSignal): void {
  if (signal.aborted) throw new ChannelError({ kind: 'network', detail: 'aborted' })
}

export async function s65536Delay(ms: number, signal: AbortSignal): Promise<void> {
  abortIfNeeded(signal)
  await new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer)
      reject(new ChannelError({ kind: 'network', detail: 'aborted' }))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, ms)
    signal.addEventListener('abort', abort, { once: true })
  })
}

/** Browser transport throws on HTTP rejection; native and mocks can return a response. */
export async function s65536Request(deps: ChannelDeps, req: NetworkRequest, signal: AbortSignal): Promise<NetworkResponse> {
  abortIfNeeded(signal)
  try {
    // Pick one transport before submitting any paid POST; never resend it to work around CORS.
    if (req.method === 'POST' && deps.remoteBytes?.request) {
      const native = await deps.remoteBytes.request({ ...req, body: JSON.stringify(req.body) }, signal)
      return { status: native.status, headers: native.headers, finalUrl: native.finalUrl,
        text: async () => native.text, json: async <T>() => JSON.parse(native.text) as T,
        arrayBuffer: async () => new TextEncoder().encode(native.text).buffer,
      }
    }
    return await deps.network.request(req, signal)
  }
  catch (error) {
    abortIfNeeded(signal)
    const app = asAppError(error)
    if (app?.kind !== 'http') throw error
    return {
      status: app.status, headers: {}, text: async () => app.body ?? '',
      json: async <T>() => JSON.parse(app.body ?? '') as T,
      arrayBuffer: async () => new TextEncoder().encode(app.body ?? '').buffer,
    }
  }
}

function advertisedKinds(value: unknown): ModelCapability['category'][] {
  const tags = Array.isArray(value) ? value
    : typeof value === 'string' ? value.split(/[,，|]/)
    : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, enabled]) => enabled === true ? [key] : [])
    : []
  return tags.flatMap((tag) => {
    if (typeof tag !== 'string') return []
    const key = tag.trim().toLowerCase().replaceAll(/[-. ]/g, '_')
    if (['chat_completions', 'responses', 'text_generation', 'generate_content'].includes(key)) return ['chat']
    if (['image_generation', 'image_edit', 'text_to_image', 'image_to_image', 'image_upscale'].includes(key)) return ['image']
    if (['video_generation', 'video_edit', 'text_to_video', 'image_to_video'].includes(key)) return ['video']
    const category = categoryFromSiteTags(key)
    return category ? [category] : []
  })
}

export function s65536Catalog(
  base: string, key: string | null, deps: ChannelDeps, categories: readonly ModelCapability['category'][],
): Pick<ChannelAdapter, 'verify' | 'listModels'> {
  const listModels: ChannelAdapter['listModels'] = async (_config, signal) => {
    abortIfNeeded(signal)
    if (!key?.trim()) throw new ChannelError({ kind: 'channel', detail: 'missingKey' })
    const response = await s65536Request(deps, { url: `${base}/models`, method: 'GET', headers: authHeader(key), timeoutMs: VERIFY_TIMEOUT_MS }, signal)
    if (response.status < 200 || response.status >= 300) {
      throw new ChannelError(classifyError(null, response.status, await response.text().catch(() => '')).error)
    }
    const body = await response.json<unknown>().catch(() => null)
    abortIfNeeded(signal)
    if (!isModelListBody(body)) throw new ChannelError({ kind: 'parse', raw: '模型目录缺少 data 列表' })
    const models = new Map<string, ModelCapability>()
    for (const row of body.data as { id: string; capabilities?: unknown }[]) {
      if (!row || typeof row.id !== 'string' || !row.id.trim()) continue
      const advertised = advertisedKinds(row.capabilities)
      const guessed = toModelCapability(row.id)
      const matches = advertised.filter((kind) => categories.includes(kind))
      const kind = matches.includes(guessed.category) ? guessed.category : matches[0]
      if (advertised.length > 0 && !kind) continue
      const model = kind ? toModelCapability(row.id, kind) : guessed
      if (!categories.includes(model.category)) continue
      // The named chat families accept image input; a bare anonymous catalog cannot say so.
      if (model.category === 'chat' && (/^gemini-|^gpt-[56]/i.test(row.id))) model.inputTypes = ['text', 'image']
      models.set(model.id, model)
    }
    return [...models.values()]
  }
  return { listModels, async verify(config, signal) {
    try { return { ok: true, models: await listModels(config, signal) } }
    catch (error) { return { ok: false, ...classifyError(error) } }
  } }
}
