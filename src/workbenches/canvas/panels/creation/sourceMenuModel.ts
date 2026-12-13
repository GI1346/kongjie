import {
  cliModelId,
  type GenerationSource,
  type SourcePick,
} from '../../../../domain/canvas/model/generationSource'
import { modelVendorGroupKey, modelVendorGroupRank } from '../../../../domain/project/modelVendor'
import { capabilityLabel, CLI_PROTOCOL_TOOL, type CliCapability, type CliTool } from '../../../../domain/shared/cliTools'
import type { WebChannelSite, WebChannelVendor } from '../../../../domain/shared/webChannels'
import { workflowSubmitList } from './creationWorkflowMode'
import { workflowEntryModelId, type WorkflowSourceRow } from './workflowPanelSources'

/**
 * 画布节点模型菜单的数据投影（工作流 / CLI / API ↓ 各中转站服务商）：
 * - 纯函数：只把来源投影成左栏树形页签 + 右栏分组行；
 * - 网页渠道不再进入画布节点模型选择器（仅通过右侧浏览器侧栏人工使用）。
 */

export type CliToolStatus = 'checking' | 'ok' | 'missing'

export interface CliPanelTool {
  tool: CliTool
  status: CliToolStatus
}

export interface CliPanelSources {
  /** 桌面壳才有子进程能力；网页版 CLI 标签锁住 */
  desktop: boolean
  tools: CliPanelTool[]
}

export type SourceMenuIcon =
  | { kind: 'model'; name: string }
  | { kind: 'channel'; protocol: string }
  | { kind: 'vendor'; vendor: WebChannelVendor }

export interface SourceMenuRow {
  /** 行的稳定值（测试锚点 `data-source-option`） */
  value: string
  label: string
  hint: string
  /** 在「全部 API」视图下展示在行右侧的所属中转站次要标签 */
  providerBadge?: string
  icon: SourceMenuIcon
  status?: CliToolStatus
  disabled?: boolean
  title?: string
  pick: SourcePick
}

export interface SourceMenuGroup {
  label: string
  rows: SourceMenuRow[]
}

export type SourceSettingsAction = 'channels' | 'workflows' | 'cli' | 'webChannels'

export interface SourceMenuTab {
  /** 左侧页签唯一键（如 `api`、`api:<channelId>`、`workflow`、`cli`）；未设时回落 `source`。 */
  id?: string
  /** 树形层级：`'api-root'` 可折叠/展开其子服务商；`'api-provider'` 缩进挂在 `api` 下 */
  treeRole?: 'api-root' | 'api-provider'
  parentId?: string
  dividerBefore?: boolean
  source: GenerationSource
  label: string
  count: number
  /** 右栏搜索框占位文案；省略时由菜单组件按 label 生成 */
  searchPlaceholder?: string
  /** 锁住的原因（网页版 CLI）；锁住的标签点不开 */
  locked?: string
  groups: SourceMenuGroup[]
  empty: string
  settings: { label: string; action: SourceSettingsAction }
}

export interface ApiModelOption {
  name: string
  /** 所属中转站/服务商 ID；没有渠道提供时为空 */
  channelId: string
  channelName: string
}

export interface ApiProviderModels {
  channelId: string
  channelName: string
  models: readonly string[]
}

export interface WebChannelPanelSources {
  desktop: boolean
  sites: readonly WebChannelSite[]
  unavailable?: ReadonlySet<WebChannelSite['id']>
}

export interface SourceMenuInput {
  apiModels: readonly ApiModelOption[]
  /** 已启用且有当前类别模型的各中转站/服务商（用于左栏 API 树形子节点与跨站区分重名模型） */
  apiProviders?: readonly ApiProviderModels[]
  workflowRows: readonly WorkflowSourceRow[]
  /** 渠道 id → 国内站 / 国际站（只有 RunningHub 两站之分） */
  siteOf: (channelId: string) => string
  cli: CliPanelSources | null
  /** 节点要的类别：CLI 工具报不出这一类时那一行置灰 */
  wantedCategory: CliCapability
  /** 仅展示 API（及下属中转站）树形标签（提示词节点 / 并发节点） */
  apiOnly?: boolean
  /** 当前工作流条目的实例规格（只用来写副标题 24G / 48G） */
  currentModel: string
  currentInstance: 'default' | 'plus'
}

