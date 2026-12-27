import { invoke } from '@tauri-apps/api/core'
import { detectRuntime } from '../../../platform'
import { chooseBridgeClient, getMcpAllowWriteAndGenerate } from '../../../state/ui/agentBridgeState'
import type { BridgeClientId } from './bridgeClientCatalog'

export const QUICK_CLIENTS = ['workbuddy', 'antigravity', 'codex', 'claude-code', 'doubao-work'] as const
export function canLaunch(id: BridgeClientId) {
  return id !== 'more' && id !== 'deepseek-harness'
}

interface LaunchDeps {
  launch: (id: BridgeClientId, allowWrite: boolean) => Promise<{ launched: boolean; detail: string }>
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
    if (deps.create && deps.open) deps.open(await deps.create())
    return result.detail
  } finally {
    launching = false
  }
}

export const launchDesktop: LaunchDeps['launch'] = (clientId, allowWrite) => {
  if (detectRuntime() !== 'desktop') throw new Error('请在空界桌面版中使用一键连接')
  return invoke('connect_mcp_client', { clientId, allowWrite })
}
