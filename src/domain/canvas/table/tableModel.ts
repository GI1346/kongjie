import { sortNodesInReadingOrder } from '../layout/arrangeModes'
import { targetPortOf } from '../model/edge'
import type { GraphSnapshot } from '../model/graph'
import type { GenerationData, NodeSnapshot, PromptData } from '../model/node'
import type { NodeInput } from '../../shared/execution/types'

export type TablePairing = 'auto' | 'sequence' | 'shared'
export interface TableInputChannel { id: string; name: string; mode: TablePairing }
export interface TableColumn { id: string; name: string }
export interface TableAsset { id?: string; assetHash: string; mime: string; title: string }
export interface TableCell { text: string; textOverride?: string; assets?: TableAsset[] }
export interface TableRow { id: string; cells: Record<string, TableCell> }
export interface TableData {
  inputChannels: TableInputChannel[]
  columns: TableColumn[]
  rows: TableRow[]
  selectedRows: string[]
  nextRowNumber?: number
  rowsFromData?: boolean
  inputImageOrder?: Record<string, string[]>
}
export interface TableRunRow { id: string; index: number; prompt: string; inputs: NodeInput[] }

export const MAX_TABLE_ROWS = 500
const MAX_COLUMNS = 64
export const MAX_INPUT_CHANNELS = 16
const key = (prefix: string, rows: readonly { id: string }[]) => {
  const ids = new Set(rows.map(({ id }) => id))
  let i = rows.length + 1
  while (ids.has(`${prefix}-${i}`)) i++
  return `${prefix}-${i}`
}

export function emptyTable(): TableData {
  return {
    inputChannels: [{ id: 'input', name: '输入 1', mode: 'auto' }, { id: 'input-2', name: '输入 2', mode: 'auto' }],
    columns: [], rows: [{ id: 'row-1', cells: {} }, { id: 'row-2', cells: {} }], selectedRows: [], nextRowNumber: 3,
  }
}

export function addTableInput(table: TableData): TableData {
  if (table.inputChannels.length >= MAX_INPUT_CHANNELS) return table
  let n = 1
  while (table.inputChannels.some(({ name }) => name === '输入 ' + n)) n++
  const id = key('table-input', [...table.inputChannels, ...table.columns])
  return { ...table, inputChannels: [...table.inputChannels, { id, name: '输入 ' + n, mode: 'auto' }] }
}

export function addTableColumn(table: TableData): TableData {
  if (table.columns.length >= MAX_COLUMNS) return table
  return { ...table, columns: [...table.columns, { id: key('field', table.columns), name: `字段 ${table.columns.length + 1}` }] }
}

export function removeTableColumn(table: TableData, column: string): TableData {
  return { ...table, columns: table.columns.filter(({ id }) => id !== column), rows: table.rows.map((row) => {
    const cells = { ...row.cells }
    delete cells[column]
    return { ...row, cells }
  }) }
}

export function addTableRow(table: TableData): TableData {
  if (table.rows.length >= MAX_TABLE_ROWS) return table
  let n = table.nextRowNumber ?? table.rows.length + 1
  const occupied = new Set(table.rows.map(({ id }) => id))
  while (occupied.has('row-' + n)) n++
  return { ...table, nextRowNumber: n + 1, rows: [...table.rows, { id: 'row-' + n, cells: {} }] }
}

export function removeTableRow(table: TableData, row: string): TableData {
  return { ...table, nextRowNumber: table.nextRowNumber ?? Math.max(0, ...table.rows.map(({ id }) => Number(/^row-(\d+)$/.exec(id)?.[1]) || 0)) + 1, rows: table.rows.filter(({ id }) => id !== row), selectedRows: table.selectedRows.filter((id) => id !== row) }
}

export function tableCell(table: TableData, row: string, column: string): TableCell {
  const cells = table.rows.find(({ id }) => id === row)?.cells
  return cells && Object.hasOwn(cells, column) ? cells[column]! : { text: '' }
}

export function updateTableCell(table: TableData, row: string, column: string, patch: Partial<TableCell>): TableData {
  if (![...table.columns, ...table.inputChannels].some(({ id }) => id === column)) return table
  return { ...table, rows: table.rows.map((item) => item.id === row ? {
    ...item, cells: { ...item.cells, [column]: { ...tableCell(table, row, column), ...patch } },
  } : item) }
}

