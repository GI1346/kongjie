import type { AgentPlan } from '../../../domain/agent/plan'
import type { GenerationData, NodeSnapshot } from '../../../domain/canvas/model/node'
import type { Channel } from '../../../domain/project/channel'
import { imageParamsFor } from '../../../domain/canvas/layout/imageParams'
import { videoParamsFor } from '../../../domain/canvas/layout/videoParams'
import type { CanvasStore } from '../../../state/workbenches/canvas/store'
import {
  buildGenerationPatch,
  buildPromptPatch,
  type McpParamResolveContext,
} from './mcpParamResolver'

export interface AgentParamContractContext {
  store: CanvasStore
  enabledChannels?: () => readonly Channel[]
  channelIdForModel?: (model: string) => string | undefined
}

const GENERATION_CONTRACT_KEYS = new Set([
  'mode', 'prompt', 'channelId', 'channelName', 'channel', 'model', 'aspectRatio', 'ratio',
  'customSize', 'quality', 'resolution', 'size', 'seconds', 'durationSec',
  'videoMode', 'refMode', 'generateAudio', 'background', 'outputMode', 'count',
  'presetId', 'preset', 'contextAssets',
])

const PROMPT_CONTRACT_KEYS = new Set([
  'text', 'draft', 'skillId', 'llmOutputMode', 'channelId', 'channelName', 'channel', 'model',
])

function resolveCtxOf(ctx: AgentParamContractContext): McpParamResolveContext {
  const channels = ctx.enabledChannels?.()
  return {
    store: ctx.store,
    ...(channels ? { channels: { enabledChannels: () => channels } } : {}),
  }
}

function normalizeGenerationData(
  rawData: Record<string, unknown>,
  ctx: AgentParamContractContext,
  opts: { isCreate: boolean; hasAttachedRecipe: boolean; existing?: Partial<GenerationData> },
): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
  const hasEnabledChannels = Boolean(ctx.enabledChannels && ctx.enabledChannels().length > 0)
  const resolverInput: Record<string, unknown> = { ...rawData }
  const explicitModel = typeof rawData.model === 'string' ? rawData.model.trim() : ''
  const explicitChannel =
    (typeof rawData.channelId === 'string' && rawData.channelId.trim()) ||
    (typeof rawData.channelName === 'string' && rawData.channelName.trim()) ||
    (typeof rawData.channel === 'string' && rawData.channel.trim())

  // 无 enabledChannels 注入时（例如精简单测），保留原样 model/channelId 并仍走参数校验
  if (!hasEnabledChannels && !explicitChannel) {
    delete resolverInput.channelId
    delete resolverInput.channelName
    delete resolverInput.channel
    delete resolverInput.model
  }
  const existingForCheck: Partial<GenerationData> = {
    ...opts.existing,
    ...(explicitModel ? { model: explicitModel } : {}),
  }

  const built = buildGenerationPatch(
    resolverInput,
    resolveCtxOf(ctx),
    opts.isCreate && hasEnabledChannels && Boolean(explicitChannel || explicitModel),
    existingForCheck,
  )
  if (!built.ok) return { ok: false, error: built.error }

  const merged: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(rawData)) {
    if (!GENERATION_CONTRACT_KEYS.has(k)) merged[k] = v
  }
  Object.assign(merged, built.patch)

  if (!hasEnabledChannels && explicitModel) {
    merged.model = explicitModel
    const routed = ctx.channelIdForModel?.(explicitModel)
    if (routed) merged.channelId = routed
  }
  if (opts.isCreate && rawData.count === undefined && !opts.hasAttachedRecipe && merged.count === undefined) {
    merged.count = 1
  }
  return { ok: true, data: merged }
}

/**
 * 复用 mcpParamResolver 校验并归一化自带 Agent applyPlan 中各节点的参数契约：
 * 8K / outputMode(光栅分层 & SVG_LAYERING) / seedream-5-5(1.5K|2K|3K & 禁分层) /
 * customSize(16倍数) / background / count(1-20, 缺省1) / presetId / skillId / 渠道与模型。
 */
export function normalizeAgentPlanParams(
  plan: AgentPlan,
  ctx: AgentParamContractContext,
): { ok: true; plan: AgentPlan } | { ok: false; problems: string[] } {
  const attached = new Set((plan.attach ?? []).map((item) => item.localId))
  const hasAttach = attached.size > 0
  const problems: string[] = []
  const nextNodes = plan.nodes.map((node) => {
    if (attached.has(node.localId)) return node
    if (node.type === 'generation') {
      const normalized = normalizeGenerationData(node.data, ctx, {
        isCreate: true,
        hasAttachedRecipe: hasAttach,
      })
      if (!normalized.ok) {
        problems.push(`节点「${node.title || node.localId}」参数无效：${normalized.error}`)
        return node
      }
      return { ...node, data: normalized.data }
    }
    if (node.type === 'prompt') {
      const hasEnabledChannels = Boolean(ctx.enabledChannels && ctx.enabledChannels().length > 0)
      const resolverInput: Record<string, unknown> = { ...node.data }
      if (!hasEnabledChannels) {
        delete resolverInput.channelId
        delete resolverInput.channelName
        delete resolverInput.channel
        delete resolverInput.model
      }
      const built = buildPromptPatch(resolverInput, resolveCtxOf(ctx), false)
      if (!built.ok) {
        problems.push(`节点「${node.title || node.localId}」参数无效：${built.error}`)
        return node
      }
      const merged: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(node.data)) {
        if (!PROMPT_CONTRACT_KEYS.has(k)) merged[k] = v
      }
      Object.assign(merged, built.patch)
      if (!hasEnabledChannels && typeof node.data.model === 'string' && node.data.model.trim()) {
        merged.model = node.data.model.trim()
      }
      return { ...node, data: merged }
    }
    return node
  })

  if (problems.length > 0) return { ok: false, problems }
  return { ok: true, plan: { ...plan, nodes: nextNodes } }
}

