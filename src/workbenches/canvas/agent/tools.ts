import { seriesAnchorProblems } from '../../../domain/agent/seriesAnchors'
import {
  alignGenerationMode,
  type AgentNodeType,
  type AgentPlan,
} from '../../../domain/agent/plan'
import type { CanvasStore } from '../../../state/workbenches/canvas/store'
import type { GenerationContextAsset } from '../../../domain/canvas/model/node'
import type { Channel } from '../../../domain/project/channel'
import type { Rect } from '../../../domain/agent/landing'
import type { AppError } from '../../../shared/result'
import { downstreamOf } from '../../../domain/canvas/graph/upstreamOf'
import { canBuildRequest } from '../../../features/canvas/execution/buildRunPlan'
import { lightboxSourceRectForNode } from '../../../features/canvas/lightboxSourceRect'
import { applyAgentPlan } from './applyAgentPlan'
import { generationLandingProblems } from './agentPlanLandingAudit'
import { discoverAgentTools } from './toolCatalog'
import type { AgentRunOutcome } from './runOutcome'
import { createId } from '../../../shared/id'
import { placeNodeWithoutOverlap } from './agentGeometry'
import {
  arrangeNodesInStore,
  compareNodesInStore,
  deleteEdgesInStore,
  deleteNodesInStore,
  expectedModelCategoryOfNode,
  moveNodesInStore,
  renameNodeInStore,
  resizeNodesInStore,
} from './agentCanvasMutationTools'
import { applyCanvasBatchInStore } from './agentBatchMutationTools'
import { verifyMutationPrecondition } from '../../../domain/agent/mutationSafety'
import { planProblems } from './agentPlanGate'
import { generationRatioProblems } from './agentGenerationConstraints'
import {
  guardGenerationPlan,
  referenceAnalysisBlockedProblems,
} from './agentConfirmedPlanGuards'
import {
  memoryCandidateProblems,
  normalizeMemoryCandidate,
  type MemoryCandidate,
} from '../../../domain/shared/memoryOrganizer'
import type { VisualReviewResult } from '../../../domain/agent/visualReview'
import type { ReferenceCurationResult } from '../../../domain/project/referenceCuration'
import { readPageUrlOf, researchDesignArgsOf } from './agentToolArgs'
import {
  approveAgentTaskPlanReview,
  markAgentTaskPlanResultsReady,
  normalizeTaskPlanProposal,
  updateAgentTaskPlanStep,
  type AgentTaskPlan,
} from '../../../domain/agent/taskPlan'
import {
  formatEnabledModelCapabilitiesSummary,
  normalizeAgentPlanParams,
  normalizeAgentUpdatePatch,
} from './agentParamContract'
import { manageGroupsInStore, resolveGroupRunTargets } from './agentGroupTools'
import {
  asRecord,
  asStringArray,
  readAssetInfo,
  readGraphSummary,
  readOperationResult,
  readResults,
} from './canvasReadTools'
export {
  AGENT_TOOLS,
  agentToolsForCapabilities,
  agentToolsForRequestMode,
  discoverAgentTools,
  type AgentCapabilityDiscovery,
} from './toolCatalog'
export {
  summarizeGraph,
  readGraphSummary,
  readAssetInfo,
  readResults,
  type GraphSummary,
} from './canvasReadTools'
export { planProblems, promptlessGenerationProblems } from './agentPlanGate'

