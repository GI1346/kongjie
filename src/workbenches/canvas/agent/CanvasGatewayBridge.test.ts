import { describe, expect, it, vi } from 'vitest'
import { handleCanvasGatewayTool } from './CanvasGatewayBridge'
import { MCP_ALL_TOOLS, MCP_READ_TOOLS, MCP_WRITE_TOOLS, NO_CANVAS_OPEN_ERROR, mcpCapabilitiesPayload } from './mcpToolCatalog'

function executor(opts?: { allowWrite?: boolean; canvasOpen?: boolean }) {
  return {
    allowWrite: () => opts?.allowWrite ?? false,
    isCanvasOpen: () => opts?.canvasOpen ?? true,
    capabilities: vi.fn(() => mcpCapabilitiesPayload(opts?.allowWrite ?? false, opts?.canvasOpen ?? true)),
    read: vi.fn(async (tool: string) => ({ tool, nodes: 2 })),
    write: vi.fn(async (tool: string) => ({ tool, ok: true })),
  }
}

describe('CanvasGatewayBridge · 25 项当前画布直白工具门控', () => {
  it('只读模式放行 8 项只读工具并拦截 17 项画布操控/运行工具', async () => {
    const port = executor({ allowWrite: false, canvasOpen: true })
    expect(
      await handleCanvasGatewayTool({ tool: 'readGraph', arguments: {} }, port),
    ).toEqual({
      ok: true,
      result: { tool: 'readGraph', nodes: 2 },
    })

    for (const tool of ['applyPlan', 'moveNodes', 'deleteItems', 'importLocalAsset', 'manageGroups', 'runNode', 'runGroup', 'stopRun']) {
      const blocked = await handleCanvasGatewayTool({ tool, arguments: {} }, port)
      expect(blocked.ok).toBe(false)
      expect(blocked.error).toContain('只读观察')
    }
    expect(port.read).toHaveBeenCalledTimes(1)
    expect(port.write).not.toHaveBeenCalled()
  })

  it('全能力模式放行写入工具；所有跨项目与已移除工具一律拒绝', async () => {
    const port = executor({ allowWrite: true, canvasOpen: true })
    expect(
      await handleCanvasGatewayTool({ tool: 'moveNodes', arguments: { nodeIds: ['n1'], dx: 10 } }, port),
    ).toEqual({ ok: true, result: { tool: 'moveNodes', ok: true } })

    for (const removed of [
      'list_projects',
      'create_project',
      'open_project',
      'rename_project',
      'navigate_view',
      'get_workspace_overview',
      'rememberMemory',
    ]) {
      const res = await handleCanvasGatewayTool({ tool: removed, arguments: {} }, port)
      expect(res.ok).toBe(false)
      expect(res.error).toContain('未开放')
    }
  })

  it('未打开画布页面时：pingGateway 放行，所有画布工具返回明确提示', async () => {
    const port = executor({ allowWrite: true, canvasOpen: false })
    const ping = await handleCanvasGatewayTool({ tool: 'pingGateway', arguments: {} }, port)
    expect(ping.ok).toBe(true)

    for (const tool of ['readGraph', 'readNodeDetail', 'readImage', 'getRunStatus', 'applyPlan', 'runNode', 'runGroup']) {
      const res = await handleCanvasGatewayTool({ tool, arguments: {} }, port)
      expect(res.ok).toBe(false)
      expect(res.error).toBe(NO_CANVAS_OPEN_ERROR)
    }
    expect(port.write).not.toHaveBeenCalled()
  })

  it('__capabilities 精确返回 25 项工具（只读 8 / 操控 17）', async () => {
    const port = executor({ allowWrite: false, canvasOpen: true })
    const res = await handleCanvasGatewayTool({ tool: '__capabilities', arguments: {} }, port)
    expect(res.ok).toBe(true)
    const caps = res.result as ReturnType<typeof mcpCapabilitiesPayload>
    expect(caps.tools).toHaveLength(25)
    expect(MCP_READ_TOOLS).toHaveLength(8)
    expect(MCP_WRITE_TOOLS).toHaveLength(17)
    expect(MCP_ALL_TOOLS).toHaveLength(25)
    expect(caps.denied).toHaveLength(17)
  })

  it('工具自身返回 ok=false 时，网关同步返回失败与错误文本', async () => {
    const port = {
      ...executor({ allowWrite: true, canvasOpen: true }),
      write: vi.fn(async () => ({ ok: false, problems: ['节点不存在'] })),
    }
    await expect(
      handleCanvasGatewayTool({ tool: 'moveNodes', arguments: { nodeIds: ['missing'] } }, port),
    ).resolves.toEqual({
      ok: false,
      result: { ok: false, problems: ['节点不存在'] },
      error: '节点不存在',
    })
  })
})
