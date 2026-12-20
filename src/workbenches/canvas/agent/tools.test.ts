import { describe, expect, it, vi, beforeEach } from 'vitest'
import { registerAllSpecs } from '../../../domain/canvas/nodeSpecs'
import type { AgentNodeType, AgentPlan } from '../../../domain/agent/plan'
import { AGENT_TOOL_DEFINITIONS } from '../../../domain/agent/toolRegistry'
import { prepareMutationCall } from '../../../domain/agent/mutationSafety'
import { createMemoryPlatform } from '../../../platform/memory'
import { createCanvasStore, type CanvasStore } from '../../../state/workbenches/canvas/store'
import {
  AGENT_TOOLS,
  agentToolsForCapabilities,
  agentToolsForRequestMode,
  discoverAgentTools,
  executeConfirmedTool,
  executeReadTool,
  planProblems,
  readAssetInfo,
  readGraphSummary,
  readResults,
  summarizeGraph,
  runFromNodeIds,
  type AgentToolContext,
} from './tools'
import { buildAgentSystemPrompt } from './agentSystemPrompt'
import * as toolCatalog from './toolCatalog'
import * as canvasReadTools from './canvasReadTools'

/**
 * 工具集（设计文档 §5）。
 *
 * 除了功能，这里盯一条结构性的规矩：**读类与写类是分开的执行器** ——
 * 循环只能拿到读那个，所以「边想边把画布改了」在代码上就写不出来。
 */

beforeEach(() => registerAllSpecs())

function setup() {
  const store: CanvasStore = createCanvasStore({
    platform: createMemoryPlatform() as never,
    projectId: 'p1',
  })
  const runNodes = vi.fn(async (ids: string[]) => ids.map((nodeId) => ({ nodeId, ok: true })))
  const ctx: AgentToolContext = { store, origin: { x: 0, y: 0 }, runNodes }
  return { store, ctx, runNodes }
}

const addNode = (
  store: CanvasStore,
  /** 也允许 `batch`：只为验「分发器的产物落在承载节点上」那一组读取逻辑 */
  type: 'prompt' | 'generation' | 'batch',
  data: Record<string, unknown> = {},
  title?: string,
) => {
  store.dispatch({ kind: 'node.create', projectId: 'p1', type, at: { x: 0, y: 0 }, data })
  const id = store.getSnapshot().nodes.at(-1)!.id
  if (title) store.dispatch({ kind: 'node.rename', id, title })
  return id
}

describe('工具声明', () => {
  it('目录拆分后从 tools.ts 导出的仍是同一份目录实现', () => {
    expect(AGENT_TOOLS).toBe(toolCatalog.AGENT_TOOLS)
    expect(agentToolsForCapabilities).toBe(toolCatalog.agentToolsForCapabilities)
    expect(agentToolsForRequestMode).toBe(toolCatalog.agentToolsForRequestMode)
    expect(discoverAgentTools).toBe(toolCatalog.discoverAgentTools)
  })

  it('只读结果拆分后 tools.ts 继续导出同一份实现', () => {
    expect(summarizeGraph).toBe(canvasReadTools.summarizeGraph)
    expect(readGraphSummary).toBe(canvasReadTools.readGraphSummary)
    expect(readAssetInfo).toBe(canvasReadTools.readAssetInfo)
    expect(readResults).toBe(canvasReadTools.readResults)
  })

  it('★ 读图、运行、空间操作和现有图像能力都在，且都带参数 schema', () => {
    expect(AGENT_TOOLS.map((t) => t.name).sort()).toEqual([
      'applyCanvasBatch',
      'applyPlan',
      'arrangeNodes',
      'askQuestions',
      'compareNodes',
      'curateReferences',
      'deleteEdges',
      'deleteNodes',
      'manageGroups',
      'moveNodes',
      'proposeTaskPlan',
      'readAsset',
      'readCapabilities',
      'readGraph',
      'readOperation',
      'readPage',
      'readResult',
      'rememberMemory',
      'renameNode',
      'requestTaskConfirmation',
      'researchDesign',
      'resizeNodes',
      'runFrom',
      'runGroup',
      'runNode',
      'sliceImage',
      'splitGrid',
      'stopRun',
      'updateNode',
      'updateTaskStep',
      'visualReview',
    ])
    for (const t of AGENT_TOOLS) expect(t.parameters).toMatchObject({ type: 'object' })
  })

  it('★★ 模型可见的 schema 与领域 ToolRegistry 完全同源', () => {
    expect(AGENT_TOOLS.map((tool) => tool.name).sort()).toEqual(
      AGENT_TOOL_DEFINITIONS.map((tool) => tool.name).sort(),
    )
  })

  it('关闭画布巡检时不再向模型暴露 visualReview', () => {
    const tools = agentToolsForCapabilities({ canvasReview: false })
    expect(tools.some((tool) => tool.name === 'visualReview')).toBe(false)
    expect(agentToolsForCapabilities({ canvasReview: true })).toBe(AGENT_TOOLS)
  })

  it('关闭「联网」时 researchDesign / readPage 整组不暴露，任何档位都一样', () => {
    const off = agentToolsForCapabilities({ canvasReview: true, webResearch: false }).map((t) => t.name)
    expect(off).not.toContain('researchDesign')
    expect(off).not.toContain('readPage')
    expect(off).toContain('visualReview')
    const research = agentToolsForRequestMode('design_research', {
      canvasReview: false,
      webResearch: false,
    }).map((t) => t.name)
    expect(research).not.toContain('researchDesign')
    expect(research).not.toContain('readPage')
    expect(research).toContain('curateReferences')
    const on = agentToolsForRequestMode('design_research', { canvasReview: false }).map((t) => t.name)
    expect(on).toEqual(expect.arrayContaining(['researchDesign', 'readPage']))
  })

  it('★★ 联网开着时，任何请求档位都带搜索 / 读页（用户 2026-11-13：找图被答成「没有搜索工具」）', () => {
    for (const mode of [
      'simple_generate',
      'reference_edit',
      'design_research',
      'canvas_operation',
      'complex_plan',
    ] as const) {
      const names = agentToolsForRequestMode(mode, {
        canvasReview: false,
        webResearch: true,
      }).map((tool) => tool.name)
      expect(names).toEqual(expect.arrayContaining(['researchDesign', 'readPage']))
    }
    const off = agentToolsForRequestMode('reference_edit', {
      canvasReview: false,
      webResearch: false,
    }).map((tool) => tool.name)
    expect(off).not.toContain('researchDesign')
    expect(off).not.toContain('readPage')
  })

  it('问题卡在简单生成 / 参考改图 / 设计调研三档都可用，画布操作档不给', () => {    for (const mode of ['simple_generate', 'reference_edit', 'design_research'] as const) {
      expect(agentToolsForRequestMode(mode, { canvasReview: false }).map((t) => t.name)).toContain('askQuestions')
    }
    expect(
      agentToolsForRequestMode('canvas_operation', { canvasReview: false }).map((t) => t.name),
    ).not.toContain('askQuestions')
  })

  it('能力发现：「读网页 / 联网」能加载 readPage；关闭联网后的候选里不再出现联网工具', () => {
    expect(discoverAgentTools('帮我读一下这个网页链接').tools.map((t) => t.name)).toContain('readPage')
    const off = discoverAgentTools(
      '联网搜索',
      agentToolsForCapabilities({ canvasReview: false, webResearch: false }),
    )
    expect(off.tools.map((t) => t.name)).not.toContain('researchDesign')
    expect(off.tools.map((t) => t.name)).not.toContain('readPage')
  })

  it('readPage 只接受 http(s) 网址并转给注入的读取服务', async () => {
    const readPage = vi.fn(async () => ({ ok: true }))
    const ctx: AgentToolContext = { ...setup().ctx, readPage }
    expect(await executeReadTool('readPage', { url: 'ftp://x' }, ctx)).toMatchObject({ ok: false })
    expect(readPage).not.toHaveBeenCalled()
    await executeReadTool('readPage', { url: ' https://example.com/a ' }, ctx)
    expect(readPage).toHaveBeenCalledWith({ url: 'https://example.com/a' })
  })

  it('★ 按请求档位裁剪工具，简单出图不再拿到全量工具', () => {
    /* 联网工具由上面那条专门覆盖；这里只钉「档位本身的裁剪」 */
    const simple = agentToolsForRequestMode('simple_generate', {
      canvasReview: false,
      webResearch: false,
    }).map((tool) => tool.name)
    expect(simple.sort()).toEqual([
      'applyPlan',
      'askQuestions',
      'curateReferences',
      'readCapabilities',
      'readGraph',
      'readOperation',
      'readResult',
      'rememberMemory',
      'runNode',
    ])

    const research = agentToolsForRequestMode('design_research', {
      canvasReview: false,
    }).map((tool) => tool.name)
    expect(research).toContain('researchDesign')
    expect(research).not.toContain('moveNodes')

    const operation = agentToolsForRequestMode('canvas_operation', {
      canvasReview: false,
      webResearch: false,
    }).map((tool) => tool.name)
    expect(operation).toContain('moveNodes')
    expect(operation).toContain('renameNode')
    expect(operation).toContain('applyCanvasBatch')
    expect(operation).toContain('rememberMemory')
    expect(operation).not.toContain('researchDesign')
  })

  it('★★ 能力索引先返回说明与 schema，再允许本轮加载匹配工具', () => {
    const found = discoverAgentTools(
      '把刚生成的 16 个节点拖动并摆放成一排，放到空位置',
      agentToolsForCapabilities({ canvasReview: false }),
    )
    expect(found.result.loaded).toEqual(
      expect.arrayContaining(['moveNodes', 'arrangeNodes']),
    )
    expect(found.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['moveNodes', 'arrangeNodes']),
    )
    expect(found.tools.find((tool) => tool.name === 'arrangeNodes')?.parameters).toMatchObject({
      type: 'object',
    })
  })

  it('★★ 改名 / 改标题查询只加载 renameNode，不混入 updateNode', () => {
    for (const query of [
      '改节点标题',
      'rename node title',
      '把节点重命名成新标题',
      '修改节点名称',
      '设置名称',
      '标题改成「封面」',
      '把节点名称改成「封面」',
    ]) {
      const found = discoverAgentTools(
        query,
        agentToolsForCapabilities({ canvasReview: false }),
      )
      expect(found.tools.map((tool) => tool.name), query).toContain('renameNode')
      expect(found.tools.map((tool) => tool.name)).not.toContain('updateNode')
      expect(found.result).toMatchObject({ ok: true })
      expect(found.result.loaded).toContain('renameNode')
    }
  })

  it('★★ 批量画布修改与超时恢复都能从能力索引按需加载', () => {
    const batch = discoverAgentTools('一次批量改名、移动和删除多个节点')
    expect(batch.tools.map((tool) => tool.name)).toContain('applyCanvasBatch')

    const operation = discoverAgentTools('请求超时，查询 requestId 的操作状态')
    expect(operation.tools.map((tool) => tool.name)).toContain('readOperation')
  })

  it('★ 移动 / 删除 / 运行的能力匹配不被改名规则误伤', () => {
    const move = discoverAgentTools('把节点移动并排列成一排')
    expect(move.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['moveNodes', 'arrangeNodes']),
    )
    const remove = discoverAgentTools('删除这些节点')
    expect(remove.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['deleteNodes']),
    )
    const run = discoverAgentTools('运行节点生成图片')
    expect(run.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['runNode']),
    )
  })

  it('设计调研读工具把规范化参数交给宿主服务', async () => {
    const researchDesign = vi.fn(async () => ({ ok: true, items: [] }))
    const result = await executeReadTool(
      'researchDesign',
      {
        topic: '  bakery identity  ',
        mode: 'image',
        urls: ['https://www.pinterest.com/pin/42/', 'not-a-url'],
        maxResults: 99,
        imageMaxResults: 50,
      },
      {
        ...setup().ctx,
        researchDesign,
      },
    )

    expect(result).toEqual({ ok: true, items: [] })
    expect(researchDesign).toHaveBeenCalledWith({
      topic: 'bakery identity',
      mode: 'image',
      urls: ['https://www.pinterest.com/pin/42/'],
      maxResults: 24,
      imageMaxResults: 100,
    })
  })

  it('参考分析读工具把真实任务和参考 id 交给宿主服务', async () => {
    const curateReferences = vi.fn(async () => ({
      ok: true,
      summary: '分析了 1 条参考',
      taskKey: 'reference_edit',
      analyzed: [],
      failed: [],
      limitations: [],
    }))
    const result = await executeReadTool(
      'curateReferences',
      {
        task: '  为品牌做一张横向海报  ',
        itemIds: ['ref-kit-1', ' ', 'ref-2'],
      },
      {
        ...setup().ctx,
        curateReferences,
      },
    )

    expect(result).toMatchObject({ ok: true, summary: '分析了 1 条参考' })
    expect(curateReferences).toHaveBeenCalledWith({
      task: '为品牌做一张横向海报',
      itemIds: ['ref-kit-1', 'ref-2'],
    })
  })

  it('★ rememberMemory 把当前项目 / 会话补进候选并交给记忆存储', async () => {
    const rememberMemory = vi.fn(async () => ({
      ok: true,
      memoryId: 'memory-1',
      text: '以后主色都用深绿',
    }))
    const ctx = {
      store: setup().store,
      origin: { x: 0, y: 0 },
      runNodes: vi.fn(),
      memoryContext: {
        workbench: 'canvas' as const,
        projectId: 'p1',
        sessionId: 's1',
      },
      rememberMemory,
    } satisfies AgentToolContext
    const result = await executeConfirmedTool(
      'rememberMemory',
      {
        text: '以后这个项目主色都用深绿',
        kind: 'fact',
        scope: 'project',
        key: 'brand.primaryColor',
      },
      ctx,
    )
    expect(result).toEqual({
      ok: true,
      memoryId: 'memory-1',
      text: '以后主色都用深绿',
    })
    expect(rememberMemory).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: 'project',
        projectId: 'p1',
        key: 'brand.primarycolor',
      }),
    )
  })

  it('★★ 任务计划严格按顺序推进，产出步骤验收后才允许完成', async () => {
    let current: import('../../../domain/agent/taskPlan').AgentTaskPlan | undefined
    const save = vi.fn(async (plan: import('../../../domain/agent/taskPlan').AgentTaskPlan) => {
      current = plan
      return plan
    })
    const ctx = {
      ...setup().ctx,
      taskPlan: {
        get: async () => current,
        save,
      },
    } satisfies AgentToolContext

    const proposed = (await executeConfirmedTool(
      'proposeTaskPlan',
      {
        title: '品牌视觉套件',
        summary: '先梳理输入，再生成视觉规范',
        assumptions: ['品牌名暂定 HE YU'],
        steps: [
          { id: 'research', title: '梳理品牌输入', requiresConfirmation: false },
          { id: 'visual', title: '生成视觉规范', requiresConfirmation: true },
          { id: 'deliver', title: '制作应用物料', requiresConfirmation: true },
        ],
      },
      ctx,
    )) as { ok: boolean; plan: import('../../../domain/agent/taskPlan').AgentTaskPlan }
    expect(proposed.ok).toBe(true)
    expect(proposed.plan.currentStepId).toBe('research')
    expect(proposed.plan.assumptions).toEqual(['品牌名暂定 HE YU'])

    const updated = (await executeConfirmedTool(
      'updateTaskStep',
      { stepId: 'research', status: 'done', note: '已整理 4 项输入' },
      ctx,
    )) as { ok: boolean; plan: import('../../../domain/agent/taskPlan').AgentTaskPlan }
    expect(updated.ok).toBe(true)
    expect(updated.plan.currentStepId).toBeUndefined()
    expect(updated.plan.steps[0]).toMatchObject({
      status: 'done',
      note: '已整理 4 项输入',
    })

    const started = (await executeConfirmedTool(
      'updateTaskStep',
      { stepId: 'visual', status: 'in_progress' },
      ctx,
    )) as { ok: boolean; plan: import('../../../domain/agent/taskPlan').AgentTaskPlan }
    expect(started.ok).toBe(true)
    expect(started.plan.currentStepId).toBe('visual')

    expect(
      await executeConfirmedTool(
        'updateTaskStep',
        { stepId: 'visual', status: 'done' },
        ctx,
      ),
    ).toMatchObject({ ok: false })

    current = {
      ...started.plan,
      steps: started.plan.steps.map((step) =>
        step.id === 'visual' ? { ...step, resultsReadyAt: 175 } : step,
      ),
    }
    expect(
      await executeConfirmedTool(
        'requestTaskConfirmation',
        {
          stepId: 'visual',
          purpose: 'review',
          question: '这版视觉规范是否满意？',
        },
        ctx,
      ),
    ).toMatchObject({
      ok: true,
      approved: true,
      purpose: 'review',
      stepId: 'visual',
      plan: {
        steps: [
          { id: 'research', status: 'done' },
          { id: 'visual', status: 'in_progress', reviewApprovedAt: expect.any(Number) },
          { id: 'deliver', status: 'pending' },
        ],
      },
    })

    const completed = (await executeConfirmedTool(
      'updateTaskStep',
      { stepId: 'visual', status: 'done' },
      ctx,
    )) as { ok: boolean; plan: import('../../../domain/agent/taskPlan').AgentTaskPlan }
    expect(completed.ok).toBe(true)
    expect(completed.plan.steps.map((step) => step.status)).toEqual([
      'done',
      'done',
      'pending',
    ])
    expect(completed.plan.currentStepId).toBeUndefined()
    expect(save).toHaveBeenCalled()
  })

  it('★★ 生成成功后标记结果待验收，并拦住下一阶段建图', async () => {
    let current: import('../../../domain/agent/taskPlan').AgentTaskPlan = {
      id: 'plan-review',
      title: 'Logo 设计',
      steps: [
        {
          id: 'logo',
          title: '生成 Logo',
          status: 'in_progress',
          requiresConfirmation: true,
          startedAt: 1,
        },
        {
          id: 'deck',
          title: '制作作品集',
          status: 'pending',
          requiresConfirmation: true,
        },
      ],
      currentStepId: 'logo',
      createdAt: 1,
      updatedAt: 1,
    }
    const save = vi.fn(async (plan: typeof current) => {
      current = plan
      return plan
    })
    const ctx = {
      ...setup().ctx,
      taskPlan: {
        get: async () => current,
        save,
      },
    } satisfies AgentToolContext

    const ran = (await executeConfirmedTool(
      'runNode',
      { nodeIds: ['node-logo'] },
      ctx,
    )) as {
      ok: boolean
      plan: import('../../../domain/agent/taskPlan').AgentTaskPlan
    }
    expect(ran.ok).toBe(true)
    expect(ran.plan.steps[0]?.resultsReadyAt).toEqual(expect.any(Number))

    expect(
      await executeConfirmedTool(
        'applyPlan',
        {
          summary: '下一阶段',
          nodes: [
            {
              localId: 'page',
              type: 'generation',
              data: { mode: 'image', prompt: '作品集内页' },
            },
          ],
          edges: [],
        },
        ctx,
      ),
    ).toMatchObject({
      ok: false,
      problems: expect.arrayContaining([expect.stringContaining('等用户验收')]),
    })
  })
})

