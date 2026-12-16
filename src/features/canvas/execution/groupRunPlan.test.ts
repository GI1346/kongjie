import { beforeEach, describe, expect, it } from 'vitest'
import { registerAllSpecs } from '../../../domain/canvas/nodeSpecs'
import { createMemoryPlatform } from '../../../platform/memory'
import {
  createCanvasStore,
  type CanvasStore,
} from '../../../state/workbenches/canvas/store'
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
})
