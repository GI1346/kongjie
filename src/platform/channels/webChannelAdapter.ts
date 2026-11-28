import {
  defaultWebChannels,
  defaultWebModelParams,
  findWebChannelModel,
  siteIdOfWebProtocol,
  webCapabilityLabel,
  type WebChannelCapability,
  type WebChannelId,
  type WebChannelSite,
} from '../../domain/shared/webChannels'
import type { ModelCapability } from '../../domain/shared/capability'
import type { ResolvedChannelConfig } from './registry'
import { ChannelError, type ChannelAdapter, type ChannelDeps, type GeneratedAsset } from './types'
import {
  buildWebChannelRunScript,
  parseWebChannelProbe,
  webChannelProbeScript,
  webChannelWindowId,
  type WebChannelInputImage,
} from './webChannelScripts'
import { createWebChannelStore } from '../../state/project/webChannelStore'
import { fingerprintBytes } from '../../domain/shared/hash'

const siteQueues = new Map<string, Promise<unknown>>()

function enqueueWebChannel<T>(siteId: string, run: () => Promise<T>): Promise<T> {
  const prev = siteQueues.get(siteId) ?? Promise.resolve()
  const next = prev.catch(() => undefined).then(run)
  siteQueues.set(siteId, next)
  return next.finally(() => {
    if (siteQueues.get(siteId) === next) siteQueues.delete(siteId)
  })
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(bin)
}

function dataUrlToBytes(dataUrl: string, fallbackMime: string): { mime: string; bytes: Uint8Array } | null {
  const m = dataUrl.match(/^data:([^;,]+)?(;base64)?,(.*)$/i)
  if (!m) return null
  const mime = m[1] || fallbackMime
  const payload = m[3] || ''
  if (m[2]) {
    const bin = atob(payload)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
    return { mime, bytes: out }
  }
  return { mime, bytes: new TextEncoder().encode(decodeURIComponent(payload)) }
}

function modelsForSite(site: WebChannelSite): ModelCapability[] {
  return site.models.map((m) => ({
    id: m.id,
    category: m.category,
    inputTypes: ['text', 'image'],
  }))
}

interface RawAsyncOutput {
  status: 'ok' | 'needs-auth' | 'needs-verify' | 'error'
  message?: string
  text?: string
  assets?: Array<{ dataUrl?: string; url?: string; mime?: string; width?: number; height?: number }>
}

function validationError(reason: string): ChannelError {
  return new ChannelError({ kind: 'validation', field: '网页渠道', reason })
}

