import { usePlatform } from '../../../app/providers/PlatformProvider'
import { targetPortOf } from '../../../domain/canvas/model/edge'
import { readTableImport, tableCell, updateTableCell, type TableData } from '../../../domain/canvas/table/tableModel'
import { connectConcurrentCommands, tableUpdateCommands } from '../../../features/canvas/execution/tableGraphCommands'
import { importAssetFile } from '../../../features/canvas/importAsset'
import { createId } from '../../../shared/id'
import { useCanvasStore, useGraph } from '../storeContext'

export function useTableActions(id: string) {
  const store = useCanvasStore()
  const platform = usePlatform()
  const incoming = useGraph().edges.filter((edge) => edge.target === id)
  const nodeOf = () => store.getSnapshot().nodes.find((item) => item.id === id && item.type === 'table')
  const dataOf = () => nodeOf()?.data as TableData | undefined
  const edit = (update: (table: TableData) => TableData) => {
    const data = dataOf()
    if (!data) return
    const next = update(data)
    if (next === data) return
    const tx = { mode: 'multi-step' as const, label: '编辑多维表格', planId: createId('table') }
    for (const command of tableUpdateCommands(store.getSnapshot(), id, next)) store.dispatch(command, tx)
  }
  return {
    count: (port: string) => incoming.filter((edge) => targetPortOf(edge) === port).length,
    edit,
    async importImage(file: File, row: string, col: string) {
      if (!file.type.startsWith('image/')) return
      try {
        const asset = await importAssetFile({ platform, store, projectId: store.getSnapshot().projectId }, file)
        if (asset) edit((table) => updateTableCell(table, row, col, { assets: [
          ...(tableCell(table, row, col).assets ?? []), { assetHash: asset.hash, mime: asset.mime, title: asset.name ?? file.name },
        ] }))
      } catch { store.notify('图片导入失败', 'error') }
    },
    async importJson(file: File) {
      const previous = dataOf()
      try {
        const data = readTableImport(JSON.parse(await file.text()))
        if (!data) throw new Error('invalid table')
        if (dataOf() !== previous) { store.notify('表格已变更，请重新导入', 'error'); return }
        edit(() => data)
      } catch { store.notify('无法导入：JSON 表格格式无效', 'error') }
    },
    async exportJson() {
      const data = dataOf()
      if (!data) return
      try {
        await platform.files.saveFile('多维表格.json', new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
      } catch { store.notify('无法导出表格', 'error') }
    },
    connect() {
      const node = nodeOf()
      if (!node) return
      const { id: target, commands } = connectConcurrentCommands(store.getSnapshot(), node)
      const tx = { mode: 'multi-step' as const, label: '连接并发节点', planId: createId('table') }
      for (const command of commands) store.dispatch(command, tx)
      store.setSelection([target])
    },
  }
}
