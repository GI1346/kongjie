import { beforeEach, describe, expect, it } from 'vitest'
import { registerAllSpecs } from '../../../domain/canvas/nodeSpecs'
import { generationSpec } from '../../../domain/canvas/nodeSpecs/generation'
import { createMemoryPlatform } from '../../../platform/memory'
import { createCanvasStore } from '../../../state/workbenches/canvas/store'
import { buildRunPlan } from './buildRunPlan'
import { createCanvasPlacement } from './canvasPlacement'

describe('canvas placement carrier provenance', () => {
  beforeEach(() => {
    registerAllSpecs()
  })

  it('marks a newly created carrier from a upload-based generation', () => {
    const platform = createMemoryPlatform()
    const store = createCanvasStore({ platform, projectId: 'p1', debounceMs: 0 })
    const nodeId = 'gen-source'
    store.dispatch({
      kind: 'node.create',
      projectId: 'p1',
      type: 'generation',
      at: { x: 0, y: 0 },
      id: nodeId,
      data: {
        ...generationSpec.createDefaultData(),
        prompt: 'rerun this image',
        channelId: 'channel-1',
        model: 'image-1',
        assetHash: 'source-hash',
        assetOrigin: 'upload',
        thumbOrder: [],
        upstreamHidden: [],
      },
    })

    const plan = buildRunPlan('node', { originNodeId: nodeId }, store.getSnapshot(), 'single')
    expect(plan.tasks).toHaveLength(1)
    expect(plan.tasks[0]?.slot.kind).toBe('new')

    const placement = createCanvasPlacement(() => 'p1')
    const began = placement.begin(plan.tasks[0]!, {
      isRepeat: false,
      slotIndex: 0,
      slotCount: 1,
    })
    const create = began.commands.find((command) => command.kind === 'node.create')

    expect(create?.kind).toBe('node.create')
    if (create?.kind !== 'node.create') throw new Error('expected node.create')
    expect((create.data as Record<string, unknown>).__carrierOf).toBe(nodeId)
    expect((create.data as Record<string, unknown>).prompt).toBe('rerun this image')
  })

  it('does not mark reused source nodes as their own carriers', () => {
    const platform = createMemoryPlatform()
    const store = createCanvasStore({ platform, projectId: 'p1', debounceMs: 0 })
    const nodeId = 'gen-empty'
    store.dispatch({
      kind: 'node.create',
      projectId: 'p1',
      type: 'generation',
      at: { x: 0, y: 0 },
      id: nodeId,
      data: {
        ...generationSpec.createDefaultData(),
        prompt: 'first image',
        channelId: 'channel-1',
        model: 'image-1',
        thumbOrder: [],
        upstreamHidden: [],
      },
    })

    const plan = buildRunPlan('node', { originNodeId: nodeId }, store.getSnapshot(), 'single')
    expect(plan.tasks[0]?.slot).toEqual({ kind: 'reuse', nodeId })

    const placement = createCanvasPlacement(() => 'p1')
    const began = placement.begin(plan.tasks[0]!, {
      isRepeat: false,
      slotIndex: 0,
      slotCount: 1,
    })

    expect(began.targetId).toBe(nodeId)
    expect(began.commands).toEqual([])
  })

  it('expands all raster_layer PNG outputs onto canvas without dropping subsequent layers', () => {
    const platform = createMemoryPlatform()
    const store = createCanvasStore({ platform, projectId: 'p1', debounceMs: 0 })
    const nodeId = 'gen-raster'
    store.dispatch({
      kind: 'node.create',
      projectId: 'p1',
      type: 'generation',
      at: { x: 0, y: 0 },
      id: nodeId,
      data: {
        ...generationSpec.createDefaultData(),
        prompt: '分层海报',
        channelId: 'ch_builtin_65536_task',
        model: 'gemini-nano-banana-3',
        outputMode: 'raster_layer',
        thumbOrder: [],
        upstreamHidden: [],
      },
    })

    const plan = buildRunPlan('node', { originNodeId: nodeId }, store.getSnapshot(), 'single')
    const placement = createCanvasPlacement(() => 'p1')
    const began = placement.begin(plan.tasks[0]!, { isRepeat: false, slotIndex: 0, slotCount: 1 })
    const commands = placement.commit(plan.tasks[0]!, began.targetId, [
      { hash: 'layer-0', mime: 'image/png', bytes: new Uint8Array([1, 2, 3]), width: 1024, height: 1024 },
      { hash: 'layer-1', mime: 'image/png', bytes: new Uint8Array([4, 5, 6]), width: 1024, height: 1024 },
      { hash: 'layer-2', mime: 'image/png', bytes: new Uint8Array([7, 8, 9]), width: 1024, height: 1024 },
    ])

    const puts = commands.filter((c) => c.kind === 'asset.put')
    expect(puts.map((c) => (c.kind === 'asset.put' ? c.asset.hash : ''))).toEqual(['layer-0', 'layer-1', 'layer-2'])
    const extraNodes = commands.filter((c) => c.kind === 'node.create')
    expect(extraNodes).toHaveLength(2)
    expect(extraNodes.map((c) => (c.kind === 'node.create' ? (c.data as Record<string, unknown>).assetHash : ''))).toEqual(['layer-1', 'layer-2'])
  })

})