export function createWebChannelAdapter(config: ResolvedChannelConfig, deps: ChannelDeps): ChannelAdapter {
  const siteId = siteIdOfWebProtocol(config.protocol)
  const fallbackSite = defaultWebChannels().find((s) => s.id === siteId)
  if (!siteId || !fallbackSite) throw new ChannelError({ kind: 'channel', detail: 'unsupported' })

  const loadSite = async (): Promise<WebChannelSite> => {
    if (deps.storage) {
      const sites = await createWebChannelStore(deps.storage).load()
      const hit = sites.find((s) => s.id === siteId)
      if (hit) return hit
    }
    return { ...fallbackSite, ...(config.baseUrl ? { url: config.baseUrl } : {}) }
  }

  const execute = async (kind: WebChannelCapability, modelId: string, prompt: string, params: Record<string, unknown>, inputs: readonly { kind: string; hash?: string }[], signal: AbortSignal): Promise<RawAsyncOutput> => {
    if (signal.aborted) throw new DOMException('已取消', 'AbortError')
    const browser = deps.agentBrowser
    if (!browser?.runAsync) {
      throw validationError(`${fallbackSite.name} 仅在桌面版通过共享项目浏览器执行`)
    }
    const site = await loadSite()
    if (!site.enabled || !site.ready) throw validationError(`网页渠道「${site.name}」已停用或尚未开放`)
    const model = findWebChannelModel(site, modelId)
    const defaults = model ? defaultWebModelParams(model) : {}

    const imageInputs: WebChannelInputImage[] = []
    for (const input of inputs) {
      if (input.kind !== 'asset' || !input.hash) continue
      const asset = await deps.assets.read(input.hash)
      if (!asset) continue
      imageInputs.push({
        name: `${input.hash.slice(0, 8)}.png`,
        mime: asset.mime || 'image/png',
        base64: bytesToBase64(asset.bytes),
      })
    }

    const ratio = typeof params.ratio === 'string' && params.ratio ? params.ratio : defaults.ratio
    const resolution = typeof params.resolution === 'string' && params.resolution ? params.resolution : defaults.resolution
    const size = typeof params.size === 'string' && params.size ? params.size : defaults.size
    const count = typeof params.count === 'number' && params.count > 0 ? params.count : defaults.count
    const thinkingLevel = model?.thinkingLevels?.length
      ? (typeof params.quality === 'string' && params.quality ? params.quality : defaults.quality)
      : undefined
    const videoMode = typeof params.videoMode === 'string' && params.videoMode ? params.videoMode : defaults.videoMode
    const durationSec = typeof params.durationSec === 'number' && params.durationSec > 0 ? params.durationSec : defaults.durationSec
    const needsUpscale = (kind === 'image' && (resolution === '2K' || resolution === '4K')) || (kind === 'video' && (size === '1080p' || size === '4K' || size === '270p-gif'))
    const scriptTimeoutMs = kind === 'video' ? (needsUpscale ? 240_000 : 180_000) : (needsUpscale ? 180_000 : 110_000)

    const windowId = webChannelWindowId(site.id)
    const script = buildWebChannelRunScript({
      siteId: site.id,
      kind,
      modelId: model?.id ?? modelId,
      modelLabel: model?.name ?? modelId,
      prompt,
      ratio,
      resolution,
      size,
      count,
      thinkingLevel,
      videoMode,
      durationSec,
      inputs: imageInputs,
      timeoutMs: scriptTimeoutMs,
    })

    const raw = await enqueueWebChannel(site.id, () =>
      browser.runAsync!(windowId, site.url, script, scriptTimeoutMs + 30_000),
    )
    const parsed = JSON.parse(raw) as RawAsyncOutput
    if (parsed.status === 'needs-auth' || parsed.status === 'needs-verify') {
      await browser.show(windowId, `${site.name} · 请完成登录或验证`).catch(() => undefined)
      throw validationError(parsed.message || `请在弹出的 ${site.name} 窗口完成登录或验证后重试`)
    }
    if (parsed.status !== 'ok') {
      throw validationError(parsed.message || `${site.name} 生成失败`)
    }
    return parsed
  }

  const materializeAssets = async (out: RawAsyncOutput, kind: 'image' | 'video'): Promise<GeneratedAsset[]> => {
    const list = out.assets ?? []
    const result: GeneratedAsset[] = []
    for (const item of list) {
      const fallbackMime = kind === 'video' ? 'video/mp4' : 'image/png'
      const decoded = item.dataUrl ? dataUrlToBytes(item.dataUrl, item.mime || fallbackMime) : null
      if (decoded) {
        result.push({
          hash: await fingerprintBytes(decoded.bytes),
          mime: decoded.mime,
          bytes: decoded.bytes,
          ...(item.width ? { width: item.width } : {}),
          ...(item.height ? { height: item.height } : {}),
        })
      } else if (item.url && kind === 'video') {
        const placeholder = new Uint8Array(0)
        result.push({ hash: await fingerprintBytes(new TextEncoder().encode(item.url)), mime: item.mime || 'video/mp4', bytes: placeholder, url: item.url })
      }
    }
    if (result.length === 0) throw validationError(`${fallbackSite.name} 未返回可用的${webCapabilityLabel(kind)}产物`)
    return result
  }

  return {
    protocol: config.protocol,
    async verify() {
      const browser = deps.agentBrowser
      const site = await loadSite()
      if (!browser) return { ok: true, models: modelsForSite(site), note: '仅桌面版支持实时探测网页登录态' }
      const windowId = webChannelWindowId(site.id)
      const script = webChannelProbeScript(site.id)
      let raw: string
      try {
        raw = await browser.snapshot(windowId, script)
      } catch {
        raw = await browser.load(windowId, site.url, script, { timeoutMs: 20_000, settleMs: 800, scrollSteps: 0 })
      }
      const probe = parseWebChannelProbe(raw)
      return probe.loggedIn
        ? { ok: true, models: modelsForSite(site), note: `${site.name} 网页已登录` }
        : { ok: false, error: { kind: 'validation', field: '网页渠道', reason: probe.reason ?? '尚未登录' }, message: probe.reason }
    },
    async listModels() {
      return modelsForSite(await loadSite())
    },
    async generateImage(request, signal) {
      const out = await execute('image', request.model, request.prompt, request.params, request.inputs, signal)
      return materializeAssets(out, 'image')
    },
    async generateVideo(request, signal) {
      const out = await execute('video', request.model, request.prompt, request.params, request.inputs, signal)
      return materializeAssets(out, 'video')
    },
    async completeText(request, signal) {
      const out = await execute('chat', request.model, request.prompt, request.params, request.inputs, signal)
      if (!out.text?.trim()) throw validationError(`${fallbackSite.name} 未返回有效文本回复`)
      return { text: out.text, finishReason: 'stop' }
    },
  }
}

export function isSupportedWebChannelId(value: string): value is WebChannelId {
  return value === 'flow' || value === 'doubao' || value === 'deepseek' || value === 'grok' || value === 'chatgpt' || value === 'gemini'
}