describe('统一输出比例约束', () => {
  it('★★ applyPlan 在落地前把用户明确要求的比例写到全部生成节点', async () => {
    const { store, ctx } = setup()
    const result = await executeConfirmedTool(
      'applyPlan',
      {
        summary: '五张电商主图',
        nodes: [
          {
            localId: 'a',
            type: 'generation',
            data: { prompt: '白底主图', ratio: '16:9' },
            order: 0,
          },
          {
            localId: 'b',
            type: 'generation',
            data: { prompt: '截面主图' },
            order: 0,
          },
        ],
        edges: [],
      },
      { ...ctx, uniformImageRatio: '1:1' },
    )
    expect(result).toMatchObject({ ok: true })
    expect(
      store
        .getSnapshot()
        .nodes.filter((node) => node.type === 'generation')
        .map((node) => (node.data as { ratio?: string }).ratio),
    ).toEqual(['1:1', '1:1'])
  })

  it('★★ runNode 在付费前拦住比例不一致，不调用执行器', async () => {
    const { store, ctx, runNodes } = setup()
    const id = addNode(
      store,
      'generation',
      { prompt: '白底主图', ratio: '16:9' },
      '白底主图',
    )
    const result = await executeConfirmedTool(
      'runNode',
      { nodeIds: [id] },
      { ...ctx, uniformImageRatio: '1:1' },
    )
    expect(result).toMatchObject({
      ok: false,
      problems: [expect.stringContaining('本轮要求整组统一为 1:1')],
    })
    expect(runNodes).not.toHaveBeenCalled()
  })
})

