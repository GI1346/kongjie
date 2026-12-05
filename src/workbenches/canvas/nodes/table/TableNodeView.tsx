import { useRef, type DragEvent } from 'react'
import {
  addTableColumn, addTableInput, addTableRow, moveTableAsset, pasteTableTsv, removeTableColumn, removeTableRow,
  updateTableCell, type TableAsset, type TableData, type TablePairing,
} from '../../../../domain/canvas/table/tableModel'
import { useAssetThumb } from '../../../../features/shared/assets'
import { Icon, Image, Plus, Trash2 } from '../../../../ui/icon'
import type { NodeViewProps } from '../registry'
import { useTableActions } from '../../surface/useTableActions'
import styles from './TableNodeView.module.css'

function Thumbnail({ asset, onOpen, onDelete, onDrag, onDrop, onDragEnd }: {
  asset: TableAsset; onOpen(): void; onDelete(): void; onDrag(e: DragEvent): void; onDrop(e: DragEvent): void; onDragEnd(): void
}) {
  const { url } = useAssetThumb(asset.assetHash)
  return <span className={styles.media} onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
    <button type="button" className={styles.thumb} draggable onDragStart={onDrag} onDragEnd={onDragEnd} title={asset.title} aria-label={'预览 ' + asset.title} onClick={onOpen}>
      {url ? <img src={url} alt="" draggable={false} /> : <Icon icon={Image} size="sm" />}
    </button>
    <button type="button" aria-label={'删除 ' + asset.title} onClick={onDelete}>×</button>
  </span>
}

