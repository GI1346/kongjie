import type { Channel } from '../../../domain/project/channel'
import type { RunRequest } from '../../../domain/shared/execution/types'
import {
  findWebChannelModel,
  parseWebModelId,
  webChannelProtocol,
  type WebChannelCapability,
  type WebChannelSite,
} from '../../../domain/shared/webChannels'
import type { StoragePort } from '../../../platform/ports'
import { createWebChannelStore } from '../../../state/project/webChannelStore'

export interface WebChannelRouteDeps {
  hasDesktopBrowser: boolean
  loadSites: () => Promise<readonly WebChannelSite[]>
}

export function webChannelRouteDepsOf(platform: {
  browserView?: unknown
  agentBrowser?: unknown
  storage: StoragePort
}): WebChannelRouteDeps {
  return {
    hasDesktopBrowser: platform.browserView != null || platform.agentBrowser != null,
    loadSites: () => createWebChannelStore(platform.storage).load(),
  }
}

export function isWebTaskModel(model: string): boolean {
  return parseWebModelId(model) !== null
}

function categoryOfKind(kind: RunRequest['kind']): WebChannelCapability {
  return kind === 'image' ? 'image' : kind === 'video' ? 'video' : 'chat'
}

export function webChannelFor(site: WebChannelSite): Channel {
  return {
    id: `web:${site.id}`,
    name: `网页 · ${site.name}`,
    icon: null,
    protocol: webChannelProtocol(site.id),
    baseUrl: site.url,
    credentialRef: null,
    tokenTail: null,
    hasToken: false,
    altCredentialRef: null,
    altTokenTail: null,
    hasAltToken: false,
    credentialGroups: [],
    enabled: true,
    models: site.models.map((m) => ({ id: m.id, category: m.category, inputTypes: ['text', 'image'] })),
    modelCache: [],
    modelMap: {},
    priority: 0,
    weight: 0,
    routeStrategy: 'priority',
    order: 0,
    lastTestAt: null,
    lastTestLatency: null,
    createdAt: 0,
  }
}

export interface WebChannelRouteFailure {
  taskId: string
  nodeId: string
  message: string
}

export interface WebChannelRouteResult {
  channels: Map<string, Channel>
  failures: WebChannelRouteFailure[]
}

export async function routeWebChannelTasks(
  tasks: readonly { id: string; nodeId: string; request: RunRequest }[],
  deps: WebChannelRouteDeps,
): Promise<WebChannelRouteResult> {
  const channels = new Map<string, Channel>()
  const failures: WebChannelRouteFailure[] = []
  const webTasks = tasks.filter((t) => isWebTaskModel(t.request.model))
  if (webTasks.length === 0) return { channels, failures }
  const fail = (task: (typeof webTasks)[number], message: string) =>
    failures.push({ taskId: task.id, nodeId: task.nodeId, message })
  if (!deps.hasDesktopBrowser) {
    for (const task of webTasks) fail(task, '网页登录渠道只能在桌面版运行：请切换到桌面版或换回 API 来源')
    return { channels, failures }
  }
  const sites = await deps.loadSites()
  for (const task of webTasks) {
    const parsed = parseWebModelId(task.request.model)
    const site = parsed ? sites.find((s) => s.id === parsed.siteId) : undefined
    if (!parsed || !site || !site.ready) {
      fail(task, '找不到该网页渠道或站点尚未开放，请在「全局设置 → 网页渠道」确认配置')
      continue
    }
    if (!site.enabled) {
      fail(task, `网页渠道「${site.name}」已停用，请先在「全局设置 → 网页渠道」启用`)
      continue
    }
    const wanted = categoryOfKind(task.request.kind)
    const model = findWebChannelModel(site, parsed.modelId)
    if (!model || model.category !== wanted) {
      fail(task, `网页渠道「${site.name}」选中的模型不支持当前任务类型，请重新选择模型`)
      continue
    }
    const channel = channels.get(`web:${site.id}`) ?? webChannelFor(site)
    channels.set(channel.id, channel)
    task.request = { ...task.request, channelId: channel.id, model: model.id } as RunRequest
  }
  return { channels, failures }
}
