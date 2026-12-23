import { resolveChannelAndModel, type McpParamResolveContext } from './mcpChannelSelection'
export type { McpParamResolveContext } from './mcpChannelSelection'
import type { GenerationContextAsset, GenerationData } from '../../../domain/canvas/model/node'
import { CUSTOM_SIZE_SNAP, parseCustomSize, pixelResolutionTier, ratioOfPixels } from '../../../domain/canvas/layout/customSize'
import { extraImageQualities, imageParamsFor, type ImageOutputMode } from '../../../domain/canvas/layout/imageParams'
import { videoParamsFor } from '../../../domain/canvas/layout/videoParams'
import { presetById } from '../../../domain/canvas/layout/presets'

const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

const qualityCodes: Record<string, string> = {
  自动: 'auto', 低: 'low', 中: 'medium', 标准: 'medium', 高: 'high', 超高: 'xhigh', 极致: 'max',
}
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
  if (rec?.locked) src = rec.params ?? {}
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
        if (rec?.locked || validateModelResolutionTier(modelId, norm, channelId, ctx).ok) patch.resolution = norm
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
  const customSize = str(args.customSize)
  const rawQuality = str(args.quality)
  const quality = ctx.strict && Object.hasOwn(qualityCodes, rawQuality) ? qualityCodes[rawQuality]! : rawQuality
  if (customSize) {
    const snapped = snapCustomSize(customSize)
    if (!snapped.ok) return snapped
    patch.resolution = snapped.size
    if (ctx.strict) {
      const ratio = ratioOfPixels(snapped.size)
      if (aspectRatio && aspectRatio !== ratio) return { ok: false, error: '自定义像素与比例不匹配' }
      patch.ratio = ratio
      if (quality && !TIER_RE.test(quality)) patch.quality = quality
    }
  } else {
    if (quality) {
      if (TIER_RE.test(quality)) patch.resolution = quality.toLowerCase()
      else if (quality === '原尺寸') patch.resolution = 'auto'
      else if (quality.toLowerCase() === 'auto') { if (!ctx.strict) patch.resolution = 'auto'; patch.quality = 'auto' }
      else patch.quality = quality
    }
    const resolution = str(args.resolution)
    if (resolution) patch.resolution = TIER_RE.test(resolution) ? resolution.toLowerCase() : resolution
  }
  if (typeof patch.resolution === 'string') {
    const tierCheck = validateModelResolutionTier(modelId, patch.resolution, channelId, ctx)
    if (!tierCheck.ok) return tierCheck
  }
  if (ctx.strict && modelId) {
    const ch = ctx.channels?.enabledChannels().find(c => c.id === channelId)
    const imageContext = ch ? { protocol: ch.protocol, providerId: ch.id, baseUrl: ch.baseUrl } : undefined
    const spec = imageParamsFor(modelId, imageContext)
    if (aspectRatio && !customSize && parseCustomSize(str(patch.resolution)) &&
        ratioOfPixels(patch.resolution) !== aspectRatio) {
      patch.resolution = pixelResolutionTier(patch.resolution, spec?.sizes)
    }
    const q = str(patch.quality)
    const qualities = spec?.qualities ?? extraImageQualities(modelId, imageContext)
    if (q && q !== 'auto' && qualities?.length && !qualities.some(value => value === q)) {
      return { ok: false, error: `模型「${modelId}」不支持画质：${q}` }
    }
    const ratio = str(patch.ratio)
    if (ratio && ratio !== 'auto' && !parseCustomSize(str(patch.resolution)) && spec?.ratios.length && !spec.ratios.some(value => value === ratio)) {
      return { ok: false, error: `模型「${modelId}」不支持比例：${ratio}` }
    }
  }
  const background = str(args.background)
  if (background) patch.background = background
  if (args.outputMode !== undefined || (ctx.strict && patch.outputMode)) {
    const rawMode = str(args.outputMode ?? patch.outputMode).toLowerCase()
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
