import { describe, expect, it, vi } from 'vitest'
import { buildContinueProjectPrompt } from './bridgeClientCatalog'
import { invoke } from '@tauri-apps/api/core'
import { connectClient, launchDesktop, QUICK_CLIENTS } from './connectClient'
import { getAgentBridgeState, setMcpAllowWriteAndGenerate } from '../../../state/ui/agentBridgeState'

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }))

describe('首页和画布共用 MCP', () => {
  it('五个快捷入口均直达桌面命令，重新唤起跳过配置写入', async () => {
    expect(QUICK_CLIENTS).toEqual(['workbuddy', 'antigravity', 'codex', 'claude-code', 'doubao-work'])
    for (const clientId of QUICK_CLIENTS) {
      vi.mocked(invoke).mockResolvedValue({ launched: true, wasRunning: false, detail: 'ok' })
      const prompt = buildContinueProjectPrompt(clientId, null, false)
      const ready = vi.fn()
      await connectClient(clientId, { launch: launchDesktop, ready })
      expect(invoke).toHaveBeenLastCalledWith('connect_mcp_client', { clientId, allowWrite: false, wakeOnly: false, prompt })
      expect(ready).toHaveBeenCalledWith(clientId, undefined, false, false)
      await launchDesktop(clientId, false, true)
      expect(invoke).toHaveBeenLastCalledWith('connect_mcp_client', { clientId, allowWrite: false, wakeOnly: true, prompt })
    }
  })
  it('首次启动与重新唤起都传完整的三行项目指令，权限和节点数跟随当前画布', async () => {
    const meta = { projectId: 'a', projectName: '未命名项目', nodeCount: 122 }
    for (const id of [...QUICK_CLIENTS, 'cursor', 'trae'] as const) {
      await launchDesktop(id, true, false, meta)
      expect(vi.mocked(invoke).mock.lastCall?.[1]).toMatchObject({
        prompt: [
          '请通过已连接的空界 Canvas MCP（共 23 项：只读 8 / 操控 15，仅当前画布）继续协助我推进项目「未命名项目」（当前画布共 122 个节点）。',
          '当前已开启「全能力操控」，可直接编排节点、连线，多张用独立节点一次并发，沿用锁定参数。',
          '请先调用 pingGateway 与 readGraph 读取当前画布精简结构，按需查 listModels / listPresets / listSkills；轮询用 readGraph 核对 hasOutput 与 naturalWidth×naturalHeight，批量成图仅用 readImage 抽检 2–3 张。',
        ].join('\n'),
      })
      const next = { ...meta, projectName: '海报 & 猫\n第二版', nodeCount: 5 }
      await launchDesktop(id, false, true, next)
      const prompt = buildContinueProjectPrompt(id, next, false)
      expect(prompt).toContain('「海报 & 猫 第二版」（当前画布共 5 个节点）')
      expect(prompt).toContain('只读观察')
      expect(prompt).not.toContain('全能力操控')
      expect(vi.mocked(invoke).mock.lastCall?.[1]).toMatchObject({ wakeOnly: true, prompt })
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
    expect(ready).toHaveBeenCalledWith('codex', 'new1', true, false)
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
