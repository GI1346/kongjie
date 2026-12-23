import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveCropContext } from '../../../domain/canvas/fusion/cropContext'
import { contextFromSelection } from '../../../domain/canvas/fusion/fusionPlan'
import type { GraphSnapshot } from '../../../domain/canvas/model/graph'
import type { CropContext, GenerationData, NodeSnapshot } from '../../../domain/canvas/model/node'
import type { ChannelStore } from '../../../state/channel/channelStore'
import type { CanvasStore } from '../../../state/workbenches/canvas/store'
import { saveAnnotatedAsset } from './bakeAnnotate'

function node(id: string, cropContext?: CropContext): NodeSnapshot {
  return {
    id, title: id, type: 'generation', projectId: 'p', parentId: null, disabled: false,
    x: 0, y: 0, w: 200, h: 200, data: { assetHash: id, cropContext } as GenerationData,
  }
}

function selection(x: number) {
  const { id: _id, ...context } = contextFromSelection({
    contextId: 'ctx', source: { assetHash: 'original', width: 800, height: 600 },
    rect: { x, y: 100, w: 300, h: 300 },
  })
  return context
}

const edge = (source: string, target: string) => ({ source, target, id: source + target, projectId: 'p' })

async function annotate(source: NodeSnapshot, parents: NodeSnapshot[] = []) {
  const graph: GraphSnapshot = {
    projectId: 'p', nodes: [...parents, source], edges: parents.map(p => edge(p.id, source.id)),
  }
  const dispatch = vi.fn()
  const store = {
    dispatch, beginPlan: vi.fn(), endPlan: vi.fn(), flush: vi.fn(), showUndoBar: vi.fn(),
  } as unknown as CanvasStore
  const recipe = { channelId: 'test-image', model: 'image-2', params: {
    resolution: '4K', ratio: '3:2', quality: 'ultra', background: 'transparent',
  } }
  const channels = { defaultForNewNode: vi.fn(async () => recipe) } as unknown as ChannelStore
  const id = await saveAnnotatedAsset({ channels, store, graph, node: source, url: 'blob:test', ops: [] })
  const created = dispatch.mock.calls.find(([a]) => a.kind === 'node.create')![0]
  expect(created.id).toBe(id)
  expect(channels.defaultForNewNode).toHaveBeenCalledWith({}, 'image')
  expect(created.data).toMatchObject({ channelId: recipe.channelId, model: recipe.model, ...recipe.params })
  return { ...node(created.id), data: created.data as GenerationData }
}

describe('保存标注图的选区归属', () => {
  beforeEach(() => {
    vi.stubGlobal('Image', class {
      naturalWidth = 360
      naturalHeight = 360
      onload?: () => void
      set src(_url: string) { this.onload?.() }
    })
    vi.stubGlobal('document', { createElement: () => ({
      getContext: () => ({ drawImage: vi.fn() }),
      toBlob: (done: (blob: Blob) => void) => done(new Blob(['annotated'])),
    }) })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('直接标注、经过改图后标注、连续标注都可直接融合或再改图融合', async () => {
    const ctx = selection(200)
    const local = node('local', ctx)
    const first = await annotate(local)
    for (const saved of [first, await annotate(node('edited'), [local]), await annotate(first)]) {
      const graph = { projectId: 'p', nodes: [saved, node('ai')], edges: [edge(saved.id, 'ai')] }
      for (const id of [saved.id, 'ai']) {
        expect(resolveCropContext(id, graph)).toEqual({ kind: 'local', context: ctx })
      }
    }
  })

  it('普通图片不生成选区，裁剪边界不穿透，冲突不任选来源', async () => {
    const a = node('a', selection(200))
    const b = node('b', selection(300))
    expect((await annotate(node('plain'))).data.cropContext).toBeUndefined()
    expect((await annotate(node('crop', { full: true }), [a])).data.cropContext).toEqual({ full: true })
    expect((await annotate(node('mixed'), [a, b])).data.cropContext).toBeUndefined()
  })
})
