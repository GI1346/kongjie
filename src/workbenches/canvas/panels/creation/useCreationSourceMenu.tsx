import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import type { GenerationData } from '../../../../domain/canvas/model/node'
import { sourceSlotOf, type GenerationSource } from '../../../../domain/canvas/model/generationSource'
import type { Channel } from '../../../../domain/project/channel'
import { channelIdForLogical, toLogicalName } from '../../../../domain/project/modelCatalog'
import { openGlobalSettings } from '../../../../state/ui/globalSettings'
import type { PanelEvent, RecipeSnapshot } from '../panelModel'
import { creationSourceState } from './creationSourceState'
import { channelIconFor, SourceModelMenu, vendorIconFor } from './SourceModelMenu'
import { buildSourceMenu, cliProtocolOf, type SourceSettingsAction, type SourceMenuRow } from './sourceMenuModel'
import { defaultWebModelParams, webChannelVendor, webModelId } from '../../../../domain/shared/webChannels'
import { useCliPanelSources } from './useCliPanelSources'
import { useWebChannelPanelSources } from './useWebChannelPanelSources'
import { useOpenWorkflowsPage } from './useOpenWorkflowsPage'
import { findWorkflowSourceRow, runninghubSiteOf, workflowSourceRows, type WorkflowPanelSources } from './workflowPanelSources'

/**
 * 创作面板的「来源」装配（对账 #1133）：把节点数据 + 三份来源（API 模型 / 工作流条目 / 本机 CLI）
 * 接成模型菜单，并给出面板要的几样结论（当前来源、能不能生成、CLI 工具）。
 *
 * 单独成 hook 是为了让 `CreationPanel`（行数预算已满）只多几行：菜单怎么画在
 * `SourceModelMenu`，菜单数据怎么来在 `sourceMenuModel`，当前来源怎么判在 `creationSourceState`。
 */
export interface CreationSourceMenuInput {
  data: GenerationData
  workflowSources: WorkflowPanelSources | null | undefined
  enabled: readonly Channel[]
  allChannels: readonly Channel[]
  globalModelIds: readonly string[]
  wantedCategory: 'image' | 'video' | 'chat'
  /** 模型 chip 的无障碍名（「生图模型」/「视频模型」，与原单列下拉一致） */
  categoryLabel: string
  ownedChannelId: string
  apiLabel: string
  iconForModel: (name: string) => ReactNode | undefined
  recipeFor: (overrides: Partial<GenerationData>) => RecipeSnapshot
  openPicker: string | null
  onTogglePicker: (key: string) => void
  onClosePicker: () => void
  onEvent: (event: PanelEvent) => void
  /** 提示词面板只选 API 对话模型，但复用同一套双栏菜单（对账 #1227） */
  apiOnly?: boolean; apiAndWeb?: boolean
  onSelectApiModel?: (modelName: string) => void
  /** 是否启用来源菜单 */
  enabledMenu: boolean
  disabled?: boolean
}

