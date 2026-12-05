import { NODE_MINIMUMS } from '../layout/constants'
import { emptyTable, type TableData } from '../table/tableModel'
import type { NodeSpec } from './types'

export const tableSpec: NodeSpec<TableData> = {
  type: 'table',
  label: '多维表格',
  sizing: { min: NODE_MINIMUMS.table },
  ports: { input: true, output: true },
  portsFor: ({ data }) => ({ input: false, output: true, extras: data.inputChannels.map((channel, index) => ({
    id: channel.id, label: channel.name, kind: 'input', side: 'left', y: (index + 1) / (data.inputChannels.length + 1),
  })) }),
  accepts: { upstream: ['prompt', 'generation', 'group'] },
  createDefaultData: emptyTable,
  collectInputs: () => [],
}
