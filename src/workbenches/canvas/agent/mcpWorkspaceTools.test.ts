import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAllSpecs } from '../../../domain/canvas/nodeSpecs'
import { createMemoryPlatform } from '../../../platform/memory'
import { createCanvasStore, type CanvasStore } from '../../../state/workbenches/canvas/store'
import type { ChannelStore } from '../../../state/channel/channelStore'
import type { Channel } from '../../../domain/project/channel'
import {
  resetAgentBridgeStateForTests,
  setMcpAllowWriteAndGenerate,
} from '../../../state/ui/agentBridgeState'
import { createContextRepository } from '../../../state/shared/contextRepository'
import { handleCanvasGatewayTool } from './CanvasGatewayBridge'
import {
  MCP_ALL_TOOLS,
  MCP_READ_TOOLS,
  MCP_WRITE_TOOLS,
  mcpCapabilitiesPayload,
} from './mcpToolCatalog'
import { executeMcpWorkspaceReadTool } from './mcpWorkspaceReadHandlers'
import { executeMcpWorkspaceWriteTool } from './mcpWorkspaceWriteHandlers'

beforeEach(() => {
  registerAllSpecs()
  resetAgentBridgeStateForTests()
})

function makeChannelStore() {
  let recipeMemory = true
  const recipes: Record<string, { channelId: string; model: string; params: Record<string, unknown> }> = {
    image: {
      channelId: 'ch-demo',
      model: 'gpt-image-1',
      params: { mode: 'image', ratio: '1:1', quality: '2K', count: 1, apiKey: 'should-not-leak' },
    },
    chat: {
      channelId: 'ch-demo',
      model: 'gpt-4o',
      params: {},
    },
  }
  const ch: Channel = {
    id: 'ch-demo',
    name: '星云中转站',
    protocol: 'openai-compat',
    baseUrl: 'https://relay.example.invalid',
    credentialRef: 'vault-secret-never-leak',
    enabled: true,
    priority: 1,
    weight: 1,
    models: [
      { id: 'gpt-image-1', category: 'image', inputTypes: ['text', 'image'] },
      { id: 'gpt-4o', category: 'chat', inputTypes: ['text', 'image'] },
    ],
    credentialGroups: [],
  } as unknown as Channel

  const store = {
    enabledChannels: () => [ch],
    getState: () => ({ channels: [ch], recipeMemory }),
    defaultForNewNode: vi.fn(async (_node: unknown, category = 'image') => {
      const hit = recipes[category]
      return hit ? { ...hit, substituted: false } : null
    }),
    setDefaultRecipe: vi.fn(async (channelId: string, model: string, params: Record<string, unknown>) => {
      const cat = typeof params.mode === 'string' ? params.mode : 'chat'
      recipes[cat] = { channelId, model, params: { ...params } }
    }),
    setRecipeMemory: vi.fn(async (enabled: boolean) => {
      recipeMemory = enabled
    }),
  } as unknown as ChannelStore

  return store
}

function makeStore(platform = createMemoryPlatform(), projectId = 'p-ws'): CanvasStore {
  return createCanvasStore({
    platform: platform as never,
    projectId,
    debounceMs: 0,
  }) as CanvasStore
}

