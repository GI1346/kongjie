import type { GenerationData } from '../model/node'
import type { TableRunRow } from './tableModel'

export type ConcurrentMode = 'image' | 'video' | 'text'
export type ConcurrentRange = 'all' | 'selected' | 'from'
export interface ConcurrentData {
  concurrency: number
  mode: ConcurrentMode
  range: ConcurrentRange
  startRow: number
  generation: GenerationData
}

export function concurrencyLimit(value: number): number {
  return Number.isFinite(value) ? Math.min(8, Math.max(1, Math.floor(value))) : 1
}

export function concurrentRows(
  rows: readonly TableRunRow[], data: ConcurrentData, selected: readonly string[], failed?: ReadonlySet<string>,
): TableRunRow[] {
  if (failed) return rows.filter(({ id }) => failed.has(id))
  if (data.range === 'selected') return rows.filter(({ id }) => selected.includes(id))
  if (data.range === 'from') return rows.filter(({ index }) => index >= Math.max(1, data.startRow || 1) - 1)
  return [...rows]
}
