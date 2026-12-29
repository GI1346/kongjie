import { invoke } from '@tauri-apps/api/core'
import { detectRuntime } from '../../../platform'
import { chooseBridgeClient } from '../../../state/ui/agentBridgeState'
import type { BridgeClientId } from './bridgeClientCatalog'

export const QUICK_CLIENTS = ['workbuddy', 'antigravity', 'codex', 'claude-code'] as const
export function canLaunch(id: BridgeClientId) {
  return id !== 'more' && id !== 'deepseek-harness'
}

export interface ClientLaunch {
  method?: string
  launched: boolean
  detail: string
  wasRunning?: boolean
}

interface LaunchDeps {
  ready?: (client: BridgeClientId, project: string | undefined, alreadyOpen: boolean) => void
  launch: (id: BridgeClientId) => Promise<ClientLaunch>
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
    const result = await deps.launch(id)
    if (!result.launched) throw new Error(result.detail || '客户端未启动')
    const created = deps.create && deps.open ? await deps.create() : undefined
    if (created) deps.open?.(created)
    deps.ready?.(id, created, !!result.wasRunning)
    return result.detail
  } finally {
    launching = false
  }
}

export async function launchDesktop(clientId: BridgeClientId, wakeOnly = false, cursorPrompt?: string): Promise<ClientLaunch> {
  if (detectRuntime() !== 'desktop') throw new Error('请在空界桌面版中使用一键连接')
  const params = clientId === 'cursor' && cursorPrompt && !wakeOnly ? { cursorPrompt } : {}
  return invoke('connect_mcp_client', { clientId, wakeOnly, ...params })
}
