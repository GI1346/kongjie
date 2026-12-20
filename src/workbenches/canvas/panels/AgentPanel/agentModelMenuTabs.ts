import type { Channel } from '../../../../domain/project/channel'
import { selectedModelCatalog } from '../../../../domain/project/modelCatalog'
import {
  modelVendorGroupKey,
  modelVendorGroupLabel,
  modelVendorGroupRank,
  type ModelVendorGroupKey,
} from '../../../../domain/project/modelVendor'
import { CLI_PROTOCOL_TOOL } from '../../../../domain/shared/cliTools'
import { WEB_CHANNEL_PROTOCOL_PREFIX } from '../../../../domain/shared/webChannels'
import {
  apiProviderTabId,
  apiRowValue,
  buildSourceMenu,
  sortApiModelRowsByVendor,
  type ApiModelOption,
  type ApiProviderModels,
  type SourceMenuGroup,
  type SourceMenuRow,
  type SourceMenuTab,
} from '../creation/sourceMenuModel'

export function isAgentApiChannel(channel: Channel): boolean {
  if (!channel.enabled) return false
  if (channel.protocol in CLI_PROTOCOL_TOOL) return false
  if (channel.protocol.startsWith(WEB_CHANNEL_PROTOCOL_PREFIX)) return false
  return true
}

/** 将同一页签下的模型行按厂商分组并排序（OpenAI / Google / Anthropic / DeepSeek / Agnes ...）。 */
export function groupSourceRowsByVendor(rows: readonly SourceMenuRow[]): SourceMenuGroup[] {
  if (rows.length === 0) return []
  const sorted = sortApiModelRowsByVendor(rows)
  const buckets = new Map<ModelVendorGroupKey, SourceMenuRow[]>()
  for (const row of sorted) {
    const key = modelVendorGroupKey(row.pick.model || row.label)
    const list = buckets.get(key)
    if (list) list.push(row)
    else buckets.set(key, [row])
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => modelVendorGroupRank(a) - modelVendorGroupRank(b))
    .map(([key, groupRows]) => ({
      label: modelVendorGroupLabel(key),
      rows: groupRows,
    }))
}

function providersForCategory(
  channels: readonly Channel[],
  category: 'chat' | 'image' | 'video',
): ApiProviderModels[] {
  const out: ApiProviderModels[] = []
  for (const ch of channels) {
    if (!isAgentApiChannel(ch)) continue
    const models = selectedModelCatalog([ch], category).map((m) => m.id)
    if (models.length === 0) continue
    out.push({
      channelId: ch.id,
      channelName: ch.name || ch.id,
      models,
    })
  }
  return out
}

function applyVendorGroups(tabs: SourceMenuTab[]): SourceMenuTab[] {
  return tabs.map((tab) => {
    const nextGroups: SourceMenuGroup[] = []
    for (const group of tab.groups) {
      if (group.label === '未配置') {
        nextGroups.push(group)
      } else {
        nextGroups.push(...groupSourceRowsByVendor(group.rows))
      }
    }
    return { ...tab, groups: nextGroups }
  })
}

export function buildAgentCategoryTabs(input: {
  category: 'chat' | 'image' | 'video'
  enabledChannels: readonly Channel[]
  fallbackModels: readonly string[]
  currentModel?: string
}): SourceMenuTab[] {
  const apiProviders = providersForCategory(input.enabledChannels, input.category)
  const apiModels: ApiModelOption[] = input.fallbackModels.map((name) => {
    const owner = apiProviders.find((p) => p.models.includes(name))
    return {
      name,
      channelId: owner?.channelId ?? '',
      channelName: owner?.channelName ?? '',
    }
  })

  const emptyCopy =
    input.category === 'chat'
      ? '没有可用的对话模型：去渠道设置里勾选'
      : input.category === 'video'
        ? '没有可用的视频模型：去渠道设置里勾选'
        : '没有可用的图片模型：去渠道设置里勾选'

  const tabs = buildSourceMenu({
    apiModels,
    apiProviders,
    workflowRows: [],
    siteOf: () => '',
    cli: null,
    wantedCategory: input.category,
    apiOnly: true,
    currentModel: input.currentModel ?? '',
    currentInstance: 'default',
  }).map((tab) => ({
    ...tab,
    empty: tab.id === 'api' ? emptyCopy : tab.empty,
  }))

  return applyVendorGroups(tabs)
}

export function resolveAgentChatMenuSelection(input: {
  shownModel: string
  channelId?: string
  enabledChannels: readonly Channel[]
}): {
  activeTabId: string
  providerLabel?: string
  selected: { api?: string }
} {
  const model = input.shownModel.trim()
  if (!model) return { activeTabId: 'api', selected: {} }
  const preferredId = input.channelId?.trim() || ''
  const providers = providersForCategory(input.enabledChannels, 'chat')
  const matched =
    (preferredId ? providers.find((p) => p.channelId === preferredId && p.models.includes(model)) : undefined) ??
    providers.find((p) => p.models.includes(model))
  if (matched) {
    return {
      activeTabId: apiProviderTabId(matched.channelId),
      providerLabel: matched.channelName,
      selected: { api: apiRowValue(model, matched.channelId) },
    }
  }
  return {
    activeTabId: 'api',
    selected: { api: apiRowValue(model) },
  }
}