describe('读类工具', () => {
  it('★ readGraph 报出节点、连线和「出过图没有」', async () => {
    const { store, ctx } = setup()
    const p = addNode(store, 'prompt', { text: '橘猫' })
    const g = addNode(store, 'generation', { mode: 'image', assetHash: 'h1' })
    store.dispatch({ kind: 'edge.connect', source: p, target: g })

    const s = readGraphSummary(store, 'all')
    expect(s.nodes).toHaveLength(2)
    expect(s.nodes.find((n) => n.id === g)?.hasOutput).toBe(true)
    expect(s.nodes.find((n) => n.id === p)?.hasOutput).toBe(false)
    /**
     * ★★ 摘要要带**正文**（用户 2026-10-05 第六批：换风格时模型拿节点名当内容，
     * 把「只换 3D 风格」做成了「重画一只钓鱼的小猫」）。
     * 提示词节点读 `data.text`，生成节点读 `data.prompt`。
     */
    expect(s.nodes.find((n) => n.id === p)?.prompt).toBe('橘猫')
    expect(s.edges).toEqual([
      expect.objectContaining({
        id: expect.any(String),
        source: p,
        target: g,
        sourcePort: 'output',
        targetPort: 'input',
      }),
    ])

    // 通过执行器调也一样（循环走的就是这个入口）
    expect(await executeReadTool('readGraph', { scope: 'all' }, ctx)).toMatchObject({
      nodes: expect.any(Array),
    })
  })

  it('★★ readGraph 报出坐标、区域、邻接关系与真实 edge id', () => {
    const { store } = setup()
    const left = addNode(store, 'prompt', { text: '左' }, '左侧提示词')
    const right = addNode(store, 'generation', { mode: 'image', prompt: '右' }, '右侧生成')
    store.dispatch({ kind: 'node.move', ids: [right], dx: 640, dy: 240, phase: 'end' })
    store.dispatch({ kind: 'edge.connect', source: left, target: right })

    const summary = readGraphSummary(store, 'all')
    const leftNode = summary.nodes.find((node) => node.id === left)!
    const rightNode = summary.nodes.find((node) => node.id === right)!
    expect(summary.bounds).toMatchObject({ x: 0, y: 0 })
    expect(leftNode).toMatchObject({ x: 0, y: 0, zone: '左上' })
    expect(rightNode.center?.x).toBeGreaterThan(leftNode.center?.x ?? 0)
    expect(leftNode.nearby?.[0]).toMatchObject({ nodeId: right, direction: '右' })
    expect(leftNode.downstream).toContain(right)
    expect(rightNode.upstream).toContain(left)
    expect(summary.edges[0]?.id).toEqual(expect.any(String))
  })

  it('★★ readAsset 只报节点记下来的真实像素，没记就不编', async () => {
    const { store, ctx } = setup()
    const withSize = addNode(store, 'generation', {
      mode: 'image',
      naturalSize: { width: 1024, height: 768 },
    }, '商品主图')
    const noSize = addNode(store, 'generation', { mode: 'image' }, '草稿图')

    const out = readAssetInfo(store, [withSize, noSize, 'nope'])
    expect(out[0]).toMatchObject({ nodeId: withSize, title: '商品主图', width: 1024, height: 768 })
    // 没记录尺寸 → 不出现 width/height（编一个会让 agent 判断错）
    expect(out[1]!.width).toBeUndefined()
    expect(out[2]!.mime).toBe('unknown')

    expect(await executeReadTool('readAsset', { nodeIds: [withSize] }, ctx)).toMatchObject({
      assets: expect.any(Array),
    })
  })

  it('★ readResult：有产物就是 ok，没有就是 empty，节点不存在就 missing', () => {
    const { store } = setup()
    const ok = addNode(store, 'generation', { mode: 'image', assetHash: 'h1' }, '三视图设定')
    const empty = addNode(store, 'generation', { mode: 'image' })
    const out = readResults(store, [ok, empty, 'gone'])
    expect(out.map((r) => r.status)).toEqual(['ok', 'empty', 'missing'])
    expect(out[0]).toMatchObject({ title: '三视图设定' })
  })

  it('★ readOperation 只把 requestId 交给持久账本查询端口', async () => {
    const { ctx } = setup()
    const readOperation = vi.fn(async () => ({
      ok: true,
      requestId: 'agent:job:step:call',
      status: 'pending',
    }))
    const result = await executeReadTool(
      'readOperation',
      { requestId: 'agent:job:step:call' },
      { ...ctx, readOperation },
    )
    expect(result).toMatchObject({ ok: true, status: 'pending' })
    expect(readOperation).toHaveBeenCalledWith('agent:job:step:call')
  })

  it('readAsset/readResult 使用真实 assetMime，readResult 返回已知失败原因', () => {
    const { store } = setup()
    const video = addNode(store, 'generation', {
      mode: 'video',
      assetHash: 'h-video',
      assetMime: 'video/webm',
    })
    const unknownMime = addNode(store, 'generation', {
      mode: 'image',
      assetHash: 'h-unknown',
      assetMime: 'audio/x-old',
    })
    const failed = addNode(store, 'generation', { mode: 'image' })

    const assets = readAssetInfo(store, [video, unknownMime])
    expect(assets[0]).toMatchObject({ mime: 'video/webm' })
    expect(assets[1]).toMatchObject({ mime: 'audio/x-old' })

    const results = readResults(store, [video, unknownMime, failed], (nodeId) =>
      nodeId === failed
        ? { kind: 'failed', error: { kind: 'channel', detail: 'missingModel' } }
        : undefined,
    )
    expect((results[0] as { outputs?: { mime: string }[] }).outputs?.[0]).toMatchObject({ mime: 'video/webm' })
    expect((results[1] as { outputs?: { mime: string }[] }).outputs?.[0]).toMatchObject({ mime: 'audio/x-old' })
    expect(results[2]).toMatchObject({
      status: 'failed',
      reason: expect.stringContaining('模型'),
    })
  })

  it('resizeNodes 允许单独传 useMax', async () => {
    const { store, ctx } = setup()
    const a = addNode(store, 'generation', { mode: 'image' })
    const b = addNode(store, 'generation', { mode: 'image' })
    store.dispatch({
      kind: 'node.create',
      projectId: 'p1',
      type: 'generation',
      id: b,
      at: { x: 400, y: 0 },
      data: { mode: 'image' },
    })
    const out = await executeConfirmedTool('resizeNodes', { nodeIds: [a, b], useMax: true }, ctx)
    expect(out).toMatchObject({ ok: true })
    const nodes = store.getSnapshot().nodes.filter((node) => [a, b].includes(node.id))
    expect(nodes.every((node) => Number.isFinite(node.w))).toBe(true)
    expect(new Set(nodes.map((node) => node.w)).size).toBe(1)
  })

  it('★★ resizeNodes 撞到最小尺寸时仍保持原始宽高比', async () => {
    const { store, ctx } = setup()
    const id = addNode(store, 'generation', { mode: 'image' })
    store.dispatch({
      kind: 'node.resize',
      id,
      rect: { x: 0, y: 0, w: 320, h: 200 },
      phase: 'end',
    })

    await executeConfirmedTool('resizeNodes', { nodeIds: [id], height: 50 }, ctx)
    const node = store.getSnapshot().nodes.find((item) => item.id === id)!
    expect(node.w / node.h).toBeCloseTo(320 / 200, 6)
    expect(node.w).toBeGreaterThanOrEqual(240)
    expect(node.h).toBeGreaterThanOrEqual(192)
  })

  it('★★ visualReview 只调用只读子代理，不改画布，并解析应用层给的节点别名', async () => {
    const { store, ctx } = setup()
    const visualReview = vi.fn(async () => ({
      ok: true as const,
      verdict: 'needs_changes' as const,
      summary: '标题需要修改',
      issues: [
        {
          severity: 'blocking' as const,
          category: 'text' as const,
          nodeId: 'node-real',
          problem: '标题有一个错字',
          suggestion: '修正错字',
        },
      ],
      targetNodeIds: ['node-real'],
      limitations: [],
    }))
    const before = store.getSnapshot()
    const result = await executeReadTool(
      'visualReview',
      { nodeIds: ['g1'], checklist: '检查标题' },
      {
        ...ctx,
        resolveNodeIds: (ids) => ids.map((id) => (id === 'g1' ? 'node-real' : id)),
        visualReview,
      },
    )

    expect(visualReview).toHaveBeenCalledWith({
      nodeIds: ['node-real'],
      checklist: '检查标题',
    })
    expect(result).toMatchObject({
      verdict: 'needs_changes',
      targetNodeIds: ['node-real'],
    })
    expect(store.getSnapshot()).toBe(before)
  })

  /**
   * ★★ **批量 / 循环的产物落在承载节点上**（用户 2026-10-16：「执行是出了图的，
   * 但他的已读结果是没有留下记录」）。
   *
   * 分发器展开后的后续几次产物不在源节点上，而在带着 `data.__carrierOf = 源节点 id`
   * 的承载节点上（见 `canvasPlacement`）。只读源节点自己的 `assetHash` 会得到 `empty` ——
   * 画布上明明挂着图，agent 却以为没出图、再提交一次。
   */

  it('★★ readResult 遇到最近一次失败时，旧产物不能被伪报成本次成功', () => {
    const { store } = setup()
    const id = addNode(store, 'generation', {
      mode: 'image',
      assetHash: 'old-success',
    })
    const out = readResults(store, [id], (nodeId) =>
      nodeId === id
        ? { kind: 'failed', reason: '最近一次生成超时' }
        : undefined,
    )
    expect(out[0]).toMatchObject({
      status: 'failed',
      reason: '最近一次生成超时',
      outputs: [{ hash: 'old-success' }],
      note: expect.stringContaining('不是最近一次失败运行'),
    })
  })
})

