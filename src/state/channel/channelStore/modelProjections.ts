import type { Channel, ChannelCredentialGroup } from '../../../domain/project/channel'
import type { ModelCapability } from '../../../domain/shared/capability'
import type { RouteStrategy } from '../../../domain/project/modelRouting'
import type { ProtocolCatalog, ProtocolDefinition } from '../../../domain/project/protocol'
import type { RoutePlanResult, RoutePolicy } from '../../../domain/project/routePlan'
import { buildGenerationRoutePlan } from '../../../domain/project/generationRouting'
import { normalizeRoutePolicy } from '../../../domain/project/routePlan'

type CustomProtocolRow = Record<string, unknown> | null | undefined

export function toCustomProtocolDefinition(
  row: CustomProtocolRow,
): ProtocolDefinition | null {
  if (!row || typeof row !== 'object' || typeof row.id !== 'string') return null
  const capabilities = Array.isArray(row.capabilities)
    ? (row.capabilities.filter((c) => c === 'chat' || c === 'image' || c === 'video') as ProtocolDefinition['capabilities'])
    : []
  const recipe =
    row.recipe && typeof row.recipe === 'object'
      ? (row.recipe as ProtocolDefinition['recipe'])
      : undefined
  return {
    id: row.id,
    name: typeof row.name === 'string' ? row.name : row.id,
    short: typeof row.short === 'string' ? row.short : row.id,
    family: recipe ? 'declarative-http' : 'openai-compatible',
    kind: 'custom',
    status: 'ready',
    capabilities,
    ...(typeof row.defaultBaseUrl === 'string' ? { defaultBaseUrl: row.defaultBaseUrl } : {}),
    ...(typeof row.versionPath === 'string' ? { versionPath: row.versionPath } : {}),
    ...(typeof row.docUrl === 'string' ? { docUrl: row.docUrl } : {}),
    ...(recipe ? { recipe } : {}),
  }
}

export function withManualCategory(
  model: ModelCapability,
  modelId: string,
  category: ModelCapability['category'],
): ModelCapability {
  return model.id === modelId
    ? {
        ...model,
        category,
        upstreamCategory:
          model.upstreamCategory ??
          (model.category === 'unknown' ? undefined : model.category),
        categoryManual: true,
      }
    : model
}

export function routeTuningPatch(
  patch: { priority?: number; weight?: number },
): { priority?: number; weight?: number } {
  const next: { priority?: number; weight?: number } = {}
  if (typeof patch.priority === 'number') {
    next.priority = Number.isFinite(patch.priority) ? Math.trunc(patch.priority) : 0
  }
  if (typeof patch.weight === 'number') {
    const w = Number.isFinite(patch.weight) ? Math.trunc(patch.weight) : 0
    next.weight = Math.max(0, w)
  }
  return next
}

export function loadedRoutingPolicy(
  storedRoutingPolicy: RoutePolicy,
  routeStrategy: RouteStrategy,
): RoutePolicy {
  return storedRoutingPolicy.strategy === 'priority' && routeStrategy !== 'priority'
    ? { ...storedRoutingPolicy, strategy: routeStrategy }
    : storedRoutingPolicy
}

export function legacyRouteStrategyFor(
  routingPolicy: RoutePolicy,
  currentStrategy: RouteStrategy,
): RouteStrategy {
  return routingPolicy.strategy === 'round_robin'
    ? currentStrategy
    : (routingPolicy.strategy as RouteStrategy)
}

export function normalizedRoutingPolicy(
  current: RoutePolicy,
  patch: Partial<RoutePolicy>,
): RoutePolicy {
  return normalizeRoutePolicy({ ...current, ...patch })
}

export interface RefreshModelsProjection {
  models: ModelCapability[]
  refreshedSelection: ModelCapability[]
  nextGroups: ChannelCredentialGroup[]
  update: Partial<Channel>
  statusModelCount: number
}

export function projectRefreshModels(args: {
  channel: Channel
  group: ChannelCredentialGroup | undefined
  pulled: readonly ModelCapability[]
}): RefreshModelsProjection {
  const { channel, group, pulled } = args
  const manualById = new Map(
    [...(group?.modelCache ?? channel.modelCache), ...(group?.models ?? channel.models)]
      .filter((model) => model.categoryManual)
      .map((model) => [model.id, model]),
  )
  const models = pulled.map((model) => {
    const manual = manualById.get(model.id)
    return manual
      ? {
          ...model,
          category: manual.category,
          upstreamCategory: model.category === 'unknown' ? undefined : model.category,
          categoryManual: true,
        }
      : model
  })
  const refreshedSelection = (group?.models ?? channel.models).map(
    (selected) => models.find((model) => model.id === selected.id) ?? selected,
  )
  const nextGroups = group
    ? channel.credentialGroups.map((item) =>
        item.id === group.id
          ? {
              ...item,
              modelCache: models,
              models: refreshedSelection,
            }
          : item,
      )
    : channel.credentialGroups
  return {
    models,
    refreshedSelection,
    nextGroups,
    update: {
      ...(group
        ? { credentialGroups: nextGroups }
        : { modelCache: models, models: refreshedSelection }),
    },
    statusModelCount: models.length,
  }
}

export function clearStaleModelCaches(channels: readonly Channel[]): Channel[] {
  const stale = channels.filter(
    (channel) =>
      channel.protocol === 'runninghub-api' &&
      !channel.hasToken &&
      (channel.modelCache.length > 0 || channel.models.length > 0),
  )
  if (stale.length === 0) return [...channels]
  const clearedById = new Map(
    stale.map((channel) => [
      channel.id,
      {
        ...channel,
        modelCache: [],
        models: [],
        credentialGroups: channel.credentialGroups.map((group) => ({
          ...group,
          modelCache: [],
          models: [],
        })),
      },
    ]),
  )
  return channels.map((channel) => clearedById.get(channel.id) ?? channel)
}

