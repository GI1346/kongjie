import type { NodeSnapshot, PromptData } from '../../../../domain/canvas/model/node'
import { toWorldRectInGraph } from '../../../../domain/canvas/geometry/coords'
import { concurrentPrompt, concurrentRows, unfinishedRowPositions, type ConcurrentData } from '../../../../domain/canvas/table/concurrentModel'
import { parseTableFromLlmOutput } from '../../../../domain/canvas/table/parseTableFromLlmOutput'
import { tableInputItems } from '../../../../domain/canvas/table/tableModel'
import { rowsForTable } from '../../../../domain/canvas/table/tableProjection'
import { webChatParamsOf } from '../../../../domain/shared/webChannelChatParams'
import { fingerprintBytes } from '../../../../domain/shared/hash'
import { concurrentRowPlan } from '../../../../features/canvas/execution/concurrentRowPlan'
import { concurrentRunsOf, concurrentResultCell } from '../../../../features/canvas/execution/concurrentTableRun'
import { directTable, promptTableCommands } from '../../../../features/canvas/execution/tableGraphCommands'
import type { RunPlan } from '../../../../features/canvas/execution/buildRunPlan'
import type { CanvasStore } from '../../../../state/workbenches/canvas/store'
import { createId } from '../../../../shared/id'
import { describeError } from '../../../../shared/result'
import { canvasRunStatesOf, updateCanvasRunStates } from '../canvasRunState'
import type { CanvasRunLaunchResult } from '../canvasRunPreflight'
import type { CanvasCompleteText } from './textExecution'

export async function splitPromptIntoTable(store: CanvasStore, node: NodeSnapshot<PromptData>, completeText: CanvasCompleteText, signal: AbortSignal) {
  const { model, channelId, draft, text } = node.data
  if (!model || !channelId) throw new Error('请先选择对话模型')
  const graph = store.getSnapshot()
  const upstream = tableInputItems(graph, node.id, 'input')
  const instructions = [...new Set([draft?.trim() || text?.trim() || '', ...upstream.flatMap((item) => item.kind === 'text' ? [item.text] : [])])].filter(Boolean).join('\n\n')
  const inputs = upstream.filter((item) => item.kind === 'asset' && item.mime.startsWith('image/'))
  if (!instructions && !inputs.length) throw new Error('请填写拆表要求，或接入上游文本、参考图')
  const output = await completeText({
    channelId, model, subjectId: node.id, purpose: 'text', params: webChatParamsOf(node.data), signal, inputs,
    system: '按用户要求把上游文字和参考图拆为可独立执行的数据行。只返回 JSON，例如 {"columns":["提示词"],"rows":[["第一行提示词"]]}。columns 是列名，rows 是与列对齐的二维数组。保留用户指定的字段。',
    text: instructions || '根据参考图拆表',
  })
  signal.throwIfAborted()
  const table = parseTableFromLlmOutput(output)
  if (!table) throw new Error('对话模型未返回可解析的 JSON 或 Markdown 表格')
  const current = store.getSnapshot()
  const source = current.nodes.find((item) => item.id === node.id)
  if (!source || (source.data as PromptData).llmOutputMode !== 'list') return
  const tx = { mode: 'multi-step' as const, label: '提示词拆表', planId: createId('table') }
  for (const command of promptTableCommands(current, source, table)) store.dispatch(command, tx)
  await store.flush()
}

