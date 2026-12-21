import { AGENT_PLAN_MAX_NODES, type AgentPlan } from '../../../domain/agent/plan'
import { AGENT_LAYOUT_GAP, type Rect } from '../../../domain/agent/landing'
import { ratioNodeSize } from '../../../domain/canvas/layout/assetNodeSize'
import { imageParamsFor } from '../../../domain/canvas/layout/imageParams'
import { concurrentGridColumns } from '../../../features/canvas/execution/concurrentTableRun'
import type { GraphSnapshot } from '../../../domain/canvas/model/graph'

/** 只拆新建生成节点。拆分后还有下游时，需要明确各张图片的去向。 */
export function expandMcpBatch(plan: AgentPlan, graph: GraphSnapshot): AgentPlan {
  const ids = new Set(plan.nodes.map(n => n.localId))
  const attached = new Map(plan.attach?.map(a => [a.localId, graph.nodes.find(n => n.id === a.existingNodeId)]))
  const nodes: AgentPlan['nodes'] = []
  const edges = [...plan.edges]
  for (const node of plan.nodes) {
    if (node.type === 'group') throw new Error('外部 MCP 不支持打组')
    if (attached.has(node.localId) || node.type !== 'generation') {
      nodes.push(node)
      continue
    }
    const incoming = plan.edges.filter(e => e.target === node.localId)
    const refs = new Set(incoming.flatMap(e => {
      const data = attached.get(e.source)?.data
      return data && 'assetHash' in data && data.assetHash ? [data.assetHash] : []
    }))
    const data = { ...node.data, count: 1 } as Record<string, unknown>
    if (Array.isArray(data.contextAssets)) {
      data.contextAssets = data.contextAssets.filter(a => {
        if (!a?.hash || refs.has(a.hash)) return false
        refs.add(a.hash)
        return true
      })
    }
    const max = data.mode === 'video' ? undefined : imageParamsFor(String(data.model ?? ''))?.maxReferenceImages
    if (max != null && refs.size > max) throw new Error(`该模型最多支持 ${max} 张参考图`)
    const count = Number(node.data.count ?? 1)
    if (!Number.isInteger(count) || count < 1 || count > 20) throw new Error('count 须为 1–20 的整数')
    if (count > 1 && plan.edges.some(e => e.source === node.localId)) {
      throw new Error('多张节点作为上游时，请分别建节点并指定下游对应关系')
    }
    for (let i = 0; i < count; i++) {
      if (nodes.length >= AGENT_PLAN_MAX_NODES) throw new Error('拆分后节点数超出单次计划上限')
      let localId = node.localId
      if (i) {
        localId += '_' + (i + 1)
        while (ids.has(localId)) localId += '_'
        ids.add(localId)
        edges.push(...incoming.map(edge => ({ ...edge, target: localId })))
      }
      nodes.push({ ...node, localId, data: { ...data } })
    }
  }
  if (nodes.length > AGENT_PLAN_MAX_NODES) throw new Error('拆分后节点数超出单次计划上限')
  return { ...plan, nodes, edges }
}

/** 独立生成节点共用一张网格，起点由调用方定在现有节点右侧。 */
export function layoutMcpBatch(plan: AgentPlan, rects: Record<string, Rect>, origin: { x: number; y: number }) {
  const outputs = plan.nodes.filter(n => rects[n.localId] && n.type === 'generation')
  if (!outputs.length || plan.edges.some(e => outputs.some(n => n.localId === e.source))) return
  const inputs = plan.nodes.filter(n => rects[n.localId] && n.type !== 'generation')
  const sizes = outputs.map(n => ratioNodeSize(String(n.data.ratio ?? '')))
  const gap = AGENT_LAYOUT_GAP
  const x = Math.max(origin.x, ...inputs.map(n => {
    const r = rects[n.localId]!
    return r.x + r.w + gap
  }))
  const cols = concurrentGridColumns(outputs.length)
  const dx = Math.max(...sizes.map(s => s.w)) + gap
  const dy = Math.max(...sizes.map(s => s.h)) + gap
  outputs.forEach((n,i) => {
    rects[n.localId] = { ...sizes[i]!, x: x + (i % cols) * dx, y: origin.y + Math.floor(i / cols) * dy }
  })
}


const asObj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const FLAT_NODE_META_KEYS = new Set(['localId', 'local_id', 'id', 'key', 'type', 'title', 'order', 'data'])

export function normalizeMcpApplyPlanArgs(raw: Record<string, unknown>): Record<string, unknown> {
  const nodes = Array.isArray(raw.nodes)
    ? raw.nodes.map((item, idx) => {
        const row = asObj(item), mergedData: Record<string, unknown> = { ...asObj(row.data) }
        for (const [k, v] of Object.entries(row)) if (!FLAT_NODE_META_KEYS.has(k) && mergedData[k] === undefined) mergedData[k] = v
        return {
          localId: str(row.localId || row.local_id || row.id || row.key) || `n${idx + 1}`,
          type: str(row.type) || 'generation',
          ...(str(row.title) ? { title: str(row.title) } : {}),
          order: typeof row.order === 'number' ? row.order : idx,
          data: mergedData,
        }
      })
    : []
  return {
    summary: str(raw.summary) || 'MCP 画布编排计划', nodes,
    edges: Array.isArray(raw.edges) ? raw.edges : [],
    ...(Array.isArray(raw.attach) ? { attach: raw.attach } : {}),
  }
}

/** 仅去掉完整重复段落，保留相似但不同的补充指令。 */
export function withoutUpstreamText(prompt: string, upstream: Record<string, unknown>): string {
  const original = str(upstream.text) || str(upstream.draft)
  if (!original) return prompt
  const block = original.replaceAll('\r\n', '\n')
  return ('\n' + prompt.trim().replaceAll('\r\n', '\n') + '\n')
    .replaceAll('\n' + block + '\n', '\n').trim()
}