describe('写 / 花钱的工具（只由确认后调用）', () => {
  it('★★ applyPlan 真的把图建出来，并回填自检结果', async () => {
    const { store, ctx } = setup()
    const r = (await executeConfirmedTool(
      'applyPlan',
      {
        /**
         * 一段提示词喂**两个**生成节点：这是「不折」的那种形状（用户在复用这段提示词），
         * 所以这里能同时验到「节点真建了 + 连线真连了 + 自检真跑了」。
         * 单步生成会折掉提示词节点，那一条单独测（见下面那条）。
         */
        summary: '一段提示词出两张图',
        nodes: [
          { localId: 'p1', type: 'prompt', data: { text: '橘猫' }, order: 0 },
          { localId: 'g1', type: 'generation', data: { mode: 'image' }, order: 1 },
          { localId: 'g2', type: 'generation', data: { mode: 'image' }, order: 1 },
        ],
        edges: [
          { source: 'p1', target: 'g1' },
          { source: 'p1', target: 'g2' },
        ],
      },
      ctx,
    )) as {
      ok: boolean
      problems: string[]
      createdNodeIds: string[]
      resolvedNodes: {
        localId: string
        nodeId: string
        type: string
        created: boolean
      }[]
    }

    expect(r.ok).toBe(true)
    expect(r.problems).toEqual([])
    expect(r.createdNodeIds).toHaveLength(3)
    expect(r.resolvedNodes.map((node) => node.localId)).toEqual([
      'p1',
      'g1',
      'g2',
    ])
    expect(r.resolvedNodes.every((node) => node.created)).toBe(true)
    expect(r.resolvedNodes.map((node) => node.nodeId)).toEqual(
      expect.arrayContaining(r.createdNodeIds),
    )
    expect(store.getSnapshot().nodes).toHaveLength(3)
    expect(store.getSnapshot().edges).toHaveLength(2)
  })

  it('★★ applyPlan 在回填成功前必须等画布持久化屏障', async () => {
    const { store, ctx } = setup()
    vi.spyOn(store, 'flush').mockRejectedValueOnce(new Error('画布落库失败'))
    await expect(
      executeConfirmedTool(
        'applyPlan',
        {
          summary: '单节点',
          nodes: [
            {
              localId: 'g1',
              type: 'generation',
              data: { mode: 'image', prompt: '测试' },
              order: 0,
            },
          ],
          edges: [],
        },
        ctx,
      ),
    ).rejects.toThrow('画布落库失败')
  })

  it('★★ 模型把新节点与 attach 写成同名时，仍然新建节点并接回原图', async () => {
    const { store, ctx } = setup()
    const source = addNode(store, 'generation', {
      mode: 'image',
      prompt: '原海报',
      assetHash: 'hash-ref',
    })
    const r = (await executeConfirmedTool(
      'applyPlan',
      {
        summary: '参考原海报，重做一个新排版',
        nodes: [
          {
            localId: 'v1',
            type: 'generation',
            data: { mode: 'image', prompt: '保留原海报内容，改成瑞士网格排版' },
            order: 0,
          },
        ],
        attach: [{ localId: 'v1', existingNodeId: source }],
        edges: [],
      },
      ctx,
    )) as { ok: boolean; createdNodeIds: string[] }

    expect(r.ok).toBe(true)
    expect(r.createdNodeIds).toHaveLength(1)
    const graph = store.getSnapshot()
    expect(graph.nodes).toHaveLength(2)
    expect(graph.edges).toContainEqual(
      expect.objectContaining({ source, target: r.createdNodeIds[0] }),
    )
  })

  /**
   * ★★ 用户 2026-10-04 第 4 条：「我用 agent 生图的时候卡在了没有写提示词在流程里面，
   * 单独生成图片应该是直接一个生成节点就可以了，然后把提示词输入进去再向我确认生成，
   * 当前是流程是新建了一个提示词节点和连接的生成节点」。
   *
   * 这条走**完整的落地链**（归一化 → 校验 → 建节点 → 自检），不是只看归一化那一步 ——
   * 用户能看到的只是落地之后的画布。
   */
  it('★★ 单步生成落地**只建一个节点**：提示词写在生成节点上，不留中间那个提示词节点', async () => {
    const { store } = setup()
    const asked: string[][] = []
    const ctx: AgentToolContext = {
      store,
      origin: { x: 0, y: 0 },
      runNodes: vi.fn(async () => []),
      defaultsForNewNode: vi.fn(async (types: readonly string[]) => {
        asked.push([...types])
        return { generation: { channelId: 'ch-1', model: 'relay-img' } }
      }),
    } as unknown as AgentToolContext

    const r = (await executeConfirmedTool(
      'applyPlan',
      {
        summary: '提示词 → 生成',
        nodes: [
          { localId: 'p1', type: 'prompt', data: { text: '橘猫' }, order: 0 },
          { localId: 'g1', type: 'generation', data: { mode: 'image' }, order: 1 },
        ],
        edges: [{ source: 'p1', target: 'g1' }],
      },
      ctx,
    )) as { ok: boolean; createdNodeIds: string[] }

    expect(r.ok).toBe(true)
    expect(r.createdNodeIds).toHaveLength(1)
    const g = store.getSnapshot()
    expect(g.nodes).toHaveLength(1)
    expect(g.edges).toHaveLength(0)
    expect(g.nodes[0]!.type).toBe('generation')
    expect((g.nodes[0]!.data as Record<string, unknown>).prompt).toBe('橘猫')
    /** 折掉之后**只会问生成节点那一档**：提示词那条配方根本用不上 */
    expect(asked).toEqual([['generation']])
  })

  it('★★ 计划非法 → 不落地，把逐条错误回填（模型据此改）', async () => {
    const { store, ctx } = setup()
    const r = (await executeConfirmedTool(
      'applyPlan',
      { summary: 'x', nodes: [{ localId: 'a', type: '不存在的类型', data: {}, order: 0 }], edges: [] },
      ctx,
    )) as { ok: boolean; problems: string[] }

    expect(r.ok).toBe(false)
    expect(r.problems.join()).toContain('不认识')
    expect(store.getSnapshot().nodes).toHaveLength(0)
  })

  /**
   * ★★ 落地前先取默认配方。
   *
   * 这条盯的是「agent 建的节点」与「手建的节点」同源：手建的走
   * `createNodeWithDefaults` 会带上默认渠道 + 模型，agent 这条必须问同一件事，
   * 否则建出来的生成节点是空的 —— 用户点生成只会看到「还没选择渠道」。
   */
  it('★★ applyPlan 会先问默认配方（只问计划里真用到的类型），并写进节点', async () => {
    const { store } = setup()
    const asked: string[][] = []
    const ctx: AgentToolContext = {
      store,
      origin: { x: 0, y: 0 },
      runNodes: vi.fn(async (ids: string[]) => ids.map((nodeId) => ({ nodeId, ok: true }))),
      defaultsForNewNode: vi.fn(async (types: readonly string[]) => {
        asked.push([...types])
        return {
          generation: { channelId: 'ch-1', model: 'relay-img', ratio: '16:9' },
          prompt: { channelId: 'ch-2', model: 'relay-chat' },
        }
      }),
    } as unknown as AgentToolContext

    await executeConfirmedTool(
      'applyPlan',
      {
        /** 同上一组：一段提示词喂两个下游 → 不折，于是「提示词」那一档也真的用得上 */
        summary: '一段提示词出两张图',
        nodes: [
          { localId: 'p1', type: 'prompt', data: { text: '橘猫' }, order: 0 },
          { localId: 'g1', type: 'generation', data: { mode: 'image' }, order: 1 },
          { localId: 'g2', type: 'generation', data: { mode: 'image' }, order: 1 },
        ],
        edges: [
          { source: 'p1', target: 'g1' },
          { source: 'p1', target: 'g2' },
        ],
      },
      ctx,
    )

    // 两种类型各问一次（去重后一起问，不是逐个节点问）
    expect(asked).toEqual([['prompt', 'generation']])
    const nodes = store.getSnapshot().nodes
    const gen = nodes.find((n) => n.type === 'generation')!.data as Record<string, unknown>
    expect(gen.channelId).toBe('ch-1')
    expect(gen.model).toBe('relay-img')
    expect(gen.ratio).toBe('16:9')
  })

  it('★★ 品牌套件素材随 applyPlan 写进生成节点，最终请求可直接读取', async () => {
    const { store } = setup()
    const contextAssets = [
      { hash: 'logo-hash', mime: 'image/png', role: 'logo' as const, name: 'Sogami Logo' },
      { hash: 'ref-hash', mime: 'image/jpeg', role: 'reference' as const, name: '目录参考' },
    ]
    const ctx: AgentToolContext = {
      store,
      origin: { x: 0, y: 0 },
      runNodes: vi.fn(async () => []),
      defaultsForNewNode: vi.fn(async () => ({
        generation: { channelId: 'ch-1', model: 'relay-img' },
      })),
      contextAssetsForGenerated: (type: AgentNodeType) =>
        type === 'generation' ? contextAssets : undefined,
    } as unknown as AgentToolContext

    const result = (await executeConfirmedTool(
      'applyPlan',
      {
        summary: 'Sogami 品牌目录页',
        nodes: [
          {
            localId: 'g1',
            type: 'generation',
            data: { mode: 'image', prompt: '为 Sogami 设计目录页' },
            order: 0,
          },
        ],
        edges: [],
      },
      ctx,
    )) as { ok: boolean }

    expect(result.ok).toBe(true)
    const generation = store
      .getSnapshot()
      .nodes.find((node) => node.type === 'generation')
    expect(generation?.data).toMatchObject({ contextAssets })
  })

  /**
   * ★★ 用户点选的**图片 / 视频模型**要按节点用途落到节点上
   * （用户 2026-10-03：「我创作面板有什么模型就用什么模型，分了图片和视频…模型有三个
   * 选项」）。两个档位一个都别串：文生图拿图片模型、图生视频拿视频模型。
   */
  it('★★ 图片 / 视频两档模型按节点用途分别落上（不串档）', async () => {
    const { store } = setup()
    const ctx: AgentToolContext = {
      store,
      origin: { x: 0, y: 0 },
      runNodes: vi.fn(async () => []),
      defaultsForNewNode: vi.fn(async () => ({
        generation: { channelId: 'ch-default', model: 'default-model' },
      })),
      recipeForGenerated: (_type: string, node: { data: Record<string, unknown> }) =>
        node.data.mode === 'video'
          ? { channelId: 'ch-v', model: 'Video Model' }
          : { channelId: 'ch-i', model: 'Image Model' },
    } as unknown as AgentToolContext

    await executeConfirmedTool(
      'applyPlan',
      {
        summary: '一张图 + 一段视频',
        nodes: [
          /** 各带正文：这里要验的是**选路**，不然后面那条「跑不起来的生成节点」会把计划拦下 */
          { localId: 'g1', type: 'generation', data: { mode: 'image', prompt: '一只猫' }, order: 0 },
          { localId: 'g2', type: 'generation', data: { mode: 'video', prompt: '一段猫' }, order: 1 },
        ],
        edges: [],
      },
      ctx,
    )

    const dataOf = (mode: string) =>
      store
        .getSnapshot()
        .nodes.filter((n) => n.type === 'generation')
        .map((n) => n.data as Record<string, unknown>)
        .find((d) => d.mode === mode)
    expect(dataOf('image')).toMatchObject({ channelId: 'ch-i', model: 'Image Model' })
    expect(dataOf('video')).toMatchObject({ channelId: 'ch-v', model: 'Video Model' })
  })

  it('★ 计划里自己写了模型时以计划为准（他当场点名的优先，§11）', async () => {
    const { store } = setup()
    const ctx: AgentToolContext = {
      store,
      origin: { x: 0, y: 0 },
      runNodes: vi.fn(async () => []),
      defaultsForNewNode: vi.fn(async () => ({
        generation: { channelId: 'ch-default', model: 'default-model' },
      })),
      recipeForGenerated: () => ({ channelId: 'ch-i', model: 'Image Model' }),
    } as unknown as AgentToolContext

    await executeConfirmedTool(
      'applyPlan',
      {
        summary: 'x',
        nodes: [
          {
            localId: 'g1',
            type: 'generation',
            data: { mode: 'image', model: 'Plan Model', prompt: '一只猫' },
            order: 0,
          },
        ],
        edges: [],
      },
      ctx,
    )
    const gen = store
      .getSnapshot()
      .nodes.find((n) => n.type === 'generation')!.data as Record<string, unknown>
    expect(gen.model).toBe('Plan Model')
  })

  it('★★ 用户本轮 @ 的模型压过参考图旧模型，并进入 applyPlan 自检', async () => {
    const { store, ctx } = setup()
    const source = addNode(store, 'generation', {
      mode: 'image',
      model: 'Nano Banana 2.1',
      ratio: '16:9',
      quality: 'high',
    })
    const explicitCtx: AgentToolContext = {
      ...ctx,
      defaultsForNewNode: vi.fn(async () => ({
        generation: { channelId: 'ch-default', model: 'Nano Banana 2.1' },
      })),
      recipeForGenerated: () => ({
        channelId: 'ch-default',
        model: 'Nano Banana 2.1',
      }),
      explicitRecipeForGenerated: () => ({
        channelId: 'ch-user',
        model: 'GPT Image 2',
      }),
    }

    const result = (await executeConfirmedTool(
      'applyPlan',
      {
        summary: '用用户点名的模型生成一张',
        attach: [{ localId: 'src', existingNodeId: source }],
        nodes: [
          { localId: 'src', type: 'generation', data: {}, order: 0 },
          {
            localId: 'g1',
            type: 'generation',
            data: { mode: 'image', prompt: '海边玩水' },
            order: 1,
          },
        ],
        edges: [{ source: 'src', target: 'g1' }],
      },
      explicitCtx,
    )) as { ok: boolean; problems: string[]; createdNodeIds: string[] }

    expect(result.ok).toBe(true)
    expect(result.problems).toEqual([])
    const data = store.getSnapshot().nodes.find((node) => node.id === result.createdNodeIds[0])!
      .data as Record<string, unknown>
    expect(data).toMatchObject({
      channelId: 'ch-user',
      model: 'GPT Image 2',
      ratio: '16:9',
      quality: 'high',
    })
  })

  it('★★ applyPlan 自检会拦住“实际写入模型与用户点名不一致”', async () => {
    const { store, ctx } = setup()
    const source = addNode(store, 'generation', { mode: 'image', model: 'Nano Banana 2.1' })
    let explicitCalls = 0
    const explicitCtx: AgentToolContext = {
      ...ctx,
      defaultsForNewNode: vi.fn(async () => ({
        generation: { channelId: 'ch-default', model: 'Nano Banana 2.1' },
      })),
      explicitRecipeForGenerated: () => ({
        channelId: 'ch-user',
        model: explicitCalls++ === 0 ? 'GPT Image 2' : 'Another Model',
      }),
    }

    const result = (await executeConfirmedTool(
      'applyPlan',
      {
        summary: '模型自检',
        attach: [{ localId: 'src', existingNodeId: source }],
        nodes: [
          { localId: 'src', type: 'generation', data: {}, order: 0 },
          {
            localId: 'g1',
            type: 'generation',
            data: { mode: 'image', prompt: '一只猫' },
            order: 1,
          },
        ],
        edges: [{ source: 'src', target: 'g1' }],
      },
      explicitCtx,
    )) as { ok: boolean; problems: string[] }

    expect(result.ok).toBe(false)
    expect(result.problems.join('\n')).toContain('明确要求使用 Another Model')
    expect(result.problems.join('\n')).toContain('实际写入的是 GPT Image 2')
  })

  it('★ updateNode 改参数；节点不存在则如实报错', async () => {
    const { store, ctx } = setup()
    const id = addNode(store, 'generation', { mode: 'image' })
    expect(await executeConfirmedTool('updateNode', { nodeId: id, data: { ratio: '16:9' } }, ctx)).toEqual(
      { ok: true },
    )
    const r = (await executeConfirmedTool('updateNode', { nodeId: 'gone', data: {} }, ctx)) as {
      ok: boolean
    }
    expect(r.ok).toBe(false)
  })

  it('★ renameNode 只改标题，并返回改前名称', async () => {
    const { store, ctx } = setup()
    const id = addNode(store, 'prompt', {}, '旧标题')
    const result = await executeConfirmedTool(
      'renameNode',
      { nodeId: id, title: '新标题' },
      ctx,
    )
    expect(result).toMatchObject({
      ok: true,
      nodeId: id,
      title: '新标题',
      previousTitle: '旧标题',
    })
    expect(store.getSnapshot().nodes.find((node) => node.id === id)?.title).toBe('新标题')
    expect(store.getSnapshot().nodes.find((node) => node.id === id)?.data).toMatchObject({})
  })

  it('★★ 用户确认后目标节点已变化 → 版本保护拒绝旧操作', async () => {
    const { store, ctx } = setup()
    const id = addNode(store, 'prompt', {}, '原名称')
    const prepared = prepareMutationCall({
      name: 'renameNode',
      args: { nodeId: id, title: 'Agent 想改的名称' },
      graph: store.getSnapshot(),
      revision: store.getRevision?.() ?? 0,
    })
    expect(prepared.ok).toBe(true)
    if (!prepared.ok) return
    store.dispatch({ kind: 'node.rename', id, title: '用户刚改的名称' })
    const result = await executeConfirmedTool('renameNode', prepared.args, ctx)
    expect(result).toMatchObject({ ok: false })
    expect(String((result as { problems?: string[] }).problems?.[0])).toContain(
      '确认后发生了变化',
    )
    expect(store.getSnapshot().nodes.find((node) => node.id === id)?.title).toBe(
      '用户刚改的名称',
    )
  })

  it('★ applyCanvasBatch 经确认工具入口整体执行', async () => {
    const { store, ctx } = setup()
    const a = addNode(store, 'prompt', {}, 'A')
    const b = addNode(store, 'prompt', {}, 'B')
    const result = await executeConfirmedTool(
      'applyCanvasBatch',
      {
        steps: [
          { op: 'rename', nodeId: a, title: '批量后的 A' },
          { op: 'move', nodeIds: [b], dx: 30, dy: 20 },
        ],
      },
      ctx,
    )
    expect(result).toMatchObject({ ok: true, appliedSteps: 2 })
    expect(store.getSnapshot().nodes.find((node) => node.id === a)?.title).toBe('批量后的 A')
  })

  it('★★ updateNode 只认模型，渠道由系统反查并覆盖模型自己的错误 channelId', async () => {
    const { store, ctx } = setup()
    const id = addNode(store, 'generation', {
      mode: 'image',
      channelId: 'ch-builtin-wrong',
      model: 'Old',
    })
    const routed = {
      ...ctx,
      channelIdForModel: vi.fn(() => 'ch-soon'),
    } satisfies AgentToolContext
    expect(
      await executeConfirmedTool(
        'updateNode',
        {
          nodeIds: [id],
          data: { channelId: 'ch-builtin-wrong', model: 'GPT Image 2' },
        },
        routed,
      ),
    ).toEqual({ ok: true })
    expect(store.getSnapshot().nodes.find((n) => n.id === id)!.data).toMatchObject({
      channelId: 'ch-soon',
      model: 'GPT Image 2',
    })
  })

  it('★★ updateNode 找不到模型渠道时整批不改，不留下空渠道', async () => {
    const { store, ctx } = setup()
    const id = addNode(store, 'generation', {
      mode: 'image',
      channelId: 'ch-old',
      model: 'Old',
    })
    const blocked = {
      ...ctx,
      channelIdForModel: vi.fn(() => undefined),
    } satisfies AgentToolContext
    expect(
      await executeConfirmedTool(
        'updateNode',
        { nodeIds: [id], data: { channelId: '', model: 'GPT Image 2' } },
        blocked,
      ),
    ).toMatchObject({ ok: false })
    expect(store.getSnapshot().nodes.find((n) => n.id === id)!.data).toMatchObject({
      channelId: 'ch-old',
      model: 'Old',
    })
  })

  it('★★ 生成节点不允许通过 updateNode 写入对话模型', async () => {
    const { store, ctx } = setup()
    const generation = addNode(store, 'generation', {
      mode: 'image',
      channelId: 'ch-image',
      model: 'GPT Image 2',
    })
    const routed = {
      ...ctx,
      categoryOfModel: (model: string) =>
        model.includes('Deepseek') ? ('chat' as const) : ('image' as const),
      channelIdForModel: vi.fn(() => 'ch-chat'),
    } satisfies AgentToolContext

    const result = await executeConfirmedTool(
      'updateNode',
      { nodeId: generation, data: { model: 'Deepseek 4.1 Flash' } },
      routed,
    )
    expect(result).toMatchObject({ ok: false })
    expect(store.getSnapshot().nodes.find((node) => node.id === generation)!.data).toMatchObject({
      channelId: 'ch-image',
      model: 'GPT Image 2',
    })
  })

  /**
   * ★★ **出过图的节点，正文不许覆盖**（用户 2026-10-05 第五批第 4 条：
   * 「agent 提出的需求应该先新建节点，然后把提示词放在新建节点上，而不是把提示词覆盖原有的节点，
   * 这样才会有原本的记录，否则第一个图片的提示词直接被覆盖了」）。
   *
   * 这是**确定性拦截**：不指望模型自觉。真机上它就是用 updateNode 把
   * 「小猫钓鱼」那句整句换成了「小狗钓鱼」——用户的上一版提示词永久消失。
   * 参数（比例 / 张数 / 模型）仍然可以改：那本来就是让用户随时调的。
   */
  it('★★ updateNode 不许覆盖「已出图」节点的正文；改参数与草稿节点不受影响', async () => {
    const { store, ctx } = setup()
    const id = addNode(store, 'generation', {
      mode: 'image',
      prompt: '小猫钓鱼',
      assetHash: 'h1',
    })
    const refused = (await executeConfirmedTool(
      'updateNode',
      { nodeId: id, data: { prompt: '小狗钓鱼' } },
      ctx,
    )) as { ok: boolean; problems?: string[] }
    expect(refused.ok).toBe(false)
    expect(refused.problems?.join(' ')).toContain('新建')
    /** 正文一个字都没改 */
    expect(
      (store.getSnapshot().nodes.find((n) => n.id === id)!.data as { prompt: string }).prompt,
    ).toBe('小猫钓鱼')

    /** ① 参数照旧可改 */
    expect(
      await executeConfirmedTool('updateNode', { nodeId: id, data: { ratio: '16:9' } }, ctx),
    ).toEqual({ ok: true })

    /** ② 还没出图的节点：正文就是草稿，随便改 */
    const draftId = addNode(store, 'generation', { mode: 'image', prompt: '草稿' })
    expect(
      await executeConfirmedTool('updateNode', { nodeId: draftId, data: { prompt: '改草稿' } }, ctx),
    ).toEqual({ ok: true })
  })

  it('★★ runNode 走注入的执行层（agent 自己不直接发渠道请求）', async () => {
    const { store, ctx, runNodes } = setup()
    const id = addNode(store, 'generation', { mode: 'image' })
    const signal = new AbortController().signal
    const r = (await executeConfirmedTool(
      'runNode',
      { nodeIds: [id] },
      { ...ctx, signal },
    )) as { ok: boolean }
    expect(r.ok).toBe(true)
    expect(runNodes).toHaveBeenCalledWith([id], signal)
  })

  it('★★ runNode 用本轮 applyPlan 的 localId 别名时，会确定性解析成真实节点 id', async () => {
    const { store, ctx, runNodes } = setup()
    const id = addNode(store, 'generation', { mode: 'image' })
    const r = (await executeConfirmedTool(
      'runNode',
      { nodeIds: ['gen_sheet'] },
      {
        ...ctx,
        resolveNodeIds: (ids) => ids.map((nodeId) => (nodeId === 'gen_sheet' ? id : nodeId)),
      },
    )) as { ok: boolean; outcomes: { nodeId: string }[] }
    expect(r.ok).toBe(true)
    expect(runNodes).toHaveBeenCalledWith([id], undefined)
    expect(r.outcomes[0]?.nodeId).toBe(id)
  })

  it('★★ runNode 把失败节点原样回报，不能把失败当成功', async () => {
    const { store, ctx } = setup()
    const id = addNode(store, 'generation', { mode: 'image' })
    const runNodes = vi.fn(async () => [
      {
        nodeId: id,
        ok: false,
        status: 'failed' as const,
        error: '服务端返回错误（HTTP 451）：识别到您当前网络处于暂不支持的地区',
        channelId: 'ch-comfly',
        model: 'gpt-image-2.5-sunburst',
      },
    ])
    const r = (await executeConfirmedTool('runNode', { nodeIds: [id] }, { ...ctx, runNodes })) as {
      ok: boolean
      outcomes: unknown[]
    }
    expect(r.ok).toBe(false)
    expect(r.outcomes[0]).toMatchObject({
      ok: false,
      status: 'failed',
      channelId: 'ch-comfly',
      model: 'gpt-image-2.5-sunburst',
    })
  })

  it('★★ runFrom 沿连线收起点与全部下游，但跳过提示词中间节点', () => {
    const { store } = setup()
    const prompt = addNode(store, 'prompt', { text: '橘猫' })
    const start = addNode(store, 'generation', { mode: 'image', prompt: '起点' })
    const middle = addNode(store, 'generation', { mode: 'image', prompt: '中间' })
    const end = addNode(store, 'generation', { mode: 'image', prompt: '终点' })
    store.dispatch({ kind: 'edge.connect', source: prompt, target: start })
    store.dispatch({ kind: 'edge.connect', source: start, target: middle })
    store.dispatch({ kind: 'edge.connect', source: middle, target: end })

    expect(runFromNodeIds(store, [start])).toEqual({ ok: true, ids: [start, middle, end] })
  })

  it('★★ runFrom 执行时把解析出的整条下游交给注入的执行层', async () => {
    const { store, ctx, runNodes } = setup()
    const start = addNode(store, 'generation', { mode: 'image', prompt: '起点' })
    const end = addNode(store, 'generation', { mode: 'image', prompt: '终点' })
    store.dispatch({ kind: 'edge.connect', source: start, target: end })

    const r = (await executeConfirmedTool('runFrom', { nodeIds: [start] }, ctx)) as {
      ok: boolean
      outcomes: { nodeId: string; ok: boolean }[]
    }

    expect(r.ok).toBe(true)
    expect(runNodes).toHaveBeenCalledWith([start, end], undefined)
    expect(r.outcomes.map((o) => o.nodeId)).toEqual([start, end])
  })
})