export function TableNodeView({ node, emit }: NodeViewProps) {
  const data = node.data as TableData
  const action = useTableActions(node.id)
  const json = useRef<HTMLInputElement>(null)
  const image = useRef<HTMLInputElement>(null)
  const cellTarget = useRef<{ row: string; col: string } | null>(null)
  const drag = useRef<{ col: string; row: string; index: number } | null>(null)
  const drop = (e: DragEvent, col: string, row: string, index: number) => {
    e.preventDefault(); e.stopPropagation()
    const source = drag.current
    drag.current = null
    if (source?.col === col) action.edit((table) => moveTableAsset(table, col, source.row, source.index, row, index))
    else for (const file of Array.from(e.dataTransfer.files)) void action.importImage(file, row, col)
  }
  return <div className={styles.card} data-table-node>
    <div className={styles.bar + ' nodrag nopan'}>
      <details className={styles.inputs}>
        <summary>输入端口 · {data.inputChannels.length}</summary>
        <div className={styles.ports + ' nowheel'} data-wheel-owner="1" onWheel={(e) => e.stopPropagation()}>
          {data.inputChannels.map((input) => <div key={input.id} className={styles.bar}>
            <input aria-label="端口名称" defaultValue={input.name} key={input.name} onBlur={(e) => {
              const name = e.target.value.trim() || input.name
              if (name !== input.name) action.edit((table) => ({ ...table, inputChannels: table.inputChannels.map((item) => item.id === input.id ? { ...item, name } : item) }))
            }} />
            <select aria-label={input.name + ' 配对方式'} value={input.mode} onChange={(e) => {
              const mode = e.target.value as TablePairing
              action.edit((table) => ({ ...table, inputChannels: table.inputChannels.map((item) => item.id === input.id ? { ...item, mode } : item) }))
            }}><option value="auto">自动</option><option value="sequence">顺序</option><option value="shared">共享末项</option></select>
            <span title="已连接的上游">{action.count(input.id)} 条</span>
            <button type="button" aria-label={'删除端口 ' + input.name} onClick={() => action.edit((table) => ({ ...table, inputChannels: table.inputChannels.filter((item) => item.id !== input.id) }))}>×</button>
          </div>)}
          <button type="button" onClick={() => action.edit(addTableInput)}>+ 输入端口</button>
        </div>
      </details>
      <button type="button" onClick={() => action.edit(addTableColumn)}>+ 字段</button>
      <button type="button" onClick={() => json.current?.click()}>导入 JSON</button>
      <button type="button" onClick={() => void action.exportJson()}>导出 JSON</button>
    </div>
    <input hidden ref={json} type="file" accept=".json,application/json" onChange={(e) => {
      const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file) void action.importJson(file)
    }} />
    <input hidden ref={image} type="file" accept="image/*" multiple onChange={(e) => {
      const files = Array.from(e.currentTarget.files ?? []); e.currentTarget.value = ''
      const target = cellTarget.current
      if (target) for (const file of files) void action.importImage(file, target.row, target.col)
    }} />
    <div className={styles.grid + ' nodrag nopan nowheel'} data-wheel-owner="1" tabIndex={0} aria-label="表格数据区" onWheel={(e) => e.stopPropagation()}
      onPaste={(e) => { if (!e.clipboardData.types.includes('text/plain')) return; e.preventDefault(); action.edit((table) => pasteTableTsv(table, e.clipboardData.getData('text/plain'))) }}>
      <table>
        <thead><tr><th scope="col">行</th>{data.columns.map((col) => <th scope="col" key={col.id}><div className={styles.bar}>
          <input key={col.name} aria-label="字段名称" defaultValue={col.name} onBlur={(e) => {
            const name = e.target.value.trim() || col.name
            if (name !== col.name) action.edit((table) => ({ ...table, columns: table.columns.map((item) => item.id === col.id ? { ...item, name } : item) }))
          }}/>
          <button type="button" aria-label={'删除字段 ' + col.name} onClick={() => action.edit((table) => removeTableColumn(table, col.id))}>×</button>
        </div></th>)}<th scope="col" aria-label="行操作" /></tr></thead>
        <tbody>{data.rows.map((row, i) => <tr key={row.id}>
          <th scope="row"><label className={styles.rowSelect}><input type="checkbox" aria-label={'勾选第 ' + (i + 1) + ' 行'} checked={data.selectedRows.includes(row.id)} onChange={(e) => {
            const checked = e.target.checked
            action.edit((table) => ({ ...table, selectedRows: checked ? [...new Set([...table.selectedRows, row.id])] : table.selectedRows.filter((id) => id !== row.id) }))
          }} />{i + 1}</label></th>
          {data.columns.map((col, j) => {
            const cell = row.cells[col.id] ?? { text: '' }
            const assets = cell.assets ?? []
            return <td key={col.id} onDragOver={(e) => { e.preventDefault(); e.stopPropagation() }} onDrop={(e) => drop(e, col.id, row.id, assets.length)}>
              <textarea aria-label={'第 ' + (i + 1) + ' 行 ' + col.name} key={cell.text} defaultValue={cell.text} rows={1}
                onBlur={(e) => { const text = e.target.value; if (text !== cell.text) action.edit((table) => updateTableCell(table, row.id, col.id, { text })) }}
                onPaste={(e) => {
                  const text = e.clipboardData.getData('text/plain')
                  e.stopPropagation()
                  if (!text.includes(String.fromCharCode(9))) return
                  e.preventDefault(); action.edit((table) => pasteTableTsv(table, text, i, j))
                }} />
              <div className={styles.assets}>{assets.map((asset, index) => <Thumbnail key={asset.assetHash + ':' + index} asset={asset}
                onOpen={() => emit({ type: 'openLightbox', assetHash: asset.assetHash })}
                onDelete={() => action.edit((table) => updateTableCell(table, row.id, col.id, { assets: assets.filter((_, n) => n !== index) }))}
                onDrag={(e) => { e.stopPropagation(); drag.current = { col: col.id, row: row.id, index }; e.dataTransfer.setData('application/x-kongjie-table', 'image'); e.dataTransfer.effectAllowed = 'move' }}
                onDragEnd={() => { drag.current = null }} onDrop={(e) => drop(e, col.id, row.id, index)} />)}
                <button type="button" aria-label="添加单元格图片" title="添加单元格图片" onClick={() => {
                  cellTarget.current = { row: row.id, col: col.id }; image.current?.click()
                }}><Icon icon={Image} size="sm" /></button>
              </div>
            </td>
          })}
          <td><button type="button" aria-label={'删除第 ' + (i + 1) + ' 行'} onClick={() => action.edit((table) => removeTableRow(table, row.id))}><Icon icon={Trash2} size="sm" /></button></td>
        </tr>)}</tbody>
      </table>
      {!data.rows.length && <p className={styles.hint}>添加数据行，或在这里粘贴 TSV 表格。</p>}
    </div>
    <div className={styles.footer + ' nodrag nopan'}>
      <button type="button" onClick={() => action.edit(addTableRow)}><Icon icon={Plus} size="sm" /> 数据行</button>
      <span>{data.selectedRows.length} / {data.rows.length} 行</span>
      <button type="button" className={styles.primary} onClick={action.connect}>连接并发节点</button>
    </div>
  </div>
}
