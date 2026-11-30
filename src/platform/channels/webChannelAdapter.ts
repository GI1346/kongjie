import {
  defaultWebChannels,
  defaultWebModelParams,
  findWebChannelModel,
  siteIdOfWebProtocol,
  webCapabilityLabel,
  webChannelViewId,
  type WebChannelCapability,
  type WebChannelId,
  type WebChannelSite,
} from '../../domain/shared/webChannels'
import type { ModelCapability } from '../../domain/shared/capability'
import type { NodeInput } from '../../domain/shared/execution/types'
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
import { lookupFlowCardRef, lookupLastFlowProjectUrl, rememberFlowCardRef } from './webChannelFlowRefs'
import { base64ToBytes, bytesToBase64 } from '../../domain/shared/base64'
import { imageSizeFromHeader } from '../../domain/shared/imageSize'
import { fingerprintBytes } from '../../domain/shared/hash'
import { usesSharedProfile } from '../../domain/shared/webChannelAccounts'
import { resolveWebAccountTarget, runWithWebAccount } from './webChannelAccountRouter'
import { FLOW_UNUSUAL_ACTIVITY_CODE, getWebSiteDriver } from './webSites'

const PROJECT_BROWSER_OPEN_EVENT = 'qinghua:open-project-browser'

function dispatchProjectBrowserEvent(detail: {
  tabId: string
  url: string
  title: string
  webChannelId: WebChannelId
  show: boolean
}): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent(PROJECT_BROWSER_OPEN_EVENT, { detail }))
  }
}

async function fetchRemoteMediaBytes(
  deps: ChannelDeps,
  url: string,
  fallbackMime: string,
  signal: AbortSignal,
): Promise<{ mime: string; bytes: Uint8Array } | null> {
  try {
    if (deps.remoteBytes?.request) {
      const resp = await deps.remoteBytes.request({ url, method: 'GET', timeoutMs: 30_000 }, signal)
      if (resp.status >= 200 && resp.status < 300 && resp.bodyBase64) {
        const bytes = base64ToBytes(resp.bodyBase64)
        const ct = resp.headers['content-type'] ?? resp.headers['Content-Type']
        if (bytes.byteLength > 0) return { mime: ct || fallbackMime, bytes }
      }
    }
    const resp = await deps.network.request({ url, method: 'GET', timeoutMs: 30_000 }, signal)
    if (resp.status < 200 || resp.status >= 300) return null
    const bytes = new Uint8Array(await resp.arrayBuffer())
    if (bytes.byteLength === 0) return null
    const ct = resp.headers['content-type'] ?? resp.headers['Content-Type']
    return { mime: ct || fallbackMime, bytes }
  } catch {
    return null
  }
}