export interface AgentToolContext {
  store: CanvasStore
  /** 记忆候选的默认目标；Agent 无权改当前项目 / 会话。 */
  memoryContext?: {
    workbench: 'canvas' | 'ecommerce' | 'storyboard'
    projectId: string
    sessionId?: string
  }
  /** 任务计划由会话仓储持有；工具层只经这个端口读写。 */
  taskPlan?: {
    get: () => Promise<AgentTaskPlan | undefined>
    save: (plan: AgentTaskPlan) => Promise<AgentTaskPlan | null>
  }
  /** 新节点的落点（§6：优先视口中心偏左） */
  origin: { x: number; y: number }
  /** 当前可见画布的世界矩形；用于把整组新节点居中。 */
  viewportWorld?: Rect
  /** 跑节点 —— 由执行层注入：agent 自己不直接发渠道请求 */
  runNodes: (
    nodeIds: string[],
    signal?: AbortSignal,
  ) => Promise<AgentRunOutcome[]>
  /** 整组原地并发执行；自动跳过纯静态提示词、绝不产生空壳节点。 */
  runGroup?: (
    memberIds: readonly string[],
    signal?: AbortSignal,
  ) => Promise<AgentRunOutcome[]>
  /** 停止指定节点 / 分组 / 全部运行中任务。 */
  stopRun?: (input: { nodeId?: string; groupId?: string }) => { stopped: string; stoppedNodeIds: string[] }
  /** 当前已启用渠道列表（脱敏读取能力与参数校验，复用 mcpParamResolver）。 */
  enabledChannels?: () => readonly Channel[]
  /** Agent 回合取消信号；确认后执行的付费/写操作也必须跟随停止。 */
  signal?: AbortSignal
  /** 把本轮 applyPlan 产生的 localId 别名解析成真实节点 id（确定性兜底） */
  resolveNodeIds?: (nodeIds: readonly string[]) => string[]
  /** 当前选中的节点 —— `readGraph` 的 `selection` 范围要用；不给就按全图算 */
  selectedIds?: () => readonly string[]
  /**
   * 用户这次是不是「多张图各自一条流程」（见 `expectsPerImageFlows`）。
   *
   * 用户 2026-10-06 第七批 #183：「明明是单独的两个需求他给我替换成了一个需求」。
   * 提示词里已经写了硬约束，这里再做一道**确定性检查** —— 不靠模型自觉。
   */
  perImage?: boolean
  /** 用户本轮明确要求整组图片统一使用的比例。 */
  uniformImageRatio?: string
  /** 本任务按电商视觉交付检查共同锚点与文字层级。 */
  ecommerceArtDirection?: boolean
  /** 用户明确要求电商文字排版。 */
  ecommerceTypographyRequired?: boolean
  /** 显式参考分析失败时禁止创建计划与运行生成。 */
  referenceAnalysisBlockedIds?: readonly string[]
  /** 新建节点默认数据（与手建节点同源，由界面层注入）。 */
  defaultsForNewNode?: (
    types: readonly AgentNodeType[],
  ) => Promise<Partial<Record<AgentNodeType, Record<string, unknown>>>>
  /** 按节点 mode 选取的图片 / 视频生成配方。 */
  recipeForGenerated?: (
    type: AgentNodeType,
    node: { data: Record<string, unknown> },
  ) => { channelId: string; model: string } | undefined
  /** 本轮用户明确 @ 的图片 / 视频模型（优先于参考图继承值）。 */
  explicitRecipeForGenerated?: (
    type: AgentNodeType,
    node: { data: Record<string, unknown> },
  ) => { channelId: string; model: string } | undefined
  /** 当前项目套件里带角色的图片；只写入新建生成节点。 */
  contextAssetsForGenerated?: (
    type: AgentNodeType,
    node: { data: Record<string, unknown> },
  ) => readonly GenerationContextAsset[] | undefined
  /** 逻辑模型 → 能提供它的渠道。 */
  channelIdForModel?: (model: string) => string | undefined
  /** 当前画布选中节点使用的模型（按类别）。 */
  selectedModelOf?: (kind: 'image' | 'video') => string
  /** 模型名 → 类别（image / video / chat）。 */
  categoryOfModel?: (model: string) => 'image' | 'video' | 'chat' | undefined
  /** 像素级裁剪 / 提取选区；由画布宿主注入，工具层不碰 AssetPort 与 Canvas。 */
  sliceImage?: (
    nodeId: string,
    mode: 'extract' | 'crop',
    rect: { x: number; y: number; w: number; h: number },
    ratio?: string,
  ) => Promise<{ ok: boolean; nodeId?: string; reason?: string }>
  /** 宫格切分；由画布宿主注入。 */
  splitGrid?: (
    nodeId: string,
    rows: number,
    cols: number,
  ) => Promise<{ ok: boolean; nodeIds?: string[]; reason?: string }>
  rememberMemory?: (
    candidate: MemoryCandidate,
  ) => Promise<{ ok: boolean; memoryId?: string; text?: string; reason?: string }>
  /** 只读视觉验收；由界面层注入真实视觉模型与素材读取能力。 */
  visualReview?: (input: {
    nodeIds: readonly string[]
    checklist?: string
  }) => Promise<VisualReviewResult>
  /**
   * 节点当前运行状态；由执行宿主注入。`readResult` 用它区分“从没跑过”
   * 与“跑过但失败”，并把已知失败原因还给模型。
   */
  nodeRunStateOf?: (
    nodeId: string,
  ) => { kind: 'failed'; error?: AppError; reason?: string } | undefined
  /** 超时恢复：按 requestId 只查持久工具账本，不重新执行。 */
  readOperation?: (requestId: string) => Promise<unknown>
  /** 设计调研；由界面层注入网络与灵感库读取能力。 */
  researchDesign?: (input: {
    topic: string
    queries?: readonly string[]
    urls?: readonly string[]
    maxResults?: number
  }) => Promise<unknown>
  /** 读公开网页正文（Jina Reader）；由界面层注入网络与联网开关。 */
  readPage?: (input: { url: string }) => Promise<unknown>
  /** 真实参考分析；由界面层注入视觉模型、台账和素材读取能力。 */
  curateReferences?: (input: {
    task: string
    itemIds?: readonly string[]
  }) => Promise<ReferenceCurationResult>
}

