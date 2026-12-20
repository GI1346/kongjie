import type { CanvasStore } from '../../../state/workbenches/canvas/store'
import type { Channel } from '../../../domain/project/channel'
import type { GenerationContextAsset, GenerationData, NodeType } from '../../../domain/canvas/model/node'
import { CUSTOM_SIZE_SNAP, parseCustomSize } from '../../../domain/canvas/layout/customSize'
import { imageParamsFor, type ImageOutputMode } from '../../../domain/canvas/layout/imageParams'
import { videoParamsFor } from '../../../domain/canvas/layout/videoParams'
import { presetById } from '../../../domain/canvas/layout/presets'

export interface McpParamResolveContext {
  store: CanvasStore
  channels?: { enabledChannels: () => readonly Channel[] }
  recipeDefaults?: Partial<
    Record<'image' | 'video' | 'chat', { channelId: string; model: string; params?: Record<string, unknown>; substituted?: boolean } | null>
  >
  preferredChannelId?: string
}

const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

const TIER_RE = /^(512|1k|1\.5k|2k|3k|4k|8k)$/i
const INHERIT_IMAGE_KEYS = [
  'ratio', 'resolution', 'quality', 'background', 'outputMode', 'mjStylize', 'mjWeird', 'mjChaos', 'mjPersonalize',
] as const
const INHERIT_VIDEO_KEYS = ['ratio', 'size', 'resolution', 'durationSec', 'refMode', 'videoMode', 'generateAudio'] as const

export function validateModelResolutionTier(
  modelId: string,
  resolution: string,
  channelId: string,
  ctx: Pick<McpParamResolveContext, 'channels'>,
): { ok: true } | { ok: false; error: string } {
  const res = resolution.trim()
  if (!modelId || !res || res === 'auto' || !TIER_RE.test(res)) return { ok: true }
  const ch = ctx.channels?.enabledChannels().find((c) => c.id === channelId)
  const spec = imageParamsFor(modelId, ch ? { protocol: ch.protocol, providerId: ch.id, baseUrl: ch.baseUrl } : undefined)
  if (!spec || spec.sizes.length === 0 || spec.sizes.some((s) => s.toLowerCase() === res.toLowerCase())) return { ok: true }
  return { ok: false, error: `模型「${modelId}」不支持清晰度档位：${res}（仅支持 ${spec.sizes.join(' / ')}）` }
}

export function snapCustomSize(raw: string): { ok: true; size: string } | { ok: false; error: string } {
  const parsed = parseCustomSize(raw)
  if (!parsed) return { ok: false, error: `无效的 customSize 格式：${raw}（应为 宽x高，如 1024x1536）` }
  const w = Math.max(CUSTOM_SIZE_SNAP, Math.round(parsed.w / CUSTOM_SIZE_SNAP) * CUSTOM_SIZE_SNAP)
  const h = Math.max(CUSTOM_SIZE_SNAP, Math.round(parsed.h / CUSTOM_SIZE_SNAP) * CUSTOM_SIZE_SNAP)
  return { ok: true, size: `${w}x${h}` }
}

const normChannelKey = (v: string): string => v.toLowerCase().replace(/[\s·\-_]+/g, '')

function matchEnabledChannel(
  enabled: readonly Channel[],
  reqChannelId: string,
  reqChannelName: string,
  reqChannelAlias: string,
): { ok: true; channel: Channel } | { ok: false; error: string; available: unknown } {
  const available = enabled.map((c) => ({ channelId: c.id, channelName: c.name }))
  const names = enabled.map((c) => c.name).join(' / ') || '无'
  if (reqChannelId) {
    const hit = enabled.find((c) => c.id === reqChannelId)
    return hit ? { ok: true, channel: hit } : { ok: false, error: `未找到已启用渠道：${reqChannelId}（当前已启用渠道：${names}）`, available }
  }
  const raw = reqChannelName || reqChannelAlias
  if (reqChannelAlias && !reqChannelName) {
    const aliasId = enabled.find((c) => c.id === raw)
    if (aliasId) return { ok: true, channel: aliasId }
  }
  const lower = raw.toLowerCase(), key = normChannelKey(raw)
  const tiers = [
    enabled.filter((c) => c.name.toLowerCase() === lower),
    key ? enabled.filter((c) => normChannelKey(c.name) === key) : [],
    key ? enabled.filter((c) => normChannelKey(c.name).includes(key)) : [],
  ]
  for (const hits of tiers) {
    if (hits.length === 1) return { ok: true, channel: hits[0]! }
    if (hits.length > 1) return { ok: false, error: `渠道名「${raw}」存在歧义，命中多个已启用渠道（${hits.map((c) => c.name).join(' / ')}），请指定完整名称或 channelId`, available }
  }
  return { ok: false, error: `未找到已启用渠道：${raw}（当前已启用渠道：${names}）`, available }
}

