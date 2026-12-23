import type { CanvasExecutionApi } from '../../execution/CanvasExecutionProvider'
import type { AgentToolContext } from '../../agent/tools'
import { errText } from '../../agent/agentLoop'
import { agentRunOutcomeOf } from '../../agent/runOutcome'
import { runPreflightProblems } from '../../agent/runPreflight'
import { CanvasRunPreflightError } from '../../execution/canvasRunPreflight'
import { runWaves } from '../../../../domain/canvas/graph/runWaves'
import type { RunRecord } from '../../../../domain/canvas/model/runRecord'
import type { GenerationContextAsset } from '../../../../domain/canvas/model/node'
import type { ChannelStore } from '../../../../state/channel/channelStore'
import type { PlatformKit } from '../../../../platform/ports'
import type { CanvasStore } from '../../../../state/workbenches/canvas/store'
import type { AgentRunTask } from './agentRunTasks'
import {
  createAgentRunTasks,
  finishAgentRunTask,
  startAgentRunWave,
} from './agentRunTasks'

export interface AgentCanvasRunDeps {
  store: Pick<CanvasStore, 'getSnapshot' | 'flush'>
  execution: Pick<CanvasExecutionApi, 'runNode'> & Partial<Pick<CanvasExecutionApi, 'runGroup'>>
  channels: Pick<ChannelStore, 'getState' | 'protocolCatalog'>
  platform: Pick<PlatformKit, 'storage'>
  contextAssets: readonly GenerationContextAsset[]
  setRunTasksFor(
    sessionId: string,
    update:
      | AgentRunTask[]
      | ((current: AgentRunTask[]) => AgentRunTask[]),
  ): void
}

export function agentCanvasFailureText(error: unknown): string {
  return errText(error)
}

type AgentRunNodesResult = Awaited<ReturnType<AgentToolContext['runNodes']>>

/**
 * 按依赖波次并发运行画布节点，并以持久 RunRecord 对账。
 *
 * 这个函数负责副作用顺序：preflight -> 同波并发 -> store.flush -> 读新记录。
 * 任何地方都不能因为“没查到记录”而重发付费请求。
 */
