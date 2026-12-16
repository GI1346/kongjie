import type { GraphSnapshot } from '../../../domain/canvas/model/graph'
import { buildRunPlan, type RunPlan } from './buildRunPlan'

/**
 * 分组整组并发执行计划。
 *
 * 将组内成员裁成候选子图交给 `buildRunPlan(..., 'rerunAll')`：
 * - 自动识别组内所有非禁用、可独立执行的 `generation` 与已配置文本模型的 `prompt` 节点；
 * - 未配置模型的静态提示词节点仅作为被动上游文本输入，不生成任务也不报错；
 * - 无论上游位于组内还是组外，均沿完整 `graph` 收集输入并构建独立 `dependsOn: []` 的并发任务。
 */
export function buildGroupRunPlan(
  graph: GraphSnapshot,
  memberIds: readonly string[],
): RunPlan {
  const ids = new Set(memberIds)
  const subgraph: GraphSnapshot = {
    ...graph,
    nodes: graph.nodes.filter((node) => ids.has(node.id)),
    edges: graph.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)),
  }
  return buildRunPlan(
    'node',
    { subgraph, containerKind: 'group' },
    graph,
    'rerunAll',
  )
}