export function resolveChannelAndModel(
  args: Record<string, unknown>,
  nodeType: NodeType,
  mode: 'image' | 'video',
  ctx: McpParamResolveContext,
): { ok: true; channelId: string; model: string } | { ok: false; error: string; available?: unknown } {
  const enabled = ctx.channels?.enabledChannels() ?? []
  const [reqChannelId, reqChannelName, reqChannelAlias, reqModel] = [
    str(args.channelId), str(args.channelName), str(args.channel), str(args.model),
  ]
  const wantedCategory: 'image' | 'video' | 'chat' = nodeType === 'prompt' ? 'chat' : mode
  const hasExplicitChannel = Boolean(reqChannelId || reqChannelName || reqChannelAlias)

  if (hasExplicitChannel || reqModel) {
    let channel: Channel | undefined
    if (hasExplicitChannel) {
      const matched = matchEnabledChannel(enabled, reqChannelId, reqChannelName, reqChannelAlias)
      if (!matched.ok) return matched
      channel = matched.channel
    }
    if (reqModel) {
      if (channel) {
        const hit = channel.models.find((m) => m.id === reqModel)
        if (!hit) return { ok: false, error: `渠道「${channel.name}」未启用模型：${reqModel}`, available: channel.models.map((m) => m.id) }
        return { ok: true, channelId: channel.id, model: hit.id }
      }
      const owners = enabled.filter((c) => c.models.some((m) => m.id === reqModel))
      if (owners.length === 0) {
        return { ok: false, error: `没有已启用渠道提供模型：${reqModel}`, available: enabled.flatMap((c) => c.models.map((m) => ({ channelName: c.name, model: m.id }))) }
      }
      const rec = ctx.recipeDefaults?.[wantedCategory]
      const recChId = rec && !rec.substituted ? rec.channelId : undefined
      const owner = (recChId ? owners.find((c) => c.id === recChId) : undefined)
        ?? (ctx.preferredChannelId ? owners.find((c) => c.id === ctx.preferredChannelId) : undefined)
        ?? owners[0]!
      return { ok: true, channelId: owner.id, model: reqModel }
    }
    if (channel) {
      const rec = ctx.recipeDefaults?.[wantedCategory]
      const recHit = rec && !rec.substituted && rec.channelId === channel.id ? channel.models.find((m) => m.id === rec.model && m.category === wantedCategory) : undefined
      const firstModel = recHit ?? channel.models.find((m) => m.category === wantedCategory) ?? channel.models[0]
      if (!firstModel) return { ok: false, error: `渠道「${channel.name}」下暂无已启用模型` }
      return { ok: true, channelId: channel.id, model: firstModel.id }
    }
  }

  // 缺省回退链：1. recipeCache 最近有效精确记忆 → 2. 当前画布最近有效同类节点 → 3. 全局已启用渠道默认模型
  const rem = ctx.recipeDefaults?.[wantedCategory]
  if (rem && !rem.substituted && rem.channelId && rem.model && enabled.some((c) => c.id === rem.channelId && c.models.some((m) => m.id === rem.model && m.category === wantedCategory))) {
    return { ok: true, channelId: rem.channelId, model: rem.model }
  }
  const nodes = ctx.store.getSnapshot().nodes
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const n = nodes[i]!
    if (n.type !== nodeType || (nodeType === 'generation' && (n.data as Partial<GenerationData>).mode !== mode)) continue
    const d = n.data as { channelId?: string; model?: string }
    if (d.channelId?.trim() && d.model?.trim()) return { ok: true, channelId: d.channelId.trim(), model: d.model.trim() }
  }
  for (const ch of enabled) {
    const m = ch.models.find((item) => item.category === wantedCategory)
    if (m) return { ok: true, channelId: ch.id, model: m.id }
  }
  return { ok: true, channelId: '', model: '' }
}