export async function runAgentCanvasNodes(
  deps: AgentCanvasRunDeps,
  input: {
    sessionId: string
    nodeIds: readonly string[]
    signal?: AbortSignal
  },
): Promise<AgentRunNodesResult> {
  const { store, execution, channels, platform, setRunTasksFor } = deps
  const { sessionId, nodeIds: ids, signal } = input
  const titleOf = (id: string): string => {
    const node = store.getSnapshot().nodes.find((item) => item.id === id)
    const data = (node?.data ?? {}) as { title?: unknown }
    return (
      (node?.title ?? '').trim() ||
      (typeof data.title === 'string' ? data.title.trim() : '')
    )
  }
  const preflightFailureText = (problem: string): string =>
    problem.includes('无法运行：')
      ? problem.slice(problem.indexOf('无法运行：') + '无法运行：'.length)
      : problem

  const initial = store.getSnapshot()
  const edges = initial.edges
  const waves = runWaves(ids, edges)
  const failed = new Set<string>()
  setRunTasksFor(
    sessionId,
    createAgentRunTasks(
      ids.map((id) => ({
        nodeId: id,
        title: titleOf(id) || id,
      })),
    ),
  )
  const out: AgentRunNodesResult = []
  for (const wave of waves) {
    setRunTasksFor(sessionId, (current) => startAgentRunWave(current, wave))
    const projectId = store.getSnapshot().projectId
    const beforeRows = (await platform.storage.query('runRecords', {
      projectId,
    })) as unknown as RunRecord[]
    const beforeIds = new Set(beforeRows.map((record) => record.id))
    const thrown = await Promise.all(
      wave.map(async (id) => {
        const blocked = edges.some((edge) => edge.target === id && failed.has(edge.source))
        const problem = signal?.aborted || projectId !== initial.projectId ? '任务已取消' : blocked ? '上游任务失败，跳过此节点' : runPreflightProblems(
          [id],
          store.getSnapshot(),
          channels.getState().channels,
          channels.protocolCatalog(),
        )[0]
        if (problem) {
          setRunTasksFor(sessionId, (current) =>
            finishAgentRunTask(current, id, {
              ok: false,
              error: preflightFailureText(problem),
            }),
          )
          return {
            nodeId: id,
            ok: false,
            error: preflightFailureText(problem),
          }
        }
        try {
          const launched = await execution.runNode(id, {
            signal,
            ...(deps.contextAssets.length > 0
              ? { contextAssets: deps.contextAssets }
              : {}),
          })
          if (launched?.ok === false) return { nodeId: id, error: '节点未成功启动' }
          return {
            nodeId: id,
            targetNodeIds:
              launched?.ok === true ? launched.executedNodeIds : [],
          }
        } catch (error) {
          const message = agentCanvasFailureText(error)
          setRunTasksFor(sessionId, (current) =>
            finishAgentRunTask(current, id, {
              ok: false,
              error: message,
            }),
          )
          if (error instanceof CanvasRunPreflightError) {
            return { nodeId: id, error: message }
          }
          // 付费执行已经可能开始时，未知异常不能吞成“确定失败”交给模型重试。
          throw error
        }
      }),
    )
    await store.flush()
    let outcomes: ReturnType<typeof agentRunOutcomeOf>[] = []
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const afterRows = (await platform.storage.query('runRecords', {
        projectId,
      })) as unknown as RunRecord[]
      outcomes = wave.map((id, index) => {
        const failure = thrown[index]
        const launched =
          failure && 'targetNodeIds' in failure
            ? failure
            : null
        const fallbackProblem = failure
          && !('targetNodeIds' in failure)
          ? undefined
          : runPreflightProblems(
              [id],
              store.getSnapshot(),
              channels.getState().channels,
              channels.protocolCatalog(),
            )[0]
        const base =
          (failure && !('targetNodeIds' in failure)
            ? { nodeId: id, ok: false, error: failure.error }
            : null) ??
          agentRunOutcomeOf(
            afterRows,
            id,
            beforeIds,
            fallbackProblem
              ? preflightFailureText(fallbackProblem)
              : undefined,
            launched?.targetNodeIds,
          )
        const title = titleOf(id)
        return title ? { ...base, title } : base
      })
      if (
        !outcomes.some((outcome) =>
          outcome.error?.includes('没有留下记录'),
        )
      ) {
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    for (const outcome of outcomes) {
      if (!outcome.ok) failed.add(outcome.nodeId)
      setRunTasksFor(sessionId, (current) =>
        finishAgentRunTask(current, outcome.nodeId, {
          ok: outcome.ok,
          ...(outcome.error ? { error: outcome.error } : {}),
        }),
      )
    }
    out.push(...outcomes)
  }
  return out
}

/** 整组原地并发运行并对账 RunRecord（自动跳过纯静态提示词，绝不产生空壳节点）。 */
export async function runAgentCanvasGroup(
  deps: AgentCanvasRunDeps,
  input: {
    sessionId: string
    memberIds: readonly string[]
    executableNodeIds: readonly string[]
    signal?: AbortSignal
  },
): Promise<AgentRunNodesResult> {
  const { store, execution, platform, setRunTasksFor } = deps
  const { sessionId, memberIds, executableNodeIds } = input
  if (!execution.runGroup) {
    return executableNodeIds.map((nodeId) => ({
      nodeId,
      ok: false,
      error: '当前画布未接入整组并发执行能力',
    }))
  }
  const titleOf = (id: string): string =>
    (store.getSnapshot().nodes.find((item) => item.id === id)?.title ?? '').trim()
  setRunTasksFor(
    sessionId,
    createAgentRunTasks(executableNodeIds.map((id) => ({ nodeId: id, title: titleOf(id) || id }))),
  )
  setRunTasksFor(sessionId, (current) => startAgentRunWave(current, [...executableNodeIds]))
  const projectId = store.getSnapshot().projectId
  const beforeRows = (await platform.storage.query('runRecords', { projectId })) as unknown as RunRecord[]
  const beforeIds = new Set(beforeRows.map((record) => record.id))
  try {
    await execution.runGroup(memberIds)
  } catch (error) {
    const message = agentCanvasFailureText(error)
    for (const id of executableNodeIds) {
      setRunTasksFor(sessionId, (current) => finishAgentRunTask(current, id, { ok: false, error: message }))
    }
    if (error instanceof CanvasRunPreflightError) {
      return executableNodeIds.map((nodeId) => ({ nodeId, title: titleOf(nodeId) || undefined, ok: false, error: message }))
    }
    throw error
  }
  await store.flush()
  const afterRows = (await platform.storage.query('runRecords', { projectId })) as unknown as RunRecord[]
  const outcomes = executableNodeIds.map((id) => {
    const base = agentRunOutcomeOf(afterRows, id, beforeIds, undefined, [id])
    const title = titleOf(id)
    setRunTasksFor(sessionId, (current) =>
      finishAgentRunTask(current, id, { ok: base.ok, ...(base.error ? { error: base.error } : {}) }),
    )
    return title ? { ...base, title } : base
  })
  return outcomes
}

const inFlight = new WeakMap<AgentCanvasRunDeps['store'], Set<string>>()

/** Only for confirmed built-in Agent turns without an active plan. Preserve the existing execution path. */
export async function queueAgentCanvasNodes(
  deps: AgentCanvasRunDeps,
  input: Parameters<typeof runAgentCanvasNodes>[1],
): Promise<AgentRunNodesResult> {
  const graph = deps.store.getSnapshot()
  const active = inFlight.get(deps.store) ?? new Set<string>()
  inFlight.set(deps.store, active)
  const ids = [...new Set(input.nodeIds)]
  if (input.signal?.aborted || ids.some(id => active.has(id))) {
    return ids.map(nodeId => ({ nodeId, ok: false, error: input.signal?.aborted ? '生成已取消' : '任务中有节点正在生成，本次未重复提交' }))
  }
  const problems = runPreflightProblems(ids, graph, deps.channels.getState().channels, deps.channels.protocolCatalog())
  if (problems.length) return ids.map(nodeId => ({ nodeId, ok: false, error: problems[0] }))
  ids.forEach(id => active.add(id))
  void runAgentCanvasNodes(deps, { ...input, nodeIds: ids }).catch(error => {
    const reason = agentCanvasFailureText(error)
    deps.setRunTasksFor(input.sessionId, current => current.map(t =>
      ids.includes(t.nodeId) && (t.status === 'running' || t.status === 'queued')
        ? { ...t, status: 'failed', finishedAt: Date.now(), error: reason }
        : t))
  }).finally(() => ids.forEach(id => active.delete(id)))
  return ids.map(nodeId => ({ nodeId, title: graph.nodes.find(n => n.id === nodeId)?.title,
    ok: true, background: true, started: true }))
}
