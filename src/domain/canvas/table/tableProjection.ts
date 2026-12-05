import type { PromptData } from '../model/node'
import type { GraphSnapshot } from '../model/graph'
import type { NodeInput } from '../../shared/execution/types'
import { addTableRow, MAX_TABLE_ROWS, normalizeTableInputs, tableCell, tableInputItems, tableItemAt,
  type TableData, type TableInputChannel, type TableRunRow } from './tableModel'

type AssetInput = Extract<NodeInput, { kind: 'asset' }>
export interface TableMedia {
  key: string
  input: AssetInput
  title: string
  local?: { rowId: string; index: number }
}
export interface TableInputCell { media: TableMedia[]; text: string; overridden: boolean }
interface TableInputColumn { channel: TableInputChannel; itemCount: number; cells: TableInputCell[]; order: string[] }
export interface TableProjection { table: TableData; inputColumns: TableInputColumn[]; rows: TableRunRow[] }

/** Compute one column's image order without changing its text or connection identities. */
function projectedColumn(table: TableData, channel: TableInputChannel, items: NodeInput[], tableId: string, names: ReadonlyMap<string, string>): TableInputColumn {
  const slots = new Map<string, TableMedia>()
  const cells = table.rows.map((row, index) => {
    const raw = tableCell(table, row.id, channel.id)
    const linked = tableItemAt(items, channel.mode, index)
    const media: TableMedia[] = []
    if (linked?.kind === 'asset') media.push({ key: linked.nodeId, title: names.get(linked.nodeId) || '上游素材', input: linked })
    for (const [i, asset] of (raw.assets ?? []).entries()) media.push({ key: asset.id ?? ('local-' + row.id + '-' + i + '-' + asset.assetHash),
      title: asset.title, input: { kind: 'asset', nodeId: tableId, assetHash: asset.assetHash, mime: asset.mime }, local: { rowId: row.id, index: i } })
    for (const item of media) if (!slots.has(item.key)) slots.set(item.key, item)
    return { media, text: raw.textOverride ?? (linked?.kind === 'text' ? linked.text : ''), overridden: typeof raw.textOverride === 'string' }
  })
  const original = [...slots.keys()]
  const positions = new Map(original.map((id, index) => [id, index]))
  const saved = [...new Set((table.inputImageOrder?.[channel.id] ?? []).filter((id) => slots.has(id)))]
  // New uploads keep their original cell, even when linked images were already reordered.
  const known = new Set(saved)
  let next = 0
  const order = original.map((id) => known.has(id) ? saved[next++]! : id)
  return { channel, itemCount: items.length, order, cells: cells.map((cell) => ({ ...cell, media: cell.media.map((item) => slots.get(order[positions.get(item.key)!]!)!) })) }
}

/** The editor, preview cards and executor all see exactly the same rows. */
export function projectTable(data: TableData, graph: GraphSnapshot, tableId: string): TableProjection {
  let table = normalizeTableInputs(data)
  const channels = table.inputChannels.map((channel) => ({ channel, items: tableInputItems(graph, tableId, channel.id) }))
  const fromPrompt = table.rowsFromData ?? graph.edges.some((edge) => edge.target === tableId && graph.nodes.some((node) =>
    node.id === edge.source && node.type === 'prompt' && (node.data as PromptData).llmOutputMode === 'list'))
  const count = fromPrompt ? table.rows.length : Math.min(MAX_TABLE_ROWS, Math.max(table.rows.length, ...channels.map(({ items }) => items.length)))
  while (table.rows.length < count) table = addTableRow(table)
  const names = new Map(graph.nodes.map(({ id, title }) => [id, title]))
  const inputColumns = channels.map(({ channel, items }) => projectedColumn(table, channel, items, tableId, names))
  const rows = table.rows.map((row, index) => {
    const inputs = inputColumns.flatMap(({ cells }) => cells[index]!.media.map(({ input }) => input))
    const text = inputColumns.map(({ cells }) => cells[index]!.text.trim()).filter(Boolean)
    for (const column of table.columns) {
      const value = tableCell(table, row.id, column.id).text.trim()
      if (value) text.push(column.name + '：' + value)
    }
    return { id: row.id, index, inputs, prompt: text.join('\n') }
  })
  return { table, inputColumns, rows }
}

export function reorderTableInput(projection: TableProjection, column: string, from: string, to: string): TableData {
  const { table, inputColumns } = projection
  const order = [...(inputColumns.find(({ channel }) => channel.id === column)?.order ?? [])]
  const src = order.indexOf(from), dst = order.indexOf(to)
  if (src < 0 || dst < 0 || src === dst) return table
  order.splice(dst, 0, order.splice(src, 1)[0]!)
  return { ...table, inputImageOrder: { ...table.inputImageOrder, [column]: order } }
}

export function rowsForTable(data: TableData, graph: GraphSnapshot, tableId: string): TableRunRow[] {
  return projectTable(data, graph, tableId).rows
}
