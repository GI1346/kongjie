import { buildRunPlan } from '../../../features/canvas/execution/buildRunPlan'
import { groupNodes } from '../../../features/canvas/groupNodes'
import { createManualRecipes } from '../../../state/channel/channelStore/manualRecipes'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAllSpecs } from '../../../domain/canvas/nodeSpecs'
import { createMemoryPlatform } from '../../../platform/memory'
import { createCanvasStore, type CanvasStore } from '../../../state/workbenches/canvas/store'
import type { ChannelStore } from '../../../state/channel/channelStore'
import type { Channel } from '../../../domain/project/channel'
import { NO_RECIPE, resolveForNode } from '../../../domain/project/generationPreset'
import type { CanvasExecutionApi } from '../execution/CanvasExecutionProvider'
import type { SkillStoreApi } from '../../../app/providers/SkillStoreContext'
import {
  resetAgentBridgeStateForTests,
  setMcpAllowWriteAndGenerate,
} from '../../../state/ui/agentBridgeState'
import { handleCanvasGatewayTool } from './CanvasGatewayBridge'
import {
  MCP_ALL_TOOLS,
  MCP_READ_TOOLS,
  MCP_WORKSPACE_INSTRUCTIONS,
  MCP_WRITE_TOOLS,
  NO_CANVAS_OPEN_ERROR,
  mcpCapabilitiesPayload,
} from './mcpToolCatalog'
import { executeMcpReadTool } from './mcpReadHandlers'
import { executeMcpWriteTool, resetMcpInFlightRunsForTests } from './mcpWriteHandlers'
import { executeConfirmedTool } from './tools'
import { createAgentToolRecipeContext } from '../panels/AgentPanel/agentToolRecipeContext'