export function useCreationSourceMenu(input: CreationSourceMenuInput) {
  const { data, workflowSources, enabled, allChannels, onEvent, apiAndWeb = false } = input
  const apiOnly = input.apiOnly === true
  const open = input.openPicker === 'model'
  const openWorkflows = useOpenWorkflowsPage()
  const apiLabelOf = (model: string) => toLogicalName(allChannels, model)
  const peek = creationSourceState({ data, workflowSources, channels: allChannels, cli: null, webChannels: null, wantedCategory: input.wantedCategory, apiLabelOf })
  const cli = useCliPanelSources(input.enabledMenu && !apiOnly && !apiAndWeb && (open || peek.source === 'cli'))
  const webChannels = useWebChannelPanelSources(input.enabledMenu && (open || peek.source === 'web'))
  const state = creationSourceState({ data, workflowSources, channels: allChannels, cli, webChannels, wantedCategory: input.wantedCategory, apiLabelOf, apiDefault: input.apiLabel })

  /** 老节点补写来源：每个节点只发一次（判得准时，见 `creationSourceState.adopt`） */
  const adopted = useRef<string>('')
  const adoptKey = `${data.model}|${data.channelId}|${state.adopt ?? ''}`
  useEffect(() => {
    if (!input.enabledMenu || apiOnly || !state.adopt || adopted.current === adoptKey) return
    adopted.current = adoptKey
    onEvent({ type: 'adoptSource', source: state.adopt })
  }, [adoptKey, apiOnly, input.enabledMenu, state.adopt, onEvent])

  const rows = workflowSourceRows(workflowSources)
  const siteOf = (channelId: string) => runninghubSiteOf(workflowSources?.channels.find((channel) => channel.id === channelId)?.baseUrl)
  const tabs = useMemo(
    () =>
      buildSourceMenu({
        apiModels: input.globalModelIds.map((name) => {
          const channelId = channelIdForLogical(enabled, name) ?? ''
          return { name, channelId, channelName: enabled.find((channel) => channel.id === channelId)?.name ?? '' }
        }),
        workflowRows: rows,
        siteOf,
        cli,
        webChannels,
        wantedCategory: input.wantedCategory,
        apiOnly: apiOnly || apiAndWeb,
        currentModel: data.model ?? '',
        currentInstance: data.workflowInstance === 'plus' ? 'plus' : 'default',
      }),
    /* rows / siteOf 由 workflowSources 派生，不单列依赖 */
    [input.globalModelIds, enabled, workflowSources, cli, webChannels, input.wantedCategory, apiOnly, apiAndWeb, data.model, data.workflowInstance],
  )

  const pick = (row: SourceMenuRow) => {
    if (apiOnly && row.pick.source === 'api' && input.onSelectApiModel) {
      input.onSelectApiModel(row.pick.model)
      return
    }
    if (row.pick.source !== 'api') {
      onEvent({ type: 'selectSource', pick: row.pick, from: state.source })
      return
    }
    /** API：按逻辑名重新选路（优先节点原渠道），配方按切回后的 API 参数记 */
    const provider = channelIdForLogical(enabled, row.pick.model, input.ownedChannelId) ?? input.ownedChannelId
    const restored = state.source === 'api' ? {} : (sourceSlotOf(data, 'api')?.params ?? {})
    onEvent({
      type: 'selectSource',
      pick: { ...row.pick, channelId: provider },
      from: state.source,
      recipe: { ...input.recipeFor({ ...restored, source: 'api', model: row.pick.model }), channelId: provider, model: row.pick.model },
    })
  }
  const current = state.source === 'workflow' ? findWorkflowSourceRow(workflowSources, data.model, data.channelId) : null
  /** 「管理…」落在当前条目上（#1131 口径）；不在工作流来源时打开管理页首页 */
  const openSettings = (action: SourceSettingsAction) => {
    if (action === 'channels') onEvent({ type: 'openSettings' })
    else if (action === 'workflows')
      openWorkflows(current ? { channelId: current.channelId, tab: current.entry.kind === 'app' ? 'app' : 'workflow', entryId: current.entry.id } : {})
    else if (action === 'webChannels') openGlobalSettings('webChannels')
    else openGlobalSettings('cli')
  }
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
      source={state.source === 'web' ? 'web' : apiOnly ? 'api' : state.source}
      activeTabId={state.source === 'web' ? (state.webTabId ?? undefined) : undefined}
      selected={state.selected} modelId={state.source === 'api' ? (apiAndWeb ? data.model : input.apiLabel) || undefined : undefined}
      label={state.source === 'web' ? label : apiOnly ? input.apiLabel : label}
      icon={state.source === 'web' ? icon : apiOnly ? input.iconForModel(input.apiLabel) : icon}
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

  const source: GenerationSource = input.enabledMenu && (!apiOnly || state.source === 'web') ? state.source : 'api'
  return {
    source,
    picker,
    cliTool: apiOnly ? null : state.cliTool,
    webSiteId: state.webSite?.id ?? null,
    webModel: state.webModel,
    webPickForMode,
    blockedReason: input.enabledMenu && (!apiOnly || state.source === 'web') ? state.blockedReason : null,
    openCliSettings: () => openGlobalSettings('cli'),
    openWebChannelSettings: () => openGlobalSettings('webChannels'),
  }
}
