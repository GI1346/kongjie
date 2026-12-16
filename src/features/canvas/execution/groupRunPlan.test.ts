import { beforeEach, describe, expect, it } from 'vitest'
import { registerAllSpecs } from '../../../domain/canvas/nodeSpecs'
import { createMemoryPlatform } from '../../../platform/memory'
import { createMockChannel } from '../../../platform/channels/mock'
import {
  createCanvasStore,
  type CanvasStore,
} from '../../../state/workbenches/canvas/store'
import { runEngine } from '../../shared/execution/runEngine'
import { createCanvasPlacement } from './canvasPlacement'
import { buildGroupRunPlan } from './groupRunPlan'

beforeEach(() => registerAllSpecs())

function setup() {
  return createCanvasStore({
    platform: createMemoryPlatform() as never,
    projectId: 'p1',
  }) as CanvasStore
}

function add(
  store: CanvasStore,
  type: 'group' | 'prompt' | 'generation',
  data: Record<string, unknown>,
  parentId?: string,
) {
  store.dispatch({
    kind: 'node.create',
    projectId: 'p1',
    type,
    at: { x: 0, y: 0 },
    data,
    ...(parentId ? { parentId } : {}),
  })
  return store.getSnapshot().nodes.at(-1)!.id
}

describe('buildGroupRunPlan', () => {
  it('runs the runnable nodes from the group as one topologically ordered plan', () => {
    const store = setup()
    const group = add(store, 'group', { childIds: [] })
    const prompt = add(store, 'prompt', { text: '一只橘猫' }, group)
    const generation = add(
      store,
      'generation',
      { mode: 'image', prompt: '一只橘猫', channelId: 'ch', model: 'img' },
      group,
    )

    const plan = buildGroupRunPlan(store.getSnapshot(), [group, prompt, generation])

    expect(plan.tasks.map((task) => task.nodeId)).toEqual([generation])
    expect(plan.tasks[0]?.request.prompt).toContain('一只橘猫')
    expect(plan.scope).toBe('node')
    expect(plan.mode).toBe('rerunAll')
  })

  it('drops an empty generation instead of creating a right-side shell', () => {
    const store = setup()
    const group = add(store, 'group', { childIds: [] })
    const empty = add(
      store,
      'generation',
      { mode: 'image', prompt: '', channelId: 'ch', model: 'img' },
      group,
    )

    const plan = buildGroupRunPlan(store.getSnapshot(), [group, empty])

    expect(plan.tasks).toEqual([])
  })

  it('builds independent dependsOn:[] concurrent tasks for non-disabled executable generation & prompt nodes only', () => {
    const store = setup()
    const staticPrompt = add(store, 'prompt', { text: '静态上游提示词' })
    const execPrompt = add(
      store,
      'prompt',
      { text: '', draft: '帮我扩写赛博朋克海报文案', channelId: 'ch-llm', model: 'gpt-4o' },
    )
    const disabledExecPrompt = add(
      store,
      'prompt',
      { text: '', draft: '已禁用不执行', channelId: 'ch-llm', model: 'gpt-4o' },
    )
    const gen1 = add(
      store,
      'generation',
      { mode: 'image', prompt: '画面一', channelId: 'ch-img', model: 'img-1' },
    )
    const gen2 = add(
      store,
      'generation',
      { mode: 'image', prompt: '', channelId: 'ch-img', model: 'img-2' },
    )
    const disabledGen = add(
      store,
      'generation',
      { mode: 'image', prompt: '禁用生图', channelId: 'ch-img', model: 'img-3' },
    )
    store.dispatch({ kind: 'edge.connect', source: staticPrompt, target: gen2 })
    const group = add(store, 'group', { childIds: [] })
    for (const id of [staticPrompt, execPrompt, disabledExecPrompt, gen1, gen2, disabledGen]) {
      store.dispatch({ kind: 'node.reparent', id, toParent: group })
    }
    const baseGraph = store.getSnapshot()
    const graph = {
      ...baseGraph,
      nodes: baseGraph.nodes.map((node) =>
        node.id === disabledExecPrompt || node.id === disabledGen
          ? { ...node, disabled: true }
          : node,
      ),
    }

    const plan = buildGroupRunPlan(graph, [
      group,
      staticPrompt,
      execPrompt,
      disabledExecPrompt,
      gen1,
      gen2,
      disabledGen,
    ])

    const nodeIds = plan.tasks.map((t) => t.nodeId)
    expect(nodeIds).toHaveLength(3)
    expect(new Set(nodeIds)).toEqual(new Set([execPrompt, gen1, gen2]))
    expect(nodeIds).not.toContain(staticPrompt)
    expect(nodeIds).not.toContain(disabledExecPrompt)
    expect(nodeIds).not.toContain(disabledGen)

    for (const task of plan.tasks) {
      expect(task.dependsOn).toEqual([])
    }

    const promptTask = plan.tasks.find((t) => t.nodeId === execPrompt)!
    expect(promptTask.request.kind).toBe('text')
    expect(promptTask.request.model).toBe('gpt-4o')
    expect(promptTask.slot).toEqual({ kind: 'reuse', nodeId: execPrompt })

    const gen2Task = plan.tasks.find((t) => t.nodeId === gen2)!
    expect(gen2Task.request.prompt).toContain('静态上游提示词')
  })

  it('resolves upstream image and prompt nodes outside the group along the full graph', () => {
    const store = setup()
    const outsidePrompt = add(store, 'prompt', { text: '组外风格词：胶片颗粒感' })
    const outsideImage = add(store, 'generation', {
      mode: 'image',
      prompt: '',
      assetHash: 'hash-outside-img',
      assetMime: 'image/png',
    })
    const group = add(store, 'group', { childIds: [] })
    const insideGen = add(
      store,
      'generation',
      { mode: 'image', prompt: '主体：橘猫', channelId: 'ch-img', model: 'img-1' },
      group,
    )
    const insideExecPrompt = add(
      store,
      'prompt',
      { text: '', draft: '反推图片提示词', channelId: 'ch-llm', model: 'gpt-4o' },
      group,
    )
    store.dispatch({ kind: 'edge.connect', source: outsidePrompt, target: insideGen })
    store.dispatch({ kind: 'edge.connect', source: outsideImage, target: insideGen })
    store.dispatch({ kind: 'edge.connect', source: outsideImage, target: insideExecPrompt })

    const plan = buildGroupRunPlan(store.getSnapshot(), [group, insideGen, insideExecPrompt])

    expect(plan.tasks).toHaveLength(2)
    const genTask = plan.tasks.find((t) => t.nodeId === insideGen)!
    expect(genTask.dependsOn).toEqual([])
    expect(genTask.request.prompt).toContain('组外风格词：胶片颗粒感')
    expect(genTask.request.inputs.some((i) => i.kind === 'asset' && i.assetHash === 'hash-outside-img')).toBe(true)

    const promptTask = plan.tasks.find((t) => t.nodeId === insideExecPrompt)!
    expect(promptTask.dependsOn).toEqual([])
    expect(promptTask.request.kind).toBe('text')
    expect(promptTask.request.inputs.some((i) => i.kind === 'asset' && i.assetHash === 'hash-outside-img')).toBe(true)
  })

  it('skips pure static handwritten prompts (even with model configured) and blank prompts, and runs group nodes strictly in-place', async () => {
    const store = setup()
    const staticWithModel = add(store, 'prompt', {
      text: '一只猫在阳台晒太阳',
      channelId: 'ch-llm',
      model: 'gpt-4o',
    })
    const blankWithModel = add(store, 'prompt', {
      text: '',
      draft: '',
      channelId: 'ch-llm',
      model: 'gpt-4o',
    })
    const skillPrompt = add(store, 'prompt', {
      text: '原始文案',
      skillId: 'skill-1',
      channelId: 'ch-llm',
      model: 'gpt-4o',
    })
    const draftPrompt = add(store, 'prompt', {
      text: '',
      draft: '扩写科技感海报文案',
      channelId: 'ch-llm',
      model: 'gpt-4o',
    })
    const genNode = add(store, 'generation', {
      mode: 'image',
      prompt: '',
      channelId: 'ch-img',
      model: 'img-1',
    })
    store.dispatch({ kind: 'edge.connect', source: staticWithModel, target: genNode })
    const group = add(store, 'group', { childIds: [] })
    for (const id of [staticWithModel, blankWithModel, skillPrompt, draftPrompt, genNode]) {
      store.dispatch({ kind: 'node.reparent', id, toParent: group })
    }

    const snap = store.getSnapshot()
    const plan = buildGroupRunPlan(snap, [
      group,
      staticWithModel,
      blankWithModel,
      skillPrompt,
      draftPrompt,
      genNode,
    ])

    // 仅 skillPrompt + draftPrompt + genNode 共 3 个可执行任务；静态正文与空白提示词均被跳过
    expect(plan.tasks).toHaveLength(3)
    expect(new Set(plan.tasks.map((t) => t.nodeId))).toEqual(
      new Set([skillPrompt, draftPrompt, genNode]),
    )
    expect(plan.tasks.every((t) => t.dependsOn.length === 0)).toBe(true)
    expect(plan.tasks.every((t) => t.slot.kind === 'reuse' && t.slot.nodeId === t.nodeId)).toBe(true)

    // 真正运行 runEngine：两类节点同时并发启动，且运行前后组内节点总数完全不变（不新建多余节点）
    const startedKinds: string[] = []
    const mock = createMockChannel()
    let releaseAll!: () => void
    const gate = new Promise<void>((resolve) => {
      releaseAll = resolve
    })
    const adapter = {
      ...mock,
      async generateImage(req: Parameters<typeof mock.generateImage>[0], signal: AbortSignal) {
        startedKinds.push(`image:${req.model}`)
        await gate
        return mock.generateImage(req, signal)
      },
      async completeText(req: Parameters<typeof mock.completeText>[0], signal: AbortSignal) {
        startedKinds.push(`text:${req.model}`)
        await gate
        return mock.completeText(req, signal)
      },
    }

    const beforeCount = store.getSnapshot().nodes.length
    const runPromise = runEngine(plan, {
      signal: new AbortController().signal,
      writeBack: (commands, tx) => {
        for (const cmd of commands) store.dispatch(cmd, tx)
      },
      channelResolver: () => adapter,
      projectId: 'p1',
      placement: createCanvasPlacement(() => 'p1'),
      recordScope: (_p, _t, targetId) => ({
        scopeVersion: 1,
        workbench: 'canvas',
        scopeId: `node:${targetId}`,
        subjectId: targetId,
        operationId: `op:${targetId}`,
      }),
    })

    await Promise.resolve()
    // 3 个任务在放行前就已经全部同时发出（非串行等待）
    expect(startedKinds).toHaveLength(3)
    releaseAll()
    const summary = await runPromise
    expect(summary.succeeded).toBe(3)
    // 组内节点总数不变，没有凭空新建承载节点
    expect(store.getSnapshot().nodes).toHaveLength(beforeCount)
  })

  it('整组运行 2 个 generation + 2 个 prompt：无论全部网络中断失败还是全部成功，组内节点数严格保持 4 个且无空壳残留', async () => {
    const buildFixture = () => {
      const store = setup()
      const pStatic = add(store, 'prompt', { text: '一只小猫', channelId: 'ch-llm', model: 'gpt-4o' })
      const pDraft = add(store, 'prompt', { text: '', draft: '扩写小猫海报', channelId: 'ch-llm', model: 'gpt-4o' })
      const g1 = add(store, 'generation', { mode: 'image', prompt: '一只小猫', channelId: 'ch-img', model: 'img-1', count: 2 })
      const g2 = add(store, 'generation', { mode: 'image', prompt: '一只小狗', channelId: 'ch-img', model: 'img-1', count: 1 })
      const group = add(store, 'group', { childIds: [] })
      for (const id of [pStatic, pDraft, g1, g2]) {
        store.dispatch({ kind: 'node.reparent', id, toParent: group })
      }
      return { store, group, members: [group, pStatic, pDraft, g1, g2] }
    }

    // 场景 A：全部请求网络中断失败（含 count=2 的预建重复承载节点）→ 自动清理空壳，组内严格保持 4 个子节点
    const failCase = buildFixture()
    const failPlan = buildGroupRunPlan(failCase.store.getSnapshot(), failCase.members)
    const failingAdapter = {
      ...createMockChannel(),
      async generateImage() {
        throw new Error('network disconnected')
      },
      async completeText() {
        throw new Error('network disconnected')
      },
    }
    const failSummary = await runEngine(failPlan, {
      signal: new AbortController().signal,
      writeBack: (commands, tx) => {
        for (const cmd of commands) failCase.store.dispatch(cmd, tx)
      },
      channelResolver: () => failingAdapter,
      projectId: 'p1',
      placement: createCanvasPlacement(() => 'p1'),
      recordScope: (_p, _t, targetId) => ({
        scopeVersion: 1,
        workbench: 'canvas',
        scopeId: `node:${targetId}`,
        subjectId: targetId,
        operationId: `op:${targetId}`,
      }),
      wait: async () => {},
    })
    expect(failSummary.failed).toBeGreaterThan(0)
    const failGroupChildren = failCase.store
      .getSnapshot()
      .nodes.filter((n) => n.parentId === failCase.group)
    expect(failGroupChildren).toHaveLength(4)

    // 场景 B：2 个 generation（count=1）+ 2 个 prompt 全部成功 → 原地写回，组内严格保持 4 个子节点
    const okCase = setup()
    const p1 = add(okCase, 'prompt', { text: '静态词', channelId: 'ch-llm', model: 'gpt-4o' })
    const p2 = add(okCase, 'prompt', { text: '', draft: '待撰写文案', channelId: 'ch-llm', model: 'gpt-4o' })
    const gen1 = add(okCase, 'generation', { mode: 'image', prompt: '一只小猫', channelId: 'ch-img', model: 'img-1' })
    const gen2 = add(okCase, 'generation', { mode: 'image', prompt: '一只小狗', channelId: 'ch-img', model: 'img-1' })
    const grp = add(okCase, 'group', { childIds: [] })
    for (const id of [p1, p2, gen1, gen2]) {
      okCase.dispatch({ kind: 'node.reparent', id, toParent: grp })
    }
    const okPlan = buildGroupRunPlan(okCase.getSnapshot(), [grp, p1, p2, gen1, gen2])
    const okSummary = await runEngine(okPlan, {
      signal: new AbortController().signal,
      writeBack: (commands, tx) => {
        for (const cmd of commands) okCase.dispatch(cmd, tx)
      },
      channelResolver: () => createMockChannel(),
      projectId: 'p1',
      placement: createCanvasPlacement(() => 'p1'),
      recordScope: (_p, _t, targetId) => ({
        scopeVersion: 1,
        workbench: 'canvas',
        scopeId: `node:${targetId}`,
        subjectId: targetId,
        operationId: `op:${targetId}`,
      }),
    })
    expect(okSummary.succeeded).toBe(3)
    const okGroupChildren = okCase.getSnapshot().nodes.filter((n) => n.parentId === grp)
    expect(okGroupChildren).toHaveLength(4)
  })
})