const STATUS_TEXT: Record<CliToolStatus, string> = { checking: '检测中', ok: '可用', missing: '未检测到' }

export function cliStatusText(status: CliToolStatus): string {
  return STATUS_TEXT[status]
}

export function cliCapabilityText(tool: CliTool): string {
  const caps = [...new Set(tool.models.map((model) => model.category))]
  return caps.map(capabilityLabel).join(' / ') || '无'
}

export function cliProtocolOf(toolId: string): string {
  return Object.entries(CLI_PROTOCOL_TOOL).find(([, tool]) => tool === toolId)?.[0] ?? ''
}

export function apiProviderTabId(channelId: string): string {
  return `api:${channelId}`
}

export function apiRowValue(model: string, channelId?: string): string {
  return channelId ? `api::${channelId}::${model}` : `api::${model}`
}

const naturalVersionCollator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

/** 按现有厂商图标识别逻辑稳定归组排序，同厂商内按自然版本序排列。 */
export function sortApiModelRowsByVendor(rows: readonly SourceMenuRow[]): SourceMenuRow[] {
  return rows
    .map((row, index) => ({ row, index, rank: modelVendorGroupRank(modelVendorGroupKey(row.pick.model || row.label)) }))
    .sort((a, b) => a.rank - b.rank || naturalVersionCollator.compare(a.row.pick.model || a.row.label, b.row.pick.model || b.row.label) || a.index - b.index)
    .map((entry) => entry.row)
}

function buildApiTabs(input: SourceMenuInput): SourceMenuTab[] {
  const providers = (input.apiProviders ?? []).filter((p) => p.models.length > 0)
  const settings = { label: '模型设置', action: 'channels' as const }

  if (providers.length > 0) {
    const allRows: SourceMenuRow[] = []
    const providerTabs: SourceMenuTab[] = []

    for (const provider of providers) {
      const providerRows = sortApiModelRowsByVendor(
        provider.models.map((name) => ({
          value: apiRowValue(name, provider.channelId),
          label: name,
          hint: '',
          icon: { kind: 'model' as const, name },
          pick: { source: 'api' as const, model: name, channelId: provider.channelId },
        })),
      )

      for (const name of provider.models) {
        allRows.push({
          value: apiRowValue(name, provider.channelId),
          label: name,
          hint: '',
          providerBadge: provider.channelName,
          icon: { kind: 'model', name },
          pick: { source: 'api', model: name, channelId: provider.channelId },
        })
      }

      providerTabs.push({
        id: apiProviderTabId(provider.channelId),
        treeRole: 'api-provider',
        parentId: 'api',
        source: 'api',
        label: provider.channelName,
        count: providerRows.length,
        searchPlaceholder: `搜索 ${provider.channelName}...`,
        groups: [{ label: '', rows: providerRows }],
        empty: `「${provider.channelName}」还没有当前类别的可用模型。`,
        settings,
      })
    }

    const sortedAllRows = sortApiModelRowsByVendor(allRows)
    const rootTab: SourceMenuTab = {
      id: 'api',
      treeRole: 'api-root',
      dividerBefore: !input.apiOnly,
      source: 'api',
      label: 'API',
      count: sortedAllRows.length,
      searchPlaceholder: '搜索全部 API...',
      groups: sortedAllRows.length ? [{ label: '', rows: sortedAllRows }] : [],
      empty: '还没有可用的 API 模型：先去模型设置里配好 Key 并勾选模型。',
      settings,
    }
    return [rootTab, ...providerTabs]
  }

  // 兼容未传 apiProviders 的调用方/单测：回落到 apiModels
  const ready: SourceMenuRow[] = []
  const missing: SourceMenuRow[] = []
  const seen = new Set<string>()
  for (const option of input.apiModels) {
    const key = apiRowValue(option.name, option.channelId || undefined)
    if (seen.has(key)) continue
    seen.add(key)
    const ok = Boolean(option.channelId)
    const row: SourceMenuRow = {
      value: key,
      label: option.name,
      hint: ok ? '' : '还没有渠道提供',
      ...(ok && option.channelName ? { providerBadge: option.channelName } : {}),
      icon: { kind: 'model', name: option.name },
      pick: { source: 'api', model: option.name, channelId: option.channelId },
    }
    if (ok) ready.push(row)
    else missing.push(row)
  }

  const sortedReady = sortApiModelRowsByVendor(ready)
  const sortedMissing = sortApiModelRowsByVendor(missing)

  return [
    {
      id: 'api',
      treeRole: 'api-root',
      dividerBefore: !input.apiOnly,
      source: 'api',
      label: 'API',
      count: sortedReady.length + sortedMissing.length,
      searchPlaceholder: '搜索全部 API...',
      groups: [
        ...(sortedReady.length ? [{ label: '', rows: sortedReady }] : []),
        ...(sortedMissing.length ? [{ label: '未配置', rows: sortedMissing }] : []),
      ],
      empty: '还没有可用的 API 模型：先去模型设置里配好 Key 并勾选模型。',
      settings,
    },
  ]
}