/**
 * 落地前的**内容**把关：生成节点必须拿得到提示词。
 *
 * 用户 2026-10-04：「他给我的是一个提示词节点连接两个生图节点，整体的流程是对的，
 * 但是没有提示词」。形状校验（类型 / 连线 / order）全过，可内容是空的 ——
 * `generationSpec.toRunRequest` 在提示词为空时直接返回 null，
 * 这种节点点多少次都不会发请求，落地了也只是给用户一张跑不动的图。
 */
describe('planProblems · 跑不起来的生成节点', () => {
  const plan = (nodes: unknown[], edges: unknown[] = []) => ({
    summary: 's',
    nodes,
    edges,
  })

  it('★★ 生成节点自己没有正文、上游也没有能给文字的节点 → 拦下，并说清怎么办', () => {
    const r = planProblems(
      plan([{ localId: 'g1', type: 'generation', data: { mode: 'image' }, order: 0 }]),
      [],
    )
    expect(r.plan).toBeNull()
    expect(r.problems.join()).toContain('提示词')
    expect(r.problems.join()).toContain('data.prompt')
  })

  it('★★ 只有 attach、没有新建节点 → 在落地前拦下，避免空命令', () => {
    const r = planProblems(
      {
        ...plan([
          {
            localId: 'ref',
            type: 'generation',
            data: { mode: 'image', assetHash: 'hash-ref' },
            order: 0,
          },
        ]),
        attach: [{ localId: 'ref', existingNodeId: 'node_ref' }],
      },
      ['node_ref'],
    )

    expect(r.plan).toBeNull()
    expect(r.problems.join(' ')).toContain('没有任何要新建的节点')
    expect(r.problems.join(' ')).toContain('至少新建一个生成节点')
  })

  it('★★ 新生成节点与 attach 复用同名 → 自动拆成参考别名并保留新节点', () => {
    const r = planProblems(
      {
        ...plan([
          {
            localId: 'v1',
            type: 'generation',
            data: {
              mode: 'image',
              prompt: '参考原海报，重做一套瑞士网格排版',
            },
            order: 0,
          },
        ]),
        attach: [{ localId: 'v1', existingNodeId: 'node_ref' }],
      },
      ['node_ref'],
    )

    expect(r.problems).toEqual([])
    expect(r.plan).not.toBeNull()
    expect(r.plan?.nodes.find((node) => node.localId === 'v1')).toMatchObject({
      type: 'generation',
      data: expect.objectContaining({ prompt: expect.stringContaining('瑞士网格') }),
    })
    expect(r.plan?.attach?.[0]?.localId).toBe('v1__reference')
    expect(r.plan?.edges).toContainEqual({
      source: 'v1__reference',
      target: 'v1',
    })
  })

  it('★★ attach 复用现有图片时，以画布真实节点类型纠正模型写的 prompt', () => {
    const r = planProblems(
      {
        ...plan(
          [
            {
              localId: 'ref1',
              type: 'prompt',
              title: '参考图｜KV 主视觉',
              data: { text: '参考原图' },
              order: 0,
            },
            {
              localId: 'var1',
              type: 'generation',
              title: 'KV 变体 B',
              data: { prompt: '基于参考图做暖金变体', ratio: '16:9' },
              order: 1,
            },
          ],
          [{ source: 'ref1', target: 'var1' }],
        ),
        attach: [{ localId: 'ref1', existingNodeId: 'node_kv' }],
      },
      [{ id: 'node_kv', type: 'generation' }],
    )

    expect(r.problems).toEqual([])
    expect(r.plan?.nodes.find((node) => node.localId === 'ref1')).toMatchObject({
      type: 'generation',
    })
  })

  it('★★ attach 节点已经在作上游时，不能再被误拆成新生成节点', () => {
    const r = planProblems(
      {
        ...plan(
          [
            {
              localId: 'ref1',
              type: 'generation',
              data: { mode: 'image', prompt: '已复用图上的说明文字' },
              order: 0,
            },
            {
              localId: 'hero',
              type: 'generation',
              data: { mode: 'image', prompt: '基于参考图生成首屏' },
              order: 1,
            },
          ],
          [{ source: 'ref1', target: 'hero' }],
        ),
        attach: [{ localId: 'ref1', existingNodeId: 'node_ref' }],
      },
      ['node_ref'],
    )

    expect(r.problems).toEqual([])
    expect(r.plan?.attach?.[0]?.localId).toBe('ref1')
    expect(r.plan?.nodes.map((node) => node.localId)).toEqual(['ref1', 'hero'])
  })

  it('★ 上游接着提示词节点（模板形态，正文在上游）→ 放行', () => {
    const r = planProblems(
      plan(
        [
          { localId: 'p1', type: 'prompt', data: { text: '一只猫' }, order: 0 },
          { localId: 'g1', type: 'generation', data: { mode: 'image' }, order: 1 },
        ],
        [{ source: 'p1', target: 'g1' }],
      ),
      [],
    )
    expect(r.problems).toEqual([])
    expect(r.plan).not.toBeNull()
  })

  it('★ 自己带着正文 → 放行（不需要上游）', () => {
    const r = planProblems(
      plan([
        { localId: 'g1', type: 'generation', data: { mode: 'image', prompt: '一只猫' }, order: 0 },
      ]),
      [],
    )
    expect(r.problems).toEqual([])
  })

  it('★ 上游是 attach 过来的既有节点 → 不去猜它的内容（放行）', () => {
    const r = planProblems(
      {
        ...plan(
          [
            { localId: 'p_old', type: 'prompt', data: {}, order: 0 },
            { localId: 'g1', type: 'generation', data: { mode: 'image' }, order: 1 },
          ],
          [{ source: 'p_old', target: 'g1' }],
        ),
        attach: [{ localId: 'p_old', existingNodeId: 'node_old' }],
      },
      ['node_old'],
    )
    expect(r.problems).toEqual([])
  })

  /**
   * ★★ 真机事故那条路走一遍**完整落地链**：正文写错字段的计划，落地后提示词节点里
   * 必须有字（而不是一个空框）。
   *
   * 形状与用户 2026-10-04 的实测一致：「提示词节点连接两个生图节点」，
   * 正文落在 `data.prompt` 上（提示词节点读的是 `data.text`）。
   */
  it('★★ 正文写错字段的计划落地后，提示词节点里真的有字', async () => {
    const { store, ctx } = setup()
    const r = (await executeConfirmedTool(
      'applyPlan',
      {
        summary: '一份正文写错字段的计划',
        nodes: [
          { localId: 'p1', type: 'prompt', data: { prompt: '小狗钓鱼插画，1:1，2k' }, order: 0 },
          { localId: 'g1', type: 'generation', data: { mode: 'image' }, order: 1 },
          { localId: 'g2', type: 'generation', data: { mode: 'image' }, order: 1 },
        ],
        edges: [
          { source: 'p1', target: 'g1' },
          { source: 'p1', target: 'g2' },
        ],
      },
      ctx,
    )) as { ok: boolean; createdNodeIds: string[] }

    expect(r.ok).toBe(true)
    const nodes = store.getSnapshot().nodes
    const prompt = nodes.find((n) => n.type === 'prompt')!.data as Record<string, unknown>
    expect(prompt.text).toBe('小狗钓鱼插画，1:1，2k')
    /** 两个生成节点各留一句空正文、等上游喂词（模板形态），数量与连线都要在 */
    expect(nodes.filter((n) => n.type === 'generation')).toHaveLength(2)
    expect(store.getSnapshot().edges).toHaveLength(2)
  })

  /**
   * ★★ 参数键名写错的那一条：**用户说的比例不能被默认配方盖掉**。
   *
   * 真机原始计划里模型写的是 `aspectRatio: "1:1"`（画布读 `data.ratio`），
   * 于是 `ratio` 落回上一层——默认配方里上一次生成留下的 9:16 ⇒ 出图 1152×2048。
   */
  it('★★ 比例写在 aspectRatio 上：落地后按用户说的走，不被默认配方盖掉', async () => {
    const { store } = setup()
    const ctx: AgentToolContext = {
      store,
      origin: { x: 0, y: 0 },
      runNodes: vi.fn(async () => []),
      /** 默认配方 = 上一次生成留下的 9:16 */
      defaultsForNewNode: vi.fn(async () => ({
        generation: { channelId: 'ch-1', model: 'm1', ratio: '9:16', count: 1 },
      })),
    } as unknown as AgentToolContext

    const r = (await executeConfirmedTool(
      'applyPlan',
      {
        summary: '插画绝世美女（1:1、2K）',
        nodes: [
          {
            localId: 'g1',
            type: 'generation',
            data: { mode: 'image', prompt: '插画绝世美女', aspectRatio: '1:1', resolution: '2k' },
            order: 0,
          },
        ],
        edges: [],
      },
      ctx,
    )) as { ok: boolean }

    expect(r.ok).toBe(true)
    const d = store.getSnapshot().nodes[0]!.data as Record<string, unknown>
    expect(d.ratio).toBe('1:1')
    expect(d.resolution).toBe('2k')
    expect('aspectRatio' in d).toBe(false)
  })
})

