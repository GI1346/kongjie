import type { GenerationData, NodeSnapshot } from '../../../domain/canvas/model/node'
import type { GraphSnapshot } from '../../../domain/canvas/model/graph'
import type { CanvasStore } from '../../../state/workbenches/canvas/store'
import { createId } from '../../../shared/id'
import { planOutputGrid } from './canvasPlacement'

export function outputPreview(node: NodeSnapshot, graph: GraphSnapshot, repeat: boolean) {
  const data = node.data as GenerationData
  const count = Math.min(20, Math.max(1, Math.floor(data.count || 1)))
  const source = data.assetHash && (data.assetOrigin === 'upload' ||
    (!data.assetOrigin && !data.lastRunPrompt && !data.generationHistory?.length))
  if (!repeat && count === 1 && !source) return []
  const first = graph.edges.find(edge => edge.target === node.id)
  const size = (graph.nodes.find(n => n.id === first?.source)?.data as GenerationData | undefined)?.naturalSize ?? data.naturalSize
  const ratio = data.ratio === '跟随素材' && size ? size.width + ':' + size.height : data.ratio
  return planOutputGrid(node, count, ratio, graph.nodes.filter(n => n.parentId === node.parentId))
}

/** Copy the recipe and its input wires only. A result node pointing at its producer uses the producer's inputs. */
export function sameSourceInputs(node: NodeSnapshot, graph: GraphSnapshot) {
  const data = node.data as GenerationData & { __carrierOf?: string }
  const incoming = graph.edges.filter(e => e.target === node.id)
  const parent = incoming.length === 1 && incoming[0]?.source === data.__carrierOf
    ? graph.nodes.find(n => n.id === data.__carrierOf && n.type === 'generation') : undefined
  const origin = parent ?? node
  const inputs = graph.edges.filter(e => e.target === origin.id)
  const recipe = origin.data as GenerationData
  if (!inputs.length && recipe.assetHash && (recipe.assetOrigin === 'upload' ||
    (!recipe.assetOrigin && !recipe.lastRunPrompt && !recipe.generationHistory?.length))) {
    inputs.push({ source: origin.id, target: '', id: '', projectId: graph.projectId })
  }
  const copy: Record<string, unknown> = { ...structuredClone(data), count: 1 }
  if (parent) {
    copy.prompt = recipe.prompt
    copy.thumbOrder = recipe.thumbOrder
    copy.upstreamHidden = recipe.upstreamHidden
  }
  for (const key of ['assetHash','assetOrigin','assetMime','naturalSize','lastRunPrompt','generationHistory',
    'activeHistoryIndex','__multiResult','__carrierOf','cropContext','faceBox']) delete copy[key]
  return { inputs, copy }
}

export interface RepeatBinding {
  channelId: string
  model: string
  previousChannelId: string
}

export function createSameSourceNodes(store: CanvasStore, id: string, binding?: RepeatBinding): string[] {
  const graph = store.getSnapshot()
  const node = graph.nodes.find(n => n.id === id)
  if (!node || node.type !== 'generation' || node.disabled) return []
  const { inputs, copy } = sameSourceInputs(node, graph)
  if (binding) {
    if (copy.channelId !== binding.previousChannelId || String(copy.model).trim() !== binding.model) {
      throw new Error('模型配置已变化，请重新点击同源再抽')
    }
    copy.channelId = binding.channelId
  }
  const ids: string[] = []
  store.beginPlan(createId('plan'), '同源再抽')
  try {
    for (const { x, y, w, h } of outputPreview(node, graph, true)) {
      const target = createId('node')
      store.dispatch({ kind: 'node.create', type: 'generation', projectId: graph.projectId,
        id: target, at: { x, y }, size: { w, h }, data: structuredClone(copy),
        ...(node.parentId ? { parentId: node.parentId } : {}) })
      for (const { source, sourcePort, targetPort } of inputs) {
        store.dispatch({ kind: 'edge.connect', source, target, sourcePort, targetPort })
      }
      ids.push(target)
    }
  } finally {
    store.endPlan()
  }
  return ids
}
