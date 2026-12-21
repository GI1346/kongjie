import { createContext, useContext } from 'react'
import type { GenerationContextAsset } from '../../../domain/canvas/model/node'
import type { RunRecord } from '../../../domain/canvas/model/runRecord'
import type { RunTaskState } from '../../../features/shared/execution/runEngine'
import type { CanvasTextRequest } from './provider/textExecution'
import type { CanvasRunLaunchResult } from './canvasRunPreflight'

export interface CanvasExecutionApi {
  /** 单点生成（R / 面板 / 右键「生成」）；alt = `Alt+R`（保留旧内容，拓扑方向铺新下游） */
  /**
   * 跑一个节点。
   *
   * - `alt`：**再抽一张** —— 保留原有节点，另铺一个承载节点（画布上的 ⇧/Alt 生成）。
   * - `inPlace`：**原地替换** —— 产物写回源节点自己（电商结果的「原地换掉」，对账 #413）。
   *   只在这条计划一共一次调用时生效（N>1 会互相覆盖，见 `buildRunPlan` 的说明）。
   */
  runNode(
    nodeId: string,
    opts?: {
      alt?: boolean
      retryFailed?: boolean
      inPlace?: boolean
      strictChannel?: boolean
      signal?: AbortSignal
      contextAssets?: readonly GenerationContextAsset[]
    },
  ): Promise<CanvasRunLaunchResult | undefined>
  /** 把一个分组的成员作为一个子图规划并运行；不会逐节点绕过上游依赖。 */
  runGroup(memberIds: readonly string[]): Promise<void>
  /** Cancel only the active plan(s) attached to this node. */
  cancel(nodeId: string): void
  nodeStateOf(nodeId: string): RunTaskState | undefined
  /**
   * 全部节点状态（按项目维度）。
   *
   * 给自己人**按状态对账**用：执行失败是**记在状态里**的，不一定抛异常 ——
   * 只看 `try/catch` 会把「图没出成」报成成功，用户拿不到任何原因
   * （用户 2026-10-06 第七批 #188：「有图片失败了没有给我报错原因」）。
   */
  nodeStates: ReadonlyMap<string, RunTaskState>
  isRunning: boolean
  /** 追加 RunRecord（runEngine 之外的写入方，如版本恢复）并同步版本计数（§6.21） */
  appendRecord(record: RunRecord): Promise<void>
  /**
   * 文本 LLM 单次调用（提示词节点「优化 / 翻译 / 反推」，§6.7）。从渠道解析适配器并调 completeText
   *
   * `inputs` 是可带可不带：优化 / 翻译只处理文本，反推必须带上游图片素材——
   * 图若进不了这个请求，「上游图片送进 LLM」就永远只是界面上画了条线而已。
   */
  completeText(req: CanvasTextRequest): Promise<string>
}

export const CanvasExecutionContext = createContext<CanvasExecutionApi | null>(null)

export function useCanvasExecution(): CanvasExecutionApi {
  const v = useContext(CanvasExecutionContext)
  if (!v) throw new Error('CanvasExecutionProvider 未挂载')
  return v
}