describe('Canvas MCP 全工作区发现与操控工具', () => {
  it('get_workspace_overview 与 capabilities 注入操作指南，并汇总工作区能力与工具总数', async () => {
    const platform = createMemoryPlatform()
    const store = makeStore(platform)
    const channels = makeChannelStore()

    const caps = mcpCapabilitiesPayload(false, true)
    expect(caps.instructions).toContain('空界全功能操作指南')
    expect(caps.tools).toHaveLength(MCP_ALL_TOOLS.length)
    expect(MCP_READ_TOOLS.length).toBe(21)
    expect(MCP_WRITE_TOOLS.length).toBe(24)

    const overview = (await executeMcpWorkspaceReadTool(
      'get_workspace_overview',
      {},
      { store, channels, platform, currentRoute: '/canvas/p-ws' },
    )) as {
      guide: string
      workspaces: { view: string }[]
      recommendedWorkflow: string[]
      counts: { readTools: number; writeTools: number; totalTools: number }
    }
    expect(overview.guide).toContain('get_workspace_overview')
    expect(overview.workspaces.map((w) => w.view)).toEqual(
      expect.arrayContaining(['canvas', 'projects', 'ecommerce', 'comic', 'skills', 'inspirations', 'history']),
    )
    expect(overview.recommendedWorkflow.length).toBeGreaterThanOrEqual(4)
    expect(overview.counts.readTools).toBe(21)
    expect(overview.counts.writeTools).toBe(24)
    expect(overview.counts.totalTools).toBe(45)
  })

  it('项目管理闭环：create_project → list_projects → rename_project → open_project', async () => {
    const platform = createMemoryPlatform()
    const channels = makeChannelStore()
    const navigate = vi.fn()

    const created = (await executeMcpWorkspaceWriteTool(
      'create_project',
      { name: '秋季新品画布', workbench: 'canvas' },
      { channels, platform, navigate },
    )) as { ok: boolean; projectId: string; route: string }
    expect(created.ok).toBe(true)
    expect(created.route).toBe(`/canvas/${created.projectId}`)
    expect(navigate).toHaveBeenCalledWith(`/canvas/${created.projectId}`)

    const listed = (await executeMcpWorkspaceReadTool(
      'list_projects',
      {},
      { channels, platform },
    )) as {
      total: number
      projects: { id: string; name: string; isActive: boolean; workbench: string }[]
    }
    expect(listed.total).toBe(1)
    expect(listed.projects[0]).toMatchObject({
      id: created.projectId,
      name: '秋季新品画布',
      workbench: 'canvas',
      isActive: true,
    })

    const renamed = (await executeMcpWorkspaceWriteTool(
      'rename_project',
      { projectId: created.projectId, name: '双十一主视觉画布' },
      { channels, platform, navigate },
    )) as { ok: boolean; name: string }
    expect(renamed.ok).toBe(true)

    const opened = (await executeMcpWorkspaceWriteTool(
      'open_project',
      { name: '双十一主视觉' },
      { channels, platform, navigate },
    )) as { ok: boolean; projectId: string; name: string }
    expect(opened.ok).toBe(true)
    expect(opened.projectId).toBe(created.projectId)
    expect(opened.name).toBe('双十一主视觉画布')
  })

  it('list_my_assets、place_asset_on_canvas、get_inspiration_detail 与 get/set_canvas_defaults 正常联动且脱敏', async () => {
    const platform = createMemoryPlatform()
    const store = makeStore(platform)
    const channels = makeChannelStore()

    // 写入一条「我的素材」、一个套件以及一条灵感缓存
    await platform.storage.put('assets', {
      id: 'hash-cat-1',
      hash: 'hash-cat-1',
      mime: 'image/png',
      bytes: new Uint8Array([137, 80, 78, 71]),
      width: 1024,
      height: 1536,
      createdAt: Date.now(),
      projectId: 'p-ws',
    })
    await platform.storage.put('assetLibrary', {
      id: 'hash-cat-1',
      hash: 'hash-cat-1',
      mime: 'image/png',
      width: 1024,
      height: 1536,
      savedAt: Date.now(),
      prompt: '赛博机械猫参考图',
      model: 'gpt-image-1',
    })
    const contextRepo = createContextRepository(platform.storage)
    await contextRepo.createKit({
      kind: 'brand',
      name: '空界品牌视觉套件',
      description: '暗黑单色品牌资产',
      assetHashes: ['hash-cat-1'],
    })
    await platform.storage.put('inspirationCache', {
      id: 'src-demo',
      sourceId: 'src-demo',
      fetchedAt: Date.now(),
      cases: [
        {
          id: 'src-demo:88',
          sourceId: 'src-demo',
          sourceName: '精选灵感源',
          title: '极简玻璃静物',
          prompt: 'minimalist glass sculpture under soft volumetric sunlight',
          imageUrl: 'https://example.invalid/glass.png',
          tags: ['静物', '光影'],
        },
      ],
    })

    const myAssets = (await executeMcpWorkspaceReadTool(
      'list_my_assets',
      {},
      { store, channels, platform },
    )) as {
      assetCount: number
      kitCount: number
      assets: { id: string; width: number; height: number }[]
      kits: { name: string }[]
    }
    expect(myAssets.assetCount).toBe(1)
    expect(myAssets.assets[0]).toMatchObject({ id: 'hash-cat-1', width: 1024, height: 1536 })
    expect(myAssets.kitCount).toBe(1)
    expect(myAssets.kits[0]?.name).toBe('空界品牌视觉套件')

    const placed = (await executeMcpWorkspaceWriteTool(
      'place_asset_on_canvas',
      { assetId: 'hash-cat-1', title: '参考机械猫', x: 200, y: 160 },
      { store, channels, platform },
    )) as { ok: boolean; nodeId: string; assetHash: string }
    expect(placed.ok).toBe(true)
    expect(placed.assetHash).toBe('hash-cat-1')
    expect(store.getSnapshot().nodes.find((n) => n.id === placed.nodeId)?.title).toBe('参考机械猫')

    const inspDetail = (await executeMcpWorkspaceReadTool(
      'get_inspiration_detail',
      { id: 'src-demo:88' },
      { store, channels, platform },
    )) as { id: string; title: string; prompt: string }
    expect(inspDetail).toMatchObject({
      id: 'src-demo:88',
      title: '极简玻璃静物',
      prompt: 'minimalist glass sculpture under soft volumetric sunlight',
    })

    const defaultsBefore = (await executeMcpWorkspaceReadTool(
      'get_canvas_defaults',
      { category: 'image' },
      { store, channels, platform },
    )) as {
      recipeMemory: boolean
      defaults: { image: { model: string; ratio: string } }
    }
    expect(JSON.stringify(defaultsBefore)).not.toContain('should-not-leak')
    expect(JSON.stringify(defaultsBefore)).not.toContain('vault-secret')
    expect(defaultsBefore.defaults.image).toMatchObject({ model: 'gpt-image-1', ratio: '1:1' })

    const updated = (await executeMcpWorkspaceWriteTool(
      'set_canvas_defaults',
      { category: 'image', model: 'gpt-image-1', ratio: '16:9', quality: '4K', count: 4, recipeMemory: false },
      { store, channels, platform },
    )) as { ok: boolean; params: { ratio: string; quality: string; count: number }; recipeMemory: boolean }
    expect(updated.ok).toBe(true)
    expect(updated.params).toMatchObject({ ratio: '16:9', quality: '4K', count: 4 })
    expect(updated.recipeMemory).toBe(false)

    const defaultsAfter = (await executeMcpWorkspaceReadTool(
      'get_canvas_defaults',
      { category: 'image' },
      { store, channels, platform },
    )) as {
      recipeMemory: boolean
      defaults: { image: { ratio: string; quality: string; count: number } }
    }
    expect(defaultsAfter.recipeMemory).toBe(false)
    expect(defaultsAfter.defaults.image).toMatchObject({ ratio: '16:9', quality: '4K', count: 4 })
  })

  it('navigate_view、focus_node、undo/redo 以及只读模式权限门控', async () => {
    const platform = createMemoryPlatform()
    const store = makeStore(platform)
    const channels = makeChannelStore()
    const navigate = vi.fn()

    const readCtx = { store, channels, platform }
    const writeCtx = { store, channels, platform, navigate }
    const executor = {
      capabilities: () => mcpCapabilitiesPayload(false),
      read: (tool: string, args: unknown) => executeMcpWorkspaceReadTool(tool, args, readCtx),
      write: (tool: string, args: unknown) => executeMcpWorkspaceWriteTool(tool, args, writeCtx),
    }

    // 只读模式：拦截写/视图/撤销操控，放行只读工具
    setMcpAllowWriteAndGenerate(false)
    for (const tool of ['create_project', 'set_canvas_defaults', 'navigate_view', 'focus_node', 'undo', 'redo']) {
      const blocked = await handleCanvasGatewayTool({ tool, arguments: {} }, executor)
      expect(blocked.ok).toBe(false)
      expect(blocked.error).toContain('只读观察')
    }
    const overviewOk = await handleCanvasGatewayTool(
      { tool: 'get_workspace_overview', arguments: {} },
      executor,
    )
    expect(overviewOk.ok).toBe(true)

    // 开启全能力操控：测试导航、focus_node 与 undo/redo
    setMcpAllowWriteAndGenerate(true)
    const navComic = await handleCanvasGatewayTool(
      { tool: 'navigate_view', arguments: { view: 'comic' } },
      executor,
    )
    expect(navComic.ok).toBe(true)
    expect(navigate).toHaveBeenCalledWith('/storyboard')

    const navInsp = await handleCanvasGatewayTool(
      { tool: 'navigate_view', arguments: { view: 'inspirations' } },
      executor,
    )
    expect(navInsp.ok).toBe(true)
    expect(navigate).toHaveBeenCalledWith('/inspiration')

    // 创建一个节点测试 focus_node 与 undo/redo
    store.beginPlan('test:create', '新建测试节点')
    store.dispatch({
      kind: 'node.create',
      projectId: 'p-ws',
      type: 'prompt',
      id: 'n-focus',
      at: { x: 300, y: 200 },
      title: '焦点节点',
      data: { text: '测试聚焦' },
    })
    store.endPlan()

    const focused = await handleCanvasGatewayTool(
      { tool: 'focus_node', arguments: { nodeId: 'n-focus' } },
      executor,
    )
    expect(focused.ok).toBe(true)
    expect(store.getSelection()).toEqual(['n-focus'])

    const undone = await handleCanvasGatewayTool(
      { tool: 'undo', arguments: { steps: 1 } },
      executor,
    )
    expect(undone.ok).toBe(true)
    expect(store.getSnapshot().nodes).toHaveLength(0)

    const redone = await handleCanvasGatewayTool(
      { tool: 'redo', arguments: { steps: 1 } },
      executor,
    )
    expect(redone.ok).toBe(true)
    expect(store.getSnapshot().nodes).toHaveLength(1)
  })
})
