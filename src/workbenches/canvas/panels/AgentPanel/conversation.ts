import { publicProcessText, visibleAssistantReply } from './agentVisibleText'
import { agentPhaseForTool, agentPhaseStepLine, agentPhaseTitle, isAgentPhase, type AgentPhase } from '../../../../domain/agent/phase'
import type { ChatMessage } from '../../../../domain/shared/execution/types'
import { researchModeOf, type ResearchMode } from '../../../../domain/inspiration/designResearch'
import { researchSiteCount, researchSourceHostCount, researchStepLabel, researchWebPageCount } from './agentResearchSourceLabel'
import { parseQuestionCardArgs, type AgentQuestion } from '../../../../domain/agent/questionCard'
import { parseQuestionCardAnswerMessage, type QuestionCardAnswerSummary } from '../../../../domain/agent/questionCardReply'
import { stripQuestionCardEchoes } from './questionCardProjection'
import {
  projectResearchConversation,
  type ConversationResearchItem,
  type ConversationResearchStatus,
} from './agentResearchConversation'
export type {
  ConversationResearchItem,
  ConversationResearchSiteStatus,
  ConversationResearchStatus,
} from './agentResearchConversation'

/**
 * 对话流（设计文档 §8「输出：计划预览 + 普通对话」）。
 *
 * 为什么要有这一层：面板原来把 `tool` 消息**原样**当聊天内容打印出来 ——
 * 用户看到的是一屏 JSON（`{"outputFacts":…,"edges":[…]}`）。参考产品（liblib.tv）
 * 的做法是把它折成**一行步骤卡**：「图片节点已创建 ⌄」，要细节才展开。
 *
 * 这是**纯函数**：给一串消息，产出「气泡 / 正文 / 步骤」三种条目。
 * 放纯函数里而不是塞进组件，是因为这套映射（哪个工具叫什么名、结果里哪几个数要报出来）
 * 是产品口径，得能用断言钉住。
 */

export interface ConversationStep {
  kind: 'step'
  /** 这条步骤发生在什么时候；旧会话可能没有。 */
  createdAt?: number
  /** 工具调用 id —— 结果消息靠它找回自己那一步 */
  id: string
  tool: string
  label: string
  /** 活动时间线里更具体、可核实的动作，如“已查看 4 张图像”。 */
  activityLabel?: string
  activityKind?: 'tool' | 'image'
  /** 展开后才看的明细（一行一条） */
  lines: string[]
  /** 始终可见的短摘要；视觉验收用它做到“结论先看、详情后展开”。 */
  summaryLines?: string[]
  /** 这一步牵扯到的节点 id：面板据此把它们产出的图**内嵌**显示 */
  nodeIds: string[]
  researchItems?: ConversationResearchItem[]
  /** 新调研结果携带；旧会话没有该字段时 UI 按 mixed 保留原入口。 */
  researchMode?: ResearchMode
  /** 调研数量目标、检索词与各来源状态。 */
  researchStatus?: ConversationResearchStatus
  /** askQuestions 成功时的问题卡（G5 / questions[]）。 */
  questions?: AgentQuestion[]
  failed: boolean
  /** 该步骤来自哪个真实阶段；旧消息可以没有。 */
  phase?: AgentPhase
}

export interface ConversationProcessEntry {
  id: string
  text: string
  createdAt?: number
  source?: 'intent' | 'reasoning'
  /** 仅由阶段事件产生，和模型正文 / reasoning 分开。 */
  phase?: AgentPhase
  collapsedSummary?: string
}

export interface ConversationProcess {
  kind: 'process'
  entries: ConversationProcessEntry[]
  startedAt?: number
  finishedAt?: number
}

export type ConversationItem =
  | { kind: 'user'; text: string; createdAt?: number; imageNodeIds?: string[]; questionAnswers?: QuestionCardAnswerSummary }
  | { kind: 'text'; text: string; createdAt?: number }
  | ConversationProcess
  | ConversationStep

/** 推理 / 工具旁白只显示给用户该看的句子（A5，见 agentVisibleText.ts）。 */
const visibleReasoningText = publicProcessText

/**
 * 还在等回答的问题卡：最后一个用户消息之后、最近一张成功发出的 askQuestions 步骤。
 * 用户已经接着说话（选项提交或直接打字）就不再显示可交互的卡片。
 */
export function pendingQuestionCard(
  items: readonly ConversationItem[],
): { stepId: string; questions: AgentQuestion[] } | null {
  for (let at = items.length - 1; at >= 0; at -= 1) {
    const item = items[at]!
    if (item.kind === 'user') return null
    if (
      item.kind === 'step' &&
      item.tool === 'askQuestions' &&
      !item.failed &&
      item.questions &&
      item.questions.length > 0
    ) {
      return { stepId: item.id, questions: item.questions }
    }
  }
  return null
}

