import type { GenerationContextAsset } from '../../../../domain/canvas/model/node'
import type {
  ExtractDeps,
  ExtractInput,
} from '../../../../features/canvas/extractSelection'
import type {
  SplitDeps,
  SplitInput,
} from '../../../../features/canvas/splitToGrid'
import type { AgentToolContext } from '../../agent/tools'
import { resolveGroupRunTargets, stopCanvasRunsInExecution } from '../../agent/agentGroupTools'
import type { CanvasExecutionApi } from '../../execution/CanvasExecutionProvider'
import type { AgentCanvasRunDeps } from './agentCanvasRun'
import { imageContextAssets } from './agentToolContextAssets'

type RunNodes = NonNullable<AgentToolContext['runNodes']>
type RunGroup = NonNullable<AgentToolContext['runGroup']>
type StopRun = NonNullable<AgentToolContext['stopRun']>
type SliceImage = NonNullable<AgentToolContext['sliceImage']>
type SplitGrid = NonNullable<AgentToolContext['splitGrid']>

export interface AgentToolCanvasOpsInput {
  sessionId: string
  store: ExtractDeps['store']
  platform: ExtractDeps['platform']
  execution: AgentCanvasRunDeps['execution'] & Partial<Pick<CanvasExecutionApi, 'cancel' | 'nodeStates'>>
  channels: AgentCanvasRunDeps['channels']
  setRunTasksFor: AgentCanvasRunDeps['setRunTasksFor']
  runCanvasNodes: (
    deps: AgentCanvasRunDeps,
    input: {
      sessionId: string
      nodeIds: readonly string[]
      signal?: AbortSignal
    },
  ) => ReturnType<RunNodes>
  runCanvasGroup?: (
    deps: AgentCanvasRunDeps,
    input: {
      sessionId: string
      memberIds: readonly string[]
      executableNodeIds: readonly string[]
      signal?: AbortSignal
    },
  ) => ReturnType<RunGroup>
  cropAsset: (
    deps: ExtractDeps,
    input: ExtractInput,
  ) => ReturnType<SliceImage>
  extractSelection: (
    deps: ExtractDeps,
    input: ExtractInput,
  ) => ReturnType<SliceImage>
  splitNodeToGrid: (
    deps: SplitDeps,
    input: SplitInput,
  ) => ReturnType<SplitGrid>
  /**
   * 调用时现取：工具可能等到用户点「批准」才执行，那一刻的上下文素材才是对的。
   */
  getContextAssets: () =>
    | readonly GenerationContextAsset[]
    | null
    | undefined
}

export interface AgentToolCanvasOps {
  runNodes: RunNodes
  runGroup?: RunGroup
  stopRun?: StopRun
  sliceImage: SliceImage
  splitGrid: SplitGrid
}

/**
 * 工具层的三个画布副作用端口：跑节点、裁剪/提取选区、宫格切分。
 *
 * 两条不变量（改这里前先看 `agentToolCanvasOps.test.ts`）：
 * 1. `runNodes` 的上下文素材**只留图片**，且与 `contextAssetsForGenerated`
 *    共用 `imageContextAssets` 同一条规则 —— 两处各写一遍就会出现
 *    「跑的时候带了图、建节点时却不带」这种没人报得出来的哑分歧。
 * 2. `signal` 原样透传：丢了它，停止按钮对"跑节点"就无效，任务停不下来还继续扣费。
 */
export function createAgentToolCanvasOps(
  input: AgentToolCanvasOpsInput,
): AgentToolCanvasOps {
  return {
    runNodes: (ids, signal) =>
      input.runCanvasNodes(
        {
          store: input.store,
          execution: input.execution,
          channels: input.channels,
          platform: input.platform,
          contextAssets: imageContextAssets(input.getContextAssets()),
          setRunTasksFor: input.setRunTasksFor,
        },
        {
          sessionId: input.sessionId,
          nodeIds: ids,
          ...(signal ? { signal } : {}),
        },
      ),
    ...(input.runCanvasGroup
      ? {
          runGroup: (memberIds: readonly string[], signal?: AbortSignal) => {
            const resolved = resolveGroupRunTargets(input.store.getSnapshot(), { memberIds })
            const executableNodeIds = resolved.ok ? resolved.resolved.executableNodeIds : []
            return input.runCanvasGroup!(
              {
                store: input.store,
                execution: input.execution,
                channels: input.channels,
                platform: input.platform,
                contextAssets: imageContextAssets(input.getContextAssets()),
                setRunTasksFor: input.setRunTasksFor,
              },
              {
                sessionId: input.sessionId,
                memberIds,
                executableNodeIds,
                ...(signal ? { signal } : {}),
              },
            )
          },
        }
      : {}),
    ...(input.execution.cancel && input.execution.nodeStates
      ? {
          stopRun: (args: { nodeId?: string; groupId?: string }) =>
            stopCanvasRunsInExecution(
              input.store.getSnapshot(),
              { cancel: input.execution.cancel!, nodeStates: input.execution.nodeStates! },
              args,
            ),
        }
      : {}),
    sliceImage: (nodeId, mode, rect, ratio) => {
      const run =
        mode === 'crop' ? input.cropAsset : input.extractSelection
      return run(
        { platform: input.platform, store: input.store },
        { nodeId, rect, ...(ratio ? { ratio } : {}) },
      )
    },
    splitGrid: (nodeId, rows, cols) =>
      input.splitNodeToGrid(
        { platform: input.platform, store: input.store },
        { nodeId, rows, cols },
      ),
  }
}
