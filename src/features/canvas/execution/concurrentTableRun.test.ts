import { expect, it, vi } from 'vitest'
import { concurrentGridColumns, concurrentResultCell, ConcurrentTableRuns, executeConcurrentRows } from './concurrentTableRun'
import { concurrentRows } from '../../../domain/canvas/table/concurrentModel'
import { concurrentSpec } from '../../../domain/canvas/nodeSpecs/concurrent'
import { enqueueWebChannelRun } from '../../../platform/channels/webChannelAccountRouter'
import { registerAllSpecs } from '../../../domain/canvas/nodeSpecs'
import { concurrentRowPlan } from './concurrentRowPlan'
import { createCanvasPlacement } from './canvasPlacement'
import type { NodeSnapshot } from '../../../domain/canvas/model/node'
import type { ConcurrentData } from '../../../domain/canvas/table/concurrentModel'

const rows = Array.from({ length: 10 }, (_, index) => ({ id: 'row-' + index, index, inputs: [], prompt: 'row ' + index }))
const tick = () => new Promise((resolve) => setTimeout(resolve, 3))

it('computes adaptive grid columns and non-overlapping ratio cells', () => {
  expect([1, 2, 3, 4, 5, 6, 9, 10, 12].map((n) => concurrentGridColumns(n))).toEqual([1, 2, 3, 2, 3, 3, 3, 4, 4])
  const base = { x: 100, y: 50, w: 360, h: 400 }
  const preferred = { w: 341, h: 192 }
  // 4 items -> 2x2 grid: item 2 wraps to row 1 col 0
  const c0 = concurrentResultCell(base, 0, 50, 0, 4, preferred)
  const c1 = concurrentResultCell(base, 1, 50, 0, 4, preferred)
  const c2 = concurrentResultCell(base, 2, 50, 0, 4, preferred)
  expect(c0.y).toBe(c1.y)
  expect(c1.x).toBeGreaterThan(c0.x + c0.w)
  expect(c2.x).toBe(c0.x)
  expect(c2.y).toBeGreaterThan(c0.y + c0.h)
})

it('launches all rows simultaneously when concurrency is unlimited and supports manual limits above 8', async () => {
  const twelve = Array.from({ length: 12 }, (_, index) => ({ id: 'u-' + index, index, inputs: [], prompt: 'row ' + index }))
  let active = 0
  let peak = 0
  await executeConcurrentRows({
    rows: twelve,
    concurrency: 0,
    signal: new AbortController().signal,
    update: () => {},
    async execute() { peak = Math.max(peak, ++active); await tick(); active-- },
  })
  expect(peak).toBe(12)

  active = 0
  peak = 0
  await executeConcurrentRows({
    rows: twelve,
    concurrency: 10,
    signal: new AbortController().signal,
    update: () => {},
    async execute() { peak = Math.max(peak, ++active); await tick(); active-- },
  })
  expect(peak).toBe(10)
})

it('bounds concurrent API requests while retaining the original selected row numbers', async () => {
  const data = { ...concurrentSpec.createDefaultData(), range: 'selected' as const }
  const selected = concurrentRows(rows, data, ['row-3', 'row-5', 'row-6', 'row-9'])
  expect(selected.map(({ index }) => index)).toEqual([3,5,6,9])
  expect(concurrentRows(rows, { ...data, range: 'from', startRow: 9 }, []).map(({ index }) => index)).toEqual([8,9])
  let active = 0
  let peak = 0
  await executeConcurrentRows({ rows: selected, concurrency: 3, signal: new AbortController().signal, update: () => {},
    async execute() { peak = Math.max(peak, ++active); await tick(); active-- } })
  expect(peak).toBe(3)
})

