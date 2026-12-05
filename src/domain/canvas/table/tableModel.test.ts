import { describe, expect, it } from 'vitest'
import { addTableColumn, addTableInput, emptyTable, moveTableAsset, pasteTableTsv, readTableImport,
  removeTableColumn, removeTableRow, tableItemAt, updateTableCell, type TableData } from './tableModel'
import { rowsForTable } from './tableProjection'
import type { GraphSnapshot } from '../model/graph'
import type { NodeSnapshot } from '../model/node'
import { assetHashesOf } from '../graph/assetRefs'
import { canConnect } from '../graph/canConnect'
import { registerAllSpecs } from '../nodeSpecs'

const image = (hash: string) => ({ assetHash: hash, mime: 'image/png', title: hash })
const node = (id: string, type: NodeSnapshot['type'], data: NodeSnapshot['data'], parentId: string | null = null): NodeSnapshot =>
  ({ id, type, data, parentId, projectId: 'p', x: 0, y: 0, w: 240, h: 192, title: id, disabled: false })

const sample = () => pasteTableTsv(emptyTable(), ['一\t阴天', '二\t晴天'].join('\n'))

describe('多维表格', () => {
  it('默认两列两行，无文字字段，TSV 自动补列及行', () => {
    const fresh = emptyTable()
    expect(fresh).toEqual({ inputChannels: [{ id: 'input', name: '输入 1', mode: 'auto' }, { id: 'input-2', name: '输入 2', mode: 'auto' }],
      columns: [], rows: [{ id: 'row-1', cells: {} }, { id: 'row-2', cells: {} }], selectedRows: [], nextRowNumber: 3 })
    const pasted = pasteTableTsv(fresh, ['甲\t乙', '丙\t丁', '戊\t己'].join('\n'))
    expect(pasted.columns.map(({ name }) => name)).toEqual(['字段 1', '字段 2'])
    expect(pasted.rows).toHaveLength(3)
    expect(pasted.rows[2]?.cells['field-2']?.text).toBe('己')
  })
  it('从焦点单元格扩展 TSV，删字段和行时清掉单元格与勾选', () => {
    const table = pasteTableTsv(sample(), '三\t多云', 2, 1)
    expect(table.rows).toHaveLength(3)
    expect(table.columns).toHaveLength(3)
    expect(table.rows[2]?.cells['field-3']?.text).toBe('多云')
    const removed = removeTableRow(removeTableColumn({ ...table, selectedRows: ['row-3'] }, 'field-2'), 'row-3')
    expect(removed.selectedRows).toEqual([])
    expect(removed.rows[0]?.cells).toEqual({ 'field-1': { text: '一' } })
  })

  it('序列、自动单项共享和末项共享按原行号取值；组按照 childIds 顺序', () => {
    expect(tableItemAt(['a'], 'auto', 3)).toBe('a')
    expect(tableItemAt(['a', 'b'], 'auto', 3)).toBeUndefined()
    expect(tableItemAt(['a', 'b'], 'shared', 3)).toBe('b')
    expect(tableItemAt(['a', 'b'], 'sequence', 3)).toBeUndefined()
    const table = addTableInput(sample())
    const graph: GraphSnapshot = { projectId: 'p', nodes: [
      node('g', 'group', { childIds: ['v', 't'] } as NodeSnapshot['data']),
      node('t', 'prompt', { text: '雾', upstreamPromptLinked: false }, 'g'),
      node('v', 'generation', { mode: 'video', assetHash: 'video' } as NodeSnapshot['data'], 'g'),
      node('t2', 'prompt', { text: '日出', upstreamPromptLinked: false }),
    ], edges: [{ id: 'a', projectId: 'p', source: 'g', target: 'table' },
      { id: 'b', projectId: 'p', source: 't2', target: 'table', targetPort: table.inputChannels[1]?.id }] }
    const rows = rowsForTable(table, graph, 'table')
    expect(rows[0]?.inputs).toEqual([expect.objectContaining({ assetHash: 'video', mime: 'video/mp4' })])
    expect(rows[0]?.prompt).toContain('日出')
    expect(rows[1]?.prompt).toContain('雾\n日出')
    expect(rows[1]?.inputs).toEqual([])
  })

  it('列内跨行移动图片，JSON 只保留资产引用，项目扫描收集所有单元格图片', () => {
    const t = updateTableCell(addTableColumn(sample()), 'row-1', 'field-1', { assets: [image('a'), image('b')] })
    const moved = moveTableAsset(t, 'field-1', 'row-1', 0, 'row-2', 0)
    expect(moved.rows[0]?.cells['field-1']?.assets).toEqual([image('b')])
    expect(moved.rows[1]?.cells['field-1']?.assets).toEqual([image('a')])
    const imported = readTableImport(JSON.parse(JSON.stringify(moved))) as TableData
    expect(assetHashesOf([node('table', 'table', imported)])).toEqual(['b', 'a'])
    expect(readTableImport({ ...moved, columns: [moved.columns[0], moved.columns[0]] })).toBeNull()
  })

  it('依据各节点的端口快照校验连接，删端口后拒绝旧端口', () => {
    registerAllSpecs()
    const source = node('p1', 'prompt', { text: 'source', upstreamPromptLinked: false })
    const data = addTableInput(emptyTable())
    const target = node('table', 'table', data)
    const graph = { projectId: 'p', nodes: [source, target], edges: [] }
    const port = data.inputChannels[2]!.id
    expect(canConnect(source, target, graph, { targetPort: port }).ok).toBe(true)
    expect(canConnect(source, { ...target, data: emptyTable() }, graph, { targetPort: port }).ok).toBe(false)
  })
})