/**
 * 当前条目之前、同一用户回合内的过程块。
 * 结果上方按它的 startedAt 一直算到当前结果时间；遇到 user 就停，避免串到上一轮。
 */
export function processBefore(
  items: readonly ConversationItem[],
  index: number,
): ConversationProcess | null {
  let earliest: ConversationProcess | null = null
  for (let at = index - 1; at >= 0; at -= 1) {
    const item = items[at]
    if (!item || item.kind === 'user') break
    if (
      item.kind === 'process' &&
      item.startedAt !== undefined &&
      (earliest === null ||
        earliest.startedAt === undefined ||
        item.startedAt < earliest.startedAt)
    ) {
      earliest = item
    }
  }
  return earliest
}

/** 工具 → 用户看得懂的一行标题。没登记的走兜底，不假装认识 */
const TOOL_LABEL: Record<string, string> = {
  readGraph: '已看画布',
  readAsset: '已读素材',
  readResult: '已读结果',
  curateReferences: '参考素材分析结束',
  askQuestions: '问题卡已发出',
  researchDesign: '联网调研完成',
  readPage: '已读网页',
  visualReview: '视觉验收完成',
  proposeTaskPlan: '执行计划已确认',
  updateTaskStep: '计划进度已更新',
  requestTaskConfirmation: '阶段确认已通过',
  applyPlan: '工作流已创建',
  updateNode: '已改节点参数',
  runNode: '已运行生成',
  runFrom: '已运行下游链',
  moveNodes: '已移动节点',
  arrangeNodes: '已排列节点',
  resizeNodes: '已调整节点尺寸',
  deleteNodes: '已删除节点',
  deleteEdges: '已取消连线',
  compareNodes: '已创建对比',
  sliceImage: '图片选区已处理',
  splitGrid: '已宫格切分',
  manageGroups: '分组已更新',
  runGroup: '已整组并发运行',
  stopRun: '已停止运行任务',
}

const TOOL_RUNNING_LABEL: Record<string, string> = {
  readGraph: '正在读取画布',
  readAsset: '正在读取素材',
  readResult: '正在读取结果',
  curateReferences: '正在分析参考',
  askQuestions: '正在整理问题',
  researchDesign: '正在联网调研',
  readPage: '正在读取网页',
  visualReview: '正在视觉验收',
  proposeTaskPlan: '正在整理任务计划',
  updateTaskStep: '正在更新任务进度',
  requestTaskConfirmation: '正在整理确认项',
  applyPlan: '正在创建节点和连线',
  updateNode: '正在修改节点参数',
  runNode: '正在运行生成',
  runFrom: '正在运行下游链',
  moveNodes: '正在移动节点',
  arrangeNodes: '正在排列节点',
  resizeNodes: '正在调整节点尺寸',
  deleteNodes: '正在删除节点',
  deleteEdges: '正在取消连线',
  compareNodes: '正在创建对比',
  sliceImage: '正在处理图片选区',
  splitGrid: '正在切分宫格',
  manageGroups: '正在管理分组',
  runGroup: '正在整组并发运行',
  stopRun: '正在停止运行任务',
}

const TOOL_PENDING_LABEL: Record<string, string> = {
  applyPlan: '准备创建节点和连线',
  runNode: '等待确认后生成',
  runFrom: '等待确认后运行下游链',
  runGroup: '等待确认后整组运行',
  requestTaskConfirmation: '等待你确认',
  askQuestions: '准备问题卡',
}

/** 还没有工具结果时的状态，不能说成“已完成”。 */
export function toolPendingLabel(tool: string): string {
  return TOOL_PENDING_LABEL[tool] ?? toolRunningLabel(tool)
}

/**
 * 失败时的标题。
 *
 * 为什么必须有这一份：标题是**在结果回来之前**按工具名定下的（`toConversation`
 * 先见到 assistant 的 toolCalls，再等到 tool 结果），所以一次失败的计划照样顶着
 * 「工作流已创建」——用户看到的是一张自相矛盾的卡（用户 2026-10-02 那个「重复让我
 * 确认、画布上什么都没有」的现场里，这就是最误导的一处）。失败要说失败。
 */