function dataUrlToBytes(dataUrl: string, fallbackMime: string): { mime: string; bytes: Uint8Array } | null {
  const m = dataUrl.match(/^data:([^;,]+)?(;base64)?,(.*)$/i)
  if (!m) return null
  const mime = m[1] || fallbackMime
  const payload = m[3] || ''
  if (m[2]) {
    return { mime, bytes: base64ToBytes(payload) }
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
  /** 站点驱动给出的细分原因；`flow-unusual-activity` 会触发一次「刷新标签页后自动重试」 */
  code?: string
  message?: string
  text?: string
  assets?: Array<{ dataUrl?: string; url?: string; cardUrl?: string; projectUrl?: string; fromEndIndex?: number; mime?: string; width?: number; height?: number }>
  /** 账号 1 沿用旧素材记录，独立账号使用各自的 profileKey。 */
  flowProfile?: string
  inputRefs?: Array<{ inputIndex: number; cardUrl: string; projectUrl: string }>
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

  const execute = async (kind: WebChannelCapability, modelId: string, prompt: string, params: Record<string, unknown>, inputs: readonly NodeInput[], signal: AbortSignal): Promise<RawAsyncOutput> => {
    if (signal.aborted) throw new DOMException('已取消', 'AbortError')
    const viewRunner = deps.browserView?.runAsync
    const agentRunner = deps.agentBrowser?.runAsync
    if (!viewRunner && !agentRunner) {
      throw validationError(`${fallbackSite.name} 仅在桌面版通过项目浏览器执行`)
    }
    const site = await loadSite()
    if (!site.enabled || !site.ready) throw validationError(`网页渠道「${site.name}」已停用或尚未开放`)
    const model = findWebChannelModel(site, modelId)
    const defaults = model ? defaultWebModelParams(model) : {}

    const imageInputs: WebChannelInputImage[] = []
    const hashes: string[] = []
    for (const input of inputs) {
      if (input.kind !== 'asset' || !input.assetHash) continue
      if (input.mime && !input.mime.startsWith('image/')) continue
      const asset = await deps.assets.read(input.assetHash)
      if (!asset) {
        if (site.id === 'flow' || site.id === 'doubao') throw validationError('无法读取画布参考图，请重新关联该图片后再生成')
        continue
      }
      const mime = asset.mime || input.mime || 'image/png'
      const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png'
      hashes.push(input.assetHash)
      imageInputs.push({
        name: `${input.assetHash.slice(0, 8)}.${ext}`,
        mime,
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
    const durationSec = typeof params.durationSec === 'number' && params.durationSec > 0 && (site.id !== 'doubao' || model?.durations?.includes(params.durationSec)) ? params.durationSec : defaults.durationSec
    const needsUpscale = (kind === 'image' && (resolution === '2K' || resolution === '4K')) || (kind === 'video' && (size === '1080p' || size === '4K' || size === '270p-gif'))
    const scriptTimeoutMs = kind === 'video' ? (needsUpscale ? 240_000 : 180_000) : (needsUpscale ? 180_000 : 110_000)
    const runTimeoutMs = scriptTimeoutMs + 30_000 + (site.id === 'flow' ? 90_000 * imageInputs.length : site.id === 'doubao' && imageInputs.length ? 90_000 : 0)
    const driver = getWebSiteDriver(site.id)
    const effectivePrompt = driver.formatPrompt?.(kind, prompt, { count, ratio, resolution, size, background: params.background, videoMode: model?.videoModes?.find(o => o.value === videoMode)?.label }) ?? prompt

    const useProjectView = Boolean(viewRunner)
    const outcome = await runWithWebAccount({
      storage: useProjectView ? deps.storage : undefined,
      siteId: site.id,
      legacyViewId: useProjectView ? webChannelViewId(site.id) : webChannelWindowId(site.id),
      run: async ({ viewId: runViewId, account }) => {
        const shared = !account || usesSharedProfile(account)
        const profile = shared ? undefined : account.profileKey
        const resolvedInputs = site.id === 'flow' ? await Promise.all(imageInputs.map(async (item, i) => {
          const flowRef = await lookupFlowCardRef(deps.storage, hashes[i]!, profile)
          return { ...item, flowRef, flowCardUrl: flowRef?.cardUrl }
        })) : imageInputs
        const referenceProject = resolvedInputs.find((item) => item.flowRef?.projectUrl)?.flowRef?.projectUrl
        const preferredProjectUrl = referenceProject ?? (shared && site.id === 'flow' ? await lookupLastFlowProjectUrl(deps.storage) : undefined)
        // 对话类站点每次任务都新开一个对话（driver.newChatUrl），Flow 仍复用站内项目
        const runUrl = driver.newChatUrl || preferredProjectUrl || site.url
        if (useProjectView) {
          dispatchProjectBrowserEvent({ tabId: runViewId, url: runUrl, title: account ? `${site.name} · ${account.name}` : site.name, webChannelId: site.id, show: false })
        }
        const makeScript = () => buildWebChannelRunScript({
          siteId: site.id,
          kind,
          modelId: model?.id ?? modelId,
          modelLabel: model?.name ?? modelId,
          prompt: effectivePrompt,
          ...(preferredProjectUrl ? { preferredProjectUrl } : {}),
          ratio,
          ...(site.id === 'doubao' && kind === 'image' ? { background: params.background === 'transparent' ? '透明背景' : '保留背景' } : {}),
          resolution,
          size,
          count,
          thinkingLevel,
          videoMode,
          durationSec,
          inputs: resolvedInputs,
          timeoutMs: scriptTimeoutMs,
          bridgeMode: useProjectView ? 'bridge' : 'legacy',
        })
        const runOnce = async (fresh: boolean) => {
          const script = makeScript()
          const output = JSON.parse(
            viewRunner
              ? await (fresh
                ? viewRunner(runViewId, runUrl, script, runTimeoutMs, { fresh: true })
                : driver.newChatUrl
                  ? viewRunner(runViewId, runUrl, script, runTimeoutMs, { navigate: true })
                  : viewRunner(runViewId, runUrl, script, runTimeoutMs))
              : await agentRunner!(runViewId, runUrl, script, runTimeoutMs),
          ) as RawAsyncOutput
          if (site.id === 'flow' && Array.isArray(output.inputRefs)) {
            for (const ref of output.inputRefs) {
              const hash = hashes[ref?.inputIndex]
              if (hash && Number.isInteger(ref.inputIndex) && /^https?:[/][/]/i.test(ref.cardUrl)) {
                resolvedInputs[ref.inputIndex] = { ...resolvedInputs[ref.inputIndex]!, flowRef: ref, flowCardUrl: ref.cardUrl }
                await rememberFlowCardRef(deps.storage, hash, ref, profile)
              }
            }
          }
          return output
        }
        let once = await runOnce(false)
        if (once.status === 'needs-verify' && once.code === FLOW_UNUSUAL_ACTIVITY_CODE && viewRunner && !signal.aborted) {
          // Flow「异常活动」后同一标签页连手动生成都会失败：刷新标签页换一个全新会话，自动重试一次
          once = await runOnce(true)
          if (once.status === 'needs-verify' && once.code === FLOW_UNUSUAL_ACTIVITY_CODE) {
            once = { ...once, message: 'Google Flow 刷新标签页后仍提示「异常活动」（本次不计费）。请在项目浏览器里手动生成一张确认账号正常，或重新登录 Google 后再试' }
          }
        }
        return { ...once, flowProfile: profile }
      },
    })
    const parsed = outcome.result
    const viewId = outcome.viewId
    if (parsed.status === 'needs-auth' || parsed.status === 'needs-verify') {
      if (useProjectView) {
        dispatchProjectBrowserEvent({ tabId: viewId, url: site.url, title: outcome.account ? `${site.name} · ${outcome.account.name}` : site.name, webChannelId: site.id, show: true })
      } else {
        await deps.agentBrowser?.show(viewId, `${site.name} · 请完成登录或验证`).catch(() => undefined)
      }
      throw validationError(parsed.message || `请在项目浏览器的 ${site.name} 标签页完成登录或验证后重试`)
    }
    if (parsed.status !== 'ok') {
      throw validationError(parsed.message || `${site.name} 生成失败`)
    }
    return parsed
  }

  const materializeAssets = async (out: RawAsyncOutput, kind: 'image' | 'video', prompt: string, signal: AbortSignal): Promise<GeneratedAsset[]> => {
    const list = out.assets ?? []
    const result: GeneratedAsset[] = []
    for (const item of list) {
      const fallbackMime = kind === 'video' ? 'video/mp4' : 'image/png'
      let decoded = item.dataUrl ? dataUrlToBytes(item.dataUrl, item.mime || fallbackMime) : null
      if (decoded && kind === 'image' && /^image\/svg/i.test(decoded.mime)) decoded = null
      if (!decoded && item.url && /^https?:\/\//i.test(item.url)) {
        decoded = await fetchRemoteMediaBytes(deps, item.url, item.mime || fallbackMime, signal)
        if (decoded && kind === 'image' && /^image\/svg/i.test(decoded.mime)) decoded = null
      }
      if (decoded) {
        const hash = await fingerprintBytes(decoded.bytes)
        if (siteId === 'flow') {
          await rememberFlowCardRef(deps.storage, hash, {
            cardUrl: item.cardUrl || item.url || '',
            ...(item.projectUrl ? { projectUrl: item.projectUrl } : {}),
            ...(item.fromEndIndex !== undefined ? { fromEndIndex: item.fromEndIndex } : {}),
            ...(prompt ? { prompt } : {}),
          }, out.flowProfile)
        }
        const dimensions = kind === 'image' && siteId === 'doubao' ? imageSizeFromHeader(decoded.bytes) : null
        result.push({
          hash,
          mime: decoded.mime,
          bytes: decoded.bytes,
          ...(dimensions ?? { width: item.width, height: item.height }),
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
      const site = await loadSite()
      const script = webChannelProbeScript(site.id)
      let raw: string
      if (deps.browserView?.extract) {
        const legacyViewId = webChannelViewId(site.id)
        const { viewId } = await resolveWebAccountTarget(deps.storage, site.id, legacyViewId).catch(() => ({ viewId: legacyViewId }))
        try {
          raw = await deps.browserView.extract(viewId, script)
        } catch {
          await deps.browserView.open(viewId, { url: site.url, bounds: { x: 0, y: 0, width: 1280, height: 800 }, visible: false, preserveIfExists: true })
          await new Promise((r) => setTimeout(r, 900))
          raw = await deps.browserView.extract(viewId, script)
        }
      } else if (deps.agentBrowser) {
        const windowId = webChannelWindowId(site.id)
        try {
          raw = await deps.agentBrowser.snapshot(windowId, script)
        } catch {
          raw = await deps.agentBrowser.load(windowId, site.url, script, { timeoutMs: 20_000, settleMs: 800, scrollSteps: 0 })
        }
      } else {
        return { ok: true, models: modelsForSite(site), note: '仅桌面版支持实时探测网页登录态' }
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
      return materializeAssets(out, 'image', request.prompt, signal)
    },
    async generateVideo(request, signal) {
      const out = await execute('video', request.model, request.prompt, request.params, request.inputs, signal)
      return materializeAssets(out, 'video', request.prompt, signal)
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
