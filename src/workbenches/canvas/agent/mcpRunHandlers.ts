import type { CanvasStore } from '../../../state/workbenches/canvas/store'
import { runWaves } from '../../../domain/canvas/graph/runWaves'
import { asAppError, errorTextOf, type AppError } from '../../../shared/result'
import type { CanvasExecutionApi } from '../execution/CanvasExecutionProvider'
import { updateCanvasRunStates } from '../execution/canvasRunState'
import { resolveGroupRunTargets, stopCanvasRunsInExecution } from './agentGroupTools'
import { runFromNodeIds } from './tools'

export interface McpRunContext {
  store: CanvasStore
  execution?: CanvasExecutionApi
}

export const MCP_RUN_TOOL_NAMES = new Set<string>(['runNode', 'runFrom', 'runGroup', 'stopRun'])

const RUN_STARTED_HINT =
  '任务已在后台启动，请间隔调用 getRunStatus 或 readGraph 轮询进度，切勿重复调用 runNode / runFrom / runGroup'
const RUN_ALREADY_RUNNING_HINT = '目标节点正在生成中，请直接用 getRunStatus 或 readGraph 查询进度'

const inFlightMcpRuns = new Set<string>()
const runKeyOf = (projectId: string, nodeId: string) => `${projectId}:${nodeId}`

export function resetMcpInFlightRunsForTests(): void {
  inFlightMcpRuns.clear()
}

function isNodeBusy(projectId: string, nodeId: string, execution: CanvasExecutionApi): boolean {
  if (inFlightMcpRuns.has(runKeyOf(projectId, nodeId))) return true
  const state = execution.nodeStateOf(nodeId) ?? execution.nodeStates.get(nodeId)
  return state?.kind === 'running' || state?.kind === 'queued'
}

function clearInFlightKeys(projectId: string, nodeIds?: readonly string[]): void {
  if (!nodeIds) {
    const prefix = `${projectId}:`
    for (const key of [...inFlightMcpRuns]) if (key.startsWith(prefix)) inFlightMcpRuns.delete(key)
    return
  }
  for (const id of nodeIds) inFlightMcpRuns.delete(runKeyOf(projectId, id))
}

function launchBackgroundRun(
  projectId: string,
  nodeIds: readonly string[],
  store: CanvasStore,
  run: () => Promise<unknown>,
): void {
  for (const id of nodeIds) inFlightMcpRuns.add(runKeyOf(projectId, id))
  const handleError = (error: unknown) => {
    const msg = errorTextOf(error)
    const appError: AppError = asAppError(error) ?? { kind: 'validation', field: 'execution', reason: msg }
    updateCanvasRunStates(projectId, (prev) => {
      const next = new Map(prev)
      for (const id of nodeIds) {
        if (next.get(id)?.kind !== 'succeeded') {
          next.set(id, { kind: 'failed', error: appError, attempts: 1 })
        }
      }
      return next
    })
    store.notify(`后台生成启动失败：${msg}`, 'error')
  }
  try {
    void Promise.resolve(run()).catch(handleError).finally(() => clearInFlightKeys(projectId, nodeIds))
  } catch (error) {
    handleError(error)
    clearInFlightKeys(projectId, nodeIds)
  }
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
      const busyIds = nodeIds.filter((id) => isNodeBusy(graph.projectId, id, execution))
      if (busyIds.length > 0) {
        return {
          ok: true,
          status: 'already_running',
          ...(nodeIds.length === 1 ? { nodeId: nodeIds[0] } : {}),
          nodeIds: busyIds,
          hint: RUN_ALREADY_RUNNING_HINT,
        }
      }
      const inPlace = args.inPlace === true
      launchBackgroundRun(graph.projectId, nodeIds, store, async () => {
        await Promise.all(nodeIds.map((id) => execution.runNode(id, { inPlace })))
      })
      return {
        ok: true,
        status: 'started',
        ...(nodeIds.length === 1 ? { nodeId: nodeIds[0] } : {}),
        nodeIds,
        hint: RUN_STARTED_HINT,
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
      launchBackgroundRun(graph.projectId, resolved.ids, store, async () => {
        for (const wave of waves) {
          await Promise.all(wave.map((id) => execution.runNode(id)))
        }
      })
      return { ok: true, status: 'started', nodeIds: resolved.ids, hint: RUN_STARTED_HINT }
    }

    case 'runGroup': {
      const resolved = resolveGroupRunTargets(graph, args)
      if (!resolved.ok) return { ok: false, error: resolved.error, problems: resolved.problems }
      const { groupId, memberIds, executableNodeIds, skippedStaticPromptIds } = resolved.resolved
      const busyIds = executableNodeIds.filter((id) => isNodeBusy(graph.projectId, id, execution))
      if (busyIds.length > 0) {
        return {
          ok: true,
          status: 'already_running',
          groupId,
          memberIds,
          nodeIds: busyIds,
          hint: RUN_ALREADY_RUNNING_HINT,
        }
      }
      launchBackgroundRun(graph.projectId, executableNodeIds, store, () => execution.runGroup(memberIds))
      return {
        ok: true,
        status: 'started',
        groupId,
        memberIds,
        nodeIds: executableNodeIds,
        ...(skippedStaticPromptIds.length > 0 ? { skippedStaticPromptIds } : {}),
        hint: RUN_STARTED_HINT,
      }
    }

    case 'stopRun': {
      const res = stopCanvasRunsInExecution(graph, execution, args)
      if (res.stopped === 'all') clearInFlightKeys(graph.projectId)
      else clearInFlightKeys(graph.projectId, res.stoppedNodeIds)
      return { ok: true, ...res }
    }

    default:
      return { ok: false, error: `未知的运行控制工具：${tool}` }
  }
}