it('serializes rows through the real web view queue without blocking another account view', async () => {
  const states: string[] = []
  let open = 0
  let peak = 0
  let release!: () => void
  const blocked = new Promise<void>((resolve) => { release = resolve })
  const pending = executeConcurrentRows({ rows: rows.slice(0, 3), concurrency: 3, signal: new AbortController().signal, update: () => {},
    execute: ({ id, index }) => enqueueWebChannelRun(index === 2 ? 'batch-b-view-b' : 'batch-b-view-a', async () => {
      if (index < 2) { peak = Math.max(peak, ++open); await blocked; open-- }
      states.push(id)
    }) })
  await vi.waitFor(() => expect(states).toEqual(['row-2']))
  release()
  await pending
  expect(states).toEqual(['row-2', 'row-0', 'row-1'])
  expect(peak).toBe(1)
})

it('stops queued and in-flight rows; retry only resubmits failures', async () => {
  const runs = new ConcurrentTableRuns()
  const execute = vi.fn(async (_: typeof rows[number], signal: AbortSignal) => {
    await new Promise<void>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  })
  const signal = new AbortController().signal
  const pending = runs.start('n', 100, false, { rows: rows.slice(0, 4), concurrency: 2, signal, execute })
  expect(runs.get('n').rows.map((row) => row.status)).toEqual(['running', 'running', 'queued', 'queued'])
  runs.cancel('n'); await pending
  expect(execute).toHaveBeenCalledTimes(2)
  expect(runs.get('n').rows.every((row) => row.status === 'stopped')).toBe(true)
  await runs.start('n', 100, false, { rows, concurrency: 2, signal, async execute(row) { if (row.index === 4) throw Error('failed') } })
  const failed = new Set(runs.get('n').rows.filter((row) => row.status === 'failed').map(({ id }) => id))
  const retry = vi.fn(async (_row: typeof rows[number]) => {})
  await runs.start('n', 100, true, { rows: concurrentRows(rows, concurrentSpec.createDefaultData(), [], failed), concurrency: 2, signal, execute: retry })
  expect(retry).toHaveBeenCalledTimes(1)
  expect(retry.mock.calls[0]?.[0]).toEqual(rows[4])
  expect(runs.get('n').rows.every((row) => row.status === 'succeeded')).toBe(true)
})

it('uses the real model ID, writes asset commands and lands successful rows in fixed cells', () => {
  registerAllSpecs()
  const data = concurrentSpec.createDefaultData()
  data.additionalPrompt = '淡蓝背景'
  data.generation = { ...data.generation, channelId: 'api', model: 'real-model-id' }
  const node: NodeSnapshot<ConcurrentData> = { id: 'n', projectId: 'p', type: 'concurrent', x: 200, y: 30, w: 345, h: 265, parentId: null, disabled: false, title: '并发生成', data }
  const graph = { projectId: 'p', nodes: [node], edges: [] }
  const plan = concurrentRowPlan(graph, node, rows[4]!, 70)
  const task = plan.tasks[0]!
  expect(task.request.model).toBe('real-model-id')
  expect(task.request.prompt).toBe('row 4\n\n淡蓝背景')
  const placement = createCanvasPlacement(() => 'p')
  const targetId = task.concurrentOutput!.targetId
  const commands = placement.commit(task, targetId, [{ hash: 'sha', mime: 'image/png', bytes: new Uint8Array([0]), width: 256, height: 256 }])
  const { x, y } = concurrentResultCell(node, 4, 70)
  expect(x).toBeGreaterThan(node.x + node.w)
  expect(y).toBeGreaterThan(concurrentResultCell(node, 0, 70).y)
  expect(commands).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'asset.put', asset: expect.objectContaining({ hash: 'sha' }) }),
    expect.objectContaining({ kind: 'node.create', id: targetId, at: { x, y }, type: 'generation' }),
    { kind: 'edge.connect', source: node.id, target: targetId },
    expect.objectContaining({ kind: 'node.updateData', patch: expect.objectContaining({ assetOrigin: 'generated' }) }),
  ]))
})