function workflowTab(input: SourceMenuInput): SourceMenuTab {
  const rowOf = (row: WorkflowSourceRow): SourceMenuRow => {
    const model = workflowEntryModelId(row.entry)
    const params = row.entry.fields.filter((field) => field.enabled).length
    const instance = row.entry.kind === 'app' ? '' : model === input.currentModel && input.currentInstance === 'plus' ? '48G' : '24G'
    return {
      value: `${row.channelId}::${model}`,
      label: row.entry.title,
      hint: [input.siteOf(row.channelId), `${params} 个参数`, instance].filter(Boolean).join(' · '),
      icon: { kind: 'channel', protocol: row.protocol },
      pick: {
        source: 'workflow',
        model,
        channelId: row.channelId,
        defaults: {
          workflowNodeInfoList: workflowSubmitList(row.entry, {}),
          ...(row.entry.provider === 'comfyui-local' && row.entry.workflowJson ? { workflowJson: row.entry.workflowJson } : {}),
          workflowInstance: 'default',
          ...(row.entry.mediaPolicy ? { workflowMediaPolicy: row.entry.mediaPolicy } : {}),
          ...(row.entry.mediaPolicy === 'prune-workflow' ? { workflowOptionalMediaIds: row.entry.fields.filter((field) => !field.required && ['image', 'video', 'audio'].includes(field.type)).map((field) => field.id) } : {}),
        },
      },
    }
  }
  const apps = input.workflowRows.filter((row) => row.entry.kind === 'app').map(rowOf)
  const flows = input.workflowRows.filter((row) => row.entry.kind !== 'app').map(rowOf)
  return {
    id: 'workflow',
    source: 'workflow',
    label: '工作流',
    count: apps.length + flows.length,
    groups: [
      ...(apps.length ? [{ label: 'AI 应用', rows: apps }] : []),
      ...(flows.length ? [{ label: '', rows: flows }] : []),
    ],
    empty: '还没有导入 AI 应用或工作流：去管理页贴一个 RunningHub 链接就能导入。',
    settings: { label: '工作流设置', action: 'workflows' },
  }
}

function cliTab(input: SourceMenuInput): SourceMenuTab {
  const cli = input.cli
  const rows: SourceMenuRow[] = (cli?.tools ?? []).map(({ tool, status }) => {
    const able = tool.models.some((model) => model.category === input.wantedCategory)
    const id = cliModelId(tool.id)
    return {
      value: `cli::${tool.id}`,
      label: tool.name,
      hint: `本机账号额度 · ${cliCapabilityText(tool)}`,
      icon: { kind: 'channel', protocol: cliProtocolOf(tool.id) },
      status,
      ...(able ? {} : { disabled: true, title: `「${tool.name}」不能${capabilityLabel(input.wantedCategory)}` }),
      pick: { source: 'cli', model: id, channelId: id },
    }
  })
  return {
    id: 'cli',
    source: 'cli',
    label: 'CLI',
    count: rows.length,
    ...(cli?.desktop ? {} : { locked: '本机 CLI 需要桌面版：网页版没有起本机命令的能力' }),
    groups: rows.length ? [{ label: '', rows }] : [],
    empty: '还没有本机 CLI 工具：去本机 CLI 设置里装好并登录。',
    settings: { label: '模型设置', action: 'channels' },
  }
}

export function buildSourceMenu(input: SourceMenuInput): SourceMenuTab[] {
  const apiTabs = buildApiTabs(input)
  if (input.apiOnly) return apiTabs
  return [workflowTab(input), cliTab(input), ...apiTabs]
}