function applyInheritedGenerationParams(
  patch: Record<string, unknown>,
  mode: 'image' | 'video',
  channelId: string,
  modelId: string,
  ctx: McpParamResolveContext,
): void {
  if (!channelId || !modelId) return
  const rec = ctx.recipeDefaults?.[mode]
  let src: Record<string, unknown> | null =
    rec && !rec.substituted && rec.channelId === channelId && rec.model === modelId && rec.params && Object.keys(rec.params).length > 0 ? rec.params : null
  if (!src) {
    const nodes = ctx.store.getSnapshot().nodes
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const n = nodes[i]!, d = n.data as Record<string, unknown>
      if (n.type === 'generation' && d.mode === mode && d.channelId === channelId && d.model === modelId) { src = d; break }
    }
  }
  if (!src) return
  for (const k of mode === 'video' ? INHERIT_VIDEO_KEYS : INHERIT_IMAGE_KEYS) {
    const v = src[k]
    if (v === undefined || v === null) continue
    if (typeof v === 'string') {
      const t = v.trim()
      if (!t) continue
      if (mode === 'image' && k === 'resolution') {
        const norm = TIER_RE.test(t) ? t.toLowerCase() : t
        if (validateModelResolutionTier(modelId, norm, channelId, ctx).ok) patch.resolution = norm
      } else patch[k] = t
    } else if (typeof v === 'number' ? Number.isFinite(v) : typeof v === 'boolean') patch[k] = v
  }
}

