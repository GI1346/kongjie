import { useChannels } from '../../../app/providers/ChannelStoreProvider'
import { usePlatform } from '../../../app/providers/PlatformProvider'
import { projectTable, reorderTableInput } from '../../../domain/canvas/table/tableProjection'
import { normalizeTableInputs, tableCell, updateTableCell, type TableData } from '../../../domain/canvas/table/tableModel'
import { connectConcurrentCommands, tableUpdateCommands } from '../../../features/canvas/execution/tableGraphCommands'
import { importAssetFile } from '../../../features/canvas/importAsset'
import { createId } from '../../../shared/id'
import { useCanvasStore, useGraph } from '../storeContext'

export function useTableActions(id: string) {
  const store = useCanvasStore()
  const platform = usePlatform()
  const channels = useChannels()
  const graph = useGraph()
  const nodeOf = () => store.getSnapshot().nodes.find((item) => item.id === id && item.type === 'table')
  const dataOf = () => nodeOf()?.data as TableData | undefined
  const edit = (update: (table: TableData) => TableData, includeExpanded = false) => {
    const data = dataOf()
    if (!data) return
    const current = includeExpanded ? projectTable(data, store.getSnapshot(), id).table : normalizeTableInputs(data)
    const next = update(current)
    if (next === data) return
    const tx = { mode: 'multi-step' as const, label: '编辑多维表格', planId: createId('table') }
    for (const command of tableUpdateCommands(store.getSnapshot(), id, next)) store.dispatch(command, tx)
  }
  return {
    project: (data: TableData) => projectTable(data, graph, id),
    reorder: (column: string, from: string, to: string) => edit((table) => reorderTableInput(projectTable(table, store.getSnapshot(), id), column, from, to)),
    edit,
    async importImage(file: File, row: string, col: string) {
      if (!file.type.startsWith('image/')) return
      try {
        const asset = await importAssetFile({ platform, store, projectId: store.getSnapshot().projectId }, file)
        if (asset) edit((table) => updateTableCell(table, row, col, { assets: [
          ...(tableCell(table, row, col).assets ?? []), { id: createId('table-asset'), assetHash: asset.hash, mime: asset.mime, title: asset.name ?? file.name },
        ] }), true)
      } catch { store.notify('图片导入失败', 'error') }
    },
    connect() {
      const node = nodeOf()
      if (!node) return
      const { id: target, commands } = connectConcurrentCommands(store.getSnapshot(), node, channels.enabledChannels())
      const tx = { mode: 'multi-step' as const, label: '连接并发节点', planId: createId('table') }
      for (const command of commands) store.dispatch(command, tx)
      store.setSelection([target])
    },
  }
}