describe('Agent 画布空间与现有图像能力', () => {
  it('★★ 按精确坐标移动节点', async () => {
    const { store, ctx } = setup()
    const id = addNode(store, 'generation', { mode: 'image' }, '主图')
    const r = await executeConfirmedTool(
      'moveNodes',
      { nodeIds: [id], positions: [{ nodeId: id, x: 320, y: 180 }] },
      ctx,
    )
    expect(r).toMatchObject({ ok: true, moved: [{ nodeId: id, x: 320, y: 180 }] })
    expect(store.getSnapshot().nodes.find((node) => node.id === id)).toMatchObject({
      x: 320,
      y: 180,
    })
  })

  it('★★ 移动结果压住已有节点时就近避让，不把节点推到画布远端', async () => {
    const { store, ctx } = setup()
    const moving = addNode(store, 'generation', { mode: 'image' }, '移动')
    const occupied = addNode(store, 'generation', { mode: 'image' }, '已有')
    store.dispatch({ kind: 'node.move', ids: [occupied], dx: 500, dy: 300, phase: 'end' })
    await executeConfirmedTool(
      'moveNodes',
      { nodeIds: [moving], positions: [{ nodeId: moving, x: 500, y: 300 }] },
      ctx,
    )
    const after = store.getSnapshot().nodes
    const next = after.find((node) => node.id === moving)!
    const other = after.find((node) => node.id === occupied)!
    const overlaps =
      next.x < other.x + other.w &&
      other.x < next.x + next.w &&
      next.y < other.y + other.h &&
      other.y < next.y + next.h
    expect(overlaps).toBe(false)
    expect(Math.abs(next.x - 500) + Math.abs(next.y - 300)).toBeLessThan(
      other.w + other.h + 96,
    )
  })

  it('★★ 统一高度时保持原图比例，并避让其它节点', async () => {
    const { store, ctx } = setup()
    const wide = addNode(store, 'generation', { mode: 'image' }, '横图')
    const tall = addNode(store, 'generation', { mode: 'image' }, '竖图')
    store.dispatch({
      kind: 'node.resize',
      id: wide,
      rect: { x: 0, y: 0, w: 320, h: 200 },
      phase: 'end',
    })
    store.dispatch({
      kind: 'node.resize',
      id: tall,
      rect: { x: 360, y: 0, w: 200, h: 300 },
      phase: 'end',
    })
    const r = (await executeConfirmedTool('resizeNodes', {
      nodeIds: [wide, tall],
      height: 400,
    }, ctx)) as { ok: boolean }
    expect(r.ok).toBe(true)
    const [nextWide, nextTall] = store.getSnapshot().nodes
    expect(nextWide).toMatchObject({ h: 400, w: 640 })
    expect(nextTall!.h).toBeCloseTo(400, 6)
    expect(nextTall!.w).toBeCloseTo(266.666, 2)
    expect(nextTall!.x).toBeGreaterThanOrEqual(nextWide!.x + nextWide!.w + 48)
  })

  it('★★ 删除节点与关联连线一步完成，不调用素材删除', async () => {
    const { store, ctx } = setup()
    const source = addNode(store, 'generation', { mode: 'image' }, '上游')
    const target = addNode(store, 'generation', { mode: 'image' }, '下游')
    store.dispatch({ kind: 'edge.connect', source, target })
    const r = (await executeConfirmedTool('deleteNodes', { nodeIds: [source] }, ctx)) as {
      ok: boolean
      deletedNodeIds: string[]
    }
    expect(r.ok).toBe(true)
    expect(r.deletedNodeIds).toContain(source)
    expect(store.getSnapshot().nodes.map((node) => node.id)).toEqual([target])
    expect(store.getSnapshot().edges).toHaveLength(0)
  })

  it('★★ 水平排列同层节点，保留选区左上角', async () => {
    const { store, ctx } = setup()
    const a = addNode(store, 'generation', { mode: 'image' }, 'A')
    const b = addNode(store, 'generation', { mode: 'image' }, 'B')
    store.dispatch({ kind: 'node.move', ids: [b], dx: 100, dy: 80, phase: 'end' })
    const r = await executeConfirmedTool(
      'arrangeNodes',
      { nodeIds: [a, b], layout: 'horizontal', gap: 24 },
      ctx,
    )
    expect(r).toMatchObject({ ok: true, layout: 'horizontal' })
    const nodes = store.getSnapshot().nodes
    expect(nodes.find((node) => node.id === a)?.y).toBe(0)
    expect(nodes.find((node) => node.id === b)?.y).toBe(0)
    expect(nodes.find((node) => node.id === b)!.x).toBeGreaterThan(
      nodes.find((node) => node.id === a)!.x,
    )
  })

  it('★★ 按 readGraph 的真实 edge id 取消连线，不删节点', async () => {
    const { store, ctx } = setup()
    const source = addNode(store, 'prompt', { text: '提示词' }, '提示词')
    const target = addNode(store, 'generation', { mode: 'image' }, '生成')
    store.dispatch({ kind: 'edge.connect', source, target })
    const edgeId = store.getSnapshot().edges[0]!.id

    const r = await executeConfirmedTool('deleteEdges', { edgeIds: [edgeId] }, ctx)
    expect(r).toEqual({ ok: true, deletedEdgeIds: [edgeId] })
    expect(store.getSnapshot().edges).toEqual([])
    expect(store.getSnapshot().nodes).toHaveLength(2)
  })

  it('★★ 把两张已有图片建成 A/B 对比节点并连上两条上游', async () => {
    const { store, ctx } = setup()
    const left = addNode(store, 'generation', { mode: 'image', assetHash: 'ha' }, '左图')
    const right = addNode(store, 'generation', { mode: 'image', assetHash: 'hb' }, '右图')
    const r = (await executeConfirmedTool(
      'compareNodes',
      { leftNodeId: left, rightNodeId: right },
      ctx,
    )) as { ok: boolean; compareNodeId: string }
    expect(r.ok).toBe(true)
    expect(store.getSnapshot().nodes.find((node) => node.id === r.compareNodeId)?.type).toBe(
      'compare',
    )
    expect(store.getSnapshot().edges).toHaveLength(2)
  })

  it('★★ 裁剪 / 选区与宫格切分直接复用画布既有实现', async () => {
    const { store, ctx } = setup()
    const image = addNode(store, 'generation', { mode: 'image', assetHash: 'ha' }, '素材')
    const sliceImage = vi.fn(async () => ({ ok: true, nodeId: 'slice-node' }))
    const splitGrid = vi.fn(async () => ({ ok: true, nodeIds: ['g1', 'g2'] }))
    const toolCtx = { ...ctx, sliceImage, splitGrid }

    expect(
      await executeConfirmedTool(
        'sliceImage',
        { nodeId: image, mode: 'crop', rect: { x: 10, y: 20, w: 100, h: 80 } },
        toolCtx,
      ),
    ).toMatchObject({ ok: true, nodeId: 'slice-node' })
    expect(sliceImage).toHaveBeenCalledWith(
      image,
      'crop',
      { x: 10, y: 20, w: 100, h: 80 },
      undefined,
    )

    expect(
      await executeConfirmedTool('splitGrid', { nodeId: image, rows: 2, cols: 3 }, toolCtx),
    ).toMatchObject({ ok: true, nodeIds: ['g1', 'g2'] })
    expect(splitGrid).toHaveBeenCalledWith(image, 2, 3)
  })
})