/** 复用 mcpParamResolver 校验并归一化自带 Agent updateNode 参数补丁。 */
export function normalizeAgentUpdatePatch(
  targets: readonly NodeSnapshot[],
  rawData: Record<string, unknown>,
  ctx: AgentParamContractContext,
): { ok: true; patch: Record<string, unknown> } | { ok: false; problems: string[] } {
  const hasPromptTarget = targets.some((n) => n.type === 'prompt')
  const hasGenTarget = targets.some((n) => n.type === 'generation')
  if (!hasGenTarget && !hasPromptTarget) return { ok: true, patch: rawData }

  const problems: string[] = []
  let finalPatch: Record<string, unknown> = { ...rawData }

  if (hasGenTarget) {
    for (const node of targets) {
      if (node.type !== 'generation') continue
      const normalized = normalizeGenerationData(rawData, ctx, {
        isCreate: false,
        hasAttachedRecipe: false,
        existing: node.data as Partial<GenerationData>,
      })
      if (!normalized.ok) {
        problems.push(`节点「${node.title || node.id}」参数无效：${normalized.error}`)
      } else {
        finalPatch = normalized.data
      }
    }
  } else if (hasPromptTarget) {
    const hasEnabledChannels = Boolean(ctx.enabledChannels && ctx.enabledChannels().length > 0)
    const resolverInput: Record<string, unknown> = { ...rawData }
    if (!hasEnabledChannels) {
      delete resolverInput.channelId
      delete resolverInput.channelName
      delete resolverInput.model
    }
    const built = buildPromptPatch(resolverInput, resolveCtxOf(ctx), false)
    if (!built.ok) {
      problems.push(built.error)
    } else {
      const merged: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(rawData)) {
        if (!PROMPT_CONTRACT_KEYS.has(k)) merged[k] = v
      }
      Object.assign(merged, built.patch)
      if (!hasEnabledChannels && typeof rawData.model === 'string') {
        merged.model = rawData.model.trim()
      }
      finalPatch = merged
    }
  }

  if (problems.length > 0) return { ok: false, problems }
  return { ok: true, patch: finalPatch }
}

/** 为自带 Agent 上下文生成当前已启用中转站的精简模型能力摘要（严格脱敏，不含 Key）。 */
export function formatEnabledModelCapabilitiesSummary(
  channels: readonly Channel[],
  maxModels = 24,
): string {
  const enabled = channels.filter((ch) => ch.enabled && (ch.models?.length ?? 0) > 0)
  if (enabled.length === 0) return ''
  const lines: string[] = []
  let total = 0
  for (const ch of enabled) {
    const chCtx = { protocol: ch.protocol, providerId: ch.id, baseUrl: ch.baseUrl }
    for (const m of ch.models) {
      total += 1
      if (lines.length >= maxModels) continue
      if (m.category === 'image') {
        const spec = imageParamsFor(m.id, chCtx)
        const tags: string[] = []
        if (spec?.sizes.length) tags.push(`清晰度:${spec.sizes.join('/')}`)
        if (spec?.supportsLayering === false) {
          tags.push('禁分层')
        } else if (spec?.supportsRasterLayer || spec?.supportsSvgLayer) {
          const modes = [
            spec.supportsRasterLayer ? 'raster_layer' : '',
            spec.supportsSvgLayer ? 'svg_layer' : '',
          ].filter(Boolean)
          tags.push(`分层:${modes.join('/')}`)
        }
        if (spec?.backgrounds?.includes('transparent')) tags.push('透明底')
        tags.push('customSize(16倍数)', 'count:1-20')
        lines.push(`- [图片] ${m.id}（渠道：${ch.name}）｜${tags.join(' · ')}`)
      } else if (m.category === 'video') {
        const vSpec = videoParamsFor(m.id)
        const tags = [
          vSpec?.sizes?.length ? `清晰度:${vSpec.sizes.join('/')}` : '',
          vSpec?.seconds ? `时长:${vSpec.seconds.min}-${vSpec.seconds.max}s` : '',
          vSpec?.ratios?.length ? `比例:${vSpec.ratios.slice(0, 6).join('/')}` : '',
          vSpec?.modes?.length ? `模式:${vSpec.modes.join('/')}` : '',
        ].filter(Boolean)
        lines.push(`- [视频] ${m.id}（渠道：${ch.name}）${tags.length ? `｜${tags.join(' · ')}` : ''}`)
      } else {
        lines.push(`- [文本] ${m.id}（渠道：${ch.name}）`)
      }
    }
  }
  if (total > maxModels) {
    lines.push(`（其余 ${total - maxModels} 个已启用模型已省略）`)
  }
  return lines.join('\n')
}
