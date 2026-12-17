import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAllSpecs } from '../../../domain/canvas/nodeSpecs'
import { createMemoryPlatform } from '../../../platform/memory'
import { createCanvasStore, type CanvasStore } from '../../../state/workbenches/canvas/store'
import type { ChannelStore } from '../../../state/channel/channelStore'
import type { Channel } from '../../../domain/project/channel'
import type { CanvasExecutionApi } from '../execution/CanvasExecutionProvider'
import type { SkillStoreApi } from '../../../app/providers/SkillStoreContext'
import {
  resetAgentBridgeStateForTests,
  setMcpAllowWriteAndGenerate,
} from '../../../state/ui/agentBridgeState'
import { handleCanvasGatewayTool } from './CanvasGatewayBridge'
import { mcpCapabilitiesPayload } from './mcpToolCatalog'
import { executeMcpReadTool } from './mcpReadHandlers'
import { executeMcpWriteTool, resetMcpInFlightRunsForTests } from './mcpWriteHandlers'

beforeEach(() => {
  registerAllSpecs()
  resetAgentBridgeStateForTests()
  resetMcpInFlightRunsForTests()
})

function makeChannelStore(): ChannelStore {
  const ch: Channel = {
    id: 'ch-demo',
    name: '星云中转站',
    protocol: 'openai-compat',
    baseUrl: 'https://relay.example.invalid',
    credentialRef: 'secret-vault-ref-do-not-leak',
    enabled: true,
    priority: 1,
    weight: 1,
    models: [
      { id: 'gpt-image-1', category: 'image', inputTypes: ['text', 'image'] },
      { id: 'gpt-4o', category: 'chat', inputTypes: ['text', 'image'] },
    ],
    credentialGroups: [],
  } as unknown as Channel
  return {
    enabledChannels: () => [ch],
    getState: () => ({ channels: [ch] }),
  } as unknown as ChannelStore
}

