import { getLaunchNotice, showLaunchNotice, type Notice } from './launchNotice'
import { watchDraft, cursorDraft } from './messageDraft'
import { describe, expect, it, vi } from 'vitest'
import { BRIDGE_CLIENTS, buildContinueProjectPrompt } from './bridgeClientCatalog'
import { invoke } from '@tauri-apps/api/core'
import { connectClient, launchDesktop, QUICK_CLIENTS } from './connectClient'
import { getAgentBridgeState, setMcpAllowWriteAndGenerate, setPrefill, shouldPrefill, setAgentBridgeProjectMeta } from '../../../state/ui/agentBridgeState'

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }))

describe('首页和画布共用 MCP', () => {
  it('六个桌面客户端启动和重新唤起只传客户端与唤起标记', async () => {
    expect(BRIDGE_CLIENTS.map(c => c.id)).not.toContain('doubao-work')
    expect(QUICK_CLIENTS).toEqual(['workbuddy', 'antigravity', 'codex', 'claude-code'])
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
        '当前已开启「全能力操控」，可直接编排节点、连线。多张生成使用独立节点一次并发提交，沿用当前锁定的中转站、模型、画质、分辨率及比例，仅覆盖我明确指定的参数。',
        '请先调用 pingGateway 与 readGraph 读取当前画布精简结构，按需查询 listModels、listPresets、listSkills。生成任务使用 getRunStatus 等待完成，使用 readGraph 核对全部产物及实际分辨率。批量成图默认使用 readImage 抽检 2–3 张，用户要求时逐张检查，禁止重复提交生成任务。',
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

describe('项目提示词草稿', () => {
  it('每个平台独立开关，Cursor 首页只传新画布，重新唤起不携带提示词', async () => {
    setPrefill('codex', false)
    expect(shouldPrefill('codex')).toBe(false)
    expect(shouldPrefill('cursor')).toBe(true)
    setPrefill('codex', true)
    setAgentBridgeProjectMeta({ projectId: 'old', projectName: '旧项目', nodeCount: 18 })
    const prompt = cursorDraft('')
    expect(prompt).toContain('未命名项目」（当前画布共 0 个节点）')
    expect(cursorDraft('other')).toBeUndefined()
    expect(cursorDraft('old')).toContain('旧项目')
    await launchDesktop('cursor', false, prompt)
    expect(invoke).toHaveBeenLastCalledWith('connect_mcp_client', { clientId: 'cursor', wakeOnly: false, cursorPrompt: prompt })
    await launchDesktop('cursor', true, prompt)
    expect(invoke).toHaveBeenLastCalledWith('connect_mcp_client', { clientId: 'cursor', wakeOnly: true })
    setAgentBridgeProjectMeta(null)
  })
  it('离开画布后丢弃待填请求，组件重挂载时只尝试一次新对话', async () => {
    vi.useFakeTimers()
    const notice: Notice = { client: 'workbuddy', project: 'p', running: true, status: 'pending' }
    showLaunchNotice(notice)
    setAgentBridgeProjectMeta({ projectId: 'p', projectName: '试验', nodeCount: 3 })
    vi.mocked(invoke).mockReset().mockResolvedValueOnce('opened').mockResolvedValue('waiting')
    watchDraft(notice)()
    const stop = watchDraft(notice)
    try {
      await vi.advanceTimersByTimeAsync(950)
      expect(invoke).toHaveBeenNthCalledWith(1, 'prefill_mcp_chat', expect.objectContaining({ newChat: true }))
      expect(invoke).toHaveBeenNthCalledWith(2, 'prefill_mcp_chat', expect.objectContaining({ newChat: false }))
      stop()
      await vi.advanceTimersByTimeAsync(13000)
      expect(getLaunchNotice()).toBeNull()
      expect(invoke).toHaveBeenCalledTimes(2)
    } finally {
      stop()
      setAgentBridgeProjectMeta(null)
      showLaunchNotice(null)
      vi.useRealTimers()
    }
  })
  it.each(['filled','occupied','failed'] as const)('重填仅操作当前项目并显示 %s', async status => {
    vi.useFakeTimers()
    const notice: Notice = { client: 'antigravity', project: 'a', running: true, status: 'pending', retry: true }
    showLaunchNotice(notice)
    vi.mocked(invoke).mockReset().mockResolvedValueOnce('waiting').mockResolvedValueOnce(status)
    const stop = watchDraft(notice)
    try {
      await vi.advanceTimersByTimeAsync(100)
      expect(invoke).not.toHaveBeenCalled()
      setAgentBridgeProjectMeta({ projectId: 'a', projectName: '花卉', nodeCount: 6 })
      await vi.advanceTimersByTimeAsync(1200)
      expect(invoke).toHaveBeenCalledTimes(2)
      expect(invoke).toHaveBeenNthCalledWith(1, 'prefill_mcp_chat', expect.objectContaining({retry:true,prompt:expect.stringContaining('花卉')}))
      expect(invoke).toHaveBeenNthCalledWith(2, 'prefill_mcp_chat', expect.objectContaining({retry:false}))
      expect(getLaunchNotice()?.status).toBe(status)
    } finally {
      stop()
      setAgentBridgeProjectMeta(null)
      showLaunchNotice(null)
      vi.useRealTimers()
    }
  })
})
