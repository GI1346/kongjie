import { describe, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { connectClient, launchDesktop, QUICK_CLIENTS } from './connectClient'
import { getAgentBridgeState, setMcpAllowWriteAndGenerate } from '../../../state/ui/agentBridgeState'

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }))

describe('首页和画布共用 MCP', () => {
  it('五个快捷入口均直达桌面命令，重新唤起跳过配置写入', async () => {
    expect(QUICK_CLIENTS).toEqual(['workbuddy', 'antigravity', 'codex', 'claude-code', 'doubao-work'])
    for (const clientId of QUICK_CLIENTS) {
      vi.mocked(invoke).mockResolvedValue({ launched: true, wasRunning: false, detail: 'ok' })
      const ready = vi.fn()
      await connectClient(clientId, { launch: launchDesktop, ready })
      expect(invoke).toHaveBeenLastCalledWith('connect_mcp_client', { clientId, allowWrite: false, wakeOnly: false })
      expect(ready).toHaveBeenCalledWith(clientId, undefined, false)
      await launchDesktop(clientId, false, true)
      expect(invoke).toHaveBeenLastCalledWith('connect_mcp_client', { clientId, allowWrite: false, wakeOnly: true })
    }
  })
  it('首页成功后创建一次画布，保留只读模式和所选客户端', async () => {
    const ready = vi.fn()
    const launch = vi.fn(async () => ({ launched: true, detail: '已启动', wasRunning: true }))
    const create = vi.fn(async () => 'new1')
    const open = vi.fn()
    setMcpAllowWriteAndGenerate(false)
    const first = connectClient('codex', { launch, create, open, ready })
    await expect(connectClient('codex', { launch, create, open })).rejects.toThrow('正在连接')
    await first
    expect(launch).toHaveBeenCalledWith('codex', false)
    expect(create).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith('new1')
    expect(ready).toHaveBeenCalledWith('codex', 'new1', true)
    expect(getAgentBridgeState().selectedClientId).toBe('codex')
    expect(getAgentBridgeState().mcpAllowWriteAndGenerate).toBe(false)
  })
  it('当前画布不创建项目，启动失败不留空项目', async () => {
    const launch = vi.fn(async () => ({ launched: false, detail: '未安装' }))
    const create = vi.fn(async () => 'x')
    await expect(connectClient('cursor', { launch, create, open: vi.fn() })).rejects.toThrow('未安装')
    expect(create).not.toHaveBeenCalled()
    setMcpAllowWriteAndGenerate(true)
    launch.mockResolvedValue({ launched: true, detail: '已启动' })
    await connectClient('cursor', { launch })
    expect(launch).toHaveBeenLastCalledWith('cursor', true)
    await expect(connectClient('more', { launch })).rejects.toThrow('手动')
    setMcpAllowWriteAndGenerate(false)
  })
})
