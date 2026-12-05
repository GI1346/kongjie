import { toWorldRectInGraph } from '../../../domain/canvas/geometry/coords'
import { concurrentSpec } from '../../../domain/canvas/nodeSpecs/concurrent'
import { targetPortOf } from '../../../domain/canvas/model/edge'
import type { GraphSnapshot } from '../../../domain/canvas/model/graph'
import type { NodeSnapshot } from '../../../domain/canvas/model/node'
import type { TableData } from '../../../domain/canvas/table/tableModel'
import type { Command } from '../../../state/commands'
import { createId } from '../../../shared/id'

export function directTable(graph: GraphSnapshot, node: NodeSnapshot, direction: 'up' | 'down'): NodeSnapshot<TableData> | undefined {
  const ids = new Set(graph.edges.flatMap((edge) => direction === 'up' ?
    edge.target === node.id ? [edge.source] : [] : edge.source === node.id ? [edge.target] : []))
  return graph.nodes.find((other) => other.type === 'table' && !other.disabled && ids.has(other.id)) as NodeSnapshot<TableData> | undefined
}

export function tableUpdateCommands(graph: GraphSnapshot, id: string, data: TableData): Command[] {
  const ports = new Set(data.inputChannels.map((channel) => channel.id))
  const obsolete = graph.edges.filter((edge) => edge.target === id && !ports.has(targetPortOf(edge))).map((edge) => edge.id)
  return [
    ...(obsolete.length ? [{ kind: 'edge.removeMany' as const, ids: obsolete }] : []),
    { kind: 'node.updateData', id, patch: { ...data } },
  ]
}

export function promptTableCommands(graph: GraphSnapshot, node: NodeSnapshot, data: TableData): Command[] {
  const table = directTable(graph, node, 'down')
  if (table) {
    // Regenerated rows are new work. Old failure states must never target their replacements.
    const offset = Math.max(table.data.nextRowNumber ?? 1, ...table.data.rows.map(({ id }) => (Number(/^row-(\d+)$/.exec(id)?.[1]) || 0) + 1))
    const rows = data.rows.map((row, index) => ({ ...row, id: 'row-' + (offset + index) }))
    return tableUpdateCommands(graph, table.id, { ...data, rows, nextRowNumber: offset + rows.length, inputChannels: table.data.inputChannels, inputImageOrder: {} })
  }
  const id = createId('node')
  const world = toWorldRectInGraph(node, graph)
  return [
    { kind: 'node.create', projectId: graph.projectId, type: 'table', id,
      data: { ...data }, at: { x: world.x + world.w + 56, y: world.y } },
    { kind: 'edge.connect', source: node.id, target: id },
  ]
}

export function connectConcurrentCommands(graph: GraphSnapshot, node: NodeSnapshot): { id: string; commands: Command[] } {
  const existing = graph.edges.find((edge) => edge.source === node.id && graph.nodes.some((other) => other.id === edge.target && other.type === 'concurrent'))
  const selectedRowIds = (node.data as TableData).selectedRows ?? []
  const selection = { range: selectedRowIds.length ? 'selected' as const : 'from' as const, selectedRowIds }
  if (existing) return { id: existing.target, commands: [{ kind: 'node.updateData', id: existing.target, patch: selection }] }
  const id = createId('node')
  const world = toWorldRectInGraph(node, graph)
  return { id, commands: [
    { kind: 'node.create', projectId: graph.projectId, type: 'concurrent', id,
      data: { ...concurrentSpec.createDefaultData(), ...selection }, at: { x: world.x + world.w + 56, y: world.y } },
    { kind: 'edge.connect', source: node.id, target: id },
  ] }
}
