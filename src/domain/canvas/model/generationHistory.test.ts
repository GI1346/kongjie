import { describe, expect, it } from 'vitest'
import {
  clearGenerationAssetPatch,
  MAX_GENERATION_HISTORY,
  recordGenerationVersion,
  removeCurrentGenerationVersion,
  selectGenerationVersion,
} from './generationHistory'
import { retireCanvasDispatchers, type GraphSnapshot } from './graph'
import type { GenerationData, NodeSnapshot } from './node'

const version = (n: number) => ({ id: `v${n}`, assetHash: `media${n}`, assetMime: n % 2 ? 'video/mp4' : 'image/png', naturalSize: { width: 1200, height: 600 }, prompt: `prompt${n}`, model: 'real-id', createdAt: n })
const base: GenerationData = { mode: 'image', prompt: 'current draft', linkedPromptNodeIds: [], channelId: 'channel', model: 'new-model', thumbOrder: [], upstreamHidden: [] }

describe('generation history', () => {
  it('retains the previous unversioned asset and only keeps the last ten results', () => {
    let data: GenerationData = { ...base, assetHash: 'old', assetMime: 'image/webp', lastRunPrompt: 'original brief' }
    const first = recordGenerationVersion(data, version(1))
    expect(first).toMatchObject({ generationHistory: [{ assetHash: 'old', assetMime: 'image/webp', prompt: 'original brief' }, { assetHash: 'media1' }], activeHistoryIndex: 1 })
    data = { ...data, ...first }
    for (let i = 2; i < 13; i++) data = { ...data, ...recordGenerationVersion(data, version(i)) }
    expect(data.generationHistory?.map((item) => item.id)).toEqual(Array.from({ length: MAX_GENERATION_HISTORY }, (_, i) => `v${i + 3}`))
    expect(data.activeHistoryIndex).toBe(9)
  })

  it('selects a video version and restores its geometry without touching the model or draft', () => {
    const data = { ...base, generationHistory: [version(1), version(2)], activeHistoryIndex: 1 }
    const restored = selectGenerationVersion(data, 0)!
    expect(restored.patch).toMatchObject({ assetHash: 'media1', assetMime: 'video/mp4', activeHistoryIndex: 0, naturalSize: { width: 1200, height: 600 } })
    expect(restored.patch).not.toHaveProperty('prompt')
    expect(restored.patch).not.toHaveProperty('model')
    expect(restored.size.w).toBeGreaterThan(restored.size.h)
    expect(selectGenerationVersion(data, 9)).toBeNull()
  })

  it('removes only the current version and switches to an adjacent image when history has > 1 item', () => {
    const data: GenerationData = {
      ...base,
      assetHash: 'media2',
      assetMime: 'image/png',
      assetOrigin: 'generated',
      generationHistory: [version(1), version(2), version(3), version(4)],
      activeHistoryIndex: 1,
    }
    const next = removeCurrentGenerationVersion(data)
    expect(next.patch.generationHistory?.map((item) => item.id)).toEqual(['v1', 'v3', 'v4'])
    expect(next.patch.activeHistoryIndex).toBe(1)
    expect(next.patch.assetHash).toBe('media3')

    const removingLast = removeCurrentGenerationVersion({
      ...data,
      generationHistory: next.patch.generationHistory,
      activeHistoryIndex: 2,
      assetHash: 'media4',
    })
    expect(removingLast.patch.generationHistory?.map((item) => item.id)).toEqual(['v1', 'v3'])
    expect(removingLast.patch.activeHistoryIndex).toBe(1)
    expect(removingLast.patch.assetHash).toBe('media3')
  })

  it('clears both current display and all in-node history cleanly without leaving a badge', () => {
    const cleared = clearGenerationAssetPatch()
    expect(cleared.patch).toEqual({
      assetHash: undefined,
      assetMime: undefined,
      naturalSize: undefined,
      thumbOrder: undefined,
      assetOrigin: undefined,
      generationHistory: undefined,
      activeHistoryIndex: undefined,
    })

    const single = removeCurrentGenerationVersion({
      ...base,
      assetHash: 'media1',
      generationHistory: [version(1)],
      activeHistoryIndex: 0,
    })
    expect(single.patch.assetHash).toBeUndefined()
    expect(single.patch.generationHistory).toBeUndefined()
    expect(single.patch.activeHistoryIndex).toBeUndefined()
  })
})

it('loads retired dispatchers without losing children or touching an existing group', () => {
  const node = (id: string, type: NodeSnapshot['type'], parentId: string | null = null): NodeSnapshot =>
    ({ id, type, projectId: 'p', parentId, x: 0, y: 0, w: 240, h: 192, title: id, disabled: false, data: base })
  const group = node('group', 'group')
  const graph: GraphSnapshot = {
    projectId: 'p', nodes: [group, node('batch', 'batch'), node('child', 'generation', 'batch'), node('loop', 'loop')],
    edges: [{ id: 'old', projectId: 'p', source: 'loop', target: 'child' }],
  }
  const loaded = retireCanvasDispatchers(graph)
  expect(loaded.nodes[0]).toBe(group)
  expect(loaded.nodes.map((item) => [item.id, item.type, item.parentId])).toEqual([['group', 'group', null], ['batch', 'group', null], ['child', 'generation', 'batch']])
  expect(loaded.edges).toEqual([])
  expect(retireCanvasDispatchers(loaded)).toBe(loaded)
  expect(graph.nodes[3]?.type).toBe('loop')
})
