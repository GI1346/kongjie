import { concurrencyLimit } from '../../../domain/canvas/table/concurrentModel'
import type { TableRunRow } from '../../../domain/canvas/table/tableModel'
import type { Rect } from '../../../domain/canvas/geometry/rect'
import { errorTextOf } from '../../../shared/result'

export type ConcurrentRowStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'stopped'
export interface ConcurrentRowState { id: string; index: number; status: ConcurrentRowStatus; error?: string }
export interface ConcurrentSnapshot { active: boolean; rows: readonly ConcurrentRowState[]; originY?: number; tableId?: string }
const empty: ConcurrentSnapshot = { active: false, rows: [] }

const CELL_WIDTH = 470
const CELL_HEIGHT = 375
const GAP = 24

/** Primary results fill a three-column grid. Extra web images stay in bands to its right. */
export function concurrentResultCell(node: Rect, index: number, originY: number, extra = 0): Rect {
  return {
    x: node.x + node.w + 56 + (index % 3 + extra * 3) * CELL_WIDTH,
    y: originY + Math.floor(index / 3) * CELL_HEIGHT,
    w: CELL_WIDTH - GAP,
    h: CELL_HEIGHT - GAP,
  }
}

/** Runs rows concurrently: fires all rows simultaneously when concurrency is unlimited or >= row count, or uses a bounded worker pool otherwise. Web dispatch still uses the per-account queue inside execute. */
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
      input.update(input.signal.aborted ? { id, index, status: 'stopped' } :
        { id, index, status: 'failed', error: errorTextOf(error) })
    }
  }
  input.signal.addEventListener('abort', canceled, { once: true })
  try {
    if (input.signal.aborted) {
      canceled()
      return
    }
    const slots = concurrencyLimit(input.concurrency, input.rows.length)
    if (slots >= input.rows.length) {
      cursor = input.rows.length
      await Promise.all(input.rows.map((row) => runRow(row)))
      return
    }
    await Promise.all(Array.from({ length: slots }, async () => {
      while (!input.signal.aborted && cursor < input.rows.length) {
        const row = input.rows[cursor++]!
        await runRow(row)
      }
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

  async start(id: string, originY: number, retry: boolean, input: Omit<Parameters<typeof executeConcurrentRows>[0], 'update'> & { tableId?: string }) {
    if (this.controllers.has(id) || input.signal.aborted) return
    const controller = new AbortController()
    this.controllers.set(id, controller)
    const signal = AbortSignal.any([controller.signal, input.signal])
    const rows = new Map((retry ? this.get(id).rows : []).map((row) => [row.id, row]))
    for (const { id, index } of input.rows) rows.set(id, { id, index, status: 'queued' })
    const publish = (active: boolean) => {
      this.snapshots.set(id, { active, originY, tableId: input.tableId, rows: [...rows.values()].sort((a, b) => a.index - b.index) })
      for (const fn of this.listeners) fn()
    }
    publish(true)
    try {
      await executeConcurrentRows({ ...input, signal, update: (row) => { rows.set(row.id, row); publish(true) } })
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
