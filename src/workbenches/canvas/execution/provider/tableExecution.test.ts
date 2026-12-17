import { expect, it, vi } from 'vitest'
import { registerAllSpecs } from '../../../../domain/canvas/nodeSpecs'
import { concurrentSpec } from '../../../../domain/canvas/nodeSpecs/concurrent'
import { emptyTable, pasteTableTsv, type TableData } from '../../../../domain/canvas/table/tableModel'
import { projectTable, rowsForTable } from '../../../../domain/canvas/table/tableProjection'
import { targetPortOf } from '../../../../domain/canvas/model/edge'
import type { NodeSnapshot, PromptData } from '../../../../domain/canvas/model/node'
import { connectConcurrentCommands, tableUpdateCommands } from '../../../../features/canvas/execution/tableGraphCommands'
import { concurrentRunsOf } from '../../../../features/canvas/execution/concurrentTableRun'
import { createMemoryPlatform } from '../../../../platform/memory'
import { createCanvasStore } from '../../../../state/workbenches/canvas/store'
import { canvasRunStatesOf } from '../canvasRunState'
import type { CanvasTextRequest } from './textExecution'
import { runConcurrentTable, splitPromptIntoTable } from './tableExecution'

registerAllSpecs()

const node = { id: 'source', projectId: 'p', type: 'prompt' as const, title: '拆表', parentId: null,
  x: 10, y: 30, w: 240, h: 160, disabled: false, data: { llmOutputMode: 'list', draft: '拆成两条', text: '旧正文',
    upstreamPromptLinked: false, channelId: 'web:gemini', model: 'web:gemini:real-model' } } satisfies NodeSnapshot<PromptData>

it('forwards upstream prompt and image with the real model and replaces the directly linked table in place', async () => {
  const platform = createMemoryPlatform()
  const upstream = { ...node, id: 'text', data: { text: '海岸', upstreamPromptLinked: false } }
  const image = { ...node, id: 'image', type: 'generation' as const, data: { mode: 'image', assetHash: 'png', assetMime: 'image/png' } } as NodeSnapshot
  const store = createCanvasStore({ projectId: 'p', platform, initial: { projectId: 'p', nodes: [node, upstream, image], edges: [
    { id: 'text-edge', projectId: 'p', source: 'text', target: node.id }, { id: 'image-edge', projectId: 'p', source: 'image', target: node.id },
  ] } })
  const text = vi.fn(async (_req: CanvasTextRequest) => '[{"镜头":"海浪"}]')
  const signal = new AbortController().signal
  await splitPromptIntoTable(store, node, text, signal)
  const table = store.getSnapshot().nodes.find(({ type }) => type === 'table')!
  expect(text).toHaveBeenCalledWith(expect.objectContaining({ model: node.data.model, channelId: node.data.channelId,
    text: expect.stringContaining('海岸'), inputs: [expect.objectContaining({ assetHash: 'png' })] }))
  expect(store.getSnapshot().edges).toContainEqual(expect.objectContaining({ source: node.id, target: table.id }))
  text.mockResolvedValueOnce('普通正文')
  await expect(splitPromptIntoTable(store, node, text, signal)).rejects.toThrow('未返回可解析')
  expect(store.getSnapshot().nodes.find(({ id }) => id === table.id)?.data).toEqual(table.data)
  text.mockResolvedValueOnce('[{"镜头":"礁石"}]')
  await splitPromptIntoTable(store, node, text, signal)
  const resultingTables = store.getSnapshot().nodes.filter(({ type }) => type === 'table')
  expect(resultingTables.map(({ id }) => id)).toEqual([table.id])
  expect((resultingTables[0]?.data as TableData).rows[0]?.cells['field-1']?.text).toBe('礁石')
  expect((store.getSnapshot().nodes.find(({ id }) => id === node.id)?.data as PromptData).text).toBe('旧正文')
})

it('uses live selected table rows, persists text output and cleans up deleted input ports', async () => {
  const platform = createMemoryPlatform()
  const store = createCanvasStore({ projectId: 'p', platform })
  const table = { ...pasteTableTsv(emptyTable(), ['第一条', '第二条'].join(String.fromCharCode(10))), selectedRows: ['row-2'] }
  store.dispatch({ kind: 'node.create', id: 'table', projectId: 'p', type: 'table', at: { x: 0, y: 0 }, data: { ...table } })
  store.dispatch({ kind: 'node.create', id: 'text', projectId: 'p', type: 'prompt', at: { x: -300, y: 0 } })
  store.dispatch({ kind: 'edge.connect', source: 'text', target: 'table' })
  for (const command of tableUpdateCommands(store.getSnapshot(), 'table', { ...table, inputChannels: [] })) store.dispatch(command)
  expect(store.getSnapshot().edges).toEqual([])
  const next = connectConcurrentCommands(store.getSnapshot(), store.getSnapshot().nodes[0]!)
  for (const command of next.commands) store.dispatch(command)
  const stored = store.getSnapshot().nodes.find(({ id }) => id === next.id)!
  const data = { ...concurrentSpec.createDefaultData(), mode: 'text' as const, range: 'selected' as const, additionalPrompt: '使用冷色' }
  data.generation = { ...data.generation, model: 'mock-chat-1', channelId: 'local' }
  const completeText = vi.fn(async (_req: CanvasTextRequest) => '完成的文字')
  const launch = vi.fn()
  await runConcurrentTable({ store, node: { ...stored, data }, retry: false, completeText, launch, signal: new AbortController().signal })
  expect(launch).not.toHaveBeenCalled()
  expect(completeText).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: '字段 1：第二条\n\n使用冷色', model: 'mock-chat-1' }))
  expect(concurrentRunsOf(store).get(next.id).rows).toEqual([
    expect.objectContaining({ id: 'row-2', index: 1, status: 'succeeded', slotIndex: 0 }),
  ])
  const result = store.getSnapshot().nodes.find(({ title }) => title.startsWith('第 2 行'))!
  expect(result.data).toMatchObject({ text: '完成的文字' })
  expect(store.getSnapshot().edges).toContainEqual(expect.objectContaining({ source: next.id, target: result.id }))
  expect(await platform.storage.query('assets', {})).toEqual([expect.objectContaining({ mime: 'text/plain' })])
})

