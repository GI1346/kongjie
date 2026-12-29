import { expect, it } from 'vitest'
import type { GraphSnapshot } from '../../../domain/canvas/model/graph'
import type { NodeSnapshot } from '../../../domain/canvas/model/node'
import { createSameSourceNodes, outputPreview, sameSourceInputs } from './sameSource'

const source = { id: 'src', type: 'generation', x: 0, y: 0, w: 220, h: 180, parentId: null,
  data: { model: 'gpt-image-2.6-flare-eco', channelId: '65536', quality: 'max', count: 3,
    assetHash: 'image', assetOrigin: 'generated', generationHistory: [{}], ratio: '9:16', prompt: 'extra' } } as unknown as NodeSnapshot
const graph = { nodes: [source], edges: ['text', 'ref1', 'ref2'].map(id => ({ source: id, target: 'src' })) } as unknown as GraphSnapshot
it('copies the original text and ordered reference wires without history or a self reference', () => {
  const { copy, inputs } = sameSourceInputs(source, graph)
  expect(inputs.map(x => x.source)).toEqual(['text', 'ref1', 'ref2'])
  expect(copy).toMatchObject({ count: 1, quality: 'max', channelId: '65536', prompt: 'extra', ratio: '9:16' })
  expect(copy.assetHash).toBeUndefined()
  expect(copy.generationHistory).toBeUndefined()
})
it('keeps the preview and actual nodes aligned past existing obstacles', () => {
  const first = outputPreview(source, graph, true)[0]!
  const occupied = { ...graph, nodes: [source, { ...source, ...first, id: 'busy' }] }
  const preview = outputPreview(source, occupied, true)
  expect(preview[0]!.x).toBeGreaterThan(first.x + first.w)
  const placed: unknown[] = []
  const ids = createSameSourceNodes({ getSnapshot: () => occupied, beginPlan() {}, endPlan() {},
    dispatch(c: { kind: string; at: object; size: object }) {
      if (c.kind === 'node.create') placed.push({ ...c.at, ...c.size })
    } } as unknown as Parameters<typeof createSameSourceNodes>[0], 'src')
  expect(ids).toHaveLength(3)
  expect(placed).toEqual(preview)
})
it('repeats a generated child using the original producer inputs', () => {
  const child = { ...source, id: 'child', data: { ...source.data, __carrierOf: 'src' } } as unknown as NodeSnapshot
  const g = { ...graph, edges: [...graph.edges, { source: 'src', target: 'child' }] } as GraphSnapshot
  expect(sameSourceInputs(child, g).inputs.map(x => x.source)).toEqual(['text','ref1','ref2'])
})

it('同源再抽对齐面板展示的同一模型，保留原节点、参数与并发数量', () => {
  const created: Record<string, unknown>[] = []
  const store = { getSnapshot: () => graph, beginPlan() {}, endPlan() {},
    dispatch(c: { kind: string; data: Record<string, unknown> }) {
      if (c.kind === 'node.create') created.push(c.data)
    } } as unknown as Parameters<typeof createSameSourceNodes>[0]
  const binding = { channelId: 'shown', previousChannelId: '65536', model: 'gpt-image-2.6-flare-eco' }
  expect(createSameSourceNodes(store, 'src', binding)).toHaveLength(3)
  for (const data of created) expect(data).toMatchObject({
    channelId: 'shown', model: binding.model, quality: 'max', ratio: '9:16', count: 1,
  })
  expect(source.data).toMatchObject({ channelId: '65536', count: 3 })
  expect(() => createSameSourceNodes(store, 'src', { ...binding, model: 'changed' })).toThrow('模型配置已变化')
  expect(() => createSameSourceNodes(store, 'src', { ...binding, previousChannelId: 'changed' })).toThrow('模型配置已变化')
  expect(created).toHaveLength(3)
})
