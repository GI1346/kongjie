import { useRef, type DragEvent } from 'react'
import {
  addTableColumn, addTableInput, addTableRow, moveTableAsset, pasteTableTsv, removeTableColumn, removeTableInput, removeTableRow,
  tableCell, updateTableCell, type TableData, type TablePairing,
} from '../../../../domain/canvas/table/tableModel'
import type { TableMedia } from '../../../../domain/canvas/table/tableProjection'
import { useAssetThumb } from '../../../../features/shared/assets'
import { ChevronDown, Clapperboard, Icon, Image, Plus, Trash2 } from '../../../../ui/icon'
import type { NodeViewProps } from '../registry'
import { useTableActions } from '../../surface/useTableActions'
import styles from './TableNodeView.module.css'

function Thumbnail({ asset, number, onOpen, onDelete, onDrag, onDrop, onDragEnd }: {
  asset: TableMedia; number?: number; onOpen(): void; onDelete?: () => void; onDrag(e: DragEvent): void; onDrop(e: DragEvent): void; onDragEnd(): void
}) {
  const { url, thumb } = useAssetThumb(asset.input.assetHash)
  const video = asset.input.mime.startsWith('video/')
  return <span className={styles.media} onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
    <button type="button" className={styles.thumb + ' nodrag'} draggable onDragStart={onDrag} onDragEnd={onDragEnd}
      title={asset.title} aria-label={'预览 ' + asset.title} onClick={onOpen}>
      {url && (!video || thumb) ? <img src={url} alt="" draggable={false} decoding="async" loading="lazy" /> : <Icon icon={video ? Clapperboard : Image} size="sm" />}
      {number !== undefined && <span className={styles.imageNumber}>{number}</span>}
    </button>
    {onDelete && <button type="button" className="nodrag" aria-label={'删除 ' + asset.title} onClick={onDelete}>×</button>}
  </span>
}

