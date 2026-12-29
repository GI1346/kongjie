import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import type { GenerationData } from '../../../../domain/canvas/model/node'
import { sourceSlotOf, type GenerationSource } from '../../../../domain/canvas/model/generationSource'
import type { Channel } from '../../../../domain/project/channel'
import { channelIdForLogical, selectedModelCatalog, toLogicalName } from '../../../../domain/project/modelCatalog'
import { CLI_PROTOCOL_TOOL } from '../../../../domain/shared/cliTools'
import { WEB_CHANNEL_PROTOCOL_PREFIX, defaultWebModelParams, webChannelVendor, webModelId } from '../../../../domain/shared/webChannels'
import { openGlobalSettings } from '../../../../state/ui/globalSettings'
import type { PanelEvent, RecipeSnapshot } from '../panelModel'
import { creationSourceState } from './creationSourceState'
import { channelIconFor, SourceModelMenu, vendorIconFor } from './SourceModelMenu'
import {
  apiProviderTabId,
  buildSourceMenu,
  cliProtocolOf,
  type ApiProviderModels,
  type SourceMenuRow,
  type SourceSettingsAction,
} from './sourceMenuModel'
import { useCliPanelSources } from './useCliPanelSources'
import { useOpenWorkflowsPage } from './useOpenWorkflowsPage'
import { findWorkflowSourceRow, runninghubSiteOf, workflowSourceRows, type WorkflowPanelSources } from './workflowPanelSources'

/**
 * 创作面板 / 并发节点的「来源」装配：
 * - 画布节点模型选择器统一为两栏树形结构（工作流 / CLI / API ↓ 各中转站服务商），不再展示网页渠道；
 * - 选中 API 模型后在触发胶囊展示所属中转站角标与悬停提示，打开菜单自动定位对应中转站。
 */
export interface CreationSourceMenuInput {
  data: GenerationData
  workflowSources: WorkflowPanelSources | null | undefined
  enabled: readonly Channel[]
  allChannels: readonly Channel[]
  globalModelIds: readonly string[]
  wantedCategory: 'image' | 'video' | 'chat'
  categoryLabel: string
  ownedChannelId: string
  apiLabel: string
  iconForModel: (name: string) => ReactNode | undefined
  recipeFor: (overrides: Partial<GenerationData>) => RecipeSnapshot
  openPicker: string | null
  onTogglePicker: (key: string) => void
  onClosePicker: () => void
  onEvent: (event: PanelEvent) => void
  /** 提示词面板 / 并发节点只选 API（含下属中转站树） */
  apiOnly?: boolean
  apiAndWeb?: boolean
  onSelectApiModel?: (modelName: string, channelId?: string) => void
  enabledMenu: boolean
  disabled?: boolean
}

function isApiProviderChannel(channel: Channel): boolean {
  if (!channel.enabled) return false
  if (channel.protocol in CLI_PROTOCOL_TOOL) return false
  if (channel.protocol.startsWith(WEB_CHANNEL_PROTOCOL_PREFIX)) return false
  return true
}

