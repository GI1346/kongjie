import type { CanvasStore } from '../../../state/workbenches/canvas/store'
import type { ChannelStore } from '../../../state/channel/channelStore'
import type { Channel } from '../../../domain/project/channel'
import type { GenerationData, NodeType } from '../../../domain/canvas/model/node'

export interface McpParamResolveContext {
  store: CanvasStore
  channels?: { enabledChannels: () => readonly Channel[] }
  recipeDefaults?: Partial<
    Record<'image' | 'video' | 'chat', { channelId: string; model: string; params?: Record<string, unknown>; locked?: boolean; substituted?: boolean } | null>
  >
  strict?: boolean
  preferredChannelId?: string
}

/** 展示默认值与创建节点使用相同的优先级。锁定失效也不能静默改用别站。 */
export async function loadRecipeDefaults(channels: ChannelStore) {
  const saved = await channels.manualRecipes?.read()
  const defaults: NonNullable<McpParamResolveContext['recipeDefaults']> = {}
  await Promise.all((['image', 'video', 'chat'] as const).map(async mode => {
    const lock = saved?.[mode]
    if (lock) defaults[mode] = { ...lock, locked: true }
    else if (channels.defaultForNewNode) {
      defaults[mode] = await channels.defaultForNewNode({}, mode).catch(() => null)
    }
  }))
  return defaults
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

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

  const lock = ctx.recipeDefaults?.[wantedCategory]
  if (ctx.strict && lock?.locked) {
    const matched = hasExplicitChannel
      ? matchEnabledChannel(enabled, reqChannelId, reqChannelName, reqChannelAlias)
      : matchEnabledChannel(enabled, lock.channelId, '', '')
    if (!matched.ok) return matched
    const model = reqModel || lock.model
    const channel = matched.channel
    if (!channel.models.some(m => m.id === model && m.category === wantedCategory)) {
      return { ok: false, error: `渠道「${channel.name}」未启用 ${wantedCategory} 模型 ${model}，请明确指定渠道和模型` }
    }
    return { ok: true, channelId: channel.id, model }
  }
  if (hasExplicitChannel || reqModel) {
    let channel: Channel | undefined
    if (hasExplicitChannel) {
      const matched = matchEnabledChannel(enabled, reqChannelId, reqChannelName, reqChannelAlias)
      if (!matched.ok) return matched
      channel = matched.channel
    }
    if (reqModel) {
      if (channel) {
        const hit = channel.models.find((m) => m.id === reqModel && (!ctx.strict || m.category === wantedCategory))
        if (!hit) return { ok: false, error: `渠道「${channel.name}」未启用模型：${reqModel}`, available: channel.models.map((m) => m.id) }
        return { ok: true, channelId: channel.id, model: hit.id }
      }
      const owners = enabled.filter((c) => c.models.some((m) => m.id === reqModel && (!ctx.strict || m.category === wantedCategory)))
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
      const firstModel = recHit ?? channel.models.find((m) => m.category === wantedCategory) ?? (ctx.strict ? undefined : channel.models[0])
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