beforeEach(() => {
  registerAllSpecs()
  resetAgentBridgeStateForTests()
  resetMcpInFlightRunsForTests()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function makePngBytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(32)
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  sig.forEach((b, i) => {
    bytes[i] = b
  })
  const dv = new DataView(bytes.buffer)
  dv.setUint32(16, width, false)
  dv.setUint32(20, height, false)
  return bytes
}

function makeChannelStore(): ChannelStore {
  const ch65: Channel = {
    id: 'ch_builtin_65536_task',
    name: '65536 · 任务',
    protocol: '65536-task',
    baseUrl: 'https://task.65536.space',
    credentialRef: 'secret-vault-ref-do-not-leak',
    enabled: true,
    priority: 1,
    weight: 1,
    models: [
      { id: 'gemini-nano-banana-3', category: 'image', inputTypes: ['text', 'image'] },
      { id: 'seedream-5-5', category: 'image', inputTypes: ['text', 'image'] },
      { id: 'gpt-4o', category: 'chat', inputTypes: ['text', 'image'] },
    ],
    credentialGroups: [],
  } as unknown as Channel
  return {
    enabledChannels: () => [ch65],
    getState: () => ({ channels: [ch65] }),
  } as unknown as ChannelStore
}

function makeSkills(): SkillStoreApi {
  const builtin = Array.from({ length: 15 }, (_, idx) => ({
    id: `skill-${idx + 1}`,
    name: idx === 0 ? '电商主图海报构图' : `设计技能 ${idx + 1}`,
    source: 'builtin',
    category: idx === 0 ? '电商设计' : '通用',
    summary: `技能摘要 ${idx + 1}`,
    inputMode: 'text-image' as const,
    content: `完整技能指令正文 #${idx + 1}：请严格按照规范输出提示词`,
  }))
  return {
    skills: builtin,
    builtinSkills: builtin,
    userSkills: [],
    loading: false,
    reload: vi.fn(async () => undefined),
    create: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
  } as unknown as SkillStoreApi
}

function makeStore(platform = createMemoryPlatform()): CanvasStore {
  return createCanvasStore({
    platform: platform as never,
    projectId: 'p-mcp',
    debounceMs: 0,
  }) as CanvasStore
}

function makeExec(): CanvasExecutionApi {
  return {
    runNode: vi.fn(async () => undefined),
    runGroup: vi.fn(async () => undefined),
    cancel: vi.fn(),
    nodeStateOf: () => undefined,
    nodeStates: new Map(),
    isRunning: false,
    appendRecord: vi.fn(async () => undefined),
    completeText: vi.fn(async () => 'ok'),
  }
}

describe('Canvas MCP 23 项当前画布直白工具', () => {
  it('tools/list 精确暴露 23 项（只读 8 + 操控 15），applyPlan/updateNode 精确 Schema 对齐自带 Agent', () => {
    const caps = mcpCapabilitiesPayload(true, true)
    expect(caps.tools).toHaveLength(23)
    expect(MCP_READ_TOOLS).toHaveLength(8)
    expect(MCP_WRITE_TOOLS).toHaveLength(15)
    expect(MCP_ALL_TOOLS).toHaveLength(23)
    expect(MCP_WORKSPACE_INSTRUCTIONS.length).toBeLessThanOrEqual(500)
    expect(MCP_WORKSPACE_INSTRUCTIONS).toContain('readGraph')
    expect(MCP_WORKSPACE_INSTRUCTIONS).toContain('hasOutput')
    expect(MCP_WORKSPACE_INSTRUCTIONS).toContain('readImage')
    expect(MCP_WORKSPACE_INSTRUCTIONS).toContain('getRunStatus')
    expect(MCP_WORKSPACE_INSTRUCTIONS).toContain('45 秒')
    expect(MCP_WORKSPACE_INSTRUCTIONS).toContain('sleep')
    expect(MCP_WORKSPACE_INSTRUCTIONS).toContain('attach')
    expect(MCP_WORKSPACE_INSTRUCTIONS).toContain('edges')
    expect(MCP_WORKSPACE_INSTRUCTIONS).toContain('data.prompt')
    expect(MCP_WORKSPACE_INSTRUCTIONS).toContain('已出图')

    const applyPlanSchema = caps.tools.find((t) => t.name === 'applyPlan')?.inputSchema as {
      properties?: {
        nodes?: { items?: { properties?: Record<string, unknown>; required?: string[] } }
        edges?: { items?: { properties?: Record<string, unknown>; required?: string[] } }
        attach?: { items?: { properties?: Record<string, unknown>; required?: string[] } }
      }
    }
    expect(Object.keys(applyPlanSchema?.properties?.nodes?.items?.properties ?? {}).sort()).toEqual([
      'data', 'localId', 'order', 'title', 'type',
    ])
    expect(Object.keys(applyPlanSchema?.properties?.edges?.items?.properties ?? {}).sort()).toEqual([
      'source', 'sourcePort', 'target', 'targetPort',
    ])
    expect(Object.keys(applyPlanSchema?.properties?.attach?.items?.properties ?? {}).sort()).toEqual([
      'existingNodeId', 'localId',
    ])

    const updateNodeSchema = caps.tools.find((t) => t.name === 'updateNode')?.inputSchema as {
      properties?: Record<string, unknown>
    }
    expect(updateNodeSchema?.properties?.resolution).toEqual({ type: 'string' })
    expect(updateNodeSchema?.properties?.ratio).toEqual({ type: 'string' })

    const runStatusSchema = caps.tools.find((t) => t.name === 'getRunStatus')?.inputSchema as {
      properties?: Record<string, unknown>
    }
    expect(runStatusSchema?.properties?.waitSec).toEqual({
      type: 'integer',
      minimum: 0,
      maximum: 55,
      default: 45,
    })

    const names = caps.tools.map((t) => t.name)
    expect(names).toEqual([
      'pingGateway',
      'readGraph',
      'readNodeDetail',
      'readImage',
      'getRunStatus',
      'listModels',
      'listPresets',
      'listSkills',
      'applyPlan',
      'updateNode',
      'renameNode',
      'moveNodes',
      'resizeNodes',
      'arrangeNodes',
      'connectNodes',
      'deleteItems',
      'importLocalAsset',
      'compareNodes',
      'sliceImage',
      'splitGrid',
      'runNode',
      'runFrom',
      'stopRun',
    ])
    for (const forbidden of [
      'manageGroups', 'runGroup', 'list_projects',
      'create_project',
      'open_project',
      'rename_project',
      'navigate_view',
      'get_workspace_overview',
      'deleteNodes',
      'deleteEdges',
    ]) {
      expect(names).not.toContain(forbidden)
    }
  })

  it('未打开画布页面时：pingGateway 返回 canvasOpen=false，画布工具统一返回明确提示', async () => {
    const store = makeStore()
    const channels = makeChannelStore()
    const ctx = { store, channels, canvasOpen: false, projectName: null }
    const executor = {
      isCanvasOpen: () => false,
      allowWrite: () => true,
      capabilities: () => mcpCapabilitiesPayload(true, false),
      read: (tool: string, args: unknown) => executeMcpReadTool(tool, args, ctx),
      write: (tool: string, args: unknown) => executeMcpWriteTool(tool, args, ctx),
    }

    const ping = await handleCanvasGatewayTool({ tool: 'pingGateway', arguments: {} }, executor)
    expect(ping.ok).toBe(true)
    expect(ping.result).toMatchObject({ ok: true, canvasOpen: false, projectId: null, projectName: null })

    for (const tool of ['readGraph', 'readNodeDetail', 'readImage', 'getRunStatus', 'applyPlan', 'runNode']) {
      const res = await handleCanvasGatewayTool({ tool, arguments: {} }, executor)
      expect(res.ok).toBe(false)
      expect(res.error).toBe(NO_CANVAS_OPEN_ERROR)
    }
  })

  it('readGraph 在 120 节点大画布下默认 limit=100 分页返回 totalNodes/hasMore/nextOffset，并支持 offset 与 group/selection 筛选', async () => {
    const store = makeStore()
    const channels = makeChannelStore()
    for (let i = 0; i < 120; i += 1) {
      store.dispatch({
        kind: 'node.create',
        projectId: 'p-mcp',
        id: `n-${i + 1}`,
        type: 'generation',
        at: { x: (i % 10) * 260, y: Math.floor(i / 10) * 260 },
        title: `镜头 ${i + 1}`,
        data: {
          mode: 'image',
          prompt: `非常长的提示词内容 ${'详细画面描述'.repeat(30)}`,
          assetHash: i < 20 ? `hash-${i + 1}` : undefined,
          naturalSize: i < 20 ? { width: 2048, height: 1536 } : undefined,
          generationHistory: [{ assetHash: `hist-${i}`, createdAt: Date.now() }],
        },
      })
    }

    // 第 1 页：默认 limit=100
    const page1 = (await executeMcpReadTool('readGraph', {}, { store, channels, projectName: '120节点大画布' })) as {
      totalNodes: number
      returnedNodes: number
      offset: number
      limit: number
      hasMore: boolean
      nextOffset: number | null
      truncated: boolean
      nodes: Record<string, unknown>[]
      groups: unknown[]
      edges: unknown[]
    }
    expect(page1.totalNodes).toBe(120)
    expect(page1.returnedNodes).toBe(100)
    expect(page1.offset).toBe(0)
    expect(page1.limit).toBe(100)
    expect(page1.hasMore).toBe(true)
    expect(page1.nextOffset).toBe(100)
    expect(page1.truncated).toBe(true)
    expect(page1.nodes).toHaveLength(100)

    const first = page1.nodes[0]!
    expect(Object.keys(first).sort()).toEqual([
      'filePath',
      'hasOutput',
      'id',
      'naturalHeight',
      'naturalWidth',
      'parentId',
      'status',
      'title',
      'type',
    ])
    expect(first).toMatchObject({
      id: 'n-1',
      title: '镜头 1',
      type: 'generation',
      hasOutput: true,
      naturalWidth: 2048,
      naturalHeight: 1536,
      filePath: null,
      parentId: null,
    })
    expect('prompt' in first).toBe(false)
    expect('generationHistory' in first).toBe(false)

    // 第 2 页：按 nextOffset=100 拉取剩余 20 节点
    const page2 = (await executeMcpReadTool(
      'readGraph',
      { offset: page1.nextOffset },
      { store, channels, projectName: '120节点大画布' },
    )) as typeof page1
    expect(page2.totalNodes).toBe(120)
    expect(page2.returnedNodes).toBe(20)
    expect(page2.offset).toBe(100)
    expect(page2.hasMore).toBe(false)
    expect(page2.nextOffset).toBeNull()
    expect(page2.nodes[0]?.id).toBe('n-101')
    expect(page2.nodes[19]?.id).toBe('n-120')

    // scope='group' 与 groupId 筛选
    const groupId = groupNodes(store, ['n-1', 'n-2', 'n-3'], '首屏组')
    expect(groupId).toBeTruthy()
    const groupScoped = (await executeMcpReadTool(
      'readGraph',
      { scope: 'group', groupId },
      { store, channels },
    )) as typeof page1
    expect(groupScoped.totalNodes).toBe(3)
    expect(groupScoped.hasMore).toBe(false)
    expect(groupScoped.nextOffset).toBeNull()
    expect(groupScoped.nodes.map((n) => n.id).sort()).toEqual(['n-1', 'n-2', 'n-3'])

    // scope='selection' 筛选
    store.setSelection(['n-5', 'n-6'])
    const selScoped = (await executeMcpReadTool(
      'readGraph',
      { scope: 'selection' },
      { store, channels },
    )) as typeof page1
    expect(selScoped.totalNodes).toBe(2)
    expect(selScoped.hasMore).toBe(false)
    expect(selScoped.nextOffset).toBeNull()
    expect(selScoped.nodes.map((n) => n.id).sort()).toEqual(['n-5', 'n-6'])
  })

  it('readImage 返回原图真实尺寸元数据并默认压缩至长边 <= 640px JPEG(0.78)；fullRes=true 返回原图', async () => {
    const platform = createMemoryPlatform()
    const origBytes = makePngBytes(2560, 1440)
    await platform.storage.put('assets', {
      id: 'img-4k',
      hash: 'img-4k',
      mime: 'image/png',
      bytes: origBytes,
      createdAt: Date.now(),
      projectId: 'p-mcp',
    })
    const platformWithAdmin = {
      ...platform,
      storageAdmin: { dataDir: vi.fn(async () => 'D:\\KongjieData') },
    }
    const store = makeStore(platform)
    store.dispatch({
      kind: 'node.create',
      projectId: 'p-mcp',
      id: 'n-img',
      type: 'generation',
      at: { x: 0, y: 0 },
      title: '高清主图',
      data: {
        mode: 'image',
        prompt: '赛博城市全景',
        assetHash: 'img-4k',
        assetMime: 'image/png',
        naturalSize: { width: 2560, height: 1440 },
      },
    })

    const convertSpy = vi.fn(async (opts: { type: string; quality: number }) => {
      expect(opts.type).toBe('image/jpeg')
      expect(opts.quality).toBe(0.78)
      return new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' })
    })
    const createdCanvasSizes: { w: number; h: number }[] = []
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 640, height: 360, close: vi.fn() })),
    )
    vi.stubGlobal(
      'OffscreenCanvas',
      class FakeOffscreenCanvas {
        constructor(w: number, h: number) {
          createdCanvasSizes.push({ w, h })
        }
        getContext() {
          return { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() }
        }
        convertToBlob = convertSpy
      },
    )

    const ctx = { store, channels: makeChannelStore(), platform: platformWithAdmin as never }

    // 1. 默认压缩：长边 <= 640px JPEG(0.78)，元数据仍为原图 2560×1440 与磁盘文件路径
    const thumb = (await executeMcpReadTool('readImage', { nodeId: 'n-img' }, ctx)) as {
      naturalWidth: number
      naturalHeight: number
      mime: string
      filePath: string
      compressed: boolean
      previewWidth: number
      previewHeight: number
      previewMime: string
      dataUrl: string
    }
    expect(thumb).toMatchObject({
      naturalWidth: 2560,
      naturalHeight: 1440,
      mime: 'image/png',
      compressed: true,
      previewWidth: 640,
      previewHeight: 360,
      previewMime: 'image/jpeg',
    })
    expect(thumb.filePath).toContain('D:\\KongjieData')
    expect(thumb.filePath).toContain('img-4k.png')
    expect(thumb.dataUrl.startsWith('data:image/jpeg;base64,')).toBe(true)
    expect(createdCanvasSizes[0]).toEqual({ w: 640, h: 360 })

    // 2. fullRes=true 返回原图，不压缩
    const full = (await executeMcpReadTool('readImage', { nodeId: 'n-img', fullRes: true }, ctx)) as {
      naturalWidth: number
      naturalHeight: number
      compressed: boolean
      previewWidth: number
      previewHeight: number
      previewMime: string
      dataUrl: string
    }
    expect(full).toMatchObject({
      naturalWidth: 2560,
      naturalHeight: 1440,
      compressed: false,
      previewWidth: 2560,
      previewHeight: 1440,
      previewMime: 'image/png',
    })
    expect(full.dataUrl.startsWith('data:image/png;base64,')).toBe(true)

    // 3. readNodeDetail 返回完整提示词、真实像素与磁盘路径
    const detail = (await executeMcpReadTool('readNodeDetail', { nodeId: 'n-img' }, ctx)) as {
      prompt: string
      naturalWidth: number
      naturalHeight: number
      filePath: string
    }
    expect(detail).toMatchObject({
      prompt: '赛博城市全景',
      naturalWidth: 2560,
      naturalHeight: 1440,
    })
    expect(detail.filePath).toContain('img-4k.png')
  })

  it('listModels 脱敏并透出 8K/分层/Seedream 5.5；listPresets；listSkills 默认 limit=10 及传 skillId 返回完整详情', async () => {
    const ctx = { store: makeStore(), channels: makeChannelStore(), skills: makeSkills() }

    const modelsRes = (await executeMcpReadTool('listModels', { mode: 'image' }, ctx)) as {
      models: { model: string; capabilities: Record<string, unknown> }[]
    }
    const serialized = JSON.stringify(modelsRes)
    expect(serialized).not.toContain('secret-vault-ref')
    expect(serialized).not.toContain('credentialRef')
    expect(modelsRes.models.find((m) => m.model === 'gemini-nano-banana-3')?.capabilities).toMatchObject({
      sizes: ['1K', '2K', '4K', '8K'],
      supportsLayering: true,
      supportsRasterLayer: true,
      supportsSvgLayer: true,
    })
    expect(modelsRes.models.find((m) => m.model === 'seedream-5-5')?.capabilities).toMatchObject({
      sizes: ['1.5K', '2K', '3K'],
      supportsLayering: false,
    })

    const presetsRes = (await executeMcpReadTool('listPresets', {}, ctx)) as { count: number }
    expect(presetsRes.count).toBeGreaterThan(0)

    const skillsPage = (await executeMcpReadTool('listSkills', {}, ctx)) as {
      total: number
      skills: Record<string, unknown>[]
    }
    expect(skillsPage.total).toBe(15)
    expect(skillsPage.skills).toHaveLength(10)
    expect('content' in skillsPage.skills[0]!).toBe(false)

    const skillDetail = (await executeMcpReadTool('listSkills', { skillId: 'skill-1' }, ctx)) as {
      skillId: string
      content: string
    }
    expect(skillDetail.skillId).toBe('skill-1')
    expect(skillDetail.content).toContain('完整技能指令正文 #1')
  })

  it('编排全链路：applyPlan(8K/分层/Seedream/customSize/默认count=1) → updateNode → compareNodes → sliceImage → splitGrid → 只读门控', async () => {
    const platform = createMemoryPlatform()
    const origBytes = makePngBytes(200, 200)
    await platform.storage.put('assets', {
      id: 'h-left',
      hash: 'h-left',
      mime: 'image/png',
      bytes: origBytes,
      createdAt: Date.now(),
      projectId: 'p-mcp',
    })
    await platform.storage.put('assets', {
      id: 'h-right',
      hash: 'h-right',
      mime: 'image/png',
      bytes: origBytes,
      createdAt: Date.now(),
      projectId: 'p-mcp',
    })
    const store = makeStore(platform)
    const channels = makeChannelStore()
    const exec = makeExec()
    const ctx = { store, channels, execution: exec, skills: makeSkills(), platform }

    // 1. 只读模式下所有写入工具被拦截
    setMcpAllowWriteAndGenerate(false)
    const gwExecutor = {
      isCanvasOpen: () => true,
      capabilities: () => mcpCapabilitiesPayload(false, true),
      read: (tool: string, args: unknown) => executeMcpReadTool(tool, args, ctx),
      write: (tool: string, args: unknown) => executeMcpWriteTool(tool, args, ctx),
    }
    const blocked = await handleCanvasGatewayTool(
      { tool: 'applyPlan', arguments: { nodes: [{ localId: 'g1', type: 'generation', prompt: 'x' }] } },
      gwExecutor,
    )
    expect(blocked.ok).toBe(false)
    expect(blocked.error).toContain('只读观察')

    // 2. 开启全能力：applyPlan 批量建节点 + 连线
    setMcpAllowWriteAndGenerate(true)
    const planRes = (await executeMcpWriteTool(
      'applyPlan',
      {
        summary: '香蕉3 8K + Seedream 5.5',
        nodes: [
          {
            localId: 'nb3',
            type: 'generation',
            title: '香蕉3 8K SVG',
            model: 'gemini-nano-banana-3',
            quality: '8K',
            outputMode: 'svg_layer',
            background: 'transparent',
            prompt: '矢量品牌海报',
          },
          {
            localId: 'sd55',
            type: 'generation',
            title: 'Seedream 3K',
            model: 'seedream-5-5',
            quality: '3K',
            prompt: '电影感主视觉',
          },
        ],
        edges: [],
      },
      ctx,
    )) as { ok: boolean; createdNodeIds: string[]; resolvedNodes: { localId: string; nodeId: string }[] }
    expect(planRes.ok).toBe(true)
    const nb3Id = planRes.resolvedNodes.find((n) => n.localId === 'nb3')!.nodeId
    const sd55Id = planRes.resolvedNodes.find((n) => n.localId === 'sd55')!.nodeId
    expect(store.getSnapshot().nodes.find((n) => n.id === nb3Id)?.data).toMatchObject({
      resolution: '8k',
      outputMode: 'svg_layer',
      background: 'transparent',
      count: 1,
    })
    expect(store.getSnapshot().nodes.find((n) => n.id === sd55Id)?.data).toMatchObject({
      resolution: '3k',
      count: 1,
    })

    // Seedream 5.5 禁止分层
    const badLayer = (await executeMcpWriteTool(
      'updateNode',
      { nodeId: sd55Id, outputMode: 'svg_layer' },
      ctx,
    )) as { ok: boolean; error: string }
    expect(badLayer.ok).toBe(false)
    expect(badLayer.error).toContain('seedream-5-5')

    // connectNodes
    expect((await executeMcpWriteTool('connectNodes', { sourceId: nb3Id, targetId: sd55Id }, ctx)) as { ok: boolean }).toMatchObject({ ok: true })
    for (const tool of ['manageGroups', 'runGroup']) {
      expect(await executeMcpWriteTool(tool, { nodeIds: [nb3Id, sd55Id] }, ctx)).toMatchObject({ ok: false })
    }
    for (const plan of [{ nodes: [{ type: 'group' }] }, { groupTitle: 'test', nodes: [{ type: 'prompt', text: 'a' }] }]) {
      expect(await executeMcpWriteTool('applyPlan', plan, ctx)).toMatchObject({ ok: false })
    }

    // 给两个节点挂图用于 compareNodes / sliceImage / splitGrid
    store.dispatch({ kind: 'node.updateData', id: nb3Id, patch: { assetHash: 'h-left', assetMime: 'image/png' } })
    store.dispatch({ kind: 'node.updateData', id: sd55Id, patch: { assetHash: 'h-right', assetMime: 'image/png' } })

    const compared = (await executeMcpWriteTool(
      'compareNodes',
      { leftNodeId: nb3Id, rightNodeId: sd55Id },
      ctx,
    )) as { ok: boolean; compareNodeId: string }
    expect(compared.ok).toBe(true)
    expect(store.getSnapshot().nodes.find((n) => n.id === compared.compareNodeId)?.type).toBe('compare')

    // Mock createImageBitmap + document.createElement('canvas') for sliceImage & splitGrid
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 200, height: 200, close: vi.fn() })),
    )
    vi.stubGlobal('document', {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: vi.fn(), clearRect: vi.fn() }),
        toBlob: (cb: (b: Blob) => void) =>
          cb(new Blob([new Uint8Array(origBytes)], { type: 'image/png' })),
      }),
    })

    const sliced = (await executeMcpWriteTool(
      'sliceImage',
      { nodeId: nb3Id, mode: 'crop', rect: { x: 0, y: 0, w: 100, h: 100 } },
      ctx,
    )) as { ok: boolean; nodeId?: string }
    expect(sliced.ok).toBe(true)
    expect(sliced.nodeId).toBeTruthy()

    const split = (await executeMcpWriteTool(
      'splitGrid',
      { nodeId: nb3Id, rows: 2, cols: 2 },
      ctx,
    )) as { ok: boolean; nodeIds?: string[] }
    expect(split.ok).toBe(true)
    expect(split.nodeIds).toHaveLength(4)

    // importLocalAsset：图片（filePath + PNG 尺寸解析）、视频（base64）、音频（base64），支持 Ctrl+Z
    const importedImg = (await executeMcpWriteTool(
      'importLocalAsset',
      { filePath: 'D:\\素材\\封面.png' },
      { ...ctx, readLocalFile: vi.fn(async () => origBytes) },
    )) as { ok: boolean; nodeId: string; mime: string; mediaKind: string; naturalWidth: number; naturalHeight: number }
    expect(importedImg).toMatchObject({
      ok: true,
      mime: 'image/png',
      mediaKind: 'image',
      naturalWidth: 200,
      naturalHeight: 200,
    })
    expect(store.getSnapshot().nodes.find((n) => n.id === importedImg.nodeId)?.title).toBe('封面')

    const importedVideo = (await executeMcpWriteTool(
      'importLocalAsset',
      { base64: btoa('fake-mp4-bytes'), mime: 'video/mp4', title: '片头视频' },
      ctx,
    )) as { ok: boolean; nodeId: string; mime: string; mediaKind: string }
    expect(importedVideo).toMatchObject({ ok: true, mime: 'video/mp4', mediaKind: 'video' })
    expect(store.getSnapshot().nodes.find((n) => n.id === importedVideo.nodeId)?.data).toMatchObject({
      mode: 'video',
      assetMime: 'video/mp4',
      assetOrigin: 'upload',
    })

    const importedAudio = (await executeMcpWriteTool(
      'importLocalAsset',
      { base64: `data:audio/mpeg;base64,${btoa('fake-mp3-bytes')}`, title: '配乐' },
      ctx,
    )) as { ok: boolean; nodeId: string; mime: string; mediaKind: string }
    expect(importedAudio).toMatchObject({ ok: true, mime: 'audio/mpeg', mediaKind: 'audio' })
    expect(store.getSnapshot().nodes.find((n) => n.id === importedAudio.nodeId)?.data).toMatchObject({
      assetMime: 'audio/mpeg',
      assetOrigin: 'upload',
    })

    // deleteItems 同时删除节点与连线，并支持 Ctrl+Z 一次撤销
    const edgeToDel = store.getSnapshot().edges[0]!
    const deleted = (await executeMcpWriteTool(
      'deleteItems',
      { nodeIds: [importedAudio.nodeId], edgeIds: [edgeToDel.id] },
      ctx,
    )) as { ok: boolean; deletedNodeIds: string[]; deletedEdgeIds: string[] }
    expect(deleted).toEqual({
      ok: true,
      deletedNodeIds: [importedAudio.nodeId],
      deletedEdgeIds: [edgeToDel.id],
    })
    expect(store.getSnapshot().nodes.some((n) => n.id === importedAudio.nodeId)).toBe(false)
    expect(store.getSnapshot().edges.some((e) => e.id === edgeToDel.id)).toBe(false)
    store.undo()
    expect(store.getSnapshot().nodes.some((n) => n.id === importedAudio.nodeId)).toBe(true)
    expect(store.getSnapshot().edges.some((e) => e.id === edgeToDel.id)).toBe(true)
  })

  it('runNode 批量并发、防重入、独立停止', async () => {
    const store = makeStore()
    const channels = makeChannelStore()
    const nodeStates = new Map<string, { kind: 'queued' | 'running' | 'succeeded' | 'failed' }>()
    const exec: CanvasExecutionApi = {
      runNode: vi.fn(async (id: string) => {
        nodeStates.set(id, { kind: 'running' })
        return undefined
      }),
      runGroup: vi.fn(),
      cancel: vi.fn((id: string) => {
        nodeStates.delete(id)
      }),
      nodeStateOf: (id: string) => nodeStates.get(id) as never,
      nodeStates: nodeStates as never,
      isRunning: false,
      appendRecord: vi.fn(async () => undefined),
      completeText: vi.fn(async () => 'ok'),
    }
    const ctx = { store, channels, execution: exec }

    store.dispatch({
      kind: 'node.create',
      projectId: 'p-mcp',
      id: 'p-static',
      type: 'prompt',
      at: { x: 0, y: 0 },
      title: '纯静态词',
      data: { text: '背景风格词' },
    })
    store.dispatch({
      kind: 'node.create',
      projectId: 'p-mcp',
      id: 'g-a',
      type: 'generation',
      at: { x: 300, y: 0 },
      title: '镜头 A',
      data: { mode: 'image', prompt: '画面 A', channelId: 'ch_builtin_65536_task', model: 'gemini-nano-banana-3', count: 1 },
    })
    store.dispatch({
      kind: 'node.create',
      projectId: 'p-mcp',
      id: 'g-b',
      type: 'generation',
      at: { x: 300, y: 300 },
      title: '镜头 B',
      data: { mode: 'image', prompt: '画面 B', channelId: 'ch_builtin_65536_task', model: 'seedream-5-5', count: 1 },
    })

    const args = { nodeIds: ['g-a', 'g-b'] }
    expect(await executeMcpWriteTool('runNode', args, ctx)).toMatchObject({ status: 'started' })
    expect(exec.runNode).toHaveBeenCalledTimes(2)
    expect(await executeMcpWriteTool('runNode', args, ctx)).toMatchObject({ status: 'already_running' })
    expect(exec.runNode).toHaveBeenCalledTimes(2)
    expect(await executeMcpWriteTool('stopRun', { nodeId: 'g-b' }, ctx)).toMatchObject({ stopped: 'g-b' })
    expect(exec.cancel).toHaveBeenCalledWith('g-b')
    expect(nodeStates.has('g-a')).toBe(true)
    expect(exec.runGroup).not.toHaveBeenCalled()
  })

  it('Agnes 全模型能力透出 listModels，且 applyPlan 正常创建 generation(mode="video") 节点并校验视频规格', async () => {
    const store = makeStore()
    const agnesChannel = {
      id: 'ch-agnes',
      name: 'Agnes',
      protocol: 'agnes',
      baseUrl: 'https://apihub.agnes-ai.com/v1',
      enabled: true,
      models: [
        { id: 'agnes-3.0-pro', category: 'chat', inputTypes: ['text', 'image'] },
        { id: 'agnes-image-2.5-flash', category: 'image', inputTypes: ['text', 'image'] },
        { id: 'agnes-video-2.5-flash', category: 'video', inputTypes: ['text', 'image'] },
        { id: 'agnes-video-3.0-preview', category: 'video', inputTypes: ['text'] },
      ],
      modelCache: [],
    } as unknown as Channel
    const channels = {
      enabledChannels: () => [agnesChannel],
      getState: () => ({ channels: [agnesChannel], recipeMemory: {}, modelDisplayNames: {} }),
    } as unknown as ChannelStore

    const listed = (await executeMcpReadTool('listModels', {}, { store, channels })) as {
      models: { model: string; mode: string; capabilities: Record<string, unknown> }[]
    }
    const agnesImg = listed.models.find((m) => m.model === 'agnes-image-2.5-flash')
    expect(agnesImg?.capabilities).toMatchObject({ sizes: ['1K', '2K', '3K', '4K'], maxCount: 20 })
    const agnesVid25f = listed.models.find((m) => m.model === 'agnes-video-2.5-flash')
    expect(agnesVid25f?.capabilities).toMatchObject({
      sizes: ['720P'],
      seconds: { min: 4, max: 12, default: 5 },
    })
    const agnesVid30 = listed.models.find((m) => m.model === 'agnes-video-3.0-preview')
    expect(agnesVid30?.capabilities).toMatchObject({
      sizes: ['1080P'],
      modes: ['text'],
    })

    // applyPlan 创建 generation(mode="video") 节点
    const planRes = (await executeMcpWriteTool(
      'applyPlan',
      {
        summary: 'Agnes 视频节点测试',
        nodes: [
          {
            localId: 'v1',
            type: 'generation',
            mode: 'video',
            title: 'Agnes 2.5 Flash 视频',
            model: 'agnes-video-2.5-flash',
            size: '720P',
            seconds: '6',
            ratio: '16:9',
            videoMode: 'keyframe',
            prompt: '无人机航拍海湾',
          },
          {
            localId: 'v2',
            type: 'generation',
            mode: 'video',
            title: 'Agnes 3.0 Preview 视频',
            model: 'agnes-video-3.0-preview',
            seconds: 5,
            ratio: '21:9',
            prompt: '雪山云海延时',
          },
        ],
        edges: [],
      },
      { store, channels },
    )) as { ok: boolean; resolvedNodes: { localId: string; nodeId: string }[] }
    expect(planRes.ok).toBe(true)
    const v1 = store.getSnapshot().nodes.find(
      (n) => n.id === planRes.resolvedNodes.find((r) => r.localId === 'v1')!.nodeId,
    )
    expect(v1?.type).toBe('generation')
    expect(v1?.data).toMatchObject({
      mode: 'video',
      model: 'agnes-video-2.5-flash',
      size: '720P',
      durationSec: 6,
      ratio: '16:9',
      videoMode: 'first-last-frame',
    })
    const v2 = store.getSnapshot().nodes.find(
      (n) => n.id === planRes.resolvedNodes.find((r) => r.localId === 'v2')!.nodeId,
    )
    expect(v2?.data).toMatchObject({
      mode: 'video',
      model: 'agnes-video-3.0-preview',
      size: '1080P',
      durationSec: 5,
      ratio: '21:9',
    })

    // agnes-video-3.0-preview 仅支持 text 模式，传入 keyframe 应拒绝
    const badMode = (await executeMcpWriteTool(
      'updateNode',
      { nodeId: v2!.id, videoMode: 'keyframe' },
      { store, channels },
    )) as { ok: boolean; error: string }
    expect(badMode.ok).toBe(false)
    expect(badMode.error).toContain('agnes-video-3.0-preview')
  })

  it('readGraph 精简节点摘要为已有成图同步返回本地磁盘 filePath，且单次调用仅查一次 dataDir', async () => {
    const platform = createMemoryPlatform()
    const dataDirSpy = vi.fn(async () => 'D:\\KongjieData')
    const platformWithAdmin = {
      ...platform,
      storageAdmin: { dataDir: dataDirSpy },
    }
    const store = makeStore(platform)
    store.dispatch({
      kind: 'node.create',
      projectId: 'p-mcp',
      id: 'n-img-1',
      type: 'generation',
      at: { x: 0, y: 0 },
      title: '成图 A',
      data: {
        mode: 'image',
        assetHash: 'ab123456',
        assetMime: 'image/png',
        naturalSize: { width: 1024, height: 1024 },
      },
    })
    store.dispatch({
      kind: 'node.create',
      projectId: 'p-mcp',
      id: 'n-vid-1',
      type: 'generation',
      at: { x: 300, y: 0 },
      title: '成片 B',
      data: {
        mode: 'video',
        assetHash: 'cd987654',
        assetMime: 'video/mp4',
        naturalSize: { width: 1280, height: 720 },
      },
    })
    store.dispatch({
      kind: 'node.create',
      projectId: 'p-mcp',
      id: 'n-empty',
      type: 'generation',
      at: { x: 600, y: 0 },
      title: '未出图',
      data: { mode: 'image', prompt: '待生成' },
    })

    const res = (await executeMcpReadTool(
      'readGraph',
      {},
      { store, channels: makeChannelStore(), platform: platformWithAdmin as never },
    )) as {
      nodes: {
        id: string
        hasOutput: boolean
        naturalWidth: number | null
        naturalHeight: number | null
        filePath: string | null
      }[]
    }

    expect(dataDirSpy).toHaveBeenCalledTimes(1)
    expect(res.nodes.find((n) => n.id === 'n-img-1')).toMatchObject({
      hasOutput: true,
      naturalWidth: 1024,
      naturalHeight: 1024,
      filePath: 'D:\\KongjieData\\media\\images\\ab\\ab123456.png',
    })
    expect(res.nodes.find((n) => n.id === 'n-vid-1')).toMatchObject({
      hasOutput: true,
      naturalWidth: 1280,
      naturalHeight: 720,
      filePath: 'D:\\KongjieData\\media\\videos\\cd\\cd987654.mp4',
    })
    expect(res.nodes.find((n) => n.id === 'n-empty')).toMatchObject({
      hasOutput: false,
      naturalWidth: null,
      naturalHeight: null,
      filePath: null,
    })
  })

  it('recipeCache 记忆优先于 enabled[0]：listModels / 空画布 MCP applyPlan / 渠道容错匹配 / 自带 Agent 显式指定渠道不被覆盖', async () => {
    const chAgnes: Channel = {
      id: 'ch_agnes',
      name: 'Agnes',
      protocol: 'agnes',
      baseUrl: 'https://apihub.agnes-ai.com/v1',
      enabled: true,
      priority: 1,
      weight: 1,
      models: [
        { id: 'agnes-image-2.5-flash', category: 'image', inputTypes: ['text', 'image'] },
        { id: 'shared-image-model', category: 'image', inputTypes: ['text'] },
        { id: 'agnes-video-2.5-flash', category: 'video', inputTypes: ['text'] },
      ],
      credentialGroups: [],
    } as unknown as Channel
    const ch65535: Channel = {
      id: 'ch_65535_task',
      name: '65535 · 任务专用',
      protocol: '65536-task',
      baseUrl: 'https://task.65535.space',
      enabled: true,
      priority: 2,
      weight: 1,
      models: [
        { id: 'gemini-nano-banana-3', category: 'image', inputTypes: ['text', 'image'] },
        { id: 'shared-image-model', category: 'image', inputTypes: ['text'] },
      ],
      credentialGroups: [],
    } as unknown as Channel

    const enabled = [chAgnes, ch65535]
    const channels = {
      enabledChannels: () => enabled,
      getState: () => ({ channels: enabled }),
      defaultForNewNode: vi.fn(async (_node: unknown, category?: string) => {
        if (category === 'image') {
          return {
            channelId: 'ch_65535_task',
            model: 'gemini-nano-banana-3',
            params: {},
            substituted: false,
          }
        }
        return null
      }),
    } as unknown as ChannelStore

    const store = makeStore()
    const ctx = { store, channels }

    // 1. listModels：记忆中的 65535 模型标为 isDefault: true，而非 enabled[0] 的 Agnes
    const listed = (await executeMcpReadTool('listModels', { mode: 'image' }, ctx)) as {
      models: { channelId: string; model: string; isDefault: boolean }[]
    }
    expect(listed.models.find((m) => m.channelId === 'ch_65535_task' && m.model === 'gemini-nano-banana-3')?.isDefault).toBe(true)
    expect(listed.models.find((m) => m.channelId === 'ch_agnes' && m.model === 'agnes-image-2.5-flash')?.isDefault).toBe(false)

    // 2. 空画布下 MCP applyPlan 未传渠道/模型：回退到 recipeCache 的 65535 而非 Agnes
    const defaultPlan = (await executeMcpWriteTool(
      'applyPlan',
      { nodes: [{ localId: 'g-default', type: 'generation', prompt: '默认记忆生图' }] },
      ctx,
    )) as { ok: boolean; resolvedNodes: { localId: string; nodeId: string }[] }
    expect(defaultPlan.ok).toBe(true)
    const defaultNode = store.getSnapshot().nodes.find(
      (n) => n.id === defaultPlan.resolvedNodes[0]!.nodeId,
    )
    expect(defaultNode?.data).toMatchObject({
      channelId: 'ch_65535_task',
      model: 'gemini-nano-banana-3',
    })

    // 2b. 仅传共享 model、未传渠道：优先命中 recipeCache 记忆渠道（65535）而非 enabled[0]（Agnes）
    const sharedModelPlan = (await executeMcpWriteTool(
      'applyPlan',
      { nodes: [{ localId: 'g-shared', type: 'generation', model: 'shared-image-model', prompt: '共享模型' }] },
      ctx,
    )) as { ok: boolean; resolvedNodes: { localId: string; nodeId: string }[] }
    expect(sharedModelPlan.ok).toBe(true)
    const sharedNode = store.getSnapshot().nodes.find(
      (n) => n.id === sharedModelPlan.resolvedNodes[0]!.nodeId,
    )
    expect(sharedNode?.data).toMatchObject({
      channelId: 'ch_65535_task',
      model: 'shared-image-model',
    })

    // 3. MCP 传 channel: "65535" / channelName 容错匹配成功；不存在的渠道直接报错不静默回退
    const aliasPlan = (await executeMcpWriteTool(
      'applyPlan',
      { nodes: [{ localId: 'g-alias', type: 'generation', channel: '65535', prompt: '指定别名' }] },
      ctx,
    )) as { ok: boolean; resolvedNodes: { localId: string; nodeId: string }[] }
    expect(aliasPlan.ok).toBe(true)
    expect(
      store.getSnapshot().nodes.find((n) => n.id === aliasPlan.resolvedNodes[0]!.nodeId)?.data,
    ).toMatchObject({
      channelId: 'ch_65535_task',
      model: 'gemini-nano-banana-3',
    })

    const badChannelPlan = (await executeMcpWriteTool(
      'applyPlan',
      { nodes: [{ localId: 'g-bad', type: 'generation', channelName: '不存在的中转站', prompt: 'x' }] },
      ctx,
    )) as { ok: boolean; error: string }
    expect(badChannelPlan.ok).toBe(false)
    expect(badChannelPlan.error).toContain('Agnes')
    expect(badChannelPlan.error).toContain('65535 · 任务专用')

    // 4. 自带 Agent 面板底部停在 Agnes 时，Agent 在 applyPlan 显式指定 65535 + 模型，落地不被 sessionPicked 覆盖
    const agentStore = makeStore()
    const recipeCtx = createAgentToolRecipeContext({
      sessionId: 'sess-1',
      session: {
        id: 'sess-1',
        channelId: 'ch_agnes',
        imageModel: 'agnes-image-2.5-flash',
        videoModel: 'agnes-video-2.5-flash',
      },
      getExplicitMediaModels: () => undefined,
      getStickyModels: () => ({ image: 'agnes-image-2.5-flash' }),
      selectedModelOf: () => '',
      allChannels: enabled,
      enabledChannels: enabled,
      getContextAssets: () => [],
      rememberStickyModel: vi.fn(),
      persistStickyModel: vi.fn(),
    })

    const agentRes = (await executeConfirmedTool(
      'applyPlan',
      {
        summary: '使用 65535 生成海报',
        nodes: [
          {
            localId: 'g-agent',
            type: 'generation',
            title: '65535 海报',
            order: 0,
            data: {
              mode: 'image',
              channelName: '65535',
              model: 'shared-image-model',
              prompt: '极简海报',
            },
          },
        ],
        edges: [],
      },
      {
        store: agentStore,
        origin: { x: 100, y: 100 },
        runNodes: vi.fn(async () => []),
        enabledChannels: () => enabled,
        recipeForGenerated: recipeCtx.recipeForGenerated,
        explicitRecipeForGenerated: recipeCtx.explicitRecipeForGenerated,
        categoryOfModel: recipeCtx.categoryOfModel,
        channelIdForModel: recipeCtx.channelIdForModel,
      },
    )) as { ok: boolean; createdNodeIds?: string[] }

    expect(agentRes.ok).toBe(true)
    const landed = agentStore.getSnapshot().nodes.find((n) => n.id === agentRes.createdNodeIds?.[0])
    expect(landed?.data).toMatchObject({
      channelId: 'ch_65535_task',
      model: 'shared-image-model',
    })
  })

  it('hot.2 回归：listModels 默认置顶与去误伤、recipeCache 优先于画布旧节点、继承 quality 且绝不继承 count', async () => {
    const chAgnes: Channel = {
      id: 'agnes',
      name: 'Agnes',
      protocol: 'agnes',
      baseUrl: 'https://apihub.agnes-ai.com/v1',
      enabled: true,
      priority: 1,
      weight: 1,
      models: [{ id: 'agnes-image-2.5-flash', category: 'image', inputTypes: ['text', 'image'] }],
      credentialGroups: [],
    } as unknown as Channel
    const ch65535: Channel = {
      id: '65535',
      name: '65535',
      protocol: 'openai',
      baseUrl: 'https://api.soonai.top/v1',
      enabled: true,
      priority: 2,
      weight: 1,
      models: [{ id: 'gpt-image-2.6-flare', category: 'image', inputTypes: ['text', 'image'] }],
      credentialGroups: [],
    } as unknown as Channel
    const enabled = [chAgnes, ch65535]
    let recipeParams: Record<string, unknown> = {
      quality: 'high',
      ratio: '1:1',
      resolution: '1k',
      count: 4,
    }
    let recipeSubstituted = false
    const channels = {
      enabledChannels: () => enabled,
      getState: () => ({ channels: enabled }),
      defaultForNewNode: vi.fn(async (_node: unknown, category?: string) => {
        if (category === 'image') {
          return {
            channelId: '65535',
            model: 'gpt-image-2.6-flare',
            params: recipeParams,
            substituted: recipeSubstituted,
          }
        }
        return null
      }),
    } as unknown as ChannelStore

    const store = makeStore()
    // 画布上预先存在旧 Agnes 节点
    store.dispatch({
      kind: 'node.create',
      projectId: 'p-mcp',
      id: 'old-agnes-node',
      type: 'generation',
      at: { x: 0, y: 0 },
      title: '旧 Agnes 图',
      data: {
        mode: 'image',
        channelId: 'agnes',
        model: 'agnes-image-2.5-flash',
        prompt: '历史旧图',
        ratio: '16:9',
        resolution: '4k',
        count: 3,
      },
    })
    const ctx = { store, channels }

    // 1. listModels 索引 0 必须是 65535 的 gpt-image-2.6-flare 且 isDefault: true（即使 substituted=true 也不误伤过滤）
    const listed = (await executeMcpReadTool('listModels', { mode: 'image' }, ctx)) as {
      models: { channelId: string; model: string; isDefault: boolean }[]
    }
    expect(listed.models[0]).toMatchObject({
      channelId: '65535',
      model: 'gpt-image-2.6-flare',
      isDefault: true,
    })
    expect(listed.models[1]).toMatchObject({
      channelId: 'agnes',
      model: 'agnes-image-2.5-flash',
      isDefault: false,
    })

    // substituted=true（异模态凑数项）不应压过默认/画布记忆
    recipeSubstituted = true
    const listedSub = (await executeMcpReadTool('listModels', { mode: 'image' }, ctx)) as {
      models: { channelId: string; model: string; isDefault: boolean }[]
    }
    expect(listedSub.models[0]).toMatchObject({
      channelId: 'agnes',
      model: 'agnes-image-2.5-flash',
      isDefault: true,
    })
    recipeSubstituted = false

    // 2. applyPlan 仅传 prompt/resolution/aspectRatio/count（不传渠道/模型/质量）：不被旧 Agnes 节点劫持，且保住 quality='high'
    const fallbackPlan = (await executeMcpWriteTool(
      'applyPlan',
      {
        nodes: [
          {
            localId: 'g-mem',
            type: 'generation',
            prompt: '极简复古电影海报',
            resolution: '2K',
            aspectRatio: '2:3',
            count: 2,
          },
        ],
      },
      ctx,
    )) as { ok: boolean; resolvedNodes: { localId: string; nodeId: string }[] }
    expect(fallbackPlan.ok).toBe(true)
    expect(
      store.getSnapshot().nodes.find((n) => n.id === fallbackPlan.resolvedNodes[0]!.nodeId)?.data,
    ).toMatchObject({
      channelId: '65535',
      model: 'gpt-image-2.6-flare',
      resolution: '2k',
      ratio: '2:3',
      count: 1,
      quality: 'high',
    })

    // 3. applyPlan 显式传 channelName + model（不传质量）：依然继承 quality='high'
    const explicitPlan = (await executeMcpWriteTool(
      'applyPlan',
      {
        nodes: [
          {
            localId: 'g-explicit',
            type: 'generation',
            channelName: '65535',
            model: 'gpt-image-2.6-flare',
            prompt: '显式指定渠道模型',
            resolution: '2K',
            aspectRatio: '2:3',
            count: 2,
          },
        ],
      },
      ctx,
    )) as { ok: boolean; resolvedNodes: { localId: string; nodeId: string }[] }
    expect(explicitPlan.ok).toBe(true)
    expect(
      store.getSnapshot().nodes.find((n) => n.id === explicitPlan.resolvedNodes[0]!.nodeId)?.data,
    ).toMatchObject({
      channelId: '65535',
      model: 'gpt-image-2.6-flare',
      resolution: '2k',
      ratio: '2:3',
      count: 1,
      quality: 'high',
    })

    // 4. applyPlan 不传 count 时必须为 1（绝不继承记忆里的 count: 4）；同时验证不合法继承 resolution 丢弃且不阻塞创建
    recipeParams = { quality: 'high', ratio: '1:1', resolution: '8k', count: 4 }
    const noCountPlan = (await executeMcpWriteTool(
      'applyPlan',
      {
        nodes: [
          {
            localId: 'g-nocount',
            type: 'generation',
            prompt: '未传张数不继承 count',
          },
        ],
      },
      ctx,
    )) as { ok: boolean; resolvedNodes: { localId: string; nodeId: string }[] }
    expect(noCountPlan.ok).toBe(true)
    const noCountData = store.getSnapshot().nodes.find(
      (n) => n.id === noCountPlan.resolvedNodes[0]!.nodeId,
    )?.data as Record<string, unknown>
    expect(noCountData).toMatchObject({
      channelId: '65535',
      model: 'gpt-image-2.6-flare',
      ratio: '1:1',
      quality: 'high',
      count: 1,
    })
    expect(noCountData.resolution).not.toBe('8k')
  })

  it('hot.3 对齐：上游提示词去重、已出图正文保护、quality=auto 覆盖 high、Agnes chat 不污染 65535 image 记忆', async () => {
    const chAgnes: Channel = {
      id: 'agnes',
      name: 'Agnes',
      protocol: 'agnes',
      baseUrl: 'https://apihub.agnes-ai.com/v1',
      enabled: true,
      priority: 1,
      weight: 1,
      models: [
        { id: 'agnes-3.0-pro', category: 'chat', inputTypes: ['text'] },
        { id: 'agnes-image-2.5-flash', category: 'image', inputTypes: ['text', 'image'] },
      ],
      credentialGroups: [],
    } as unknown as Channel
    const ch65535: Channel = {
      id: '65535',
      name: '65535',
      protocol: 'openai',
      baseUrl: 'https://api.soonai.top/v1',
      enabled: true,
      priority: 2,
      weight: 1,
      models: [{ id: 'gpt-image-2.6-flare', category: 'image', inputTypes: ['text', 'image'] }],
      credentialGroups: [],
    } as unknown as Channel
    const enabled = [chAgnes, ch65535]
    const recipeMap: Record<string, { channelId: string; model: string; params: Record<string, unknown>; savedAt: number }> = {
      agnes: { channelId: 'agnes', model: 'agnes-3.0-pro', params: {}, savedAt: 200 },
      '65535': {
        channelId: '65535',
        model: 'gpt-image-2.6-flare',
        params: { quality: 'high', ratio: '2:3', resolution: '2k' },
        savedAt: 100,
      },
    }
    const channels = {
      enabledChannels: () => enabled,
      getState: () => ({ channels: enabled }),
      defaultForNewNode: vi.fn(async (owned: { channelId?: string; model?: string }, category?: string) =>
        resolveForNode(owned, enabled, (id) => recipeMap[id] ?? NO_RECIPE, category),
      ),
    } as unknown as ChannelStore

    const store = makeStore()
    // 预置一个已有提示词节点与一个已出图节点
    store.dispatch({
      kind: 'node.create',
      projectId: 'p-mcp',
      id: 'existing-prompt',
      type: 'prompt',
      at: { x: 0, y: 0 },
      title: '主视觉提示词',
      data: { text: '赛博霓虹雨夜街头，电影级构图' },
    })
    store.dispatch({
      kind: 'node.create',
      projectId: 'p-mcp',
      id: 'done-img',
      type: 'generation',
      at: { x: 0, y: 300 },
      title: '已出成图',
      data: {
        mode: 'image',
        channelId: '65535',
        model: 'gpt-image-2.6-flare',
        prompt: '旧版已出图正文',
        assetHash: 'asset-done-1',
        assetMime: 'image/png',
      },
    })
    const ctx = { store, channels }

    // 1. Agnes chat 更新（savedAt=200）不污染 65535 image 记忆（savedAt=100）：listModels 索引 0 仍为 65535
    const listed = (await executeMcpReadTool('listModels', { mode: 'image' }, ctx)) as {
      models: { channelId: string; model: string; isDefault: boolean }[]
    }
    expect(listed.models[0]).toMatchObject({
      channelId: '65535',
      model: 'gpt-image-2.6-flare',
      isDefault: true,
    })

    // 2. applyPlan 连线已有/同批提示词节点：重复抄写正文自动置空 ""，不同补充指令保留；且自动沿用 65535 + quality='high'
    const planRes = (await executeMcpWriteTool(
      'applyPlan',
      {
        summary: '验证上游提示词去重与补充指令保留',
        nodes: [
          { localId: 'p_exist', type: 'prompt', order: 0, data: {} },
          {
            localId: 'g_dup_attach',
            type: 'generation',
            title: '重复抄写已有提示词',
            order: 1,
            data: { prompt: '赛博霓虹雨夜街头，电影级构图' },
          },
          {
            localId: 'g_keep_extra',
            type: 'generation',
            title: '带补充指令',
            order: 1,
            data: { prompt: '强化雨滴反光与冷暖对比' },
          },
          {
            localId: 'p_new',
            type: 'prompt',
            title: '同批新提示词',
            order: 0,
            data: { text: '极简北欧白瓷花瓶，柔光棚拍' },
          },
          {
            localId: 'g_dup_new',
            type: 'generation',
            title: '重复抄写同批提示词',
            order: 1,
            data: { prompt: '极简北欧白瓷花瓶，柔光棚拍' },
          },
        ],
        edges: [
          { source: 'p_exist', target: 'g_dup_attach' },
          { source: 'p_exist', target: 'g_keep_extra' },
          { source: 'p_new', target: 'g_dup_new' },
        ],
        attach: [{ localId: 'p_exist', existingNodeId: 'existing-prompt' }],
      },
      ctx,
    )) as { ok: boolean; resolvedNodes: { localId: string; nodeId: string }[] }
    expect(planRes.ok).toBe(true)
    const idOf = (lid: string) => planRes.resolvedNodes.find((r) => r.localId === lid)!.nodeId
    expect(store.getSnapshot().nodes.find((n) => n.id === idOf('g_dup_attach'))?.data).toMatchObject({
      prompt: '',
      channelId: '65535',
      model: 'gpt-image-2.6-flare',
      quality: 'high',
    })
    expect(store.getSnapshot().nodes.find((n) => n.id === idOf('g_dup_new'))?.data).toMatchObject({
      prompt: '',
      channelId: '65535',
      model: 'gpt-image-2.6-flare',
      quality: 'high',
    })
    expect(store.getSnapshot().nodes.find((n) => n.id === idOf('g_keep_extra'))?.data).toMatchObject({
      prompt: '强化雨滴反光与冷暖对比',
    })

    // 3. 显式传入 quality: 'auto' 覆盖继承的 quality: 'high'
    const autoQualityRes = (await executeMcpWriteTool(
      'applyPlan',
      {
        nodes: [
          {
            localId: 'g_auto_q',
            type: 'generation',
            order: 0,
            data: { prompt: '重置为自动质量', quality: 'auto', resolution: '2K' },
          },
        ],
      },
      ctx,
    )) as { ok: boolean; resolvedNodes: { localId: string; nodeId: string }[] }
    expect(autoQualityRes.ok).toBe(true)
    expect(
      store.getSnapshot().nodes.find((n) => n.id === autoQualityRes.resolvedNodes[0]!.nodeId)?.data,
    ).toMatchObject({
      channelId: '65535',
      model: 'gpt-image-2.6-flare',
      quality: 'auto',
      resolution: '2k',
    })

    // 4. updateNode 阻止覆盖已出图节点正文，但不阻止仅改参数
    const blockedUpdate = (await executeMcpWriteTool(
      'updateNode',
      { nodeId: 'done-img', prompt: '企图覆盖已出图正文' },
      ctx,
    )) as { ok: boolean; error: string }
    expect(blockedUpdate.ok).toBe(false)
    expect(blockedUpdate.error).toContain('已出图')
    expect(blockedUpdate.error).toContain('attach')
    expect(store.getSnapshot().nodes.find((n) => n.id === 'done-img')?.data).toMatchObject({
      prompt: '旧版已出图正文',
    })

    const allowedParamUpdate = (await executeMcpWriteTool(
      'updateNode',
      { nodeId: 'done-img', resolution: '4K', ratio: '16:9' },
      ctx,
    )) as { ok: boolean }
    expect(allowedParamUpdate.ok).toBe(true)
    expect(store.getSnapshot().nodes.find((n) => n.id === 'done-img')?.data).toMatchObject({
      prompt: '旧版已出图正文',
      resolution: '4k',
      ratio: '16:9',
    })
  })
  it.each(['2.5', '2.6'])('65535 GPT Image %s 的 Auto、Eco、Eco2 可发现并锁定两档扩展画质', async version => {
    const channels = makeChannelStore()
    const base = channels.enabledChannels()[0]!
    const suffixes = ['', '-auto', '-eco', '-eco2', '-flare-auto', '-flare-eco', '-flare-eco2',
      '-sunburst-auto', '-sunburst-eco', '-sunburst-eco2']
    const models = suffixes.map(suffix => ({
      id: 'gpt-image-' + version + suffix, category: 'image' as const, inputTypes: ['text' as const],
    }))
    channels.enabledChannels = () => [{ ...base, models }]
    channels.manualRecipes = createManualRecipes(createMemoryPlatform().storage)
    const store = makeStore()
    const ctx = { channels, store }
    const result = await executeMcpReadTool('listModels', { mode: 'image' }, ctx) as {
      models: { capabilities: { qualities: string[] } }[]
    }
    expect(result.models).toHaveLength(models.length)
    for (const row of result.models) {
      expect(row.capabilities.qualities).toEqual(['auto', 'low', 'medium', 'high', 'xhigh', 'max'])
    }
    for (const { id: model } of models) {
      for (const [quality, code] of [['超高', 'xhigh'], ['极致', 'max']] as const) {
        expect(await executeMcpWriteTool('updateNode', {
          channelName: base.name, model, quality, lockDefaults: true, ratio: '3:2', resolution: '4K',
        }, ctx)).toMatchObject({ ok: true })
        expect(await executeMcpWriteTool('applyPlan', { nodes: [{ data: { prompt: '测试' } }] }, ctx)).toMatchObject({ ok: true })
        expect(store.getSnapshot().nodes.at(-1)?.data).toMatchObject({
          model, channelId: base.id, quality: code, resolution: '4k', ratio: '3:2',
        })
      }
    }
  })

  it('独立锁定两家同名模型，手动设置、显式锁定与临时覆盖在重开后仍隔离', async () => {
    const { storage } = createMemoryPlatform()
    const channels = makeChannelStore()
    const model = 'gpt-image-2.6-flare'
    const all = ['a', 'b'].map(id => ({
      ...channels.enabledChannels()[0]!, id, name: '站' + id,
      models: [{ id: model, category: 'image' as const, inputTypes: ['text' as const] }],
    }))
    channels.enabledChannels = () => all
    channels.manualRecipes = createManualRecipes(storage)
    const store = makeStore()
    const ctx = { store, channels }
    await channels.manualRecipes.save('image', 'b', model, {
      quality: 'max', resolution: '4k', ratio: '1:1', prompt: '不保存', count: 8,
    })
    await channels.manualRecipes.save('chat', 'b', 'chat-model', {})
    channels.manualRecipes = createManualRecipes(storage)
    const graph = await executeMcpReadTool('readGraph', {}, ctx)
    expect(graph).toMatchObject({ totalNodes: 0, lockedParams: { image: {
      channelId: 'b', model, quality: 'max', resolution: '4k', ratio: '1:1',
    }, chat: { model: 'chat-model' } } })
    expect(JSON.stringify(graph)).not.toContain('不保存')
    const create = async (data: Record<string, unknown>) => {
      const r = await executeMcpWriteTool('applyPlan', { nodes: [{ data: { prompt: '猫', ...data } }] }, ctx)
      expect(r).toMatchObject({ ok: true })
      return store.getSnapshot().nodes.at(-1)!.data
    }
    expect(await create({ resolution: '2K', ratio: '9:16' })).toMatchObject({
      channelId: 'b', model, quality: 'max', resolution: '2k', ratio: '9:16', count: 1,
    })
    expect(await create({})).toMatchObject({ channelId: 'b', resolution: '4k', ratio: '1:1' })
    const lock = (params: Record<string, unknown>) =>
      executeMcpWriteTool('updateNode', { lockDefaults: true, ...params }, ctx)
    expect(await lock({ channelName: '站a', model, quality: 'high', ratio: '16:9', resolution: '2K' }))
      .toMatchObject({ ok: true })
    expect(await lock({ quality: '极致' })).toMatchObject({ ok: true })
    expect(await lock({ model: 'missing' })).toMatchObject({ ok: false })
    channels.manualRecipes = createManualRecipes(storage)
    expect(await create({})).toMatchObject({ channelId: 'a', model, quality: 'max', resolution: '2k', ratio: '16:9' })
    all.shift()
    expect(await executeMcpWriteTool('applyPlan', { nodes: [{ prompt: '不能换站' }] }, ctx)).toMatchObject({ ok: false })
  })

  it('三段文案各四张，共用两张有序参考图，一次启动十二个独立请求', async () => {
    const channels = makeChannelStore()
    const store = makeStore()
    for (const id of ['a','b']) store.dispatch({
      kind: 'node.create', projectId: 'p-mcp', id, type: 'generation', at: { x: 0, y: 0 },
      data: { mode: 'image', assetHash: id, assetMime: 'image/png' },
    })
    const attach = ['b','a'].map(localId => ({ localId, existingNodeId: localId }))
    const nodes = [1,2,3].flatMap(i => [
      { type: 'prompt', localId: 'p' + i, text: '文案' + i, order: 0 },
      { type: 'generation', localId: 'g' + i, count: 4, prompt: '文案' + i + '\n补充', order: 1 },
    ])
    const edges = [1,2,3].flatMap(i => ['p' + i,'b','a'].map(source => ({ source, target: 'g' + i })))
    const result = await executeMcpWriteTool('applyPlan', {
      nodes: [...nodes, ...attach.map(a => ({ localId: a.localId, type: 'generation' }))], edges, attach,
    }, { store, channels }) as { ok: boolean; generationIds: string[] }
    expect(result).toMatchObject({ ok: true })
    expect(result.generationIds).toHaveLength(12)
    const snapshot = store.getSnapshot()
    const slots = new Set<string>()
    for (const [idx, id] of result.generationIds.entries()) {
      const n = snapshot.nodes.find(n => n.id === id)!
      slots.add([n.x,n.y].join(','))
      expect(n.data).toMatchObject({ count: 1, prompt: '补充' })
      const plan = buildRunPlan('node', { originNodeId: id }, snapshot, 'single')
      const req = plan.tasks[0]!.request
      expect(req.prompt).toBe('补充\n文案' + (Math.floor(idx / 4) + 1))
      expect(req.inputs.flatMap(i => i.kind === 'asset' ? [i.assetHash] : [])).toEqual(['b','a'])
    }
    expect(slots.size).toBe(12)
    const execution = makeExec()
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    execution.runNode = vi.fn(async () => { await pending; return undefined })
    const args = { nodeIds: result.generationIds }
    expect(await executeMcpWriteTool('runNode', args, { store, channels, execution })).toMatchObject({ status: 'started' })
    expect(execution.runNode).toHaveBeenCalledTimes(12)
    expect(await executeMcpWriteTool('runNode', args, { store, channels, execution })).toMatchObject({ status: 'already_running' })
    release()
    store.undo()
    expect(store.getSnapshot().nodes).toHaveLength(2)
  })
})