export function buildGenerationPatch(
  args: Record<string, unknown>,
  ctx: McpParamResolveContext,
  isCreate: boolean,
  existing?: Partial<GenerationData>,
): { ok: true; patch: Record<string, unknown> } | { ok: false; error: string; available?: unknown } {
  const mode: 'image' | 'video' =
    str(args.mode) === 'video' ? 'video' : !isCreate && args.mode === undefined && existing?.mode === 'video' ? 'video' : 'image'
  const patch: Record<string, unknown> = {}
  if (isCreate || args.mode !== undefined) patch.mode = mode
  if (typeof args.prompt === 'string') patch.prompt = args.prompt

  if (isCreate || args.channelId !== undefined || args.channelName !== undefined || args.channel !== undefined || args.model !== undefined) {
    const resolved = resolveChannelAndModel(args, 'generation', mode, ctx)
    if (!resolved.ok) return resolved
    if (resolved.channelId) patch.channelId = resolved.channelId
    if (resolved.model) patch.model = resolved.model
  }

  const modelId = (typeof patch.model === 'string' ? patch.model : existing?.model) ?? ''
  const channelId = (typeof patch.channelId === 'string' ? patch.channelId : existing?.channelId) ?? ''
  if (isCreate) applyInheritedGenerationParams(patch, mode, channelId, modelId, ctx)

  if (mode === 'video') {
    const vSpec = modelId ? videoParamsFor(modelId) : undefined
    const rawRatio = str(args.aspectRatio ?? args.ratio)
    if (rawRatio) {
      if (vSpec && vSpec.ratios.length > 0 && !vSpec.ratios.includes(rawRatio)) return { ok: false, error: `视频模型「${modelId}」不支持比例：${rawRatio}（仅支持 ${vSpec.ratios.join(' / ')}）` }
      patch.ratio = rawRatio
    }
    const rawSize = str(args.size) || str(args.resolution) || str(args.quality)
    if (rawSize) {
      const matched = vSpec?.sizes.find((s) => s.toLowerCase() === rawSize.toLowerCase())
      if (vSpec && vSpec.sizes.length > 0 && !matched) return { ok: false, error: `视频模型「${modelId}」不支持分辨率：${rawSize}（仅支持 ${vSpec.sizes.join(' / ')}）` }
      patch.size = patch.resolution = matched ?? rawSize
    } else if (isCreate && vSpec?.sizes.length === 1) patch.size = patch.resolution = vSpec.sizes[0]
    const rawSec = num(args.durationSec) ?? num(args.seconds) ?? (typeof args.seconds === 'string' && Number.isFinite(Number(args.seconds)) ? Number(args.seconds) : undefined)
    if (rawSec !== undefined) {
      if (vSpec?.seconds && (rawSec < vSpec.seconds.min || rawSec > vSpec.seconds.max)) return { ok: false, error: `视频模型「${modelId}」时长需在 ${vSpec.seconds.min}–${vSpec.seconds.max} 秒之间` }
      patch.durationSec = Math.round(rawSec)
    }
    const rawVideoMode = str(args.videoMode) || str(args.refMode)
    if (rawVideoMode) {
      const norm = rawVideoMode === 'keyframe' ? 'first-last-frame' : rawVideoMode === 'reference' ? 'all-purpose' : rawVideoMode
      if (vSpec && vSpec.modes.length > 0 && !vSpec.modes.includes(norm as never)) return { ok: false, error: `视频模型「${modelId}」不支持模式：${rawVideoMode}（仅支持 ${vSpec.modes.join(' / ')}）` }
      patch.videoMode = norm
    }
    if (typeof args.generateAudio === 'boolean') patch.generateAudio = args.generateAudio
    const count = num(args.count)
    if (count !== undefined) patch.count = Math.max(1, Math.min(20, Math.round(count)))
    else if (isCreate) patch.count = 1
    return { ok: true, patch }
  }

  const aspectRatio = str(args.aspectRatio ?? args.ratio)
  if (aspectRatio) patch.ratio = aspectRatio
  const customSize = str(args.customSize), quality = str(args.quality)
  if (customSize) {
    const snapped = snapCustomSize(customSize)
    if (!snapped.ok) return snapped
    patch.resolution = snapped.size
  } else {
    if (quality) {
      if (TIER_RE.test(quality)) patch.resolution = quality.toLowerCase()
      else if (quality === '原尺寸') patch.resolution = 'auto'
      else if (quality.toLowerCase() === 'auto') { patch.resolution = 'auto'; patch.quality = 'auto' }
      else patch.quality = quality
    }
    const resolution = str(args.resolution)
    if (resolution) patch.resolution = TIER_RE.test(resolution) ? resolution.toLowerCase() : resolution
  }
  if (typeof patch.resolution === 'string') {
    const tierCheck = validateModelResolutionTier(modelId, patch.resolution, channelId, ctx)
    if (!tierCheck.ok) return tierCheck
  }
  const background = str(args.background)
  if (background) patch.background = background
  if (args.outputMode !== undefined) {
    const rawMode = str(args.outputMode).toLowerCase()
    if (!['standard', 'raster_layer', 'svg_layer'].includes(rawMode)) return { ok: false, error: `无效的 outputMode：${rawMode}（仅支持 standard / raster_layer / svg_layer）` }
    const nextMode = rawMode as ImageOutputMode
    if (modelId && nextMode !== 'standard') {
      const ch = ctx.channels?.enabledChannels().find((c) => c.id === channelId)
      const spec = imageParamsFor(modelId, ch ? { protocol: ch.protocol, providerId: ch.id, baseUrl: ch.baseUrl } : undefined)
      if (spec && (spec.supportsLayering === false || (nextMode === 'raster_layer' && !spec.supportsRasterLayer) || (nextMode === 'svg_layer' && !spec.supportsSvgLayer))) return { ok: false, error: `模型「${modelId}」不支持输出模式：${nextMode}` }
    }
    patch.outputMode = nextMode
  }
  const count = num(args.count)
  if (count !== undefined) patch.count = Math.max(1, Math.min(20, Math.round(count)))
  else if (isCreate) patch.count = 1
  const rawPreset = args.presetId !== undefined ? args.presetId : args.preset
  if (rawPreset !== undefined) {
    const pid = str(rawPreset)
    if (!pid) patch.preset = undefined
    else {
      if (!presetById(pid)) return { ok: false, error: `未知画布预设：${pid}` }
      patch.preset = pid
    }
  }

  if (Array.isArray(args.contextAssets)) {
    const assets: GenerationContextAsset[] = []
    for (const item of args.contextAssets) {
      const o = asObj(item), hash = str(o.hash)
      if (!hash) continue
      assets.push({
        hash, mime: str(o.mime) || 'image/png', role: o.role === 'logo' ? 'logo' : 'reference',
        name: str(o.name) || '参考素材', ...(str(o.howToUse) ? { howToUse: str(o.howToUse) } : {}),
      })
    }
    patch.contextAssets = assets
    patch.contextAssetScope = 'node'
  }
  return { ok: true, patch }
}

export function buildPromptPatch(
  args: Record<string, unknown>,
  ctx: McpParamResolveContext,
  isCreate: boolean,
): { ok: true; patch: Record<string, unknown> } | { ok: false; error: string; available?: unknown } {
  const patch: Record<string, unknown> = {}
  if (typeof args.text === 'string') patch.text = args.text
  if (typeof args.draft === 'string') patch.draft = args.draft
  if (args.skillId !== undefined) patch.skillId = str(args.skillId) || undefined
  if (args.llmOutputMode === 'list' || args.llmOutputMode === 'text') patch.llmOutputMode = args.llmOutputMode
  const hasExplicit = args.channelId !== undefined || args.channelName !== undefined || args.channel !== undefined || args.model !== undefined
  if ((isCreate || hasExplicit) && (hasExplicit || args.skillId || args.draft || args.llmOutputMode === 'list')) {
    const resolved = resolveChannelAndModel(args, 'prompt', 'image', ctx)
    if (!resolved.ok) return resolved
    if (resolved.channelId) patch.channelId = resolved.channelId
    if (resolved.model) patch.model = resolved.model
  }
  return { ok: true, patch }
}
