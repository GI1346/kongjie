import type { GenerationData, NodeSnapshot, PromptData } from '../../../../domain/canvas/model/node'
import { toWorldRectInGraph } from '../../../../domain/canvas/geometry/coords'
import { ratioNodeSize } from '../../../../domain/canvas/layout/assetNodeSize'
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
import { describeError, errorTextOf, type AppError } from '../../../../shared/result'
import type { RunTaskState } from '../../../../features/shared/execution/runEngine'
import { canvasRunStatesOf, updateCanvasRunStates } from '../canvasRunState'
import type { CanvasRunLaunchResult } from '../canvasRunPreflight'
import type { CanvasCompleteText } from './textExecution'

const TEXT_CELL_SIZE = { w: 280, h: 180 }
const concurrentErrorOf = (reason: string): AppError => ({ kind: 'validation', field: 'concurrent', reason })
const canReusePlaceholder = (node: NodeSnapshot | undefined, mode: ConcurrentData['mode']) =>
  Boolean(node && (mode === 'text' ? node.type === 'prompt' && !(node.data as PromptData).text?.trim() : node.type === 'generation' && !(node.data as GenerationData).assetHash))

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
  store: CanvasStore; node: NodeSnapshot<ConcurrentData>; retry: boolean; signal: AbortSignal
  completeText: CanvasCompleteText; launch(plan: RunPlan, originNodeId: string, signal: AbortSignal): Promise<CanvasRunLaunchResult>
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
  const cellSize = (retry ? previous.cellSize : undefined) ?? (mode === 'text' ? TEXT_CELL_SIZE : ratioNodeSize(generation.ratio))
  const totalSlots = (retry ? previous.totalSlots : undefined) ?? rows.length
  const previousByRow = new Map(previous.rows.map((item) => [item.id, item] as const))
  const existingNodes = new Map(graph.nodes.map((item) => [item.id, item] as const))
  const targets = new Map<string, { targetId: string; slotIndex: number }>()
  const createTx = { mode: 'multi-step' as const, label: '并发结果宫格占位', planId: createId('concurrent-grid') }
  let createdAny = false
  rows.forEach((row, batchIndex) => {
    const prevRow = retry ? previousByRow.get(row.id) : undefined
    const slotIndex = prevRow?.slotIndex ?? batchIndex
    const reusableId = prevRow?.targetId
    const reuse = Boolean(reusableId && canReusePlaceholder(existingNodes.get(reusableId), mode))
    const targetId = reuse && reusableId ? reusableId : createId('node')
    targets.set(row.id, { targetId, slotIndex })
    if (reuse) return
    const cell = concurrentResultCell(world, slotIndex, originY, 0, totalSlots, cellSize)
    const prompt = concurrentPrompt(row.prompt, node.data.additionalPrompt) || '按本行参考素材生成'
    const title = '第 ' + (row.index + 1) + ' 行 · ' + node.title
    const data: Record<string, unknown> = mode === 'text' ? { text: '', upstreamPromptLinked: false } : {
      ...generation, mode: mode === 'video' ? 'video' : 'image', count: generation.count === 0 ? 0 : 1, prompt, thumbOrder: [], __carrierOf: node.id,
      concurrentReferences: row.inputs.filter((item) => item.kind === 'asset').map(({ assetHash, mime, naturalSize }) => ({ assetHash, mime, naturalSize })),
    }
    if (mode !== 'text') { delete data.assetHash; delete data.assetMime; delete data.naturalSize; delete data.generationHistory; delete data.activeHistoryIndex; delete data.assetOrigin }
    store.dispatch({ kind: 'node.create', projectId: graph.projectId, type: mode === 'text' ? 'prompt' : 'generation', id: targetId, at: { x: cell.x, y: cell.y }, size: { w: cell.w, h: cell.h }, title, data }, createTx)
    store.dispatch({ kind: 'edge.connect', source: node.id, target: targetId }, createTx)
    createdAny = true
  })
  if (createdAny) await store.flush()
  const setTargetState = (targetId: string, state: RunTaskState | null) => {
    updateCanvasRunStates(graph.projectId, (prev) => { const next = new Map(prev); if (state === null) next.delete(targetId); else next.set(targetId, state); return next })
  }
  updateCanvasRunStates(graph.projectId, (prev) => { const next = new Map(prev); for (const { targetId } of targets.values()) next.set(targetId, { kind: 'queued' }); return next })
  const unsubscribe = store.subscribe(() => { if (!store.getSnapshot().nodes.some((item) => item.id === node.id)) runs.cancel(node.id) })
  await runs.start(node.id, originY, retry, {
    rows, tableId: table.id, totalSlots, cellSize, targets, concurrency: node.data.concurrency, signal,
    async execute(row, rowSignal) {
      const slot = targets.get(row.id)!
      const targetId = slot.targetId
      const prompt = concurrentPrompt(row.prompt, node.data.additionalPrompt)
      if (!prompt && !row.inputs.length) { const msg = '此行没有提示词或参考素材'; setTargetState(targetId, { kind: 'failed', error: concurrentErrorOf(msg), attempts: 1 }); throw new Error(msg) }
      if (rowSignal.aborted) { setTargetState(targetId, { kind: 'canceled' }); rowSignal.throwIfAborted() }
      if (!store.getSnapshot().nodes.some((item) => item.id === node.id)) { setTargetState(targetId, { kind: 'canceled' }); throw new Error('并发节点已删除') }
      if (!store.getSnapshot().nodes.some((item) => item.id === targetId)) { setTargetState(targetId, null); return }
      setTargetState(targetId, { kind: 'running', startedAt: Date.now() })
      if (mode === 'text') {
        try {
          const text = (await completeText({ channelId: generation.channelId, model: generation.model, subjectId: node.id, purpose: 'text', system: '', text: prompt || '按本行参考素材生成', inputs: row.inputs, params: webChatParamsOf(generation), signal: rowSignal })).trim()
          if (!text) throw new Error('渠道没有返回文本')
          const bytes = new TextEncoder().encode(text)
          const hash = await fingerprintBytes(bytes)
          rowSignal.throwIfAborted()
          const currentNodes = store.getSnapshot().nodes
          if (!currentNodes.some((item) => item.id === node.id)) throw new Error('并发节点已删除')
          if (!currentNodes.some((item) => item.id === targetId)) { setTargetState(targetId, null); return }
          store.dispatch({ kind: 'asset.put', asset: { hash, bytes, mime: 'text/plain', createdAt: Date.now(), projectId: graph.projectId } })
          store.dispatch({ kind: 'node.updateData', id: targetId, patch: { text, upstreamPromptLinked: false, textResult: { assetHash: hash } }, transient: true })
          await store.flush()
          setTargetState(targetId, null)
          return
        } catch (error) {
          setTargetState(targetId, rowSignal.aborted ? { kind: 'canceled' } : { kind: 'failed', error: concurrentErrorOf(errorTextOf(error)), attempts: 1 })
          throw error
        }
      }
      const plan = concurrentRowPlan(graph, source, row, originY, { targetId, slotIndex: slot.slotIndex, totalSlots, cellSize, precreated: true })
      const id = plan.tasks[0]?.concurrentOutput?.targetId
      if (!id) { const msg = '无法为此行规划生成请求'; setTargetState(targetId, { kind: 'failed', error: concurrentErrorOf(msg), attempts: 1 }); throw new Error(msg) }
      try {
        const result = await launch(plan, node.id, rowSignal)
        const updated = store.getSnapshot().nodes.find((item) => item.id === id)
        if (!updated || (updated.data as GenerationData).assetHash) { setTargetState(id, null); return }
        if (rowSignal.aborted) { setTargetState(id, { kind: 'canceled' }); rowSignal.throwIfAborted() }
        if (!result.ok) {
          const message = result.failures.map(({ message }) => message).join('；') || '生成未完成'
          setTargetState(id, { kind: 'failed', error: result.failures[0]?.error ?? concurrentErrorOf(message), attempts: 1 })
          throw new Error(message)
        }
        const state = canvasRunStatesOf(graph.projectId).get(id)
        const message = state?.kind === 'failed' ? describeError(state.error) : '渠道没有返回素材'
        if (state?.kind !== 'failed') setTargetState(id, { kind: 'failed', error: concurrentErrorOf(message), attempts: 1 })
        throw new Error(message)
      } catch (error) {
        if (rowSignal.aborted) setTargetState(id, { kind: 'canceled' })
        else if (canvasRunStatesOf(graph.projectId).get(id)?.kind !== 'failed') setTargetState(id, { kind: 'failed', error: concurrentErrorOf(errorTextOf(error)), attempts: 1 })
        throw error
      }
    },
  }).finally(() => {
    unsubscribe()
    updateCanvasRunStates(graph.projectId, (prev) => {
      let changed = false
      const next = new Map(prev)
      for (const { targetId } of targets.values()) {
        const cur = next.get(targetId)
        if (cur?.kind === 'queued' || cur?.kind === 'running') { next.set(targetId, { kind: 'canceled' }); changed = true }
      }
      return changed ? next : prev
    })
  })
}