it('pre-creates adaptive grid placeholders immediately before completion and reuses failed placeholders in place on retry', async () => {
  const platform = createMemoryPlatform()
  const store = createCanvasStore({ projectId: 'p', platform })
  const table = pasteTableTsv(emptyTable(), ['第一条', '第二条', '第三条', '第四条'].join(String.fromCharCode(10)))
  store.dispatch({ kind: 'node.create', id: 'table', projectId: 'p', type: 'table', at: { x: 0, y: 0 }, data: { ...table } })
  const next = connectConcurrentCommands(store.getSnapshot(), store.getSnapshot().nodes[0]!)
  for (const command of next.commands) store.dispatch(command)
  const stored = store.getSnapshot().nodes.find(({ id }) => id === next.id)!
  const data = { ...concurrentSpec.createDefaultData(), mode: 'image' as const, concurrency: 0 }
  data.generation = { ...data.generation, model: 'flux-1', channelId: 'api-1', ratio: '16:9' }

  let releaseFirst!: () => void
  const gate = new Promise<void>((resolve) => { releaseFirst = resolve })
  let observedPrecreatedCount = 0
  let observedRunningStates = 0
  const launch = vi.fn(async (plan) => {
    const task = plan.tasks[0]!
    const targetId = task.concurrentOutput!.targetId
    // Verify ALL 4 placeholder nodes already exist on the canvas BEFORE any generation finishes!
    const placeholders = store.getSnapshot().nodes.filter((item) => item.type === 'generation')
    observedPrecreatedCount = Math.max(observedPrecreatedCount, placeholders.length)
    if (canvasRunStatesOf('p').get(targetId)?.kind === 'running') observedRunningStates += 1
    await gate
    if (task.concurrentOutput!.rowIndex === 1) {
      return { ok: false, canceled: false, failures: [{ taskId: task.id, nodeId: task.nodeId, error: { kind: 'http', status: 429, body: '限流' }, message: '限流 429' }] }
    }
    store.dispatch({ kind: 'node.updateData', id: targetId, patch: { assetHash: 'hash-' + task.concurrentOutput!.rowIndex }, transient: true })
    return { ok: true, planId: plan.id, executedNodeIds: [targetId] }
  })

  const pending = runConcurrentTable({
    store,
    node: { ...stored, data },
    retry: false,
    completeText: vi.fn(),
    launch: launch as never,
    signal: new AbortController().signal,
  })
  await vi.waitFor(() => expect(launch).toHaveBeenCalledTimes(4))
  // All 4 nodes were laid out in a 2x2 adaptive grid immediately!
  expect(observedPrecreatedCount).toBe(4)
  expect(observedRunningStates).toBe(4)
  const beforeFinish = store.getSnapshot().nodes.filter((item) => item.type === 'generation')
  expect(beforeFinish).toHaveLength(4)
  expect(beforeFinish[0]!.y).toBe(beforeFinish[1]!.y)
  expect(beforeFinish[2]!.y).toBeGreaterThan(beforeFinish[0]!.y)

  releaseFirst()
  await pending

  // Row 2 (index 1) failed: its placeholder stays on canvas with failed state
  const failedRow = concurrentRunsOf(store).get(next.id).rows.find((row) => row.index === 1)!
  expect(failedRow.status).toBe('failed')
  expect(failedRow.targetId).toBeTruthy()
  expect(canvasRunStatesOf('p').get(failedRow.targetId!)?.kind).toBe('failed')

  // Retry reuses the EXACT same placeholder node in place without creating duplicates
  const retryLaunch = vi.fn(async (plan) => {
    const targetId = plan.tasks[0]!.concurrentOutput!.targetId
    expect(targetId).toBe(failedRow.targetId)
    store.dispatch({ kind: 'node.updateData', id: targetId, patch: { assetHash: 'hash-1-retry' }, transient: true })
    return { ok: true, planId: plan.id, executedNodeIds: [targetId] }
  })
  await runConcurrentTable({
    store,
    node: { ...stored, data },
    retry: true,
    completeText: vi.fn(),
    launch: retryLaunch as never,
    signal: new AbortController().signal,
  })
  expect(retryLaunch).toHaveBeenCalledTimes(1)
  expect(store.getSnapshot().nodes.filter((item) => item.type === 'generation')).toHaveLength(4)
  expect(canvasRunStatesOf('p').get(failedRow.targetId!)).toBeUndefined()
  expect(store.getSnapshot().nodes.find((item) => item.id === failedRow.targetId)?.data).toMatchObject({ assetHash: 'hash-1-retry' })
})