function makeSkills(): SkillStoreApi {
  const builtin = [
    {
      id: 'skill-poster',
      name: '电商主图海报构图',
      source: 'builtin',
      category: '电商设计',
      summary: '高转化电商主图构图与光影规范',
      inputMode: 'text-image' as const,
      content: '请输出高转化电商主图绘画提示词',
    },
  ]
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

function makeStore(): CanvasStore {
  return createCanvasStore({
    platform: createMemoryPlatform() as never,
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
    completeText: vi.fn(async () => '优化后文案'),
  }
}

describe('Canvas MCP 全能力工具集与权限门控', () => {
  it('list_models 严格脱敏不含凭据，list_presets 与 list_skills 正常检索', async () => {
    const store = makeStore()
    const channels = makeChannelStore()
    const skills = makeSkills()
    const ctx = { store, channels, skills }

    const modelsRes = (await executeMcpReadTool('list_models', {}, ctx)) as {
      models: Record<string, unknown>[]
    }
    expect(modelsRes.models).toHaveLength(2)
    const serialized = JSON.stringify(modelsRes)
    expect(serialized).not.toContain('secret-vault-ref')
    expect(serialized).not.toContain('credentialRef')
    expect(serialized).not.toContain('apiKey')
    expect(modelsRes.models[0]).toMatchObject({
      channelId: 'ch-demo',
      channelName: '星云中转站',
      model: 'gpt-image-1',
      mode: 'image',
      isDefault: true,
    })

    const presetsRes = (await executeMcpReadTool('list_presets', {}, ctx)) as {
      count: number
      presets: { presetId: string }[]
    }
    expect(presetsRes.count).toBeGreaterThan(0)
    expect(presetsRes.presets[0]?.presetId).toBeTruthy()

    const skillsRes = (await executeMcpReadTool('list_skills', { query: '电商' }, ctx)) as {
      matched: number
      skills: { skillId: string }[]
    }
    expect(skillsRes.matched).toBe(1)
    expect(skillsRes.skills[0]?.skillId).toBe('skill-poster')

    const detail = (await executeMcpReadTool('get_skill_detail', { skillId: 'skill-poster' }, ctx)) as {
      content: string
    }
    expect(detail.content).toContain('高转化电商主图')
  })

  it('list_inspirations 按关键词、分类与标签检索灵感库条目，并返回 id、标题、正文提示词与标签', async () => {
    const platform = createMemoryPlatform()
    await platform.storage.put('presets', {
      id: 'inspiration:sources:v1',
      version: 9,
      sources: [
        {
          id: 'src-banana',
          name: 'Nano Banana 案例库',
          repo: 'demo/banana',
          dataUrl: 'https://example.invalid/banana.json',
          imageBase: '',
          note: '',
          format: 'json',
          modelCategory: 'Nano Banana',
          kind: 'image',
          builtin: false,
          enabled: true,
        },
        {
          id: 'src-disabled',
          name: '已关闭来源',
          repo: 'demo/disabled',
          dataUrl: 'https://example.invalid/disabled.json',
          imageBase: '',
          note: '',
          format: 'json',
          modelCategory: '其他',
          kind: 'image',
          builtin: false,
          enabled: false,
        },
      ],
    })
    await platform.storage.put('inspirationCache', {
      id: 'src-banana',
      sourceId: 'src-banana',
      fetchedAt: Date.now(),
      cases: [
        {
          id: 'src-banana:1',
          sourceId: 'src-banana',
          sourceName: 'Nano Banana 案例库',
          title: '玻璃香水瓶微距摄影',
          prompt: 'studio macro photography of a frosted glass perfume bottle on wet obsidian stone',
          imageUrl: 'https://example.invalid/perfume.png',
          tags: ['产品摄影', '电商', '极简'],
        },
        {
          id: 'src-banana:2',
          sourceId: 'src-banana',
          sourceName: 'Nano Banana 案例库',
          title: '赛博雨夜街头人像',
          prompt: 'cinematic portrait in neon rain street with shallow depth of field',
          imageUrl: 'https://example.invalid/neon.png',
          tags: ['人像', '赛博朋克'],
        },
      ],
    })
    await platform.storage.put('inspirationCache', {
      id: 'src-disabled',
      sourceId: 'src-disabled',
      fetchedAt: Date.now(),
      cases: [
        {
          id: 'src-disabled:1',
          sourceId: 'src-disabled',
          sourceName: '已关闭来源',
          title: '禁用来源的香水瓶',
          prompt: 'disabled perfume prompt',
          imageUrl: '',
          tags: ['电商'],
        },
      ],
    })

    const store = makeStore()
    const channels = makeChannelStore()
    const ctx = { store, channels, platform }
    const executor = {
      capabilities: () => mcpCapabilitiesPayload(false),
      read: (tool: string, args: unknown) => executeMcpReadTool(tool, args, ctx),
      write: (tool: string, args: unknown) => executeMcpWriteTool(tool, args, ctx),
    }

    // 只读模式下可正常通过网关调用，且自动过滤掉已禁用的来源
    setMcpAllowWriteAndGenerate(false)
    const gwRes = await handleCanvasGatewayTool(
      { tool: 'list_inspirations', arguments: { query: '香水', category: 'Nano Banana', tag: '电商' } },
      executor,
    )
    expect(gwRes.ok).toBe(true)
    const payload = gwRes.result as {
      total: number
      matched: number
      inspirations: { id: string; title: string; prompt: string; tags: string[]; category: string }[]
    }
    expect(payload.total).toBe(2)
    expect(payload.matched).toBe(1)
    expect(payload.inspirations).toHaveLength(1)
    expect(payload.inspirations[0]).toMatchObject({
      id: 'src-banana:1',
      title: '玻璃香水瓶微距摄影',
      prompt: 'studio macro photography of a frosted glass perfume bottle on wet obsidian stone',
      tags: ['产品摄影', '电商', '极简'],
      category: 'Nano Banana',
    })

    // 按标签单独筛选
    const byTag = (await executeMcpReadTool('list_inspirations', { tag: '赛博朋克' }, ctx)) as {
      matched: number
      inspirations: { id: string }[]
    }
    expect(byTag.matched).toBe(1)
    expect(byTag.inspirations[0]?.id).toBe('src-banana:2')
  })

  it('权限门控：mcpAllowWriteAndGenerate=false 时拒绝写/生成，开启后放行', async () => {
    const store = makeStore()
    const channels = makeChannelStore()
    const exec = makeExec()
    const ctx = { store, channels, execution: exec, skills: makeSkills() }

    const executor = {
      capabilities: () => mcpCapabilitiesPayload(false),
      read: (tool: string, args: unknown) => executeMcpReadTool(tool, args, ctx),
      write: (tool: string, args: unknown) => executeMcpWriteTool(tool, args, ctx),
    }

    setMcpAllowWriteAndGenerate(false)
    const blocked = await handleCanvasGatewayTool(
      { tool: 'create_node', arguments: { type: 'prompt', text: '测试' } },
      executor,
    )
    expect(blocked.ok).toBe(false)
    expect(blocked.error).toContain('只读观察')

    const readOk = await handleCanvasGatewayTool({ tool: 'ping_gateway', arguments: {} }, executor)
    expect(readOk.ok).toBe(true)

    setMcpAllowWriteAndGenerate(true)
    const allowed = await handleCanvasGatewayTool(
      { tool: 'create_node', arguments: { type: 'prompt', text: '测试放行' } },
      executor,
    )
    expect(allowed.ok).toBe(true)
    expect(store.getSnapshot().nodes).toHaveLength(1)
  })

  it('端到端链路：batch_create_nodes（全参数+16倍数对齐+缺省回退）→ connect_nodes → group_nodes → run_group → Ctrl+Z 撤销', async () => {
    const store = makeStore()
    const channels = makeChannelStore()
    const exec = makeExec()
    const ctx = { store, channels, execution: exec, skills: makeSkills() }
    const presetsRes = (await executeMcpReadTool('list_presets', {}, ctx)) as {
      presets: { presetId: string }[]
    }
    const firstPresetId = presetsRes.presets[0]!.presetId

    const batch = (await executeMcpWriteTool(
      'batch_create_nodes',
      {
        nodes: [
          {
            type: 'prompt',
            title: '海报文案',
            draft: '赛博朋克机械猫海报',
            skillId: 'skill-poster',
          },
          {
            type: 'generation',
            title: '主视觉',
            channelName: '星云中转站',
            model: 'gpt-image-1',
            customSize: '1020x1540',
            count: 3,
            presetId: firstPresetId,
            prompt: '赛博朋克机械猫',
          },
          {
            type: 'generation',
            title: '缺省回退生图',
            prompt: '自动继承最近同类节点模型',
          },
        ],
      },
      ctx,
    )) as { ok: boolean; nodeIds: string[] }

    expect(batch.ok).toBe(true)
    expect(batch.nodeIds).toHaveLength(3)
    const [promptId, gen1Id, gen2Id] = batch.nodeIds as [string, string, string]

    const gen1 = store.getSnapshot().nodes.find((n) => n.id === gen1Id)!
    expect(gen1.data).toMatchObject({
      channelId: 'ch-demo',
      model: 'gpt-image-1',
      resolution: '1024x1536', // 1020x1540 → 16 倍数对齐
      count: 3,
      preset: firstPresetId,
    })

    // gen2 未传 channel/model，自动回退到 gen1 的有效配置
    const gen2 = store.getSnapshot().nodes.find((n) => n.id === gen2Id)!
    expect(gen2.data).toMatchObject({ channelId: 'ch-demo', model: 'gpt-image-1' })

    const conn = (await executeMcpWriteTool(
      'connect_nodes',
      { sourceId: promptId, targetId: gen1Id },
      ctx,
    )) as { ok: boolean }
    expect(conn.ok).toBe(true)
    expect(store.getSnapshot().edges).toHaveLength(1)

    const grouped = (await executeMcpWriteTool(
      'group_nodes',
      { nodeIds: [promptId, gen1Id, gen2Id], title: '外部 Agent 工作组' },
      ctx,
    )) as { ok: boolean; groupId: string }
    expect(grouped.ok).toBe(true)
    expect(store.getSnapshot().nodes.find((n) => n.id === grouped.groupId)?.title).toBe(
      '外部 Agent 工作组',
    )

    const runRes = (await executeMcpWriteTool(
      'run_group',
      { groupId: grouped.groupId },
      ctx,
    )) as { ok: boolean }
    expect(runRes.ok).toBe(true)
    expect(exec.runGroup).toHaveBeenCalledWith([grouped.groupId, promptId, gen1Id, gen2Id])

    // Ctrl+Z 撤销恢复：撤销改名、打组、连线、批量创建
    store.undo() // undo rename
    store.undo() // undo groupNodes
    expect(store.getSnapshot().nodes.some((n) => n.type === 'group')).toBe(false)
    store.undo() // undo connect
    expect(store.getSnapshot().edges).toHaveLength(0)
    store.undo() // undo batch_create_nodes
    expect(store.getSnapshot().nodes).toHaveLength(0)
  })

  it('run_node / run_group 慢任务立即返回 started、运行中防重入返回 already_running 且未传 count 默认严格为 1', async () => {
    const store = makeStore()
    const channels = makeChannelStore()
    let releaseNodeRun!: () => void
    let releaseGroupRun!: () => void
    const nodeStates = new Map<string, { kind: 'queued' | 'running' | 'succeeded' | 'failed' }>()
    const exec: CanvasExecutionApi = {
      runNode: vi.fn(
        (id: string) =>
          new Promise<undefined>((resolve) => {
            nodeStates.set(id, { kind: 'running' })
            releaseNodeRun = () => {
              nodeStates.set(id, { kind: 'succeeded' })
              resolve(undefined)
            }
          }),
      ),
      runGroup: vi.fn(
        (ids: string[]) =>
          new Promise<void>((resolve) => {
            for (const id of ids) nodeStates.set(id, { kind: 'running' })
            releaseGroupRun = () => {
              for (const id of ids) nodeStates.set(id, { kind: 'succeeded' })
              resolve()
            }
          }),
      ),
      cancel: vi.fn(),
      nodeStateOf: (id: string) => nodeStates.get(id) as never,
      nodeStates: nodeStates as never,
      isRunning: false,
      appendRecord: vi.fn(async () => undefined),
      completeText: vi.fn(async () => 'ok'),
    }
    const ctx = { store, channels, execution: exec, skills: makeSkills() }

    // 先创建一个 count=4 的生图节点，验证后续未传 count 的节点绝不隐式继承 > 1
    const first = (await executeMcpWriteTool(
      'create_node',
      { type: 'generation', title: '多张旧节点', prompt: '旧图', count: 4 },
      ctx,
    )) as { ok: boolean; nodeId: string }
    expect(first.ok).toBe(true)
    expect(store.getSnapshot().nodes.find((n) => n.id === first.nodeId)?.data).toMatchObject({ count: 4 })

    const single = (await executeMcpWriteTool(
      'create_node',
      { type: 'generation', title: '默认单张节点', prompt: '默认单张' },
      ctx,
    )) as { ok: boolean; nodeId: string }
    expect(single.ok).toBe(true)
    expect(store.getSnapshot().nodes.find((n) => n.id === single.nodeId)?.data).toMatchObject({ count: 1 })

    const batch = (await executeMcpWriteTool(
      'batch_create_nodes',
      {
        nodes: [
          { type: 'generation', title: '批量默认单张 A', prompt: 'A' },
          { type: 'generation', title: '批量默认单张 B', prompt: 'B' },
        ],
        groupTitle: '异步并发组',
      },
      ctx,
    )) as { ok: boolean; nodeIds: string[]; groupId: string }
    expect(batch.ok).toBe(true)
    for (const id of batch.nodeIds) {
      expect(store.getSnapshot().nodes.find((n) => n.id === id)?.data).toMatchObject({ count: 1 })
    }

    // 1. run_node：慢任务下毫秒级返回 started（不阻塞等待 releaseNodeRun）
    const startNode = (await executeMcpWriteTool('run_node', { nodeId: single.nodeId }, ctx)) as {
      ok: boolean
      status: string
      nodeIds: string[]
      hint: string
    }
    expect(startNode).toMatchObject({ ok: true, status: 'started', nodeIds: [single.nodeId] })
    expect(startNode.hint).toContain('get_run_status')
    expect(exec.runNode).toHaveBeenCalledTimes(1)

    // 运行中再次调用 run_node：直接返回 already_running，严禁二次触发
    const dupNode = (await executeMcpWriteTool('run_node', { nodeId: single.nodeId }, ctx)) as {
      ok: boolean
      status: string
      nodeIds: string[]
    }
    expect(dupNode).toMatchObject({ ok: true, status: 'already_running', nodeIds: [single.nodeId] })
    expect(exec.runNode).toHaveBeenCalledTimes(1)

    // 2. run_group：慢任务下立即返回 started，重复调用返回 already_running 且不二次触发
    const startGrp = (await executeMcpWriteTool('run_group', { groupId: batch.groupId }, ctx)) as {
      ok: boolean
      status: string
      nodeIds: string[]
      hint: string
    }
    expect(startGrp).toMatchObject({ ok: true, status: 'started', nodeIds: batch.nodeIds })
    expect(startGrp.hint).toContain('get_run_status')
    expect(exec.runGroup).toHaveBeenCalledTimes(1)

    const dupGrp = (await executeMcpWriteTool('run_group', { groupId: batch.groupId }, ctx)) as {
      ok: boolean
      status: string
      nodeIds: string[]
    }
    expect(dupGrp).toMatchObject({ ok: true, status: 'already_running', nodeIds: batch.nodeIds })
    expect(exec.runGroup).toHaveBeenCalledTimes(1)

    releaseNodeRun()
    releaseGroupRun()
  })

  it('65535 任务专用：list_models 透出 8K/分层/Seedream 5.5 能力，create_node 与 update_node_params 透传并校验 outputMode 与 8K/1.5K/3K', async () => {
    const store = makeStore()
    const ch65: Channel = {
      id: 'ch_builtin_65536_task',
      name: '65536 · 任务',
      protocol: '65536-task',
      baseUrl: 'https://task.65536.space',
      credentialRef: 'ref-65',
      enabled: true,
      priority: 1,
      weight: 1,
      models: [
        { id: 'gemini-nano-banana-3', category: 'image', inputTypes: ['text', 'image'] },
        { id: 'seedream-5-5', category: 'image', inputTypes: ['text', 'image'] },
      ],
      credentialGroups: [],
    } as unknown as Channel
    const channels = {
      enabledChannels: () => [ch65],
      getState: () => ({ channels: [ch65] }),
    } as unknown as ChannelStore
    const ctx = { store, channels }

    const listRes = (await executeMcpReadTool('list_models', { mode: 'image' }, ctx)) as {
      models: { model: string; capabilities: Record<string, unknown> }[]
    }
    const nb3 = listRes.models.find((m) => m.model === 'gemini-nano-banana-3')
    const sd55 = listRes.models.find((m) => m.model === 'seedream-5-5')
    expect(nb3?.capabilities).toMatchObject({
      sizes: ['1K', '2K', '4K', '8K'],
      supportsLayering: true,
      supportsRasterLayer: true,
      supportsSvgLayer: true,
    })
    expect(sd55?.capabilities).toMatchObject({
      sizes: ['1.5K', '2K', '3K'],
      supportsLayering: false,
      supportsRasterLayer: false,
      supportsSvgLayer: false,
    })

    // gemini-nano-banana-3：quality='8K' + outputMode='svg_layer'
    const created = (await executeMcpWriteTool('create_node', {
      type: 'generation',
      model: 'gemini-nano-banana-3',
      quality: '8K',
      outputMode: 'svg_layer',
    }, ctx)) as { ok: boolean; nodeId: string; node: { data: Record<string, unknown> } }
    expect(created.ok).toBe(true)
    expect(created.node.data).toMatchObject({ resolution: '8k', outputMode: 'svg_layer' })

    // update_node_params 切换为 raster_layer
    const updated = (await executeMcpWriteTool('update_node_params', {
      nodeId: created.nodeId,
      outputMode: 'raster_layer',
    }, ctx)) as { ok: boolean; node: { data: Record<string, unknown> } }
    expect(updated.ok).toBe(true)
    expect(updated.node.data.outputMode).toBe('raster_layer')

    // seedream-5-5：quality='1.5K' / '3K' 正常落盘，禁止开启分层
    const sdNode = (await executeMcpWriteTool('create_node', {
      type: 'generation',
      model: 'seedream-5-5',
      quality: '1.5K',
    }, ctx)) as { ok: boolean; nodeId: string; node: { data: Record<string, unknown> } }
    expect(sdNode.ok).toBe(true)
    expect(sdNode.node.data.resolution).toBe('1.5k')

    const sd3k = (await executeMcpWriteTool('update_node_params', {
      nodeId: sdNode.nodeId,
      quality: '3K',
    }, ctx)) as { ok: boolean; node: { data: Record<string, unknown> } }
    expect(sd3k.ok).toBe(true)
    expect(sd3k.node.data.resolution).toBe('3k')

    const rejected = (await executeMcpWriteTool('update_node_params', {
      nodeId: sdNode.nodeId,
      outputMode: 'svg_layer',
    }, ctx)) as { ok: boolean; error: string }
    expect(rejected.ok).toBe(false)
    expect(rejected.error).toContain('seedream-5-5')
  })
})