/**
 * `runFrom` 的节点集合：起点 + 沿连线可达的下游。
 *
 * 两个刻意的边界：
 * - **提示词节点不是可执行项**（它没有 `toRunRequest`），只作为链路中的输入；
 * - **批量 / 循环不在这里展开**。它们各自的 `runNode` 已经会按自己的分发语义跑下游，
 *   若再被这里当作普通节点扫一遍，会产生重复执行。遇到就如实拒绝，让模型改用
 *   `runNode` 直接触发那个分发器。
 */
export function runFromNodeIds(
  store: Pick<CanvasStore, 'getSnapshot'>,
  nodeIds: unknown,
): { ok: true; ids: string[] } | { ok: false; problems: string[] } {
  const graph = store.getSnapshot()
  const starts = asStringArray(nodeIds)
  if (starts.length === 0) return { ok: false, problems: ['runFrom 缺少起点节点'] }

  const reachable = new Set<string>()
  for (const start of starts) {
    if (!graph.nodes.some((n) => n.id === start)) {
      return { ok: false, problems: [`找不到起点节点：${start}`] }
    }
    reachable.add(start)
    for (const id of downstreamOf(start, graph.edges)) reachable.add(id)
  }

  const nodes = graph.nodes.filter((n) => reachable.has(n.id))
  const disabled = nodes.filter((n) => n.disabled && canBuildRequest(n))
  if (disabled.length > 0) {
    return {
      ok: false,
      problems: [
        `下游链里有已禁用节点（${disabled.map((n) => n.title || n.id).join('、')}），先启用或移除它`,
      ],
    }
  }

  const ids = nodes.filter(canBuildRequest).map((n) => n.id)
  if (ids.length === 0) return { ok: false, problems: ['这条下游链里没有可运行的节点'] }
  return { ok: true, ids }
}

/** 读类执行器：循环里直接调（设计文档 §4） */
export async function executeReadTool(
  name: string,
  args: unknown,
  ctx: AgentToolContext,
): Promise<unknown> {
  const a = asRecord(args)
  switch (name) {
    case 'readCapabilities': {
      const base = discoverAgentTools(typeof a.query === 'string' ? a.query : '').result
      const modelSummary = ctx.enabledChannels
        ? formatEnabledModelCapabilitiesSummary(ctx.enabledChannels())
        : ''
      return modelSummary ? { ...base, modelCapabilitiesSummary: modelSummary } : base
    }
    case 'readGraph':
      return readGraphSummary(ctx.store, a.scope, ctx.selectedIds?.() ?? [])
    case 'readAsset':
      return { assets: readAssetInfo(ctx.store, a.nodeIds) }
    case 'curateReferences': {
      const task = typeof a.task === 'string' ? a.task.trim() : ''
      if (!task) return { ok: false, error: '参考分析缺少 task' }
      if (!ctx.curateReferences) {
        return { ok: false, error: '当前会话没有接入参考分析服务' }
      }
      const itemIds = asStringArray(a.itemIds)
        .map((id) => id.trim())
        .filter(Boolean)
        .slice(0, 12)
      return ctx.curateReferences({
        task,
        ...(itemIds.length > 0 ? { itemIds } : {}),
      })
    }
    case 'readResult':
      return { results: readResults(ctx.store, a.nodeIds, ctx.nodeRunStateOf) }
    case 'readOperation':
      return readOperationResult(a, ctx.readOperation)
    case 'researchDesign': {
      const input = researchDesignArgsOf(a)
      if (!input) return { ok: false, error: '设计调研缺少 topic' }
      if (!ctx.researchDesign) return { ok: false, error: '当前会话没有接入设计调研服务' }
      return ctx.researchDesign(input)
    }
    case 'readPage': {
      const url = readPageUrlOf(a)
      if (!url) return { ok: false, error: 'readPage 需要一个 http / https 网址' }
      if (!ctx.readPage) return { ok: false, error: '当前会话没有接入网页读取服务' }
      return ctx.readPage({ url })
    }
    case 'visualReview': {
      const rawIds = asStringArray(a.nodeIds)
      const nodeIds = ctx.resolveNodeIds ? ctx.resolveNodeIds(rawIds) : rawIds
      if (!ctx.visualReview) {
        return {
          ok: false,
          verdict: 'unreviewable',
          summary: '当前会话没有接入视觉验收子代理',
          issues: [],
          targetNodeIds: nodeIds,
          limitations: ['缺少视觉模型或素材读取能力'],
        }
      }
      return ctx.visualReview({
        nodeIds,
        ...(typeof a.checklist === 'string' && a.checklist.trim()
          ? { checklist: a.checklist.trim() }
          : {}),
      })
    }
    default:
      return { ok: false, error: `没有这个读类工具：${name}` }
  }
}

