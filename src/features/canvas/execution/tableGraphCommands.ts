import { toWorldRectInGraph } from '../../../domain/canvas/geometry/coords'
import { sortNodesInReadingOrder } from '../../../domain/canvas/layout/arrangeModes'
import { targetPortOf } from '../../../domain/canvas/model/edge'
import type { GraphSnapshot } from '../../../domain/canvas/model/graph'
import type { GenerationData, NodeSnapshot } from '../../../domain/canvas/model/node'
import { addTableInput, MAX_INPUT_CHANNELS, type TableData } from '../../../domain/canvas/table/tableModel'
import type { Channel } from '../../../domain/project/channel'
import type { Command } from '../../../state/commands'
import { initialConcurrentData } from '../../../state/ui/concurrentMemory'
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

function hasMediaAsset(graph: GraphSnapshot, node: NodeSnapshot, seen = new Set<string>()): boolean {
  if (node.disabled || seen.has(node.id)) return false
  seen.add(node.id)
  if (node.type === 'generation') return Boolean((node.data as GenerationData).assetHash)
  if (node.type === 'group') {
    return graph.nodes.some((child) => child.parentId === node.id && hasMediaAsset(graph, child, seen))
  }
  return false
}

function upstreamMediaSourceIds(graph: GraphSnapshot, promptNodeId: string, targetParentId: string | null): string[] {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const direct = sortNodesInReadingOrder(
    graph.edges
      .filter((edge) => edge.target === promptNodeId)
      .map((edge) => byId.get(edge.source))
      .filter((n): n is NodeSnapshot => Boolean(n && !n.disabled && (n.parentId ?? null) === targetParentId && hasMediaAsset(graph, n))),
    graph,
  )
  return [...new Set(direct.map((n) => n.id))]
}

function withInputChannelsFor(data: TableData, count: number): TableData {
  let next = data
  const needed = Math.min(count, MAX_INPUT_CHANNELS)
  while (next.inputChannels.length < needed) next = addTableInput(next)
  return next
}

function connectMediaCommands(
  graph: GraphSnapshot,
  tableId: string,
  tableData: TableData,
  mediaSourceIds: readonly string[],
): Command[] {
  const existingSources = new Set(graph.edges.filter((edge) => edge.target === tableId).map((edge) => edge.source))
  const commands: Command[] = []
  mediaSourceIds.forEach((sourceId, index) => {
    const channel = tableData.inputChannels[index]
    if (!channel || existingSources.has(sourceId)) return
    existingSources.add(sourceId)
    commands.push({ kind: 'edge.connect', source: sourceId, target: tableId, targetPort: channel.id })
  })
  return commands
}

export function promptTableCommands(graph: GraphSnapshot, node: NodeSnapshot, data: TableData): Command[] {
  const table = directTable(graph, node, 'down')
  if (table) {
    // Regenerated rows are new work. Old failure states must never target their replacements.
    const mediaIds = upstreamMediaSourceIds(graph, node.id, table.parentId ?? null)
    const offset = Math.max(table.data.nextRowNumber ?? 1, ...table.data.rows.map(({ id }) => (Number(/^row-(\d+)$/.exec(id)?.[1]) || 0) + 1))
    const rows = data.rows.map((row, index) => ({ ...row, id: 'row-' + (offset + index) }))
    const nextData = withInputChannelsFor(
      { ...data, rows, nextRowNumber: offset + rows.length, inputChannels: table.data.inputChannels, inputImageOrder: {} },
      mediaIds.length,
    )
    return [
      ...tableUpdateCommands(graph, table.id, nextData),
      ...connectMediaCommands(graph, table.id, nextData, mediaIds),
    ]
  }
  const id = createId('node')
  const mediaIds = upstreamMediaSourceIds(graph, node.id, null)
  const nextData = withInputChannelsFor({ ...data }, mediaIds.length)
  const world = toWorldRectInGraph(node, graph)
  return [
    { kind: 'node.create', projectId: graph.projectId, type: 'table', id,
      data: nextData, at: { x: world.x + world.w + 56, y: world.y } },
    { kind: 'edge.connect', source: node.id, target: id },
    ...connectMediaCommands(graph, id, nextData, mediaIds),
  ]
}

export function connectConcurrentCommands(
  graph: GraphSnapshot,
  node: NodeSnapshot,
  enabledChannels?: readonly Channel[],
): { id: string; commands: Command[] } {
  const existing = graph.edges.find((edge) => edge.source === node.id && graph.nodes.some((other) => other.id === edge.target && other.type === 'concurrent'))
  const selectedRowIds = (node.data as TableData).selectedRows ?? []
  const selection = { range: selectedRowIds.length ? 'selected' as const : 'from' as const, selectedRowIds }
  if (existing) return { id: existing.target, commands: [{ kind: 'node.updateData', id: existing.target, patch: selection }] }
  const id = createId('node')
  const world = toWorldRectInGraph(node, graph)
  return { id, commands: [
    { kind: 'node.create', projectId: graph.projectId, type: 'concurrent', id,
      data: { ...initialConcurrentData(enabledChannels, selection) }, at: { x: world.x + world.w + 56, y: world.y } },
    { kind: 'edge.connect', source: node.id, target: id },
  ] }
}
