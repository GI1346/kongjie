import type { GenerationData } from '../model/node'
import type { TableRunRow } from './tableModel'

export type ConcurrentMode = 'image' | 'video' | 'text'
export type ConcurrentRange = 'all' | 'selected' | 'from'
export interface ConcurrentData {
  concurrency: number
  mode: ConcurrentMode
  range: ConcurrentRange
  startRow: number
  selectedRowIds?: string[]
  additionalPrompt?: string
  generation: GenerationData
}

export function concurrencyLimit(value: number): number {
  return Number.isFinite(value) ? Math.min(8, Math.max(1, Math.floor(value))) : 1
}

export function concurrentRows(
  rows: readonly TableRunRow[], data: ConcurrentData, selected: readonly string[], failed?: ReadonlySet<string>,
): TableRunRow[] {
  const picked = new Set(data.selectedRowIds ?? selected)
  return rows.filter(({ id, index }) => (!failed || failed.has(id)) &&
    (data.range === 'selected' ? picked.has(id) : data.range !== 'from' || index >= Math.max(1, data.startRow || 1) - 1))
}

export function concurrentPrompt(text: string, additional?: string): string {
  return [text.trim(), additional?.trim()].filter(Boolean).join('\n\n')
}

export function unfinishedRowPositions<T extends { id: string; index: number; status: string }>(rows: readonly T[]): Map<string, number> {
  return new Map(rows.filter(({ status }) => status !== 'succeeded').map(({ id, index }) => [id, index]))
}