const TOOL_LABEL_FAILED: Record<string, string> = {
  readGraph: '看画布失败',
  readAsset: '读素材失败',
  readResult: '读结果失败',
  curateReferences: '参考分析没完成',
  askQuestions: '问题卡没发出',
  researchDesign: '联网调研没完成',
  readPage: '网页没读到',
  visualReview: '视觉验收没完成',
  proposeTaskPlan: '执行计划未确认',
  updateTaskStep: '计划进度没更新',
  requestTaskConfirmation: '阶段确认未通过',
  applyPlan: '工作流没建成',
  updateNode: '改参数失败',
  runNode: '生成失败',
  runFrom: '下游链运行失败',
  moveNodes: '移动节点失败',
  arrangeNodes: '排列节点失败',
  resizeNodes: '调整尺寸失败',
  deleteNodes: '删除节点失败',
  deleteEdges: '取消连线失败',
  compareNodes: '创建对比失败',
  sliceImage: '图片选区处理失败',
  splitGrid: '宫格切分失败',
  manageGroups: '分组操作失败',
  runGroup: '整组运行失败',
  stopRun: '停止任务失败',
}

export function toolLabel(tool: string): string {
  return TOOL_LABEL[tool] ?? `已调用 ${tool}`
}

export function toolRunningLabel(tool: string | undefined): string {
  if (!tool) return '正在思考'
  return TOOL_RUNNING_LABEL[tool] ?? `正在执行 ${tool}`
}

export function toolLabelOf(tool: string, failed: boolean): string {
  if (!failed) return toolLabel(tool)
  return TOOL_LABEL_FAILED[tool] ?? `${toolLabel(tool)}（没成功）`
}

const asRecord = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

type NodeTitleMap = ReadonlyMap<string, string>

/** 面向用户的内容只显示节点标题，不泄漏内部 `node_...` id。 */
export function displayNodeText(
  value: string,
  nodeTitles?: NodeTitleMap,
): string {
  let out = value
  if (nodeTitles) {
    const ids = [...nodeTitles.keys()]
      .filter((id) => id.length > 3)
      .sort((a, b) => b.length - a.length)
    for (const id of ids) {
      out = out.split(id).join(nodeTitles.get(id)?.trim() || '节点')
    }
  }
  return out.replace(/node_[a-z0-9_-]+/gi, '节点')
}

/**
 * 工具结果 → 人能读的几行 + 涉及的节点 id。
 *
 * **解析不出来不吞**：把原文原样给出来（截断到一行），因为「看不懂的结果」
 * 也比「看起来什么都没发生」强 —— 后者是这类面板最容易变成的死状态。
 */