/** 取 applyPlan 某个字段的 items.properties（JSON Schema 在类型上是宽泛的 Record） */
function applyPlanItemProps(field: string): Record<string, unknown> {
  const tool = AGENT_TOOLS.find((t) => t.name === 'applyPlan')!
  const params = tool.parameters as {
    properties?: Record<string, { items?: { properties?: Record<string, unknown> } }>
  }
  return params.properties?.[field]?.items?.properties ?? {}
}

/**
 * ★★ **计划的字段名必须出现在模型能看到的地方**（用户 2026-10-06 真机事故）。
 *
 * 事故形态：`applyPlan` 的 `nodes` / `edges` / `attach` 原来都声明成光秃秃的
 * `{ type: 'object' }`，系统提示词里也只有「用 attach 指过去」这种白话 ——
 * **`localId` / `existingNodeId` 这两个真正要填的键名一次都没出现过**。
 * 模型无处可查、只能猜：猜错得到「第 1 条 attach 的 localId 不在计划里：undefined」，
 * 猜不出来就自己编 `cat_ref_1`，或者把画布节点 id 直接当连线起点，**连试六轮都建不成**。
 *
 * 这一组不是在校「schema 写得漂不漂亮」，而是在校**模型有没有可能知道要填什么**。
 * 键名少一个，那条链路就会退化成反复试错 —— 这种缺陷单看运行时是看不出来的
 * （计划能落地、冒烟全绿，因为冒烟里的计划是脚本写死的 JSON，不经过模型）。
 */
describe('★★ applyPlan 的字段名对模型可见', () => {
  it('nodes / edges / attach 的每一项都声明了字段（不是空的 object）', () => {
    for (const field of ['nodes', 'edges', 'attach']) {
      expect(Object.keys(applyPlanItemProps(field)).length).toBeGreaterThan(0)
    }
  })

  it('★ 计划自身要用的键名一个都不少', () => {
    expect(Object.keys(applyPlanItemProps('nodes'))).toEqual(
      expect.arrayContaining(['localId', 'type', 'data', 'order']),
    )
    expect(Object.keys(applyPlanItemProps('edges'))).toEqual(
      expect.arrayContaining(['source', 'target']),
    )
    /** 复用画布已有节点靠的正是这两个键，缺一个模型就只能猜 */
    expect(Object.keys(applyPlanItemProps('attach'))).toEqual(
      expect.arrayContaining(['localId', 'existingNodeId']),
    )
  })

  it('★ 系统提示词里也逐个写到（schema 支持不好的渠道靠它兜底）', () => {
    const prompt = buildAgentSystemPrompt({ nodes: [], edges: [] })
    for (const key of ['localId', 'existingNodeId', 'source', 'target']) {
      expect(prompt).toContain(key)
    }
  })
})

/**
 * ★★ 批量改参数只要**一次确认**（用户 2026-10-06 第七批 #187）。
 *
 * 用户原话：「我说八张都改模型的时候还需要我一个一个的确认，这不符合逻辑，
 * 这种改动应该一次性让我确认即可」。真机截图：「八张都改刚刚的那个模型」后面
 * 跟了 7 次「已改节点参数」—— 每一次都要点确认。
 */
describe('★★ updateNode 批量改（一次确认改完一批）', () => {
  const updateNodeProps = () => {
    const tool = AGENT_TOOLS.find((t) => t.name === 'updateNode')!
    const params = tool.parameters as {
      properties?: Record<string, { description?: string }>
      required?: string[]
    }
    return { props: params.properties ?? {}, required: params.required ?? [] }
  }

  it('★★ nodeIds 一次改完一批（不再是「一次一个节点」）', async () => {
    const { store, ctx } = setup()
    const ids = ['a', 'b', 'c'].map(() => addNode(store, 'generation', { mode: 'image' }))
    const r = await executeConfirmedTool(
      'updateNode',
      { nodeIds: ids, data: { model: 'MJ' } },
      { ...ctx, channelIdForModel: vi.fn(() => 'ch-mj') },
    )
    expect(r).toEqual({ ok: true })
    for (const id of ids) {
      expect(
        (store.getSnapshot().nodes.find((n) => n.id === id)!.data as { model?: string }).model,
      ).toBe('MJ')
      expect(
        (store.getSnapshot().nodes.find((n) => n.id === id)!.data as { channelId?: string }).channelId,
      ).toBe('ch-mj')
    }
  })

  it('★★ 批量里只要有一个已出图节点要改正文 → **整批不动**（改一半更难收拾）', async () => {
    const { store, ctx } = setup()
    const draft = addNode(store, 'generation', { mode: 'image', prompt: '草稿' })
    const done = addNode(store, 'generation', { mode: 'image', prompt: '旧版', assetHash: 'h1' })
    const r = (await executeConfirmedTool(
      'updateNode',
      { nodeIds: [draft, done], data: { prompt: '新正文' } },
      ctx,
    )) as { ok: boolean; problems?: string[] }
    expect(r.ok).toBe(false)
    expect(r.problems?.join(' ')).toContain('新建')
    /** 草稿那一个也**没被动**过 */
    expect(
      (store.getSnapshot().nodes.find((n) => n.id === draft)!.data as { prompt: string }).prompt,
    ).toBe('草稿')
  })

  it('★★ schema 声明了 nodeIds 并写清「都改时用它」；提示词里也说了一遍', () => {
    const { props } = updateNodeProps()
    expect(Object.keys(props)).toContain('nodeIds')
    expect(String(props.nodeIds?.description)).toContain('都改')
    expect(buildAgentSystemPrompt({ nodes: [], edges: [] })).toContain('nodeIds')
  })
})

/**
 * ★★ 「多张图各自一条流程」的**确定性检查**（用户 2026-10-06 第七批 #183）。
 *
 * 用户原话：「明明是单独的两个需求他给我替换成了一个需求」。
 * 提示词里写了硬约束，但真机上模型照样把两张图并成一条 —— 所以这里再拦一道：
 * 用户 @ 了 ≥2 张有图的节点、又没说「合成」时，**生成节点数少于图数**就把计划退回。
 */
describe('★★ applyPlan：多张图要各自一条流程（perImage）', () => {
  /** 两张被复用的图 + N 个新建生成节点 */
  const planFor = (generations: number, imageIds: readonly string[]): AgentPlan => ({
    summary: '两张图各自换 3D 材质',
    nodes: [
      { localId: 's1', type: 'generation', data: {}, order: 0 },
      { localId: 's2', type: 'generation', data: {}, order: 1 },
      ...Array.from({ length: generations }, (_, i) => ({
        localId: `g${i + 1}`,
        type: 'generation' as const,
        data: { prompt: `第 ${i + 1} 张换材质` },
        order: 2 + i,
      })),
    ],
    edges: [{ source: 's1', target: 'g1' }],
    attach: [
      { localId: 's1', existingNodeId: imageIds[0]! },
      { localId: 's2', existingNodeId: imageIds[1]! },
    ],
  })

  const twoImageCtx = () => {
    const { store, ctx } = setup()
    addNode(store, 'generation', { mode: 'image', assetHash: 'h1' })
    addNode(store, 'generation', { mode: 'image', assetHash: 'h2' })
    const ids = store.getSnapshot().nodes.map((n) => n.id)
    return { store, ctx, ids }
  }

  it('★★ 只建 1 个生成节点 → 退回让模型重做（两个需求不能被办成一个）', async () => {
    const { ctx, ids } = twoImageCtx()
    const r = (await executeConfirmedTool('applyPlan', planFor(1, ids), {
      ...ctx,
      perImage: true,
    })) as { ok: boolean; problems?: string[] }
    expect(r.ok).toBe(false)
    expect(r.problems?.join(' ')).toContain('一张图配一个生成节点')
  })

  it('★ 建够 2 个就放行（一张配一个）', async () => {
    const { store, ctx, ids } = twoImageCtx()
    const before = store.getSnapshot().nodes.length
    await executeConfirmedTool('applyPlan', planFor(2, ids), { ...ctx, perImage: true })
    /** 两个生成节点都真落地了（attach 的那两张不新建） */
    expect(store.getSnapshot().nodes.length).toBe(before + 2)
  })

  it('★ 用户没说「各自」（perImage 未设）时不拦 —— 合并成一张是合法需求', async () => {
    const { ctx, ids } = twoImageCtx()
    const r = (await executeConfirmedTool('applyPlan', planFor(1, ids), ctx)) as { ok: boolean }
    expect(r.ok).toBe(true)
  })
})

describe('★★ applyPlan：整套任务先定锚点（G4）', () => {
  const seriesPlan = (edges: AgentPlan['edges']): AgentPlan => ({
    summary: '奶茶店整套',
    nodes: [
      { localId: 'logo', type: 'generation', title: '奶茶店 Logo', data: { prompt: '极简字标' }, order: 0 },
      { localId: 'pack', type: 'generation', title: '杯身包装', data: { prompt: '杯身印 Logo' }, order: 1 },
      { localId: 'poster', type: 'generation', title: '开业海报', data: { prompt: '开业海报' }, order: 2 },
    ],
    edges,
  })

  it('包装 / 海报没连到前一锚点 → 退回让模型补连线，画布不落地', async () => {
    const { store, ctx } = setup()
    const before = store.getSnapshot().nodes.length
    const r = (await executeConfirmedTool('applyPlan', seriesPlan([]), ctx)) as {
      ok: boolean
      problems?: string[]
    }
    expect(r.ok).toBe(false)
    expect(r.problems?.join(' ')).toContain('logo → pack')
    expect(store.getSnapshot().nodes.length).toBe(before)
  })

  it('Logo → 包装 → 海报串起来就放行', async () => {
    const { ctx } = setup()
    const r = (await executeConfirmedTool(
      'applyPlan',
      seriesPlan([
        { source: 'logo', target: 'pack' },
        { source: 'pack', target: 'poster' },
      ]),
      ctx,
    )) as { ok: boolean }
    expect(r.ok).toBe(true)
  })
})

describe('电商 Agent 硬门禁', () => {
  const ecommercePlan = (edges: AgentPlan['edges']): AgentPlan => ({
    summary: '淘宝月饼主图套图',
    nodes: [
      {
        localId: 'hero',
        type: 'generation',
        title: '首屏 KV',
        data: {
          prompt: '月饼礼盒首屏，主标题：月满楼，副标题：双黄白莲蓉，黑体，文字居左',
          ratio: '1:1',
        },
        order: 0,
      },
      {
        localId: 'selling',
        type: 'generation',
        title: '卖点图',
        data: {
          prompt: '古法饼皮卖点图，主标题：108g 大月饼，卖点文案居右，金色副标题',
          ratio: '1:1',
        },
        order: 1,
      },
    ],
    edges,
  })

  it('★★ 共用首屏锚点后放行，无连线则退回', async () => {
    const pass = setup()
    const ok = (await executeConfirmedTool(
      'applyPlan',
      ecommercePlan([{ source: 'hero', target: 'selling' }]),
      {
        ...pass.ctx,
        ecommerceArtDirection: true,
        ecommerceTypographyRequired: true,
      },
    )) as { ok: boolean }
    expect(ok.ok).toBe(true)

    const reject = setup()
    const bad = (await executeConfirmedTool(
      'applyPlan',
      ecommercePlan([]),
      {
        ...reject.ctx,
        ecommerceArtDirection: true,
        ecommerceTypographyRequired: true,
      },
    )) as { ok: boolean; problems?: string[] }
    expect(bad.ok).toBe(false)
    expect(bad.problems?.join(' ')).toContain('没有共同锚点')
  })

  it('★★ 显式参考分析失败时，applyPlan 与 runNode 都不执行', async () => {
    const { store, ctx } = setup()
    const before = store.getSnapshot().nodes.length
    const planResult = (await executeConfirmedTool(
      'applyPlan',
      ecommercePlan([{ source: 'hero', target: 'selling' }]),
      { ...ctx, referenceAnalysisBlockedIds: ['ref-1'] },
    )) as { ok: boolean; problems?: string[] }
    expect(planResult.ok).toBe(false)
    expect(planResult.problems?.join(' ')).toContain('跳过参考分析继续')
    expect(store.getSnapshot().nodes.length).toBe(before)

    const runNodes = vi.fn(async () => [])
    const runResult = (await executeConfirmedTool(
      'runNode',
      { nodeIds: ['node-1'] },
      { ...ctx, runNodes, referenceAnalysisBlockedIds: ['ref-1'] },
    )) as { ok: boolean; problems?: string[] }
    expect(runResult.ok).toBe(false)
    expect(runResult.problems?.join(' ')).toContain('不能开始生成')
    expect(runNodes).not.toHaveBeenCalled()
  })
})