export function useCreationSourceMenu(input: CreationSourceMenuInput) {
  const { data, workflowSources, enabled, allChannels, onEvent, apiAndWeb = false } = input
  const apiOnly = input.apiOnly === true
  const open = input.openPicker === 'model'
  const openWorkflows = useOpenWorkflowsPage()
  const apiLabelOf = (model: string) => toLogicalName(allChannels, model)
  const peek = creationSourceState({
    data,
    workflowSources,
    channels: allChannels,
    cli: null,
    webChannels: null,
    wantedCategory: input.wantedCategory,
    apiLabelOf,
  })
  const cli = useCliPanelSources(input.enabledMenu && !apiOnly && !apiAndWeb && (open || peek.source === 'cli'))
  const state = creationSourceState({
    data,
    workflowSources,
    channels: allChannels,
    cli,
    webChannels: null,
    wantedCategory: input.wantedCategory,
    apiLabelOf,
    apiDefault: input.apiLabel,
  })

  const adopted = useRef<string>('')
  const adoptKey = `${data.model}|${data.channelId}|${state.adopt ?? ''}`
  useEffect(() => {
    if (!input.enabledMenu || apiOnly || !state.adopt || adopted.current === adoptKey) return
    adopted.current = adoptKey
    onEvent({ type: 'adoptSource', source: state.adopt })
  }, [adoptKey, apiOnly, input.enabledMenu, state.adopt, onEvent])

  const apiProviders = useMemo<ApiProviderModels[]>(() => {
    const out: ApiProviderModels[] = []
    for (const channel of enabled) {
      if (!isApiProviderChannel(channel)) continue
      const models = selectedModelCatalog([channel], input.wantedCategory).map((m) => m.id)
      if (models.length === 0) continue
      out.push({
        channelId: channel.id,
        channelName: channel.name || channel.id,
        models,
      })
    }
    return out
  }, [enabled, input.wantedCategory])

  const rows = workflowSourceRows(workflowSources)
  const siteOf = (channelId: string) => runninghubSiteOf(workflowSources?.channels.find((channel) => channel.id === channelId)?.baseUrl)
  const tabs = useMemo(
    () =>
      buildSourceMenu({
        apiModels: input.globalModelIds.map((name) => {
          const channelId = channelIdForLogical(enabled, name) ?? ''
          return { name, channelId, channelName: enabled.find((channel) => channel.id === channelId)?.name ?? '' }
        }),
        apiProviders,
        workflowRows: rows,
        siteOf,
        cli,
        wantedCategory: input.wantedCategory,
        apiOnly: apiOnly || apiAndWeb,
        currentModel: data.model ?? '',
        currentInstance: data.workflowInstance === 'plus' ? 'plus' : 'default',
      }),
    [input.globalModelIds, enabled, apiProviders, workflowSources, cli, input.wantedCategory, apiOnly, apiAndWeb, data.model, data.workflowInstance],
  )

  const pick = (row: SourceMenuRow) => {
    if (apiOnly && row.pick.source === 'api' && input.onSelectApiModel) {
      input.onSelectApiModel(row.pick.model, row.pick.channelId || undefined)
      return
    }
    if (row.pick.source !== 'api') {
      onEvent({ type: 'selectSource', pick: row.pick, from: state.source })
      return
    }
    const provider =
      row.pick.channelId ||
      channelIdForLogical(enabled, row.pick.model, input.ownedChannelId) ||
      input.ownedChannelId
    const restored = state.source === 'api' ? {} : (sourceSlotOf(data, 'api')?.params ?? {})
    onEvent({
      type: 'selectSource',
      pick: { ...row.pick, channelId: provider },
      from: state.source,
      recipe: { ...input.recipeFor({ ...restored, source: 'api', model: row.pick.model }), channelId: provider, model: row.pick.model },
    })
  }

  const current = state.source === 'workflow' ? findWorkflowSourceRow(workflowSources, data.model, data.channelId) : null
  const openSettings = (action: SourceSettingsAction) => {
    if (action === 'channels') onEvent({ type: 'openSettings' })
    else if (action === 'workflows')
      openWorkflows(current ? { channelId: current.channelId, tab: current.entry.kind === 'app' ? 'app' : 'workflow', entryId: current.entry.id } : {})
    else if (action === 'webChannels') openGlobalSettings('channels')
    else openGlobalSettings('cli')
  }

  const resolvedApiChannelId = useMemo(() => {
    if (state.source !== 'api') return ''
    const direct = data.channelId || input.ownedChannelId
    const modelName = (apiAndWeb ? data.model : data.model || input.apiLabel) || ''
    if (direct) {
      const directProvider = apiProviders.find((p) => p.channelId === direct)
      if (directProvider && (!modelName || directProvider.models.includes(modelName))) {
        return direct
      }
    }
    if (modelName) {
      const byModel = apiProviders.find((p) => p.models.includes(modelName))
      if (byModel) return byModel.channelId
      const routed = channelIdForLogical(enabled, modelName, direct)
      if (routed) return routed
    }
    if (direct && apiProviders.some((p) => p.channelId === direct)) return direct
    return apiProviders[0]?.channelId ?? direct ?? ''
  }, [apiAndWeb, apiProviders, data.channelId, data.model, enabled, input.apiLabel, input.ownedChannelId, state.source])

  const providerLabel = useMemo(() => {
    if (state.source !== 'api' || !resolvedApiChannelId) return undefined
    const ch =
      apiProviders.find((p) => p.channelId === resolvedApiChannelId)?.channelName ??
      allChannels.find((c) => c.id === resolvedApiChannelId)?.name
    return ch || undefined
  }, [allChannels, apiProviders, resolvedApiChannelId, state.source])

  const activeTabId = useMemo(() => {
    if (state.source === 'api' && resolvedApiChannelId && apiProviders.some((p) => p.channelId === resolvedApiChannelId)) {
      return apiProviderTabId(resolvedApiChannelId)
    }
    return undefined
  }, [apiProviders, resolvedApiChannelId, state.source])

  const label =
    state.source === 'api'
      ? input.apiLabel
      : state.source === 'workflow'
        ? (current?.entry.title ?? '条目不存在')
        : state.source === 'web'
          ? (state.webModel?.name ?? state.webSite?.name ?? '网页渠道')
          : (state.cliTool?.tool.name ?? state.cliToolId ?? '本机 CLI')
  const icon =
    state.source === 'api'
      ? input.iconForModel(apiAndWeb ? data.model : input.apiLabel)
      : state.source === 'workflow'
        ? channelIconFor(current?.protocol ?? 'runninghub-api')
        : state.source === 'web'
          ? vendorIconFor(state.webModel?.vendor ?? webChannelVendor(state.webSite?.id ?? 'doubao'))
          : channelIconFor(cliProtocolOf(state.cliToolId ?? ''))

  const picker = input.enabledMenu ? (
    <SourceModelMenu
      tabs={tabs}
      ariaLabel={input.categoryLabel}
      source={apiOnly ? 'api' : state.source === 'web' ? 'api' : state.source}
      activeTabId={activeTabId}
      selected={state.selected}
      modelId={state.source === 'api' ? (apiAndWeb ? data.model : input.apiLabel) || undefined : undefined}
      channelId={state.source === 'api' ? resolvedApiChannelId || undefined : undefined}
      providerLabel={providerLabel}
      label={apiOnly ? input.apiLabel : label}
      icon={apiOnly ? input.iconForModel(input.apiLabel) : icon}
      iconFor={(item) =>
        item.kind === 'model'
          ? input.iconForModel(item.name)
          : item.kind === 'vendor'
            ? vendorIconFor(item.vendor)
            : channelIconFor(item.protocol)
      }
      open={open}
      onToggle={() => input.onTogglePicker('model')}
      onClose={input.onClosePicker}
      onPick={pick}
      onSettings={openSettings}
      disabled={input.disabled}
    />
  ) : null

  const webPickForMode = (mode: 'image' | 'video') => {
    if (!state.webSite) return null
    const nextModel = state.webSite.models.find((m) => m.category === mode)
    if (!nextModel) return null
    return {
      source: 'web' as const,
      model: webModelId(state.webSite.id, nextModel.id),
      channelId: `web:${state.webSite.id}`,
      defaults: defaultWebModelParams(nextModel),
    }
  }

  // 旧结果可能保留了上一条渠道。仅复用菜单实际展示且已勾选的同一模型，停用或删除的渠道仍由严格预检拦截。
  const model = data.model?.trim()
  const repeatBinding = state.source === 'api' && model && resolvedApiChannelId !== data.channelId &&
    (!data.channelId || enabled.some(channel => channel.id === data.channelId)) &&
    apiProviders.some(provider => provider.channelId === resolvedApiChannelId && provider.models.includes(model))
    ? { channelId: resolvedApiChannelId, model, previousChannelId: data.channelId }
    : undefined
  const source: GenerationSource = input.enabledMenu && !apiOnly ? state.source : 'api'
  return {
    source,
    repeatBinding,
    picker,
    cliTool: apiOnly ? null : state.cliTool,
    webSiteId: state.webSite?.id ?? null,
    webModel: state.webModel,
    webPickForMode,
    blockedReason: input.enabledMenu && !apiOnly ? state.blockedReason : null,
    openCliSettings: () => openGlobalSettings('cli'),
    openWebChannelSettings: () => openGlobalSettings('channels'),
  }
}