export function describeToolResult(
  tool: string,
  raw: string,
  nodeTitles?: NodeTitleMap,
): {
  lines: string[]
  summaryLines?: string[]
  nodeIds: string[]
  researchItems?: ConversationResearchItem[]
  researchMode?: ResearchMode
  researchStatus?: ConversationResearchStatus
  questions?: AgentQuestion[]
  failed: boolean
  activityLabel?: string
  activityKind?: 'tool' | 'image'
  /** 步骤标题覆盖（G-R1：调研成功显示「N 个网页」，对齐 Lovart 的状态标签）。 */
  stepLabel?: string
} {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw || '{}')
  } catch {
    const text = raw.trim().split('\n')[0] ?? ''
    const shown = displayNodeText(text, nodeTitles)
    return { lines: shown ? [shown] : [], nodeIds: [], failed: false }
  }
  const r = asRecord(parsed)
  const resolvedTitleMap = new Map(nodeTitles ?? [])
  for (const item of asArray(r.resolvedNodes).map(asRecord)) {
    const nodeId = typeof item.nodeId === 'string' ? item.nodeId : ''
    const title = typeof item.title === 'string' ? item.title.trim() : ''
    if (nodeId && title) resolvedTitleMap.set(nodeId, title)
  }
  const clean = (value: unknown) =>
    displayNodeText(String(value ?? ''), resolvedTitleMap)
  const problems = asArray(r.problems).map((p) => clean(p))
  const failed = r.ok === false || problems.length > 0

  switch (tool) {
    case 'readGraph': {
      const nodes = asArray(r.nodes)
      const edges = asArray(r.edges)
      return {
        lines: [`画布上 ${nodes.length} 个节点、${edges.length} 条连线`],
        nodeIds: [],
        failed: false,
      }
    }
    case 'readAsset': {
      const assets = asArray(r.assets)
      const names = assets.map((x) => {
        const a = asRecord(x)
        return clean(a.title || '目标素材')
      })
      const imageCount = assets.filter((asset) => {
        const mime = String(asRecord(asset).mime ?? '')
        return mime.startsWith('image/')
      }).length
      return {
        lines: [`读取了 ${assets.length} 个素材${names.length > 0 ? `：${names.join('、')}` : ''}`],
        nodeIds: [],
        failed: false,
        ...(imageCount > 0
          ? {
              activityLabel: `已查看 ${imageCount} 张图像`,
              activityKind: 'image' as const,
            }
          : {}),
      }
    }
    case 'readResult': {
      const results = asArray(r.results).map(asRecord)
      return {
        lines: results.map(
          (x) => `${clean(x.title || '目标图片')}：${String(x.status ?? '?')}`,
        ),
        nodeIds: results.filter((x) => x.status === 'ok').map((x) => String(x.nodeId)),
        failed: false,
      }
    }
    case 'researchDesign': {
      const sources = asArray(r.sources).map(asRecord)
      const researchMode = researchModeOf(r.mode) ?? researchModeOf(asRecord(r.request).mode)
      const warnings = asArray(r.warnings).map((item) => clean(item))
      const research = projectResearchConversation(r, researchMode, clean)
      const researchItems = research.items
      // G-R1：图片模式数来源网站；G-R5：网页 / 混合模式数可打开的网页（与「N 个网页」展开列表一致）。
      const pageCount = r.ok === false
        ? 0
        : researchMode === 'image'
          ? researchSiteCount(researchItems)
          : researchWebPageCount(researchItems)
      const sourceCount = sources.length || researchSourceHostCount(researchItems)
      return {
        ...(pageCount > 0 ? { stepLabel: researchStepLabel(r.usedSources, pageCount, researchMode === 'image' ? 'image' : researchMode === 'mixed' ? 'mixed' : 'web') } : {}),
        lines: [
          `找到 ${research.itemCount} 条参考，覆盖 ${sourceCount} 个来源`,
          ...warnings.slice(0, 2),
        ],
        nodeIds: [],
        researchItems,
        ...(researchMode ? { researchMode } : {}),
        researchStatus: research.status,
        failed: r.ok === false,
      }
    }
    case 'readPage': {
      const title = clean(String(r.title ?? ''))
      const url = String(r.url ?? '')
      if (r.ok === false) {
        return {
          lines: [clean(String(r.error ?? '网页读取失败')), clean(String(r.hint ?? ''))].filter(Boolean),
          nodeIds: [],
          failed: true,
        }
      }
      return {
        lines: [
          `${title || url}`,
          `正文 ${Number(r.totalChars ?? 0)} 字${r.truncated === true ? '（已截断）' : ''}`,
        ],
        nodeIds: [],
        failed: false,
      }
    }
    case 'curateReferences': {
      const analyzed = asArray(r.analyzed).map(asRecord)
      const failedItems = asArray(r.failed).map(asRecord)
      const limitations = asArray(r.limitations).map((item) => clean(item))
      return {
        lines: [
          analyzed.length > 0
            ? `已分析 ${analyzed.length} 条参考`
            : clean(r.summary ?? '没有需要重新分析的参考'),
          ...analyzed.slice(0, 4).map((row) =>
            `${clean(row.title || '参考')}：${clean(row.howToUse || row.what)}`,
          ),
          ...failedItems.slice(0, 2).map((row) =>
            `${clean(row.title || '参考')} 分析失败：${clean(row.reason)}`,
          ),
          ...limitations.slice(0, 2).map((item) => `限制：${item}`),
        ],
        nodeIds: [],
        failed,
        ...(analyzed.length > 0
          ? {
              activityLabel: `已分析 ${analyzed.length} 条参考`,
              activityKind: 'image' as const,
            }
          : {}),
      }
    }
    case 'visualReview': {
      const issues = asArray(r.issues).map(asRecord)
      const referenceAssetCount = Number(r.referenceAssetCount ?? 0)
      const reviewedNodeIds = [
        ...new Set(
          asArray(r.targetNodeIds).filter(
            (nodeId): nodeId is string => typeof nodeId === 'string' && nodeId.length > 0,
          ),
        ),
      ]
      const suiteContextAvailable =
        r.suiteContextAvailable === true || referenceAssetCount > 0
      const visibleIssues =
        !suiteContextAvailable
          ? issues.filter((issue) => String(issue.category) !== 'brand')
          : issues
      const verdict =
        r.verdict === 'pass'
          ? '通过'
          : r.verdict === 'needs_changes'
            ? '需要修改'
            : '无法验收'
      const cleanVisible = (value: unknown, fallback = '目标图片') =>
        displayNodeText(String(value ?? ''), resolvedTitleMap) || fallback
      const severityCounts = {
        blocking: visibleIssues.filter((issue) => issue.severity === 'blocking').length,
        warning: visibleIssues.filter((issue) => issue.severity === 'warning').length,
        suggestion: visibleIssues.filter((issue) => issue.severity === 'suggestion').length,
      }
      const countSummary = [
        severityCounts.blocking > 0 ? `${severityCounts.blocking} 个严重问题` : '',
        severityCounts.warning > 0 ? `${severityCounts.warning} 个警告` : '',
        severityCounts.suggestion > 0 ? `${severityCounts.suggestion} 条建议` : '',
      ]
        .filter(Boolean)
        .join(' · ')
      const topIssue =
        visibleIssues.find((issue) => issue.severity === 'blocking') ??
        visibleIssues.find((issue) => issue.severity === 'warning') ??
        visibleIssues[0]
      const summaryLines = [
        `${verdict}：${cleanVisible(r.summary ?? '没有结论')}`,
        countSummary || '没有发现需要修改的问题',
        ...(topIssue
          ? [`优先处理：${cleanVisible(topIssue.problem, '目标图片')}`]
          : []),
      ]
      const categoryLabels: Record<string, string> = {
        brand: '品牌',
        product: '产品',
        role: '角色',
        text: '文字',
        layout: '排版',
        quality: '画质',
        consistency: '一致性',
        other: '其他',
      }
      const categoryOrder = [
        'brand',
        'product',
        'role',
        'text',
        'layout',
        'quality',
        'consistency',
        'other',
      ]
      const severityLabels: Record<string, string> = {
        blocking: '阻塞',
        warning: '警告',
        suggestion: '建议',
      }
      const lines = [
        `${verdict}：${cleanVisible(r.summary ?? '没有结论')}`,
        !suiteContextAvailable
          ? '验收范围：文字、排版、画质与画面内部一致性'
          : referenceAssetCount > 0
            ? `验收范围：项目套件 ${referenceAssetCount} 张参考素材 + 画面质量`
            : '验收范围：项目套件文本规范 + 画面质量',
        ...categoryOrder.flatMap((category) => {
          const rows = visibleIssues.filter(
            (issue) => String(issue.category) === category,
          )
          if (rows.length === 0) return []
          return [
            `【${categoryLabels[category]}】`,
            ...rows.map((issue) => {
              const severity =
                severityLabels[String(issue.severity)] ?? '警告'
              const nodeTitle =
                typeof issue.nodeTitle === 'string'
                  ? issue.nodeTitle.trim()
                  : ''
              const target = nodeTitle ? `「${nodeTitle}」` : ''
              return `${severity}${target}：${cleanVisible(
                issue.problem,
                nodeTitle ? `「${nodeTitle}」` : '目标图片',
              )} → ${cleanVisible(
                issue.suggestion,
                nodeTitle ? `「${nodeTitle}」` : '目标图片',
              )}`
            }),
          ]
        }),
        ...asArray(r.limitations)
          .map(String)
          .filter(
            (item) =>
              suiteContextAvailable ||
              !/套件|品牌库|参考素材/.test(item),
          )
          .map((item) => `未检查：${cleanVisible(item)}`),
      ]
      const stepLabel =
        r.ok === false
          ? '视觉验收没完成'
          : r.verdict === 'needs_changes'
            ? '视觉验收需修改'
            : r.verdict === 'pass'
              ? '视觉验收通过'
              : '视觉验收无法确认'
      return {
        lines,
        summaryLines,
        nodeIds: [...new Set(visibleIssues.flatMap((issue) =>
          typeof issue.nodeId === 'string' ? [issue.nodeId] : [],
        ))],
        failed,
        stepLabel,
        ...(reviewedNodeIds.length > 0
          ? {
              activityLabel: `已查看 ${reviewedNodeIds.length} 张图像`,
              activityKind: 'image' as const,
            }
          : {}),
      }
    }
    case 'proposeTaskPlan': {
      const plan = asRecord(r.plan)
      const steps = asArray(plan.steps)
      return {
        lines: failed
          ? problems
          : [
              `计划：${String(plan.title ?? '执行计划')}`,
              `共 ${steps.length} 步`,
            ],
        nodeIds: [],
        failed,
      }
    }
    case 'updateTaskStep': {
      const plan = asRecord(r.plan)
      const stepId = typeof asRecord(r.plan).currentStepId === 'string'
        ? String(asRecord(r.plan).currentStepId)
        : ''
      const step = asArray(plan.steps)
        .map(asRecord)
        .find((item) => String(item.id) === stepId)
      return {
        lines: failed
          ? problems
          : [step ? `当前：${String(step.title)}` : '计划进度已保存'],
        nodeIds: [],
        failed,
      }
    }
    case 'askQuestions': {
      const card = failed ? null : parseQuestionCardArgs(r)
      return card?.ok
        ? {
            lines: card.questions.map((question, index) => `${index + 1}. ${question.question}`),
            questions: card.questions,
            nodeIds: [],
            failed: false,
          }
        : { lines: problems, nodeIds: [], failed: true }
    }
    case 'requestTaskConfirmation': {
      return {
        lines: failed ? problems : [clean(r.question ?? '用户已确认继续')],
        nodeIds: [],
        failed,
      }
    }
    case 'applyPlan': {
      const ids = asArray(r.createdNodeIds).map(String)
      return {
        lines: [
          ids.length > 0 ? `新建 ${ids.length} 个节点` : '没有新建节点',
          ...(failed ? problems : ['自检通过，图与计划一致']),
        ],
        /**
         * **刻意不挂缩略图**（用户 2026-10-14：「工作流已建成和已经运行生成都出现了
         * 生成的图片…是不是只需要一个就行了？」）。
         *
         * 这一步的含义是「节点建好了」，产物要到 `runNode` 那一步才有；而缩略图读的是
         * 节点**当前**状态，于是节点跑完后这张卡也长出同一批图 —— 两张卡各来一遍同样的
         * 九张图，看起来像重复。产物图只留给「已运行生成」那一张卡。
         */
        nodeIds: [],
        failed,
      }
    }
    case 'runNode':
    case 'runFrom':
    case 'runGroup': {
      const outcomes = asArray(r.outcomes).map(asRecord)
      return {
        lines: outcomes.length
          ? outcomes.map((o) =>
              o.ok === false
                ? `${clean(o.title || '目标节点')} 运行失败：${clean(o.error ?? '未知原因')}`
                : `${clean(o.title || '目标节点')} 运行完成`,
            )
          : problems,
        nodeIds: outcomes
          .filter((o) => (failed ? o.ok === false : o.ok !== false))
          .map((o) => String(o.nodeId)),
        failed,
      }
    }
    case 'updateNode': {
      return { lines: failed ? problems : ['参数已更新'], nodeIds: [], failed }
    }
    case 'moveNodes': {
      const moved = asArray(r.moved)
      return {
        lines: failed ? problems : [`移动 ${moved.length} 个节点`],
        nodeIds: moved.map((item) => String(asRecord(item).nodeId)),
        failed,
      }
    }
    case 'arrangeNodes': {
      const positions = asArray(r.positions)
      return {
        lines: failed ? problems : [`按 ${String(r.layout ?? '网格')} 排列 ${positions.length} 个节点`],
        nodeIds: positions.map((item) => String(asRecord(item).nodeId)),
        failed,
      }
    }
    case 'resizeNodes': {
      const nodes = asArray(r.nodes)
      return {
        lines: failed ? problems : [`调整 ${nodes.length} 个节点的画布尺寸`],
        nodeIds: nodes.map((item) => String(asRecord(item).nodeId)),
        failed,
      }
    }
    case 'deleteNodes': {
      const ids = asArray(r.deletedNodeIds).map(String)
      return {
        lines: failed ? problems : [`删除 ${ids.length} 个节点`],
        nodeIds: [],
        failed,
      }
    }
    case 'deleteEdges': {
      const ids = asArray(r.deletedEdgeIds).map(String)
      return {
        lines: failed ? problems : [`取消 ${ids.length} 条连线`],
        nodeIds: [],
        failed,
      }
    }
    case 'compareNodes': {
      const id = typeof r.compareNodeId === 'string' ? r.compareNodeId : ''
      return {
        lines: failed ? problems : ['已建立 A/B 对比节点'],
        nodeIds: id ? [id] : [],
        failed,
      }
    }
    case 'sliceImage': {
      const waiting = r.waitingForSelection === true
      return {
        lines: failed
          ? problems
          : [
              waiting
                ? '已打开灯箱，等待框选'
                : typeof r.nodeId === 'string'
                  ? '已生成选区图片'
                  : '图片处理完成',
            ],
        nodeIds: typeof r.nodeId === 'string' ? [r.nodeId] : [],
        failed,
      }
    }
    case 'splitGrid': {
      const ids = asArray(r.nodeIds).map(String)
      return { lines: failed ? problems : [`已切分为 ${ids.length} 个节点`], nodeIds: ids, failed }
    }
    case 'manageGroups': {
      const action = r.action === 'ungroup' ? 'ungroup' : 'group'
      const line = action === 'group' ? `已打组（${asArray(r.memberIds).length} 个成员）` : `已解组（释放 ${Number(r.releasedCount ?? 0)} 个节点）`
      return { lines: failed ? problems : [line], nodeIds: typeof r.groupId === 'string' && action === 'group' ? [r.groupId] : [], failed }
    }
    case 'stopRun': {
      return { lines: failed ? problems : [`已停止任务：${clean(r.stopped ?? 'all')}`], nodeIds: [], failed }
    }
    default: {
      return { lines: failed ? problems : [], nodeIds: [], failed }
    }
  }
}

