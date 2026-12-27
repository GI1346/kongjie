import { invoke } from '@tauri-apps/api/core'
import { openDoubaoSetup } from '../../../state/ui/agentBridgeState'
import { detectRuntime } from '../../../platform'

// 用户在豆包中手动保存。只记住确认过的命令，安装位置变化后需要重新填表。
const key = 'kongjie:doubaoConfirmedCommand'

export function confirmedDoubaoCommand(): string | null {
  try { return window.localStorage.getItem(key) } catch { return null }
}

export function rememberDoubaoCommand(command: string) {
  try { window.localStorage.setItem(key, command) } catch { /* 下次重新引导 */ }
}

export async function needsDoubaoSetup(configure: boolean): Promise<boolean> {
  if (detectRuntime() !== 'desktop') throw new Error('请在空界 Windows 桌面版中连接豆包工作')
  const command = await invoke<string>('doubao_mcp_command')
  if (!configure && confirmedDoubaoCommand() === command) return false
  openDoubaoSetup(command)
  return true
}