export async function runConcurrentTable(input: {
  store: CanvasStore
  node: NodeSnapshot<ConcurrentData>
  retry: boolean
  signal: AbortSignal
  completeText: CanvasCompleteText
  launch(plan: RunPlan, originNodeId: string, signal: AbortSignal): Promise<CanvasRunLaunchResult>
}) {
  const { store, node, retry, signal, completeText, launch } = input
  const runs = concurrentRunsOf(store)
  if (node.disabled || runs.get(node.id).active || signal.aborted) return
  const graph = store.getSnapshot()
  const table = directTable(graph, node, 'up')
  if (!table) { store.notify('请先连接一张已启用的多维表格', 'error'); return }
  const { mode, generation } = node.data
  if (!generation.model || !generation.channelId) { store.notify('请先选择生成模型', 'error'); return }
  const previous = runs.get(node.id)
  const failures = unfinishedRowPositions(previous.tableId === table.id ? previous.rows : [])
  const rows = concurrentRows(rowsForTable(table.data, graph, table.id), node.data, table.data.selectedRows,
    retry ? new Set(failures.keys()) : undefined).map((row) => retry ? { ...row, index: failures.get(row.id)! } : row)
  if (!rows.length) { store.notify(retry ? '没有可重试的未完成行' : '所选范围内没有数据行', 'error'); return }
  const world = toWorldRectInGraph(node, graph)
  const source = { ...node, ...world }
  const results = new Set(graph.edges.filter((edge) => edge.source === node.id).map((edge) => edge.target))
  const nextY = Math.max(world.y, ...graph.nodes.filter((item) => results.has(item.id)).map((item) => item.y + item.h + 24))
  const originY = (retry ? previous.originY : undefined) ?? nextY
  const unsubscribe = store.subscribe(() => {
    if (!store.getSnapshot().nodes.some((item) => item.id === node.id)) runs.cancel(node.id)
  })
  await runs.start(node.id, originY, retry, { rows, tableId: table.id, concurrency: node.data.concurrency, signal, async execute(row, rowSignal) {
    const prompt = concurrentPrompt(row.prompt, node.data.additionalPrompt)
    if (!prompt && !row.inputs.length) throw new Error('此行没有提示词或参考素材')
    rowSignal.throwIfAborted()
    if (!store.getSnapshot().nodes.some((item) => item.id === node.id)) throw new Error('并发节点已删除')
    if (mode === 'text') {
      const text = (await completeText({ channelId: generation.channelId, model: generation.model,
        subjectId: node.id, purpose: 'text', system: '', text: prompt || '按本行参考素材生成',
        inputs: row.inputs, params: webChatParamsOf(generation), signal: rowSignal })).trim()
      if (!text) throw new Error('渠道没有返回文本')
      const bytes = new TextEncoder().encode(text)
      const hash = await fingerprintBytes(bytes)
      rowSignal.throwIfAborted()
      if (!store.getSnapshot().nodes.some((item) => item.id === node.id)) throw new Error('并发节点已删除')
      const id = createId('node')
      const cell = concurrentResultCell(world, row.index, originY)
      const tx = { mode: 'multi-step' as const, label: '并发文本结果', planId: id }
      store.dispatch({ kind: 'asset.put', asset: { hash, bytes, mime: 'text/plain', createdAt: Date.now(), projectId: graph.projectId } })
      store.dispatch({ kind: 'node.create', projectId: graph.projectId, type: 'prompt', id,
        at: { x: cell.x, y: cell.y }, title: '第 ' + (row.index + 1) + ' 行 · ' + node.title,
        data: { text, upstreamPromptLinked: false, textResult: { assetHash: hash } } }, tx)
      store.dispatch({ kind: 'edge.connect', source: node.id, target: id }, tx)
      await store.flush()
      return
    }
    const plan = concurrentRowPlan(graph, source, row, originY)
    const id = plan.tasks[0]?.concurrentOutput?.targetId
    if (!id) throw new Error('无法为此行规划生成请求')
    try {
      const result = await launch(plan, node.id, rowSignal)
      if (store.getSnapshot().nodes.some((item) => item.id === id)) return
      rowSignal.throwIfAborted()
      if (!result.ok) throw new Error(result.failures.map(({ message }) => message).join('；') || '生成未完成')
      const state = canvasRunStatesOf(graph.projectId).get(id)
      throw new Error(state?.kind === 'failed' ? describeError(state.error) : '渠道没有返回素材')
    } finally {
      updateCanvasRunStates(graph.projectId, (prev) => { const next = new Map(prev); next.delete(id); return next })
    }
  } }).finally(unsubscribe)
}