export function staleModelCachePatches(
  channels: readonly Channel[],
): { id: string; patch: Partial<Channel> }[] {
  return channels
    .filter(
      (channel) =>
        channel.protocol === 'runninghub-api' &&
        !channel.hasToken &&
        (channel.modelCache.length > 0 || channel.models.length > 0),
    )
    .map((channel) => ({
      id: channel.id,
      patch: {
        modelCache: [],
        models: [],
        credentialGroups: channel.credentialGroups.map((group) => ({
          ...group,
          modelCache: [],
          models: [],
        })),
      },
    }))
}

export function tokenlessRoutableChannels(
  channels: readonly Channel[],
  hasLocalCli: boolean,
  tokenless: (protocol: string, hasLocalCli: boolean) => boolean,
): Channel[] {
  return channels.map((channel) => {
    const allowed = tokenless(channel.protocol, hasLocalCli)
    return {
      ...channel,
      hasToken: allowed || channel.hasToken,
      credentialGroups: channel.credentialGroups.map((group) => ({
        ...group,
        hasToken: allowed || group.hasToken,
      })),
    }
  })
}

export function buildRoutePlan(
  channels: readonly Channel[],
  opts: {
    category: 'image' | 'video' | 'chat'
    logicalModel: string
    explicitChannelId?: string
  },
  policy: RoutePolicy,
  cursor?: number,
): RoutePlanResult {
  const explicit = opts.explicitChannelId?.trim()
  const scopedChannels = explicit
    ? channels.filter((channel) => channel.id === explicit)
    : channels
  return buildGenerationRoutePlan({
    channels: scopedChannels,
    category: opts.category,
    logicalModel: opts.logicalModel,
    policy,
    ...(policy.strategy === 'balanced' ? { random: Math.random() } : {}),
    ...(cursor !== undefined ? { cursor } : {}),
  })
}

export function scopedModelDisplayNameKey(channelId: string, modelId: string): string {
  return `${channelId.trim()}::${modelId.trim()}`
}

function channelContainsModel(channel: Channel, modelId: string): boolean {
  return (
    channel.models.some((m) => m.id === modelId) ||
    channel.modelCache.some((m) => m.id === modelId) ||
    channel.credentialGroups.some(
      (g) => g.models.some((m) => m.id === modelId) || g.modelCache.some((m) => m.id === modelId),
    )
  )
}

export function resolveModelDisplayName(
  names: Readonly<Record<string, string>>,
  modelId: string,
  channelId?: string,
): string {
  const cid = channelId?.trim()
  if (cid) {
    const scoped = scopedModelDisplayNameKey(cid, modelId)
    if (Object.hasOwn(names, scoped)) return names[scoped]?.trim() || modelId
  }
  return Object.hasOwn(names, modelId) ? names[modelId]?.trim() || modelId : modelId
}

export function applyScopedModelDisplayName(
  current: Readonly<Record<string, string>>,
  channels: readonly Channel[],
  modelId: string,
  displayName: string,
  channelId?: string,
): Record<string, string> {
  const next = { ...current }
  const trimmed = displayName.trim()
  const cid = channelId?.trim()
  if (cid) {
    if (Object.hasOwn(next, modelId)) {
      const legacy = next[modelId]
      for (const ch of channels) {
        if (ch.id === cid || !channelContainsModel(ch, modelId)) continue
        const otherKey = scopedModelDisplayNameKey(ch.id, modelId)
        if (!Object.hasOwn(next, otherKey) && legacy) {
          Object.defineProperty(next, otherKey, { value: legacy, enumerable: true, configurable: true, writable: true })
        }
      }
      delete next[modelId]
    }
    const key = scopedModelDisplayNameKey(cid, modelId)
    if (!trimmed || trimmed === modelId) delete next[key]
    else Object.defineProperty(next, key, { value: trimmed, enumerable: true, configurable: true, writable: true })
    return next
  }
  if (!trimmed || trimmed === modelId) delete next[modelId]
  else Object.defineProperty(next, modelId, { value: trimmed, enumerable: true, configurable: true, writable: true })
  return next
}

export function resetScopedModelDisplayNames(
  current: Readonly<Record<string, string>>,
  channels: readonly Channel[],
  channelId: string,
): Record<string, string> {
  const cid = channelId.trim()
  if (!cid) return { ...current }
  const next = { ...current }
  const target = channels.find((ch) => ch.id === cid)
  for (const key of Object.keys(next)) {
    if (key.startsWith(`${cid}::`)) {
      delete next[key]
      continue
    }
    if (!key.includes('::') && target && channelContainsModel(target, key)) {
      const legacy = next[key]
      for (const ch of channels) {
        if (ch.id === cid || !channelContainsModel(ch, key)) continue
        const otherKey = scopedModelDisplayNameKey(ch.id, key)
        if (!Object.hasOwn(next, otherKey) && legacy) {
          Object.defineProperty(next, otherKey, { value: legacy, enumerable: true, configurable: true, writable: true })
        }
      }
      delete next[key]
    }
  }
  return next
}

export function protocolDefinitionRows(
  rows: readonly CustomProtocolRow[],
): ProtocolDefinition[] {
  return rows
    .map((row) => toCustomProtocolDefinition(row))
    .filter((definition): definition is ProtocolDefinition => definition !== null)
}

export function catalogOf(
  customProtocols: readonly ProtocolDefinition[],
  build: (custom: readonly ProtocolDefinition[]) => ProtocolCatalog,
): ProtocolCatalog {
  return build(customProtocols)
}
