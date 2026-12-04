import type { ModelCapability } from '../shared/capability'
import { inferModelVendor, type PresetVendor } from './modelVendor'

export interface CatalogChannelLike {
  id: string
  enabled: boolean
  priority?: number
  order?: number
  protocol?: string
  icon?: string | null
  models: readonly ModelCapability[]
  modelCache?: readonly ModelCapability[]
  credentialGroups?: readonly { priority: number; models: readonly ModelCapability[] }[]
}

export interface CatalogModel extends ModelCapability {
  channelId: string
  protocol?: string
  channelIcon?: string | null
  vendor?: PresetVendor
}

/** Same IDs stay distinct across categories; duplicate providers stay available for routing. */
export function selectedModelCatalog(
  channels: readonly CatalogChannelLike[],
  category?: ModelCapability['category'],
  channelId?: string,
): CatalogModel[] {
  const ordered = channels.filter((channel) => channel.enabled && (!channelId || channel.id === channelId))
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || (a.order ?? 0) - (b.order ?? 0))
  const result = new Map<string, CatalogModel>()
  for (const channel of ordered) {
    const sources = channel.credentialGroups?.length
      ? [...channel.credentialGroups].sort((a, b) => b.priority - a.priority)
      : [channel]
    for (const { models } of sources) for (const model of models) {
      if (!model.id.trim() || (category && model.category !== category)) continue
      const key = model.category + '\u0000' + model.id
      if (!result.has(key)) result.set(key, { ...model, channelId: channel.id, protocol: channel.protocol, channelIcon: channel.icon, vendor: inferModelVendor(model.id) })
    }
  }
  return [...result.values()]
}

export function logicalNames(channels: readonly CatalogChannelLike[]): string[] {
  return [...new Set(selectedModelCatalog(channels).map(({ id }) => id))]
}

export function capabilityOfLogical(channels: readonly CatalogChannelLike[], modelId: string, preferred?: string): ModelCapability | undefined {
  return (preferred ? selectedModelCatalog(channels, undefined, preferred).find(({ id }) => id === modelId) : undefined)
    ?? selectedModelCatalog(channels).find(({ id }) => id === modelId)
}

export function channelIdForLogical(channels: readonly CatalogChannelLike[], modelId: string, preferred?: string): string | undefined {
  const models = selectedModelCatalog(channels).filter(({ id }) => id === modelId)
  const primary = models[0]
  const best = channels.find(({ id }) => id === primary?.channelId)?.priority ?? 0
  const prefer = channels.find(({ id }) => id === preferred)
  if (prefer && (prefer.priority ?? 0) === best && selectedModelCatalog([prefer]).some(({ id }) => id === modelId)) return prefer.id
  return primary?.channelId
}

export function categoryOfLogical(channels: readonly CatalogChannelLike[], modelId: string, preferred?: string): ModelCapability['category'] | undefined {
  return capabilityOfLogical(channels, modelId, preferred)?.category
}

export function logicalOptions(channels: readonly CatalogChannelLike[], category: ModelCapability['category'], channelId?: string): string[] {
  return selectedModelCatalog(channels, category, channelId).map(({ id }) => id)
}

/** Existing call sites get the real ID without translating aliases. */
export function toLogicalName(_channels: readonly CatalogChannelLike[], modelId: string): string {
  return modelId.trim()
}

export function presetOf(modelId: string): { vendor: PresetVendor } | undefined {
  const vendor = inferModelVendor(modelId)
  return vendor ? { vendor } : undefined
}