/**
 * 消息序列 → 对话条目。
 *
 * 配对规则：`role:'assistant'` 里的每次 `toolCalls` 生成一张步骤卡，
 * 后面 `role:'tool'` 且 `toolCallId` 对得上的那条把结果填进那张卡。
 * **对不上的 tool 消息直接丢**（例如上下文窗口截断留下的半截），
 * 不能凭空冒出一张没有请求的卡。
 */
export function toConversation(
  messages: readonly ChatMessage[],
  nodeTitles?: NodeTitleMap,
): ConversationItem[] {
  const out: ConversationItem[] = []
  const stepAt = new Map<string, number>()
  let currentProcess: ConversationProcess | null = null
  let lastUserAt: number | undefined
  const planUiTools = new Set([
    'proposeTaskPlan',
    'updateTaskStep',
    'requestTaskConfirmation',
  ])
  const timeOf = (message: ChatMessage) =>
    typeof message.createdAt === 'number' &&
    Number.isFinite(message.createdAt) &&
    message.createdAt > 0
      ? { createdAt: message.createdAt }
      : {}
  const ensureProcess = (message: ChatMessage) => {
    if (currentProcess) return currentProcess
    const startedAt =
      lastUserAt ??
      (typeof message.createdAt === 'number' && message.createdAt > 0
        ? message.createdAt
        : undefined)
    currentProcess = {
      kind: 'process',
      entries: [],
      ...(startedAt ? { startedAt } : {}),
    }
    out.push(currentProcess)
    return currentProcess
  }
  const finishProcess = (at?: number) => {
    const process = currentProcess
    if (!process || process.finishedAt !== undefined) return
    process.finishedAt = at ?? process.entries.at(-1)?.createdAt
  }

  for (const [messageIndex, m] of messages.entries()) {
    if (m.role === 'system') continue
    if (m.hiddenFromConversation) continue
    if (m.role === 'assistant' && m.phaseEvent) {
      const phase = m.phaseEvent.phase
      if (isAgentPhase(phase)) {
        ensureProcess(m).entries.push({
          id: `phase-event-${messageIndex}`,
          text: phase === 'referenceAnalysis'
            ? m.phaseEvent.title
            : m.phaseEvent.detail?.trim() || m.phaseEvent.title,
          phase,
          // 参考分析始终折成「参考素材分析结束…」一行；「未完成」等原因留在展开区（2026-11-12）
          collapsedSummary: phase === 'referenceAnalysis' && !m.phaseEvent.title.startsWith(agentPhaseTitle(phase)) ? agentPhaseTitle(phase) : m.phaseEvent.title,
          ...timeOf(m),
        })
      }
    }

    if (m.role === 'user') {
      finishProcess()
      currentProcess = null
      lastUserAt =
        typeof m.createdAt === 'number' && m.createdAt > 0
          ? m.createdAt
          : lastUserAt
      /**
       * 用户那条用**原文**（`display`，保留 chip 标记）渲染：回看时能看见自己引用了谁
       * （用户 2026-10-05 第 5 条）。没有 `display` 的老消息按 `content` 显示。
       */
      const shown = m.display ?? m.content
      if (shown.trim()) {
        const imageNodeIds = [
          ...new Set(
            (m.imageNodeIds ?? []).filter(
              (nodeId): nodeId is string => typeof nodeId === 'string' && nodeId.length > 0,
            ),
          ),
        ]
        const questionAnswers = parseQuestionCardAnswerMessage(m.content) // 问题卡回答 → 折叠摘要
        out.push({
          kind: 'user',
          text: shown,
          ...timeOf(m),
          ...(imageNodeIds.length > 0 ? { imageNodeIds } : {}),
          ...(questionAnswers ? { questionAnswers } : {}),
        })
      }
      continue
    }

    if (m.role === 'assistant') {
      const hasTools = (m.toolCalls?.length ?? 0) > 0
      const content = hasTools
        ? publicProcessText(m.content)
        : visibleAssistantReply(m.content)
      const reasoning = visibleReasoningText(m.reasoning ?? '')
      if (hasTools && content) {
        ensureProcess(m).entries.push({
          id: `process-${messageIndex}`,
          text: displayNodeText(content, nodeTitles),
          source: 'intent',
          ...timeOf(m),
        })
      }
      if (reasoning) {
        ensureProcess(m).entries.push({
          id: `process-${messageIndex}-reasoning`,
          text: displayNodeText(reasoning, nodeTitles),
          source: 'reasoning',
          ...timeOf(m),
        })
      }
      /**
       * 带工具调用的正文也要进时间线。
       *
       * 用户要看到 Codex 式的过程，而不是任务完成前只剩「正在理解」。模型在调用工具前
       * 写下的计划、判断和下一步行动正是公开过程；工具结果仍由步骤卡承接，二者不冲突。
       * 空正文依旧不生成空气泡。
       */
      if (content && !hasTools) {
        out.push({ kind: 'text', text: content, ...timeOf(m) })
        finishProcess(m.createdAt)
      }
      for (const call of m.toolCalls ?? []) {
        if (planUiTools.has(call.name)) continue
        stepAt.set(call.id, out.length)
        const phase = agentPhaseForTool(call.name)
        out.push({
          kind: 'step',
          ...timeOf(m),
          id: call.id,
          tool: call.name,
          label: toolPendingLabel(call.name),
          lines: [],
          nodeIds: [],
          failed: false,
          ...(phase ? { phase } : {}),
        })
      }
      continue
    }

    // role === 'tool'：把结果填回它那张卡
    const at = m.toolCallId ? stepAt.get(m.toolCallId) : undefined
    if (at === undefined) continue
    const item = out[at]
    if (!item || item.kind !== 'step') continue
    const described = describeToolResult(item.tool, m.content, nodeTitles)
    /**
     * 标题也要跟着结果改：**先**见到 toolCalls 时只能按工具名猜，等结果回来
     * 才知道成没成。失败还顶着「工作流已创建」是最误导人的一处。
     */
    const { stepLabel, ...describedFields } = described
    const resolvedLabel =
      stepLabel ?? toolLabelOf(item.tool, described.failed)
    out[at] = { ...item, ...describedFields, label: resolvedLabel }
    const phase = item.phase
    if (phase) {
      ensureProcess(m).entries.push({
        id: `phase-${m.toolCallId ?? at}`,
        ...agentPhaseStepLine(phase, resolvedLabel, described.failed),
        phase,
        ...timeOf(m),
      })
    }
  }

  stripQuestionCardEchoes(out) // 问题卡回合：正文 / 旁白不复述题目（questionCardProjection.ts）
  /**
   * **中间失败只是重试过程，不该留在对话里**（用户 2026-10-06 第七批 #182）。
   *
   * 用户原话：「图一 agent 给了我大量的报错（工作流没建成）这种报错不需要显示，
   * 因为他后面给我实现了」。真机上那一次连续出现了五行「工作流没建成」，
   * 最后才是「工作流已创建」—— 用户看到的是一屏红字加一个成功，
   * 既不知道哪张卡是结论，也会以为事情一直没办成。
   *
   * 规则：**同一个工具只要有更靠后的成功，它之前的失败就丢掉**；
   * 后面没有再成功过的失败**照旧留着** —— 那是真失败，必须让用户看见（这是这条的边界，
   * 别顺手把所有失败都藏起来）。
   */
  const lastOkAt = new Map<string, number>()
  const lastOkAtByNode = new Map<string, number>()
  out.forEach((item, i) => {
    if (item.kind !== 'step' || item.failed) return
    lastOkAt.set(item.tool, i)
    for (const nodeId of item.nodeIds) lastOkAtByNode.set(nodeId, i)
  })
  return out.filter((item, i) => {
    if (item.kind !== 'step' || !item.failed) return true
    const okAt = lastOkAt.get(item.tool)
    if (okAt !== undefined && okAt > i) return false
    const nodesRecovered =
      item.nodeIds.length > 0 &&
      item.nodeIds.every((nodeId) => (lastOkAtByNode.get(nodeId) ?? -1) > i)
    return !nodesRecovered
  })
}