/**
 * 写 / 花钱的执行器：**只应由界面的「确认」按钮调用**（设计文档 §9）。
 *
 * 与读类分开导出，是为了让「循环里偷偷写」在代码结构上就写不出来。
 */

async function markCurrentPlanResultsReady(
  ctx: AgentToolContext,
  plan: AgentTaskPlan | undefined,
): Promise<AgentTaskPlan | undefined> {
  if (!ctx.taskPlan || !plan) return undefined
  const marked = markAgentTaskPlanResultsReady(plan, Date.now())
  if (!marked.ok) return undefined
  return (await ctx.taskPlan.save(marked.plan)) ?? undefined
}

export async function executeConfirmedTool(
  name: string,
  args: unknown,
  ctx: AgentToolContext,
): Promise<unknown> {
  const a = asRecord(args)
  const activePlan = ctx.taskPlan ? await ctx.taskPlan.get() : undefined
  const activeStep =
    activePlan?.steps.find((step) => step.id === activePlan.currentStepId) ??
    activePlan?.steps.find((step) => step.status === 'in_progress')
  if (
    activeStep?.resultsReadyAt &&
    !activeStep.reviewApprovedAt &&
    (name === 'applyPlan' || name === 'runNode' || name === 'runFrom' || name === 'runGroup')
  ) {
    return {
      ok: false,
      problems: [
        `当前步骤「${activeStep.title}」已有结果，正在等用户验收。`,
        '先调用 requestTaskConfirmation（purpose=review）让用户确认；确认前不能新建下一阶段或继续生成。',
      ],
    }
  }
  const staleProblems = verifyMutationPrecondition(a, ctx.store.getSnapshot())
  if (staleProblems.length > 0) return { ok: false, problems: staleProblems }
  switch (name) {
    case 'proposeTaskPlan': {
      if (!ctx.taskPlan) {
        return { ok: false, problems: ['当前会话没有接入任务计划存储'] }
      }
      const normalized = normalizeTaskPlanProposal(a, {
        id: createId('taskplan'),
        now: Date.now(),
      })
      if (!normalized.ok) return normalized
      const saved = await ctx.taskPlan.save(normalized.plan)
      return saved
        ? { ok: true, plan: saved }
        : { ok: false, problems: ['任务计划保存失败'] }
    }
    case 'updateTaskStep': {
      if (!ctx.taskPlan) {
        return { ok: false, problems: ['当前会话没有接入任务计划存储'] }
      }
      const current = await ctx.taskPlan.get()
      if (!current) {
        return {
          ok: false,
          problems: ['当前没有已批准的执行计划；复杂任务先调用 proposeTaskPlan'],
        }
      }
      const updated = updateAgentTaskPlanStep(current, a, Date.now())
      if (!updated.ok) return updated
      const saved = await ctx.taskPlan.save(updated.plan)
      return saved
        ? { ok: true, plan: saved }
        : { ok: false, problems: ['任务计划进度保存失败'] }
    }
    case 'requestTaskConfirmation': {
      const question = typeof a.question === 'string' ? a.question.trim() : ''
      if (!question) return { ok: false, problems: ['缺少需要用户确认的问题'] }
      const stepId = typeof a.stepId === 'string' ? a.stepId.trim() : ''
      if (!ctx.taskPlan) {
        return { ok: false, problems: ['当前会话没有接入任务计划存储'] }
      }
      if (!stepId) {
        return { ok: false, problems: ['阶段确认必须绑定当前计划的 stepId'] }
      }
      const current = await ctx.taskPlan.get()
      if (!current) {
        return { ok: false, problems: ['当前没有已批准的执行计划'] }
      }
      const step = current.steps.find((item) => item.id === stepId)
      if (!step) {
        return { ok: false, problems: [`找不到计划步骤：${stepId}`] }
      }
      const purpose = a.purpose === 'review' ? 'review' : 'clarification'
      if (purpose === 'review') {
        const approved = approveAgentTaskPlanReview(current, stepId, Date.now())
        if (!approved.ok) return approved
        const saved = await ctx.taskPlan.save(approved.plan)
        if (!saved) return { ok: false, problems: ['任务步骤验收状态保存失败'] }
        return {
          ok: true,
          approved: true,
          purpose,
          question,
          stepId,
          plan: saved,
          message: '用户已验收当前步骤结果，可以继续。',
        }
      }
      return {
        ok: true,
        approved: true,
        purpose,
        question,
        stepId,
        message: '用户已确认，可以继续执行当前计划步骤。',
      }
    }
    case 'applyPlan': {
      const blocked = referenceAnalysisBlockedProblems('applyPlan', ctx)
      if (blocked.length > 0) return { ok: false, problems: blocked }
      const existing = ctx.store.getSnapshot().nodes.flatMap((n) => {
        if (n.type === 'batch' || n.type === 'loop' || n.type === 'table' || n.type === 'concurrent' || n.type === 'sticky') return []
        return [{ id: n.id, type: n.type }]
      })
      const { problems, plan: validatedPlan } = planProblems(a, existing, ctx.resolveNodeIds)
      if (!validatedPlan) return { ok: false, problems }
      const guarded = guardGenerationPlan(validatedPlan, ctx)
      if (guarded.problems.length > 0) {
        return { ok: false, problems: guarded.problems }
      }
      const plan = guarded.plan
      /**
       * **「每张图各自一条流程」的确定性检查**（用户 2026-10-06 第七批 #183）。
       *
       * 提示词里已经写了硬约束，但真机上模型照样把两张图并成一条 —— 于是两个需求被办成一个。
       * 这一条不靠它自觉：用户 @ 了多张图、又没说「合成」时，**生成节点数少于图数**
       * 就把计划退回给模型重做（`problems` 会回填给它，下一轮它会按这个改）。
       */
      if (ctx.perImage) {
        const graph = ctx.store.getSnapshot()
        const attachedIds = new Set((plan.attach ?? []).map((at) => at.localId))
        const attachedImages = (plan.attach ?? []).filter((at) => {
          const n = graph.nodes.find((x) => x.id === at.existingNodeId)
          return Boolean((n?.data as { assetHash?: string } | undefined)?.assetHash)
        }).length
        const newGenerations = plan.nodes.filter(
          (n) => n.type === 'generation' && !attachedIds.has(n.localId),
        ).length
        if (attachedImages >= 2 && newGenerations < attachedImages) {
          return {
            ok: false,
            problems: [
              `用户要的是每张图各自处理，但这份计划只建了 ${newGenerations} 个生成节点、@ 了 ${attachedImages} 张图。`,
              '请**一张图配一个生成节点**：各自 attach、各自在 edges 里连线，不要并成一条流程。',
            ],
          }
        }
      }
      /** 整套任务（Logo → 包装 → 海报）后续节点必须以锚点节点为上游（G4，见 seriesAnchors.ts）。 */
      const anchorProblems = seriesAnchorProblems(plan)
      if (anchorProblems.length > 0) return { ok: false, problems: anchorProblems }
      /**
       * 生成节点的 `mode` **以模型自己的类别为准**（详见 `alignGenerationMode`）：
       * 真模型常把视频节点写成 `mode:"image"`，不纠正的话请求都组不出来。
       */
      const aligned = ctx.categoryOfModel
        ? alignGenerationMode(plan, ctx.categoryOfModel)
        : { plan, notes: [] }
      const paramCheck = normalizeAgentPlanParams(aligned.plan, {
        store: ctx.store,
        enabledChannels: ctx.enabledChannels,
        channelIdForModel: ctx.channelIdForModel,
      })
      if (!paramCheck.ok) return { ok: false, problems: paramCheck.problems }
      const finalPlan = paramCheck.plan
      const needed = [...new Set(finalPlan.nodes.map((n) => n.type))]
      const defaults = ctx.defaultsForNewNode ? await ctx.defaultsForNewNode(needed) : undefined
      const applied = applyAgentPlan(ctx.store, finalPlan, ctx.origin, {
        /**
         * 三层打底由 `buildLandingCommand` 负责，这里只把**用户点选的那一档**
         * 叠进「渠道默认配方」这一层：计划里自己写了模型仍然以计划为准（§11）。
         */
        dataFor: (type: AgentNodeType, node) => {
          const base = defaults?.[type] ?? {}
          const picked = ctx.recipeForGenerated?.(type, node)
          return picked ? { ...base, channelId: picked.channelId, model: picked.model } : base
        },
        ...(ctx.explicitRecipeForGenerated
          ? {
              explicitFor: (type: AgentNodeType, node: AgentPlan['nodes'][number]) => {
                const picked = ctx.explicitRecipeForGenerated?.(type, node)
                return picked ? { channelId: picked.channelId, model: picked.model } : {}
              },
            }
          : {}),
        ...(ctx.contextAssetsForGenerated
          ? {
              contextAssetsFor: (type: AgentNodeType, node: AgentPlan['nodes'][number]) =>
                ctx.contextAssetsForGenerated?.(type, node),
            }
          : {}),
        ...(ctx.viewportWorld ? { viewportWorld: ctx.viewportWorld } : {}),
      })
      const landingProblems = generationLandingProblems({
        plan: finalPlan,
        resolvedNodes: applied.resolvedNodes,
        graphNodes: ctx.store.getSnapshot().nodes,
        ...(ctx.explicitRecipeForGenerated
          ? { explicitFor: ctx.explicitRecipeForGenerated }
          : {}),
        ...(ctx.categoryOfModel ? { categoryOfModel: ctx.categoryOfModel } : {}),
      })
      /**
       * 落地成功不等于已经安全：外层工具账本马上会把结果记成 finished。
       * 必须在它之前等画布持久化屏障，否则进程崩溃后会出现“账本成功、画布丢失”。
       */
      await ctx.store.flush()
      // 自检结果整份回填：模型要靠它决定补连线还是改图（§6.1）
      const notes = [...aligned.notes, ...guarded.notes]
      return {
        ok: applied.ok && landingProblems.length === 0,
        problems: [...applied.problems, ...landingProblems],
        createdNodeIds: applied.createdNodeIds,
        resolvedNodes: applied.resolvedNodes,
        ...(notes.length > 0 ? { notes } : {}),
      }
    }
    case 'updateNode': {
      const ids = [
        ...new Set([
          ...asStringArray(a.nodeIds),
          ...(typeof a.nodeId === 'string' && a.nodeId ? [a.nodeId] : []),
        ]),
      ]
      if (ids.length === 0) return { ok: false, problems: ['没有指定要改的节点'] }
      const graph = ctx.store.getSnapshot()
      const missing = ids.filter((id) => !graph.nodes.some((n) => n.id === id))
      if (missing.length > 0) return { ok: false, problems: [`节点不存在：${missing.join('、')}`] }
      const targets = graph.nodes.filter((node) => ids.includes(node.id))
      const rawData = { ...asRecord(a.data) }
      const hasEnabledChannels = Boolean(ctx.enabledChannels && ctx.enabledChannels().length > 0)
      if (!hasEnabledChannels) delete rawData.channelId
      const contract = normalizeAgentUpdatePatch(targets, rawData, {
        store: ctx.store,
        enabledChannels: ctx.enabledChannels,
        channelIdForModel: ctx.channelIdForModel,
      })
      if (!contract.ok) return { ok: false, problems: contract.problems }
      const patch = contract.patch
      const requestedModel =
        typeof patch.model === 'string' ? patch.model.trim() : undefined
      const requestedCategory = requestedModel
        ? ctx.categoryOfModel?.(requestedModel)
        : undefined
      if (requestedCategory) {
        const incompatible = targets.filter((node) => {
          const expected = expectedModelCategoryOfNode(node)
          return expected !== undefined && expected !== requestedCategory
        })
        if (incompatible.length > 0) {
          return {
            ok: false,
            problems: [
              `模型「${requestedModel}」属于 ${requestedCategory} 类别，不能写到这些节点：` +
                incompatible
                  .map((node) => {
                    const expected = expectedModelCategoryOfNode(node)
                    return `「${node.title ?? node.id}」需要 ${expected} 模型`
                  })
                  .join('、'),
            ],
          }
        }
      }
      const routedPatch =
        requestedModel === undefined
          ? patch
          : requestedModel
            ? (() => {
                const channelId =
                  (typeof patch.channelId === 'string' && patch.channelId) ||
                  ctx.channelIdForModel?.(requestedModel)
                return channelId
                  ? { ...patch, model: requestedModel, channelId }
                  : null
              })()
            : { ...patch, model: '' }
      if (routedPatch === null) {
        return {
          ok: false,
          problems: [`没有可用渠道提供模型「${requestedModel}」，请先在后台勾选并配置映射`],
        }
      }
      const touchesText = 'prompt' in routedPatch || 'text' in routedPatch
      if (touchesText) {
        const blocked = graph.nodes.filter(
          (n) => ids.includes(n.id) && Boolean((n.data as { assetHash?: unknown }).assetHash),
        )
        if (blocked.length > 0) {
          return {
            ok: false,
            problems: [
              `这些节点已经出过图，正文是上一版的记录，不能覆盖：${blocked
                .map((n) => `「${n.title ?? n.id}」`)
                .join('、')}`,
              '要改就**新建生成节点**、用 attach 把它们接成上游，把新提示词写在新节点上，再 runNode 跑新节点。',
            ],
          }
        }
      }
      for (const id of ids) ctx.store.dispatch({ kind: 'node.updateData', id, patch: routedPatch })
      await ctx.store.flush()
      return { ok: true }
    }
    case 'renameNode':
      return renameNodeInStore(ctx.store, a)
    case 'runNode': {
      const blocked = referenceAnalysisBlockedProblems('runNode', ctx)
      if (blocked.length > 0) return { ok: false, problems: blocked }
      const rawIds = asStringArray(a.nodeIds)
      const ids = ctx.resolveNodeIds ? ctx.resolveNodeIds(rawIds) : rawIds
      if (ids.length === 0) return { ok: false, problems: ['没有指定要跑的节点'] }
      const ratioProblems = generationRatioProblems(ctx.store.getSnapshot().nodes, ids, ctx.uniformImageRatio)
      if (ratioProblems.length > 0) return { ok: false, problems: ratioProblems }
      const outcomes = await ctx.runNodes(ids, ctx.signal)
      const savedPlan = outcomes.some((outcome) => outcome.ok)
        ? await markCurrentPlanResultsReady(ctx, activePlan)
        : undefined
      return {
        ok: outcomes.every((o) => o.ok),
        outcomes,
        ...(savedPlan ? { plan: savedPlan } : {}),
      }
    }
    case 'runFrom': {
      const blocked = referenceAnalysisBlockedProblems('runFrom', ctx)
      if (blocked.length > 0) return { ok: false, problems: blocked }
      const rawIds = asStringArray(a.nodeIds)
      const ids = ctx.resolveNodeIds ? ctx.resolveNodeIds(rawIds) : rawIds
      const resolved = runFromNodeIds(ctx.store, ids)
      if (!resolved.ok) return resolved
      const ratioProblems = generationRatioProblems(ctx.store.getSnapshot().nodes, resolved.ids, ctx.uniformImageRatio)
      if (ratioProblems.length > 0) return { ok: false, problems: ratioProblems }
      const outcomes = await ctx.runNodes(resolved.ids, ctx.signal)
      const savedPlan = outcomes.some((outcome) => outcome.ok)
        ? await markCurrentPlanResultsReady(ctx, activePlan)
        : undefined
      return {
        ok: outcomes.every((o) => o.ok),
        outcomes,
        ...(savedPlan ? { plan: savedPlan } : {}),
      }
    }
    case 'rememberMemory': {
      if (!ctx.rememberMemory) {
        return { ok: false, reason: '当前会话没有接入个人记忆存储' }
      }
      const candidate = normalizeMemoryCandidate(a, {
        ...(ctx.memoryContext?.workbench
          ? { workbench: ctx.memoryContext.workbench }
          : {}),
        ...(ctx.memoryContext?.projectId
          ? { projectId: ctx.memoryContext.projectId }
          : {}),
        ...(ctx.memoryContext?.sessionId
          ? { sessionId: ctx.memoryContext.sessionId }
          : {}),
      })
      const problems = memoryCandidateProblems(candidate)
      if (problems.length > 0) return { ok: false, reason: problems.join('；') }
      return ctx.rememberMemory(candidate)
    }
    case 'moveNodes':
      return moveNodesInStore(ctx.store, a)
    case 'applyCanvasBatch':
      return applyCanvasBatchInStore(ctx.store, a)
    case 'arrangeNodes':
      return arrangeNodesInStore(ctx.store, a)
    case 'resizeNodes':
      return resizeNodesInStore(ctx.store, a)
    case 'deleteNodes':
      return deleteNodesInStore(ctx.store, a)
    case 'deleteEdges':
      return deleteEdgesInStore(ctx.store, a)
    case 'manageGroups':
      return manageGroupsInStore(ctx.store, a, ctx.resolveNodeIds)
    case 'runGroup': {
      const blocked = referenceAnalysisBlockedProblems('runGroup', ctx)
      if (blocked.length > 0) return { ok: false, problems: blocked }
      const resolved = resolveGroupRunTargets(ctx.store.getSnapshot(), a, ctx.resolveNodeIds)
      if (!resolved.ok) return { ok: false, problems: resolved.problems }
      const ratioProblems = generationRatioProblems(
        ctx.store.getSnapshot().nodes,
        resolved.resolved.executableNodeIds,
        ctx.uniformImageRatio,
      )
      if (ratioProblems.length > 0) return { ok: false, problems: ratioProblems }
      if (!ctx.runGroup) return { ok: false, problems: ['当前画布未接入整组并发执行能力'] }
      const outcomes = await ctx.runGroup(resolved.resolved.memberIds, ctx.signal)
      const savedPlan = outcomes.some((o) => o.ok)
        ? await markCurrentPlanResultsReady(ctx, activePlan)
        : undefined
      return {
        ok: outcomes.every((o) => o.ok),
        groupId: resolved.resolved.groupId,
        executableNodeIds: resolved.resolved.executableNodeIds,
        skippedStaticPromptIds: resolved.resolved.skippedStaticPromptIds,
        outcomes,
        ...(savedPlan ? { plan: savedPlan } : {}),
      }
    }
    case 'stopRun': {
      if (!ctx.stopRun) return { ok: false, problems: ['当前画布未接入停止任务能力'] }
      const rawNodeId = typeof a.nodeId === 'string' ? a.nodeId.trim() : ''
      const rawGroupId = typeof a.groupId === 'string' ? a.groupId.trim() : ''
      const nodeId = rawNodeId && ctx.resolveNodeIds ? ctx.resolveNodeIds([rawNodeId])[0] : rawNodeId
      const groupId = rawGroupId && ctx.resolveNodeIds ? ctx.resolveNodeIds([rawGroupId])[0] : rawGroupId
      const stopped = ctx.stopRun({ ...(nodeId ? { nodeId } : {}), ...(groupId ? { groupId } : {}) })
      return { ok: true, ...stopped }
    }
    case 'compareNodes':
      return compareNodesInStore(ctx.store, a)
    case 'sliceImage': {
      const nodeId = typeof a.nodeId === 'string' ? a.nodeId : ''
      const mode = a.mode === 'crop' ? 'crop' : a.mode === 'extract' ? 'extract' : null
      if (!nodeId || !mode) return { ok: false, problems: ['需要 nodeId 与 extract / crop 模式'] }
      const node = ctx.store.getSnapshot().nodes.find((item) => item.id === nodeId)
      if (!node) return { ok: false, problems: ['节点不存在'] }
      const assetHash = (node.data as { assetHash?: string } | undefined)?.assetHash
      if (!assetHash) return { ok: false, problems: ['这个节点还没有图片'] }
      const rect = asRecord(a.rect)
      const x = Number(rect.x)
      const y = Number(rect.y)
      const w = Number(rect.w)
      const h = Number(rect.h)
      if ([x, y, w, h].every(Number.isFinite) && w > 0 && h > 0) {
        if (!ctx.sliceImage) return { ok: false, problems: ['当前画布没有接入裁剪能力'] }
        const result = await ctx.sliceImage(
          nodeId,
          mode,
          { x, y, w, h },
          typeof a.ratio === 'string' ? a.ratio : undefined,
        )
        if (result.ok && result.nodeId) {
          const created = ctx.store.getSnapshot().nodes.find((item) => item.id === result.nodeId)
          if (created) placeNodeWithoutOverlap(ctx.store, created.id, created)
          await ctx.store.flush()
        }
        return result
      }
      const sourceRect = lightboxSourceRectForNode(nodeId, assetHash)
      ctx.store.openCropLightbox(nodeId, { plain: mode === 'crop', sourceRect })
      return {
        ok: true,
        waitingForSelection: true,
        message: `已在灯箱打开「${mode === 'crop' ? '裁剪' : '提取选区'}」，请在图上框选后确认`,
      }
    }
    case 'splitGrid': {
      const nodeId = typeof a.nodeId === 'string' ? a.nodeId : ''
      const rows = Math.floor(Number(a.rows))
      const cols = Math.floor(Number(a.cols))
      if (
        !nodeId ||
        !Number.isFinite(rows) ||
        !Number.isFinite(cols) ||
        rows < 1 ||
        cols < 1 ||
        rows > 64 ||
        cols > 64
      ) {
        return { ok: false, problems: ['需要 nodeId、rows 与 cols，且行列数必须在 1–64'] }
      }
      if (!ctx.splitGrid) return { ok: false, problems: ['当前画布没有接入宫格切分能力'] }
      const result = await ctx.splitGrid(nodeId, rows, cols)
      if (result.ok && result.nodeIds?.length) {
        for (const id of result.nodeIds) {
          const created = ctx.store.getSnapshot().nodes.find((item) => item.id === id)
          if (created) placeNodeWithoutOverlap(ctx.store, created.id, created)
        }
        await ctx.store.flush()
      }
      return result
    }
    default:
      return { ok: false, problems: [`没有这个工具：${name}`] }
  }
}
