import { invoke } from '@tauri-apps/api/core'
import { detectRuntime } from '../../../platform'
import { chooseBridgeClient, getMcpAllowWriteAndGenerate } from '../../../state/ui/agentBridgeState'
import { buildContinueProjectPrompt, type BridgeClientId } from './bridgeClientCatalog'
import type { AgentBridgeProjectMeta } from '../../../state/ui/agentBridgeState'

export const QUICK_CLIENTS = ['workbuddy', 'antigravity', 'codex', 'claude-code', 'doubao-work'] as const
export function canLaunch(id: BridgeClientId) {
  return id !== 'more' && id !== 'deepseek-harness'
}

export interface ClientLaunch {
  launched: boolean
  detail: string
  wasRunning?: boolean
  promptPrefilled?: boolean
}

interface LaunchDeps {
  ready?: (client: BridgeClientId, project: string | undefined, alreadyOpen: boolean, needsFallback: boolean) => void
  launch: (id: BridgeClientId, allowWrite: boolean) => Promise<ClientLaunch>
  create?: () => Promise<string>
  open?: (id: string) => void
}
let launching = false
export async function connectClient(id: BridgeClientId, deps: LaunchDeps) {
  if (!canLaunch(id)) throw new Error('该客户端需手动启动')
  if (launching) throw new Error('正在连接客户端，请稍候')
  launching = true
  try {
    chooseBridgeClient(id)
    const result = await deps.launch(id, getMcpAllowWriteAndGenerate())
    if (!result.launched) throw new Error(result.detail || '客户端未启动')
    const created = deps.create && deps.open ? await deps.create() : undefined
    if (created) deps.open?.(created)
    deps.ready?.(id, created, !!result.wasRunning, result.promptPrefilled === false)
    return result.detail
  } finally {
    launching = false
  }
}

export async function launchDesktop(clientId: BridgeClientId, allowWrite: boolean, wakeOnly = false, meta: AgentBridgeProjectMeta | null = null): Promise<ClientLaunch> {
  if (detectRuntime() !== 'desktop') throw new Error('请在空界桌面版中使用一键连接')
  const prompt = buildContinueProjectPrompt(clientId, meta, allowWrite)
  return invoke('connect_mcp_client', { clientId, allowWrite, wakeOnly, prompt })
}