/**
 * 时间线过程只收录渠道公开返回的真实过程摘要。它在界面上默认收成一行，
 * 用户展开后才显示整段历史。
 */
export function processEntriesOf(
  messages: readonly ChatMessage[],
  nodeTitles?: NodeTitleMap,
): ConversationProcessEntry[] {
  return messages.flatMap((message, index) => {
    if (message.role !== 'assistant') return []
    const hasTools = (message.toolCalls?.length ?? 0) > 0
    const rows: ConversationProcessEntry[] = []
    const intent = hasTools ? publicProcessText(message.content) : ''
    if (intent) {
      rows.push({
        id: `process-${index}`,
        text: displayNodeText(intent, nodeTitles),
        source: 'intent',
        ...(typeof message.createdAt === 'number' &&
        Number.isFinite(message.createdAt) &&
        message.createdAt > 0
          ? { createdAt: message.createdAt }
          : {}),
      })
    }
    const reasoning = visibleReasoningText(message.reasoning ?? '')
    if (reasoning) {
      rows.push({
        id: `process-${index}-reasoning`,
        text: displayNodeText(reasoning, nodeTitles),
        source: 'reasoning',
        ...(typeof message.createdAt === 'number' &&
        Number.isFinite(message.createdAt) &&
        message.createdAt > 0
          ? { createdAt: message.createdAt }
          : {}),
      })
    }
    return rows
  })
}
