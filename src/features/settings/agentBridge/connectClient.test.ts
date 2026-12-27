import { describe, expect, it, vi } from 'vitest'
import { connectClient } from './connectClient'
import { getAgentBridgeState, setMcpAllowWriteAndGenerate } from '../../../state/ui/agentBridgeState'

describe('首页和画布共用 MCP', () => {
  it('首页成功后创建一次画布，保留只读模式和所选客户端', async () => {
    const launch = vi.fn(async () => ({ launched: true, detail: '已启动' }))
    const create = vi.fn(async () => 'new1')
    const open = vi.fn()
    setMcpAllowWriteAndGenerate(false)
    const first = connectClient('codex', { launch, create, open })
    await expect(connectClient('codex', { launch, create, open })).rejects.toThrow('正在连接')
    await first
    expect(launch).toHaveBeenCalledWith('codex', false)
    expect(create).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith('new1')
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