it('拆表时自动把提示词上游图片按图1/图2顺序连入多维表格输入列并保持自动共享，复用与补列不产生重复连线', async () => {
  const platform = createMemoryPlatform()
  const img1 = { ...node, id: 'img-1', title: '图1', x: -300, y: 0, type: 'generation' as const, data: { mode: 'image', assetHash: 'hash-1', assetMime: 'image/png' } } as NodeSnapshot
  const img2 = { ...node, id: 'img-2', title: '图2', x: -300, y: 240, type: 'generation' as const, data: { mode: 'image', assetHash: 'hash-2', assetMime: 'image/png' } } as NodeSnapshot
  const img3 = { ...node, id: 'img-3', title: '图3', x: -300, y: 480, type: 'generation' as const, data: { mode: 'image', assetHash: 'hash-3', assetMime: 'image/png' } } as NodeSnapshot
  const store = createCanvasStore({
    projectId: 'p',
    platform,
    initial: {
      projectId: 'p',
      nodes: [node, img2, img1],
      edges: [
        { id: 'e-img2', projectId: 'p', source: 'img-2', target: node.id },
        { id: 'e-img1', projectId: 'p', source: 'img-1', target: node.id },
      ],
    },
  })
  const text = vi.fn(async (_req: CanvasTextRequest) => '{"columns":["提示词"],"rows":[["场景一"],["场景二"]]}')
  const signal = new AbortController().signal

  // 1. 首次拆表：新建多维表格并按阅读序（img-1 -> 输入1，img-2 -> 输入2）自动连线
  await splitPromptIntoTable(store, node, text, signal)
  const snap1 = store.getSnapshot()
  const table1 = snap1.nodes.find((n) => n.type === 'table')!
  const table1Data = table1.data as TableData
  const mediaEdges1 = snap1.edges.filter((e) => e.target === table1.id && e.source !== node.id)
  expect(mediaEdges1.map((e) => [e.source, targetPortOf(e)])).toEqual([
    ['img-1', 'input'],
    ['img-2', 'input-2'],
  ])
  expect(table1Data.inputChannels.map((c) => c.mode)).toEqual(['auto', 'auto'])

  // 每一行都能通过自动共享立刻解析到全部两张参考图，且不混入 list 提示词节点的旧正文
  const projected1 = projectTable(table1Data, snap1, table1.id)
  expect(projected1.rows).toHaveLength(2)
  for (const row of projected1.rows) {
    expect(row.inputs.map((i) => (i.kind === 'asset' ? i.assetHash : ''))).toEqual(['hash-1', 'hash-2'])
    expect(row.prompt).not.toContain('旧正文')
  }

  // 2. 再次拆表复用同一表格：不产生重复连线
  await splitPromptIntoTable(store, node, text, signal)
  const snap2 = store.getSnapshot()
  const mediaEdges2 = snap2.edges.filter((e) => e.target === table1.id && e.source !== node.id)
  expect(mediaEdges2).toHaveLength(2)

  // 3. 上游新增第 3 张图后再拆表：自动补齐第 3 输入列并只补连 img-3
  store.dispatch({ kind: 'node.create', id: img3.id, projectId: 'p', type: 'generation', at: { x: img3.x, y: img3.y }, title: img3.title, data: img3.data })
  store.dispatch({ kind: 'edge.connect', source: img3.id, target: node.id })
  await splitPromptIntoTable(store, node, text, signal)
  const snap3 = store.getSnapshot()
  const table3 = snap3.nodes.find((n) => n.id === table1.id)!
  const table3Data = table3.data as TableData
  expect(table3Data.inputChannels).toHaveLength(3)
  expect(table3Data.inputChannels[2]?.mode).toBe('auto')
  const mediaEdges3 = snap3.edges.filter((e) => e.target === table1.id && e.source !== node.id)
  expect(mediaEdges3).toHaveLength(3)
  expect(mediaEdges3.find((e) => e.source === 'img-3')?.targetPort).toBe(table3Data.inputChannels[2]?.id)
  const rows3 = rowsForTable(table3Data, snap3, table1.id)
  expect(rows3[0]?.inputs.map((i) => (i.kind === 'asset' ? i.assetHash : ''))).toEqual(['hash-1', 'hash-2', 'hash-3'])
  expect(rows3[1]?.inputs.map((i) => (i.kind === 'asset' ? i.assetHash : ''))).toEqual(['hash-1', 'hash-2', 'hash-3'])
})
