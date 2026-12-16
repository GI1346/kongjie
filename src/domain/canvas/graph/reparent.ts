import type { NodeLike, GraphSnapshot, EdgeLike } from '../model/graph'
import { indexNodes, isDescendantOf } from '../model/graph'
import { isContainerType } from '../model/node'
import { convertOnReparent } from '../geometry/coords'
import { getSpec } from '../nodeSpecs/registry'

export type ReparentCheck = { ok: true } | { ok: false; reason: string }

/** 进入或离开容器时清理该节点的全部连线（产品文档 §9.2） */
export function edgesToDropOnReparent(nodeId: string, edges: readonly EdgeLike[]): string[] {
  return edges.filter((e) => e.source === nodeId || e.target === nodeId).map((e) => e.id)
}

export function canReparent(
  node: NodeLike,
  toParent: NodeLike | null,
  graph: GraphSnapshot,
): ReparentCheck {
  if (toParent && toParent.id === node.id) {
    return { ok: false, reason: '不能把节点放进自己' }
  }
  if (toParent && isDescendantOf(graph.nodes, toParent.id, node.id)) {
    return { ok: false, reason: '不能把节点放进自己的后代' }
  }
  if (!toParent) return { ok: true }

  if (toParent.type === 'group') {
    if (isContainerType(node.type)) {
      return { ok: false, reason: `${toParent.type} 不能收纳 ${node.type}` }
    }
  } else {
    const parentSpec = getSpec(toParent.type)
    if (parentSpec) {
      const children = parentSpec.accepts.children
      if (children && !children.includes(node.type)) {
        return { ok: false, reason: `${toParent.type} 不能收纳 ${node.type}` }
      }
    }
  }

  const nodeSpec = getSpec(node.type)
  if (nodeSpec?.accepts.parent && !nodeSpec.accepts.parent.includes(toParent.type)) {
    return { ok: false, reason: `${node.type} 不能进入 ${toParent.type}` }
  }

  return { ok: true }
}

/** 按当前图状态换算坐标并改写 parentId；调用方负责先过 canReparent 与连线清理 */
export function applyReparent(
  node: NodeLike,
  toParentId: string | null,
  graph: GraphSnapshot,
): NodeLike {
  const index = indexNodes(graph.nodes)
  const from = node.parentId ? index.get(node.parentId) ?? null : null
  const to = toParentId ? index.get(toParentId) ?? null : null
  return convertOnReparent(node, from, to)
}
