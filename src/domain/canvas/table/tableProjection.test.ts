import { expect, it } from 'vitest'
import { addTableInput, emptyTable, pasteTableTsv, removeTableInput, updateTableCell } from './tableModel'
import { projectTable, reorderTableInput } from './tableProjection'
import { concurrentRows, unfinishedRowPositions, type ConcurrentData } from './concurrentModel'
import type { GraphSnapshot } from '../model/graph'
import { generationSpec } from '../nodeSpecs/generation'

const graph: GraphSnapshot = {
  projectId: 'p',
  nodes: ['a', 'b'].map((id) => ({ id, projectId: 'p', type: 'generation', parentId: null, x: 0, y: 0, w: 240, h: 192,
    title: id, disabled: false, data: { ...generationSpec.createDefaultData(), assetHash: 'hash-' + id } })),
  edges: ['a', 'b'].map((id) => ({ id: 'edge-' + id, projectId: 'p', source: id, target: 'table', targetPort: 'input' })),
}

it('previews input-only rows, and uses the same media order in requests after cross-row dragging', () => {
  const data = addTableInput(emptyTable())
  const first = projectTable(data, graph, 'table')
  expect(first.rows.map(({ id }) => id)).toEqual(['row-1', 'row-2'])
  expect(first.inputColumns[0]?.cells.map(({ media }) => media[0]?.title)).toEqual(['a', 'b'])
  const after = projectTable(reorderTableInput(first, 'input', 'a', 'b'), graph, 'table')
  expect(after.inputColumns[0]?.cells.map(({ media }) => media[0]?.title)).toEqual(['b', 'a'])
  expect(after.rows.map(({ inputs }) => inputs[0])).toEqual([expect.objectContaining({ assetHash: 'hash-b' }), expect.objectContaining({ assetHash: 'hash-a' })])
  expect(after.inputColumns[1]?.cells.every(({ media }) => media.length === 0)).toBe(true)
  const withLocal = updateTableCell(after.table, 'row-1', 'input', { assets: [{ id: 'local', assetHash: 'local', mime: 'image/png', title: '补充图' }] })
  expect(projectTable(withLocal, graph, 'table').inputColumns[0]?.cells.map(({ media }) => media.map(({ key }) => key)))
    .toEqual([['b', 'local'], ['a']])
  const fixed = projectTable({ ...pasteTableTsv({ ...data, rows: [] }, '一行'), rowsFromData: true }, graph, 'table')
  expect(fixed.rows).toHaveLength(1)
})

it('keeps old field images in an input and preserves local media plus overridden text', () => {
  const data = pasteTableTsv(emptyTable(), '分镜')
  const legacy = updateTableCell(data, 'row-1', 'field-1', { assets: [{ assetHash: 'legacy', mime: 'image/png', title: '旧图' }] })
  const edited = updateTableCell(legacy, 'row-1', 'input', { textOverride: '新文字' })
  const view = projectTable(edited, graph, 'table')
  expect(view.inputColumns[0]?.cells[0]?.media.map(({ title }) => title)).toEqual(['a', '旧图'])
  expect(view.rows[0]?.prompt).toContain('新文字')
  expect(view.table.rows[0]?.cells['field-1']).toEqual({ text: '分镜' })
  const single = removeTableInput(view.table, 'input-2')
  expect(removeTableInput(single, 'input')).toBe(single)
})

it('independent selection and retries respect stable row identities and skip successful rows', () => {
  const { rows } = projectTable(emptyTable(), graph, 'table')
  const data: ConcurrentData = { mode: 'image', generation: generationSpec.createDefaultData(), concurrency: 2,
    range: 'selected', startRow: 1, selectedRowIds: ['row-2'] }
  expect(concurrentRows(rows, data, ['row-1']).map(({ id }) => id)).toEqual(['row-2'])
  const incomplete = unfinishedRowPositions([
    { id: 'row-1', index: 0, status: 'succeeded' }, { id: 'row-2', index: 1, status: 'stopped' },
    { id: 'row-3', index: 2, status: 'failed' },
  ])
  expect([...incomplete.keys()]).toEqual(['row-2', 'row-3'])
  expect(concurrentRows(rows, data, [], new Set(incomplete.keys())).map(({ id }) => id)).toEqual(['row-2'])
})