export function TableNodeView({ node, emit }: NodeViewProps) {
  const action = useTableActions(node.id)
  const { table: data, inputColumns } = action.project(node.data as TableData)
  const image = useRef<HTMLInputElement>(null)
  const cellTarget = useRef<{ row: string; col: string } | null>(null)
  const drag = useRef<{ col: string; media: TableMedia } | null>(null)
  const drop = (e: DragEvent, col: string, row: string, to?: TableMedia) => {
    e.preventDefault(); e.stopPropagation()
    const source = drag.current
    drag.current = null
    if (source) {
      if (source.col !== col) return
      if (to) action.reorder(col, source.media.key, to.key)
      else if (source.media.local) {
        const local = source.media.local
        action.edit((table) => moveTableAsset(table, col, local.rowId, local.index, row, tableCell(table, row, col).assets?.length ?? 0), true)
      }
      return
    }
    for (const file of Array.from(e.dataTransfer.files)) void action.importImage(file, row, col)
  }
  return <div className={styles.card} data-table-node>
    <div className={styles.bar} data-table-header>
      <strong>多维表格</strong><span>{data.rows.length} 行 · {inputColumns.length} 输入</span><span>已选 {data.selectedRows.length}</span>
      <span className={styles.spacer} />
      <button type="button" className="nodrag" onClick={() => action.edit(addTableInput)}>+ 输入</button>
      <button type="button" className="nodrag" onClick={() => action.edit(addTableColumn)}>+ 字段</button>
    </div>
    <input hidden className="nodrag" ref={image} type="file" accept="image/*" multiple onChange={(e) => {
      const files = Array.from(e.currentTarget.files ?? []); e.currentTarget.value = ''
      const target = cellTarget.current
      if (target) for (const file of files) void action.importImage(file, target.row, target.col)
    }} />
    <div className={styles.grid + ' nowheel'} data-wheel-owner="1" data-table-scroll tabIndex={0} aria-label="表格数据区" onWheel={(e) => e.stopPropagation()}
      onPaste={(e) => { if (!e.clipboardData.types.includes('text/plain')) return; e.preventDefault(); action.edit((table) => pasteTableTsv(table, e.clipboardData.getData('text/plain'))) }}>
      <table>
        <thead><tr><th scope="col">#</th>{inputColumns.map(({ channel, itemCount }, n) => <th scope="col" key={channel.id} data-table-input-header={channel.id}>
          <div className={styles.inputHeading}>
            <span className={styles.inputDot} aria-hidden="true" /><span className={styles.inputName} title={channel.name}>{channel.name || '输入 ' + (n + 1)}</span>
            <span className={styles.pairing}>
              <span>{channel.mode === 'auto' ? (itemCount > 1 ? '自动·逐行' : '自动·共享') : channel.mode === 'sequence' ? '逐行配对' : '共享末项'}</span><Icon icon={ChevronDown} size="sm" />
              <select className="nodrag" aria-label={channel.name + ' 配对方式'} value={channel.mode} onChange={(e) => {
                const mode = e.target.value as TablePairing
                action.edit((table) => ({ ...table, inputChannels: table.inputChannels.map((input) => input.id === channel.id ? { ...input, mode } : input) }))
              }}><option value="auto">自动</option><option value="sequence">逐行配对</option><option value="shared">共享末项</option></select>
            </span>
            <button type="button" className="nodrag" disabled={inputColumns.length <= 1} aria-label={'移除 ' + channel.name}
              onClick={() => action.edit((table) => removeTableInput(table, channel.id))}>×</button>
          </div>
        </th>)}{data.columns.map((col) => <th scope="col" key={col.id}><div className={styles.columnHeading}>
          <input className="nodrag" key={col.name} aria-label="字段名称" defaultValue={col.name} onBlur={(e) => {
            const name = e.target.value.trim() || col.name
            if (name !== col.name) action.edit((table) => ({ ...table, columns: table.columns.map((item) => item.id === col.id ? { ...item, name } : item) }))
          }} />
          <button type="button" className="nodrag" aria-label={'删除字段 ' + col.name} onClick={() => action.edit((table) => removeTableColumn(table, col.id))}>×</button>
        </div></th>)}<th scope="col" aria-label="行操作" /></tr></thead>
        <tbody>{data.rows.map((row, i) => <tr key={row.id}>
          <th scope="row"><label className={styles.rowSelect + ' nodrag'}><input className="nodrag" type="checkbox" aria-label={'勾选第 ' + (i + 1) + ' 行'} checked={data.selectedRows.includes(row.id)} onChange={(e) => {
            const checked = e.target.checked
            action.edit((table) => ({ ...table, selectedRows: checked ? [...new Set([...table.selectedRows, row.id])] : table.selectedRows.filter((id) => id !== row.id) }), true)
          }} />{i + 1}</label></th>
          {inputColumns.map(({ channel, cells }) => {
            const cell = cells[i]!
            return <td key={channel.id} data-table-input-cell={channel.id} onDragOver={(e) => { e.preventDefault(); e.stopPropagation() }} onDrop={(e) => drop(e, channel.id, row.id)}>
              <div className={styles.cellContent}>
              {cell.media.length > 0 && <div className={styles.assets + ' nowheel'} data-multi={cell.media.length > 1} data-wheel-owner="1" onWheel={(e) => e.stopPropagation()}>{cell.media.map((asset, index) => <Thumbnail key={asset.key} asset={asset} number={cell.media.length > 1 ? index + 1 : undefined}
                onOpen={() => emit({ type: 'openLightbox', assetHash: asset.input.assetHash })}
                onDelete={asset.local && (() => {
                  const local = asset.local!
                  action.edit((table) => updateTableCell(table, local.rowId, channel.id, { assets: tableCell(table, local.rowId, channel.id).assets?.filter((_, index) => index !== local.index) }), true)
                })}
                onDrag={(e) => { e.stopPropagation(); drag.current = { col: channel.id, media: asset }; e.dataTransfer.setData('application/x-kongjie-table', asset.key); e.dataTransfer.effectAllowed = 'move' }}
                onDragEnd={() => { drag.current = null }} onDrop={(e) => drop(e, channel.id, row.id, asset)} />)}
              </div>}
              <button type="button" className={styles.upload + ' nodrag'} aria-label="添加输入图片" title="添加输入图片" onClick={() => {
                cellTarget.current = { row: row.id, col: channel.id }; image.current?.click()
              }}><Icon icon={Plus} size="sm" /> 传图</button>
              {(!cell.media.length || cell.overridden) && <textarea className="nodrag nowheel" aria-label={'第 ' + (i + 1) + ' 行 ' + channel.name}
                key={cell.text} defaultValue={cell.text} rows={4} data-wheel-owner="1" onWheel={(e) => e.stopPropagation()}
                onPaste={(e) => { const text = e.clipboardData.getData('text/plain'); e.stopPropagation(); if (text.includes('\t')) { e.preventDefault(); action.edit((table) => pasteTableTsv(table, text, i, 0), true) } }}
                onBlur={(e) => { const text = e.target.value; if (text !== cell.text) action.edit((table) => updateTableCell(table, row.id, channel.id, { textOverride: text }), true) }} />}
              </div>
            </td>
          })}
          {data.columns.map((col, j) => {
            const cell = tableCell(data, row.id, col.id)
            return <td key={col.id} data-table-field-cell={col.id}><textarea className="nodrag nowheel" aria-label={'第 ' + (i + 1) + ' 行 ' + col.name} key={cell.text} defaultValue={cell.text} rows={4} data-wheel-owner="1" onWheel={(e) => e.stopPropagation()}
              onBlur={(e) => { const text = e.target.value; if (text !== cell.text) action.edit((table) => updateTableCell(table, row.id, col.id, { text }), true) }}
              onPaste={(e) => {
                const text = e.clipboardData.getData('text/plain')
                e.stopPropagation()
                if (!text.includes(String.fromCharCode(9))) return
                e.preventDefault(); action.edit((table) => pasteTableTsv(table, text, i, j), true)
              }} /></td>
          })}
          <td><button type="button" className={styles.deleteRow + ' nodrag'} aria-label={'删除第 ' + (i + 1) + ' 行'} onClick={() => action.edit((table) => removeTableRow(table, row.id), true)}><Icon icon={Trash2} size="sm" /></button></td>
        </tr>)}</tbody>
      </table>
      {!data.rows.length && <p className={styles.hint}>连接上游、添加数据行，或在这里粘贴 TSV 表格。</p>}
    </div>
    <div className={styles.footer} data-table-footer>
      <button type="button" className="nodrag" onClick={() => action.edit(addTableRow, true)}><Icon icon={Plus} size="sm" /> 数据行</button>
      <span />
      <button
        type="button"
        className={styles.primary + ' nodrag'}
        data-table-connect-concurrent
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          action.connect()
        }}
      >连接并发节点（同步 {data.selectedRows.length} 行）</button>
    </div>
  </div>
}
