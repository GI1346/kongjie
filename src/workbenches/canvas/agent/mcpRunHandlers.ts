import type { CanvasStore } from '../../../state/workbenches/canvas/store'
import { runWaves } from '../../../domain/canvas/graph/runWaves'
import { asAppError, errorTextOf, type AppError } from '../../../shared/result'
import type { CanvasExecutionApi } from '../execution/CanvasExecutionProvider'
import { updateCanvasRunStates } from '../execution/canvasRunState'
import { stopCanvasRunsInExecution } from './agentGroupTools'
import { runFromNodeIds } from './tools'

export interface McpRunContext {
  store: CanvasStore
  execution?: CanvasExecutionApi
}

export const MCP_RUN_TOOL_NAMES = new Set<string>(['runNode', 'runFrom', 'stopRun'])

const RUN_STARTED_HINT =
  '任务已在后台启动，请间隔调用 getRunStatus 或 readGraph 轮询进度，切勿重复调用 runNode / runFrom'
const RUN_ALREADY_RUNNING_HINT = '目标节点正在生成中，请直接用 getRunStatus 或 readGraph 查询进度'

const inFlightMcpRuns = new Map<string, AbortController>()
const runKeyOf = (projectId: string, nodeId: string) => `${projectId}:${nodeId}`

export function resetMcpInFlightRunsForTests(): void {
  inFlightMcpRuns.clear()
}

function isNodeBusy(projectId: string, nodeId: string, execution: CanvasExecutionApi): boolean {
  if (inFlightMcpRuns.has(runKeyOf(projectId, nodeId))) return true
  const state = execution.nodeStateOf(nodeId) ?? execution.nodeStates.get(nodeId)
  return state?.kind === 'running' || state?.kind === 'queued'
}

/** 每个节点各自持有取消句柄，包含尚未开始的下游。互不依赖的节点同时派发。 */
async function launchBackgroundRun(
  waves: string[][],
  store: CanvasStore,
  execution: CanvasExecutionApi,
  inPlace = false,
): Promise<void> {
  const { projectId, edges } = store.getSnapshot()
  const blocked = new Set<string>()
  const controllers = new Map<string, AbortController>()
  for (const id of waves.flat()) {
    const controller = new AbortController()
    controllers.set(id, controller)
    inFlightMcpRuns.set(runKeyOf(projectId, id), controller)
  }

  async function runOne(id: string) {
    const { signal } = controllers.get(id)!
    try {
      if (signal.aborted || edges.some(edge => edge.target === id && blocked.has(edge.source))) {
        blocked.add(id)
        updateCanvasRunStates(projectId, prev => new Map(prev).set(id, { kind: 'canceled' }))
        return
      }
      const result = await execution.runNode(id, { inPlace, strictChannel: true, signal })
      if (signal.aborted || (result && (!result.ok || result.incomplete))) blocked.add(id)
    } catch (error) {
      blocked.add(id)
      if (signal.aborted) return
      const msg = errorTextOf(error)
      const appError: AppError = asAppError(error) ?? { kind: 'validation', field: 'execution', reason: msg }
      updateCanvasRunStates(projectId, prev => new Map(prev).set(id, { kind: 'failed', error: appError, attempts: 1 }))
      store.notify(`后台生成启动失败：${msg}`, 'error')
    } finally {
      const key = runKeyOf(projectId, id)
      if (inFlightMcpRuns.get(key)?.signal === signal) inFlightMcpRuns.delete(key)
    }
  }

  for (const wave of waves) await Promise.all(wave.map(runOne))
}

const asObj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim()) : []

export async function executeMcpRunTool(
  tool: string,
  rawArgs: unknown,
  ctx: McpRunContext,
): Promise<unknown> {
  if (!ctx.execution) return { ok: false, error: '画布执行引擎尚未就绪' }
  const args = asObj(rawArgs)
  const store = ctx.store
  const graph = store.getSnapshot()
  const execution = ctx.execution

  switch (tool) {
    case 'runNode': {
      const nodeIds = [...new Set([...strList(args.nodeIds), ...(str(args.nodeId) ? [str(args.nodeId)] : [])])]
      if (nodeIds.length === 0) return { ok: false, error: '缺少 nodeId 或 nodeIds' }
      const missing = nodeIds.filter((id) => !graph.nodes.some((n) => n.id === id))
      if (missing.length > 0) return { ok: false, error: `节点不存在：${missing.join('、')}` }
      const busyIds = nodeIds.filter(id => isNodeBusy(graph.projectId, id, execution))
      const ready = nodeIds.filter(id => !busyIds.includes(id))
      if (ready.length) void launchBackgroundRun([ready], store, execution, args.inPlace === true)
      return {
        ok: true,
        status: ready.length ? 'started' : 'already_running',
        ...(nodeIds.length === 1 ? { nodeId: nodeIds[0] } : {}),
        nodeIds: ready.length ? ready : busyIds,
        ...(ready.length && busyIds.length ? { alreadyRunningIds: busyIds } : {}),
        hint: ready.length ? RUN_STARTED_HINT : RUN_ALREADY_RUNNING_HINT,
      }
    }

    case 'runFrom': {
      const starts = [...new Set([...strList(args.nodeIds), ...(str(args.nodeId) ? [str(args.nodeId)] : [])])]
      const resolved = runFromNodeIds(store, starts)
      if (!resolved.ok) return { ok: false, error: resolved.problems.join('；'), problems: resolved.problems }
      const busyIds = resolved.ids.filter((id) => isNodeBusy(graph.projectId, id, execution))
      if (busyIds.length > 0) {
        return { ok: true, status: 'already_running', nodeIds: busyIds, hint: RUN_ALREADY_RUNNING_HINT }
      }
      const waves = runWaves(resolved.ids, graph.edges)
      void launchBackgroundRun(waves, store, execution)
      return { ok: true, status: 'started', nodeIds: resolved.ids, hint: RUN_STARTED_HINT }
    }

    case 'stopRun': {
      const res = stopCanvasRunsInExecution(graph, execution, args)
      if (res.stopped === 'all') {
        const prefix = graph.projectId + ':'
        for (const [key, controller] of inFlightMcpRuns) {
          if (!key.startsWith(prefix)) continue
          controller.abort()
          const id = key.slice(prefix.length)
          if (!res.stoppedNodeIds.includes(id)) res.stoppedNodeIds.push(id)
        }
      } else {
        for (const id of res.stoppedNodeIds) inFlightMcpRuns.get(runKeyOf(graph.projectId, id))?.abort()
      }
      return { ok: true, ...res }
    }

    default:
      return { ok: false, error: `未知的运行控制工具：${tool}` }
  }
}