/** Paste at the focused cell, expanding only the grid needed by the TSV. */
export function pasteTableTsv(table: TableData, source: string, startRow = 0, startColumn = 0): TableData {
  if (startRow < 0 || startColumn < 0 || startRow >= MAX_TABLE_ROWS || startColumn >= MAX_COLUMNS) return table
  const lines = source.replaceAll('\r\n', '\n').replace(/\n$/, '').split('\n').slice(0, MAX_TABLE_ROWS - startRow)
    .map((line) => line.split('\t').slice(0, MAX_COLUMNS - startColumn))
  const columnCount = startColumn + Math.max(...lines.map((row) => row.length), 0)
  let next = table
  while (next.columns.length < columnCount) next = addTableColumn(next)
  while (next.rows.length < startRow + lines.length) next = addTableRow(next)
  return { ...next, rows: next.rows.map((row, i) => {
    const values = lines[i - startRow]
    if (!values) return row
    const cells = { ...row.cells }
    values.forEach((text, col) => {
      const id = next.columns[col + startColumn]!.id
      cells[id] = { ...cells[id], text }
    })
    return { ...row, cells }
  }) }
}

export function moveTableAsset(table: TableData, column: string, fromRow: string, fromIndex: number, toRow: string, toIndex: number): TableData {
  const before = [...(tableCell(table, fromRow, column).assets ?? [])]
  if (!Number.isInteger(fromIndex) || !Number.isInteger(toIndex) || fromIndex < 0 || toIndex < 0 ||
    !before[fromIndex] || !table.rows.some(({ id }) => id === toRow)) return table
  const [asset] = before.splice(fromIndex, 1)
  const after = fromRow === toRow ? before : [...(tableCell(table, toRow, column).assets ?? [])]
  after.splice(Math.min(toIndex, after.length), 0, asset!)
  return updateTableCell(updateTableCell(table, fromRow, column, { assets: before }), toRow, column, { assets: after })
}

/** Auto chooses one-to-one when several items exist, otherwise shares the single item. */
export function tableItemAt<T>(items: readonly T[], mode: TablePairing, index: number): T | undefined {
  if (mode === 'shared') return items[Math.min(index, items.length - 1)]
  if (mode === 'auto' && items.length === 1) return items[0]
  return items[index]
}

export function tableInputItems(graph: GraphSnapshot, tableId: string, channelId: string): NodeInput[] {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]))
  const seen = new Set<string>()
  const walk = (node: NodeSnapshot | undefined): NodeInput[] => {
    if (!node || node.disabled || seen.has(node.id)) return []
    seen.add(node.id)
    if (node.type === 'group') {
      const ids = (node.data as { childIds?: string[] }).childIds ?? []
      const children = graph.nodes.filter((item) => item.parentId === node.id)
      const ordered = [
        ...ids.map((id) => children.find((item) => item.id === id)).filter((item): item is NodeSnapshot => Boolean(item)),
        ...children.filter((item) => !ids.includes(item.id)),
      ]
      const hasDistinctPos = ordered.some((item) => item.x !== ordered[0]!.x || item.y !== ordered[0]!.y)
      return (hasDistinctPos ? sortNodesInReadingOrder(ordered, graph) : ordered).flatMap(walk)
    }
    if (node.type === 'prompt') {
      if ((node.data as PromptData).llmOutputMode === 'list') return []
      const text = (node.data as PromptData).text?.trim()
      return text ? [{ kind: 'text', nodeId: node.id, text }] : []
    }
    if (node.type !== 'generation') return []
    const data = node.data as GenerationData
    return data.assetHash ? [{ kind: 'asset', nodeId: node.id, assetHash: data.assetHash,
      mime: data.assetMime ?? (data.mode === 'video' ? 'video/mp4' : 'image/png'), naturalSize: data.naturalSize }] : []
  }
  const upstream = sortNodesInReadingOrder(
    graph.edges
      .filter((edge) => edge.target === tableId && targetPortOf(edge) === channelId)
      .map((edge) => nodes.get(edge.source))
      .filter((node): node is NodeSnapshot => Boolean(node)),
    graph,
  )
  return upstream.flatMap(walk)
}

