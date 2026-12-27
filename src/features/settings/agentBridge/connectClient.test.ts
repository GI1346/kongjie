import { describe, expect, it, vi } from 'vitest'
import { buildContinueProjectPrompt } from './bridgeClientCatalog'
import { invoke } from '@tauri-apps/api/core'
import { connectClient, launchDesktop, QUICK_CLIENTS } from './connectClient'
import { needsDoubaoSetup, rememberDoubaoCommand } from './doubaoConnector'
import { closeDoubaoSetup } from '../../../state/ui/agentBridgeState'
import { getAgentBridgeState, setMcpAllowWriteAndGenerate } from '../../../state/ui/agentBridgeState'

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }))

describe('首页和画布共用 MCP', () => {
  it('豆包只在确认相同路径后直启，路径变化或主动查看时重开引导', async () => {
    const values = new Map<string, string>()
    vi.stubGlobal('window', { localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    } })
    try {
      const cmd = 'C:\\空界\\resources\\canvas-mcp.cmd'
      vi.mocked(invoke).mockResolvedValue(cmd)
      expect(await needsDoubaoSetup(false)).toBe(true)
      closeDoubaoSetup()
      expect(await needsDoubaoSetup(false)).toBe(true)
      closeDoubaoSetup()
      rememberDoubaoCommand(cmd)
      expect(await needsDoubaoSetup(false)).toBe(false)
      expect(await needsDoubaoSetup(true)).toBe(true)
      closeDoubaoSetup()
      vi.mocked(invoke).mockResolvedValue('D:\\空界\\resources\\canvas-mcp.cmd')
      expect(await needsDoubaoSetup(false)).toBe(true)
    } finally {
      closeDoubaoSetup()
      vi.unstubAllGlobals()
    }
  })

  it('七个桌面客户端启动和重新唤起只传客户端与唤起标记', async () => {
    expect(QUICK_CLIENTS).toEqual(['workbuddy', 'antigravity', 'codex', 'claude-code', 'doubao-work'])
    for (const clientId of [...QUICK_CLIENTS, 'cursor', 'trae'] as const) {
      vi.mocked(invoke).mockResolvedValue({ launched: true, wasRunning: false, detail: 'ok' })
      const ready = vi.fn()
      await connectClient(clientId, { launch: launchDesktop, ready })
      expect(invoke).toHaveBeenLastCalledWith('connect_mcp_client', { clientId, wakeOnly: false })
      expect(ready).toHaveBeenCalledWith(clientId, undefined, false)
      await launchDesktop(clientId, true)
      expect(invoke).toHaveBeenLastCalledWith('connect_mcp_client', { clientId, wakeOnly: true })
    }
  })
  it('手动复制保留完整的三行项目指令，权限和节点数跟随当前画布', () => {
    const meta = { projectId: 'a', projectName: '未命名项目', nodeCount: 122 }
    for (const id of [...QUICK_CLIENTS, 'cursor', 'trae'] as const) {
      expect(buildContinueProjectPrompt(id, meta, true)).toBe([
        '请通过已连接的空界 Canvas MCP（共 23 项：只读 8 / 操控 15，仅当前画布）继续协助我推进项目「未命名项目」（当前画布共 122 个节点）。',
        '当前已开启「全能力操控」，可直接编排节点、连线，多张用独立节点一次并发，沿用锁定参数。',
        '请先调用 pingGateway 与 readGraph 读取当前画布精简结构，按需查 listModels / listPresets / listSkills；轮询用 readGraph 核对 hasOutput 与 naturalWidth×naturalHeight，批量成图仅用 readImage 抽检 2–3 张。',
      ].join('\n'))
      const next = { ...meta, projectName: '海报 & 猫\n第二版', nodeCount: 5 }
      const prompt = buildContinueProjectPrompt(id, next, false)
      expect(prompt).toContain('「海报 & 猫 第二版」（当前画布共 5 个节点）')
      expect(prompt).toContain('只读观察')
      expect(prompt).not.toContain('全能力操控')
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
    expect(launch).toHaveBeenCalledWith('codex')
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
    expect(launch).toHaveBeenLastCalledWith('cursor')
    expect(getAgentBridgeState().mcpAllowWriteAndGenerate).toBe(true)
    await expect(connectClient('more', { launch })).rejects.toThrow('手动')
    setMcpAllowWriteAndGenerate(false)
  })
})
