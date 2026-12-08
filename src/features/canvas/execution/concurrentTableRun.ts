import { concurrencyLimit } from '../../../domain/canvas/table/concurrentModel'
import type { TableRunRow } from '../../../domain/canvas/table/tableModel'
import type { Rect } from '../../../domain/canvas/geometry/rect'
import { errorTextOf } from '../../../shared/result'

export type ConcurrentRowStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'stopped'
export interface ConcurrentRowState { id: string; index: number; status: ConcurrentRowStatus; error?: string; targetId?: string; slotIndex?: number }
export interface ConcurrentSnapshot { active: boolean; rows: readonly ConcurrentRowState[]; originY?: number; tableId?: string; totalSlots?: number; cellSize?: { w: number; h: number } }
const empty: ConcurrentSnapshot = { active: false, rows: [] }

const CELL_WIDTH = 470
const CELL_HEIGHT = 375
const GAP = 24
const TITLE_HEADROOM = 28

/** Adaptive grid columns: 1–3 single row, 4 as 2×2, 5–9 as 3 columns, 10+ as 4 columns. */
export function concurrentGridColumns(totalSlots?: number): number {
  if (totalSlots === undefined) return 3
  const n = Math.max(1, Math.floor(totalSlots))
  return n <= 3 ? n : n === 4 ? 2 : n <= 9 ? 3 : 4
}

/** Primary results fill an adaptive grid to the right of the concurrent node. Extra web images stay in bands to its right. */
export function concurrentResultCell(
  node: Rect, index: number, originY: number, extra = 0, totalSlots?: number, preferredSize?: { w: number; h: number },
): Rect {
  const cols = concurrentGridColumns(totalSlots)
  const w = preferredSize ? Math.max(240, Math.min(CELL_WIDTH - GAP, Math.round(preferredSize.w))) : CELL_WIDTH - GAP
  const h = preferredSize ? Math.max(192, Math.min(CELL_HEIGHT - GAP, Math.round(preferredSize.h))) : CELL_HEIGHT - GAP
  const strideX = preferredSize ? w + GAP : CELL_WIDTH
  const strideY = preferredSize ? h + GAP + TITLE_HEADROOM : CELL_HEIGHT
  return { x: node.x + node.w + 56 + (index % cols + extra * cols) * strideX, y: originY + Math.floor(index / cols) * strideY, w, h }
}

/** Runs rows concurrently: fires all rows simultaneously when unlimited or >= row count; bounded pool otherwise. */
export async function executeConcurrentRows(input: {
  rows: readonly TableRunRow[]
  concurrency: number
  signal: AbortSignal
  execute(row: TableRunRow, signal: AbortSignal): Promise<void>
  update(state: ConcurrentRowState): void
}): Promise<void> {
  let cursor = 0
  const canceled = () => {
    while (cursor < input.rows.length) {
      const { id, index } = input.rows[cursor++]!
      input.update({ id, index, status: 'stopped' })
    }
  }
  const runRow = async (row: TableRunRow) => {
    const { id, index } = row
    input.update({ id, index, status: 'running' })
    try {
      await input.execute(row, input.signal)
      input.update({ id, index, status: 'succeeded' })
    } catch (error) {
      input.update(input.signal.aborted ? { id, index, status: 'stopped' } : { id, index, status: 'failed', error: errorTextOf(error) })
    }
  }
  input.signal.addEventListener('abort', canceled, { once: true })
  try {
    if (input.signal.aborted) { canceled(); return }
    const slots = concurrencyLimit(input.concurrency, input.rows.length)
    if (slots >= input.rows.length) {
      cursor = input.rows.length
      await Promise.all(input.rows.map((row) => runRow(row)))
      return
    }
    await Promise.all(Array.from({ length: slots }, async () => {
      while (!input.signal.aborted && cursor < input.rows.length) await runRow(input.rows[cursor++]!)
    }))
  } finally {
    input.signal.removeEventListener('abort', canceled)
  }
}

/** Runtime per canvas store, independent of the node view mounting or being selected. */
export class ConcurrentTableRuns {
  private readonly snapshots = new Map<string, ConcurrentSnapshot>()
  private readonly controllers = new Map<string, AbortController>()
  private readonly listeners = new Set<() => void>()

  get = (id: string): ConcurrentSnapshot => this.snapshots.get(id) ?? empty
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  cancel = (id: string) => this.controllers.get(id)?.abort()

  async start(
    id: string, originY: number, retry: boolean,
    input: Omit<Parameters<typeof executeConcurrentRows>[0], 'update'> & {
      tableId?: string; totalSlots?: number; cellSize?: { w: number; h: number }
      targets?: ReadonlyMap<string, { targetId: string; slotIndex: number }>
    },
  ) {
    if (this.controllers.has(id) || input.signal.aborted) return
    const controller = new AbortController()
    this.controllers.set(id, controller)
    const signal = AbortSignal.any([controller.signal, input.signal])
    const prev = this.get(id)
    const rows = new Map((retry ? prev.rows : []).map((row) => [row.id, row]))
    const mergeTarget = (row: ConcurrentRowState): ConcurrentRowState => {
      const target = input.targets?.get(row.id)
      const existing = rows.get(row.id)
      const targetId = row.targetId ?? target?.targetId ?? existing?.targetId
      const slotIndex = row.slotIndex ?? target?.slotIndex ?? existing?.slotIndex
      return { ...row, ...(targetId ? { targetId } : {}), ...(slotIndex !== undefined ? { slotIndex } : {}) }
    }
    for (const { id: rowId, index } of input.rows) rows.set(rowId, mergeTarget({ id: rowId, index, status: 'queued' }))
    const totalSlots = input.totalSlots ?? (retry ? prev.totalSlots : undefined)
    const cellSize = input.cellSize ?? (retry ? prev.cellSize : undefined)
    const publish = (active: boolean) => {
      this.snapshots.set(id, {
        active, originY, tableId: input.tableId,
        ...(totalSlots !== undefined ? { totalSlots } : {}),
        ...(cellSize ? { cellSize } : {}),
        rows: [...rows.values()].sort((a, b) => a.index - b.index),
      })
      for (const fn of this.listeners) fn()
    }
    publish(true)
    try {
      await executeConcurrentRows({ ...input, signal, update: (row) => { rows.set(row.id, mergeTarget(row)); publish(true) } })
    } finally {
      this.controllers.delete(id)
      publish(false)
    }
  }
}

const registries = new WeakMap<object, ConcurrentTableRuns>()
export function concurrentRunsOf(store: object): ConcurrentTableRuns {
  const existing = registries.get(store)
  if (existing) return existing
  const runs = new ConcurrentTableRuns()
  registries.set(store, runs)
  return runs
}