describe('自带 Agent 能力升级：新模型参数契约、分组与整组并发', () => {
  const ch65536 = {
    id: 'ch_builtin_65536_task',
    name: '65536 · 任务',
    protocol: '65536-task',
    baseUrl: 'https://task.65536.space',
    credentialRef: 'secret-key-must-not-leak',
    enabled: true,
    priority: 1,
    weight: 1,
    models: [
      { id: 'gemini-nano-banana-3', category: 'image', inputTypes: ['text', 'image'] },
      { id: 'seedream-5-5', category: 'image', inputTypes: ['text', 'image'] },
      { id: 'gpt-4o', category: 'chat', inputTypes: ['text'] },
    ],
    credentialGroups: [],
  } as unknown as import('../../../domain/project/channel').Channel

  it('applyPlan / updateNode 正式接入 8K、双分层(SVG_LAYERING)、seedream-5-5(1.5K|2K|3K & 禁分层)、customSize、background、count 与 presetId/skillId', async () => {
    const { store, ctx } = setup()
    const upgradedCtx: AgentToolContext = {
      ...ctx,
      enabledChannels: () => [ch65536],
      channelIdForModel: (m) => (m === 'gemini-nano-banana-3' || m === 'seedream-5-5' ? ch65536.id : undefined),
    }

    // 1. gemini-nano-banana-3：8K + svg_layer + background=transparent + count(未传默认1)
    const nb3Plan = (await executeConfirmedTool(
      'applyPlan',
      {
        summary: '香蕉 3 8K SVG 分层海报',
        nodes: [
          {
            localId: 'p1',
            type: 'prompt',
            title: '文案提示词',
            data: { text: '极简潮流海报', skillId: 'skill-poster' },
            order: 0,
          },
          {
            localId: 'g1',
            type: 'generation',
            title: '香蕉3 8K 分层',
            data: {
              mode: 'image',
              prompt: '极简潮流海报',
              channelName: '65536 · 任务',
              model: 'gemini-nano-banana-3',
              quality: '8K',
              aspectRatio: '16:9',
              background: 'transparent',
              outputMode: 'svg_layer',
            },
            order: 1,
          },
          {
            localId: 'g2',
            type: 'generation',
            title: '自定义像素',
            data: {
              mode: 'image',
              prompt: '16 倍数自定义尺寸',
              model: 'gemini-nano-banana-3',
              customSize: '1020x1540',
              count: 3,
            },
            order: 1,
          },
        ],
        edges: [
          { source: 'p1', target: 'g1' },
          { source: 'p1', target: 'g2' },
        ],
      },
      upgradedCtx,
    )) as { ok: boolean; resolvedNodes: { localId: string; nodeId: string }[] }

    expect(nb3Plan.ok).toBe(true)
    const g1Id = nb3Plan.resolvedNodes.find((n) => n.localId === 'g1')!.nodeId
    const g2Id = nb3Plan.resolvedNodes.find((n) => n.localId === 'g2')!.nodeId
    const p1Id = nb3Plan.resolvedNodes.find((n) => n.localId === 'p1')!.nodeId

    expect(store.getSnapshot().nodes.find((n) => n.id === g1Id)?.data).toMatchObject({
      channelId: ch65536.id,
      model: 'gemini-nano-banana-3',
      resolution: '8k',
      ratio: '16:9',
      background: 'transparent',
      outputMode: 'svg_layer',
      count: 1,
    })
    expect(store.getSnapshot().nodes.find((n) => n.id === g2Id)?.data).toMatchObject({
      resolution: '1024x1536',
      count: 3,
    })
    expect(store.getSnapshot().nodes.find((n) => n.id === p1Id)?.data).toMatchObject({
      skillId: 'skill-poster',
    })

    // 2. updateNode 切换为 raster_layer，再切换至 seedream-5-5 1.5K/3K 并拦截分层和 8K
    const toRaster = (await executeConfirmedTool(
      'updateNode',
      { nodeId: g1Id, data: { outputMode: 'raster_layer' } },
      upgradedCtx,
    )) as { ok: boolean }
    expect(toRaster.ok).toBe(true)
    expect((store.getSnapshot().nodes.find((n) => n.id === g1Id)?.data as Record<string, unknown>).outputMode).toBe(
      'raster_layer',
    )

    const sdBadLayer = (await executeConfirmedTool(
      'applyPlan',
      {
        summary: 'Seedream 非法分层',
        nodes: [
          {
            localId: 'sd1',
            type: 'generation',
            title: '非法分层',
            data: { mode: 'image', prompt: '测试', model: 'seedream-5-5', quality: '2K', outputMode: 'svg_layer' },
            order: 0,
          },
        ],
        edges: [],
      },
      upgradedCtx,
    )) as { ok: boolean; problems?: string[] }
    expect(sdBadLayer.ok).toBe(false)
    expect(sdBadLayer.problems?.join(' ')).toContain('seedream-5-5')

    const sdBad8k = (await executeConfirmedTool(
      'applyPlan',
      {
        summary: 'Seedream 非法 8K',
        nodes: [
          {
            localId: 'sd2',
            type: 'generation',
            title: '非法8K',
            data: { mode: 'image', prompt: '测试', model: 'seedream-5-5', quality: '8K' },
            order: 0,
          },
        ],
        edges: [],
      },
      upgradedCtx,
    )) as { ok: boolean; problems?: string[] }
    expect(sdBad8k.ok).toBe(false)
    expect(sdBad8k.problems?.join(' ')).toContain('1.5K')

    const sdOk = (await executeConfirmedTool(
      'applyPlan',
      {
        summary: 'Seedream 5.5 1.5K',
        nodes: [
          {
            localId: 'sd3',
            type: 'generation',
            title: 'Seedream 1.5K',
            data: { mode: 'image', prompt: '电影感人像', model: 'seedream-5-5', quality: '1.5K' },
            order: 0,
          },
        ],
        edges: [],
      },
      upgradedCtx,
    )) as { ok: boolean; resolvedNodes: { localId: string; nodeId: string }[] }
    expect(sdOk.ok).toBe(true)
    const sd3Id = sdOk.resolvedNodes[0]!.nodeId
    expect(store.getSnapshot().nodes.find((n) => n.id === sd3Id)?.data).toMatchObject({
      model: 'seedream-5-5',
      resolution: '1.5k',
      count: 1,
    })

    const sdTo3k = (await executeConfirmedTool(
      'updateNode',
      { nodeId: sd3Id, data: { quality: '3K' } },
      upgradedCtx,
    )) as { ok: boolean }
    expect(sdTo3k.ok).toBe(true)
    expect((store.getSnapshot().nodes.find((n) => n.id === sd3Id)?.data as Record<string, unknown>).resolution).toBe(
      '3k',
    )
  })

  it('readCapabilities 按需加载 manageGroups / runGroup / stopRun 并附带脱敏中转站模型能力摘要', async () => {
    const { ctx } = setup()
    const capGroup = (await executeReadTool(
      'readCapabilities',
      { query: '帮我把这几张图打组并整组并发运行，必要时停止任务' },
      { ...ctx, enabledChannels: () => [ch65536] },
    )) as { ok: boolean; loaded: string[]; modelCapabilitiesSummary?: string }
    expect(capGroup.ok).toBe(true)
    expect(capGroup.loaded).toEqual(expect.arrayContaining(['manageGroups', 'runGroup', 'stopRun']))
    expect(capGroup.modelCapabilitiesSummary).toContain('gemini-nano-banana-3')
    expect(capGroup.modelCapabilitiesSummary).toContain('8K')
    expect(capGroup.modelCapabilitiesSummary).toContain('seedream-5-5')
    expect(capGroup.modelCapabilitiesSummary).toContain('禁分层')
    expect(capGroup.modelCapabilitiesSummary).not.toContain('secret-key-must-not-leak')
  })

  it('manageGroups 免费落地打组与解组且支持单步 Ctrl+Z；runGroup 跳过纯静态提示词无空壳；stopRun 停止任务', async () => {
    const { store, ctx } = setup()
    const staticPromptId = addNode(store, 'prompt', { text: '纯静态背景描述' }, '静态提示词')
    const gen1Id = addNode(
      store,
      'generation',
      { mode: 'image', prompt: '画面 A', channelId: ch65536.id, model: 'gemini-nano-banana-3' },
      '镜头 A',
    )
    const gen2Id = addNode(
      store,
      'generation',
      { mode: 'image', prompt: '画面 B', channelId: ch65536.id, model: 'seedream-5-5' },
      '镜头 B',
    )

    // 1. manageGroups(group) → 单步 Ctrl+Z 可撤销
    const grouped = (await executeConfirmedTool(
      'manageGroups',
      { action: 'group', nodeIds: [staticPromptId, gen1Id, gen2Id], title: '主视觉工作组' },
      ctx,
    )) as { ok: boolean; groupId: string; memberIds: string[] }
    expect(grouped.ok).toBe(true)
    expect(grouped.memberIds).toHaveLength(3)
    expect(store.getSnapshot().nodes.find((n) => n.id === grouped.groupId)?.title).toBe('主视觉工作组')

    store.undo()
    expect(store.getSnapshot().nodes.some((n) => n.type === 'group')).toBe(false)
    store.redo()
    expect(store.getSnapshot().nodes.some((n) => n.id === grouped.groupId)).toBe(true)

    // 2. runGroup：原地并发且跳过纯静态提示词，绝不产生空壳节点
    const nodesBeforeRun = store.getSnapshot().nodes.length
    const runGroupMock = vi.fn(async () => [
      { nodeId: gen1Id, ok: true },
      { nodeId: gen2Id, ok: true },
    ])
    const stopRunMock = vi.fn(({ groupId }: { nodeId?: string; groupId?: string }) => ({
      stopped: groupId || 'all',
      stoppedNodeIds: [grouped.groupId, gen1Id, gen2Id],
    }))
    const runRes = (await executeConfirmedTool(
      'runGroup',
      { groupId: grouped.groupId },
      { ...ctx, runGroup: runGroupMock, stopRun: stopRunMock },
    )) as { ok: boolean; executableNodeIds: string[]; skippedStaticPromptIds: string[] }
    expect(runRes.ok).toBe(true)
    expect(runRes.executableNodeIds).toEqual(expect.arrayContaining([gen1Id, gen2Id]))
    expect(runRes.executableNodeIds).not.toContain(staticPromptId)
    expect(runRes.skippedStaticPromptIds).toContain(staticPromptId)
    expect(runGroupMock).toHaveBeenCalledTimes(1)
    expect(store.getSnapshot().nodes.length).toBe(nodesBeforeRun)

    // 3. stopRun
    const stopRes = (await executeConfirmedTool(
      'stopRun',
      { groupId: grouped.groupId },
      { ...ctx, stopRun: stopRunMock },
    )) as { ok: boolean; stopped: string }
    expect(stopRes).toMatchObject({ ok: true, stopped: grouped.groupId })
    expect(stopRunMock).toHaveBeenCalledWith({ groupId: grouped.groupId })

    // 4. manageGroups(ungroup) 释放成员原位
    const ungrouped = (await executeConfirmedTool(
      'manageGroups',
      { action: 'ungroup', groupId: grouped.groupId },
      ctx,
    )) as { ok: boolean; releasedCount: number }
    expect(ungrouped).toMatchObject({ ok: true, releasedCount: 3 })
    expect(store.getSnapshot().nodes.some((n) => n.type === 'group')).toBe(false)
  })
})