/** Strict structure for file imports. Only asset references are kept, never inline bytes or URLs. */
export function readTableImport(raw: unknown): TableData | null {
  if (!raw || typeof raw !== 'object') return null
  const doc = raw as Partial<TableData>
  if (!Array.isArray(doc.columns) || !Array.isArray(doc.rows) || doc.columns.length > MAX_COLUMNS || doc.rows.length > MAX_TABLE_ROWS) return null
  const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id) && !['__proto__', 'constructor', 'prototype'].includes(id)
  if (doc.columns.some((col) => !col || !validId(col.id) || typeof col.name !== 'string')) return null
  if (doc.rows.some((row) => !row || !validId(row.id) || !row.cells || typeof row.cells !== 'object')) return null
  if (new Set(doc.rows.map(({ id }) => id)).size !== doc.rows.length || new Set(doc.columns.map(({ id }) => id)).size !== doc.columns.length) return null
  const columns = doc.columns.map(({ id, name }) => ({ id, name }))
  const inputChannels = (Array.isArray(doc.inputChannels) ? doc.inputChannels.filter((channel) => channel && validId(channel.id) && channel.id !== 'output' &&
    typeof channel.name === 'string' && ['auto', 'sequence', 'shared'].includes(channel.mode))
    .slice(0, MAX_INPUT_CHANNELS).map(({ id, name, mode }) => ({ id, name, mode })) : [])
  if (!inputChannels.length) inputChannels.push(...emptyTable().inputChannels)
  const cellColumns = [...columns, ...inputChannels]
  if (new Set(cellColumns.map(({ id }) => id)).size !== cellColumns.length) return null
  const rows = doc.rows.map(({ id, cells }) => ({ id, cells: Object.fromEntries(cellColumns.flatMap((column) => {
    const cell = Object.hasOwn(cells, column.id) ? cells[column.id] : undefined
    if (!cell || typeof cell.text !== 'string') return []
    const assets = Array.isArray(cell.assets) ? cell.assets.filter((asset) => asset && validId(asset.assetHash) &&
      typeof asset.title === 'string' && typeof asset.mime === 'string' && /^(image|video)\/[a-z\d.+-]+$/i.test(asset.mime))
      .map(({ id, assetHash, mime, title }) => ({ id: validId(id) ? id : undefined, assetHash, mime, title })) : []
    const textOverride = typeof cell.textOverride === 'string' ? cell.textOverride : undefined
    return [[column.id, { text: cell.text, assets, textOverride }]]
  })) }))
  const ids = new Set(rows.map(({ id }) => id))
  const selectedRows = Array.isArray(doc.selectedRows) ? [...new Set(doc.selectedRows.filter((id) => ids.has(id)))] : []
  const nextRowNumber = Number.isSafeInteger(doc.nextRowNumber) && doc.nextRowNumber! > 0 ? doc.nextRowNumber : undefined
  const inputImageOrder = Object.fromEntries(inputChannels.flatMap(({ id }) => {
    const order = doc.inputImageOrder?.[id]
    return Array.isArray(order) ? [[id, order.filter(validId)]] : []
  }))
  return normalizeTableInputs({ columns, rows, inputChannels, selectedRows, nextRowNumber, inputImageOrder, rowsFromData: doc.rowsFromData === true })
}

/** Old projects stored supplemental images in text fields. Preserve them in the first input. */
export function normalizeTableInputs(table: TableData): TableData {
  const inputChannels = table.inputChannels.length ? table.inputChannels : emptyTable().inputChannels
  const input = inputChannels[0]!.id
  if (inputChannels === table.inputChannels && !table.rows.some((row) => table.columns.some(({ id }) => row.cells[id]?.assets?.length))) return table
  return { ...table, inputChannels, rows: table.rows.map((row) => {
    const cells = { ...row.cells }
    const moved = table.columns.flatMap(({ id }) => {
      const cell = cells[id]
      if (!cell?.assets?.length) return []
      cells[id] = { text: cell.text }
      return cell.assets
    })
    if (moved.length) cells[input] = { ...(cells[input] ?? { text: '' }), assets: [...(cells[input]?.assets ?? []), ...moved] }
    return { ...row, cells }
  }) }
}

export function removeTableInput(table: TableData, id: string): TableData {
  if (table.inputChannels.length <= 1) return table
  const inputImageOrder = { ...table.inputImageOrder }
  delete inputImageOrder[id]
  return { ...removeTableColumn(table, id), inputChannels: table.inputChannels.filter((channel) => channel.id !== id), inputImageOrder }
}
