import type { GraphSnapshot } from '../../../domain/canvas/model/graph'
import type { GenerationData, NodeSnapshot } from '../../../domain/canvas/model/node'
import { concurrentPrompt, type ConcurrentData } from '../../../domain/canvas/table/concurrentModel'
import type { TableRunRow } from '../../../domain/canvas/table/tableModel'
import { createId } from '../../../shared/id'
import { buildRunPlan, type RunPlan } from './buildRunPlan'

export interface ConcurrentRowOutputOptions {
  targetId?: string
  slotIndex?: number
  totalSlots?: number
  cellSize?: { w: number; h: number }
  precreated?: boolean
}

/** Feed one frozen table row through the standard generation planner and route preflight. */
export function concurrentRowPlan(
  graph: GraphSnapshot,
  node: NodeSnapshot<ConcurrentData>,
  row: TableRunRow,
  originY: number,
  output?: ConcurrentRowOutputOptions,
): RunPlan {
  const configured = node.data.generation
  const generation: GenerationData = {
    ...configured, mode: node.data.mode === 'video' ? 'video' : 'image',
    count: configured.count === 0 ? 0 : 1, prompt: concurrentPrompt(row.prompt, node.data.additionalPrompt) || '按本行参考素材生成',
  }
  const virtual = { ...node, type: 'generation' as const, parentId: null, data: generation }
  const plan = buildRunPlan('node', { originNodeId: node.id }, { ...graph, nodes: [virtual], edges: [] }, 'single', { rowInputs: row.inputs })
  const targetId = output?.targetId ?? createId('node')
  return { ...plan, tasks: plan.tasks.map((task) => ({
    ...task, slot: { kind: 'new', title: '第 ' + (row.index + 1) + ' 行', connectFrom: node.id },
    sourceType: 'concurrent', autoTitle: '第 ' + (row.index + 1) + ' 行 · ' + node.title,
    sourceData: { ...generation, concurrentReferences: row.inputs.filter((item) => item.kind === 'asset').map(({ assetHash, mime, naturalSize }) => ({ assetHash, mime, naturalSize })) },
    concurrentOutput: {
      targetId,
      rowIndex: row.index,
      originY,
      ...(output?.precreated ? { precreated: true } : {}),
      ...(output?.slotIndex !== undefined ? { slotIndex: output.slotIndex } : {}),
      ...(output?.totalSlots !== undefined ? { totalSlots: output.totalSlots } : {}),
      ...(output?.cellSize ? { cellSize: output.cellSize } : {}),
    },
  })) }
}
