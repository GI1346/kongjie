import { normalizeReferenceReview, type ReferenceReviewState } from './referenceReview'
import { ecommerceImageRatioOf, uniformImageRatioOf } from './outputConstraints'
import { isEcommerceImageTask, requiresEcommerceTypography } from './ecommerceIntent'

/**
 * Agent 会话任务标识：同任务微调/同系列延展沿用参考用法，明确换新需求/独立新主体则开新任务（优先级 1–9）。
 */
export interface AgentTaskRef {
  id: string
  brief: string
  startedAt: number
  updatedAt: number
  turns: number
  referenceIds: string[]
  uniformImageRatio?: string
  ecommerceArtDirection?: boolean
  ecommerceTypographyRequired?: boolean
  seriesStage?: 'logo_first'
  referenceReview?: ReferenceReviewState
}

export interface AgentTaskSignals {
  text: string
  internalControl?: boolean
  hasActiveTaskPlan?: boolean
  hasPendingConfirmation?: boolean
  hasActiveContinuation?: boolean
  /** 上一条助手回复是一张尚未回答的问题卡。 */
  answersQuestionCard?: boolean
  /** 本轮 @ 或选中了画布上已有的图片节点。 */
  refersToCanvasImage?: boolean
  /** 本轮消息里显式 @ 的参考卡 id（按提及顺序）。 */
  referenceIds?: readonly string[]
}

export type AgentTaskDecisionReason =
  | 'first'
  | 'explicit_new'
  | 'continuation'
  | 'series'
  | 'refinement'
  | 'canvas_image'
  | 'new_request'
  | 'follow_up'

export interface AgentTaskDecision {
  task: AgentTaskRef
  continued: boolean
  reason: AgentTaskDecisionReason
}

const BRIEF_LIMIT = 80

const EXPLICIT_NEW_PATTERN =
  /换(?:个|一个)?(?:新)?(?:需求|任务|主题|话题|项目|方向)|新(?:的)?(?:需求|任务|项目)|另(?:一|外一)?个(?:需求|任务|项目)|重新开始|从头开始|从零开始|不做(?:这个|这套|这张)了|先不(?:管|做)(?:这个|这套|这张)|另外(?:帮我|再|给我)?(?:做|画|设计|生成)|单独(?:再|帮我|给我)?(?:出|做|画|生成|来)/

const CONTINUATION_PATTERN =
  /^(?:请)?(?:继续|接着|下一步|直接下一步|继续任务|继续生成|把剩下的(?:做|生成)完)/

const SERIES_PATTERN =
  /同(?:一)?系列|系列(?:图|海报|物料)?的?|延展|横版|竖版|方版|长图版|其他尺寸|另一个尺寸|换个尺寸|再(?:来|出|做|生成|画)|多(?:来|出)(?:几|一)|第\s*[二三四五六七八九十\d]+\s*(?:张|版|个|款)|下一(?:张|个|版|款)|另一(?:张|版|款)|配套|同款|一套里|接着做/

const EXPLICIT_SERIES_CUE =
  /同(?:一)?系列|延展|配套|同款|一套里|同风格|第\s*[二三四五六七八九十\d]+\s*(?:张|版|个|款)/
const VARIANT_ONLY_SUBJECT =
  /^(?:横版|竖版|方版|长图版|高清版|不同角度|类似|相似|一样|同样)的?$/
const REFERENCE_OR_EDIT_CUE =
  /参考|基于|保持|改|换|同系列|同款|同风格|延展|配套|上一张|这张|那张/

/**
 * 「再出一张小狗钓鱼」这类句子带有明确的新主体，不是对上一张的系列延展。
 * 仅「再来一张」「再出一张横版的」或含明确系列/参考词的语句才继续归入 series。
 */
export function hasIndependentNewSubject(text: string): boolean {
  if (EXPLICIT_SERIES_CUE.test(text) || REFERENCE_OR_EDIT_CUE.test(text)) return false
  const match = text.match(
    /再(?:来|出|做|生成|画)(?:一|两|三|几|\d+)?(?:张|幅|个|款|份|支|条)([^，。！？!?\s]{2,})/,
  )
  if (!match) return false
  const subject = match[1]!.trim()
  return !VARIANT_ONLY_SUBJECT.test(subject)
}

/** 明确指代上文成品的修改：即使句子里有「做 / 画」也算延续。 */
const STRONG_REFINEMENT_PATTERN =
  /大一[点些]|小一[点些]|再.{0,4}[点些]|更(?:亮|暗|大|小|清|多|少|简|丰|强|弱|鲜|柔)|保持|不变|放大|缩小|这张|那张|这版|那版|这一版|上一张|上一版|刚才|刚刚|上面那|前面那|它的|重新生成|重画|重做|不满意|满意/

/** 普通修改动词：只在不像一句新的出图请求时才算延续。 */
const WEAK_REFINEMENT_PATTERN =
  /改|换|调整|调一下|去掉|删掉|加上|加个|加一|挪|不要|别/

const NEW_REQUEST_PATTERN =
  /(?:做|画|生成|设计|创作|出|来|写|拍)\s*(?:一|几|两|三|四|五|六|\d+)?\s*(?:个|张|套|组|份|幅|款|版|条|段|支|只|位|件|部|页|批|系列)|(?:做|画|设计)个|我(?:想要|想|要|需要)(?:一|做|画|设计|个|张|套)|帮我(?:做|画|设计|生成|出)/

function normalized(text: string): string {
  return text.replace(/\s+/g, '').trim()
}

function briefOf(text: string): string {
  const trimmed = text.replace(/\s+/g, ' ').trim()
  return trimmed.length > BRIEF_LIMIT ? `${trimmed.slice(0, BRIEF_LIMIT)}…` : trimmed
}

/** 台账 usage 的 taskKey：按任务 id，而不是按请求模式。 */
export function referenceTaskKey(task: Pick<AgentTaskRef, 'id'>): string {
  return `task:${task.id}`
}

export function isTaskReferenceKey(taskKey: string): boolean {
  return taskKey.startsWith('task:')
}

export function classifyAgentTaskTurn(
  hasPrevious: boolean,
  signals: AgentTaskSignals,
): AgentTaskDecisionReason {
  if (!hasPrevious) return 'first'
  const text = normalized(signals.text)
  if (EXPLICIT_NEW_PATTERN.test(text)) return 'explicit_new'
  if (
    signals.internalControl === true ||
    signals.hasPendingConfirmation === true ||
    signals.hasActiveContinuation === true ||
    signals.hasActiveTaskPlan === true ||
    signals.answersQuestionCard === true ||
    CONTINUATION_PATTERN.test(text)
  ) {
    return 'continuation'
  }
  if (SERIES_PATTERN.test(text) && !hasIndependentNewSubject(text)) return 'series'
  if (STRONG_REFINEMENT_PATTERN.test(text)) return 'refinement'
  if (signals.refersToCanvasImage === true) return 'canvas_image'
  if (NEW_REQUEST_PATTERN.test(text)) return 'new_request'
  if (WEAK_REFINEMENT_PATTERN.test(text)) return 'refinement'
  return 'follow_up'
}

const NEW_TASK_REASONS: ReadonlySet<AgentTaskDecisionReason> = new Set([
  'first',
  'explicit_new',
  'new_request',
])

export function resolveAgentTask(
  previous: AgentTaskRef | undefined,
  signals: AgentTaskSignals,
  env: { now: number; newId: () => string },
): AgentTaskDecision {
  const reason = classifyAgentTaskTurn(Boolean(previous), signals)
  const mentioned = [...new Set(signals.referenceIds ?? [])]
  const ecommerce = isEcommerceImageTask(signals.text)
  const requestedRatio =
    uniformImageRatioOf(signals.text) ??
    (ecommerce ? ecommerceImageRatioOf(signals.text) : undefined)
  const typographyRequested = requiresEcommerceTypography(signals.text)
  const typography = (ecommerce || previous?.ecommerceArtDirection === true) && typographyRequested
  if (previous && !NEW_TASK_REASONS.has(reason)) {
    return {
      task: {
        ...previous,
        updatedAt: env.now,
        turns: previous.turns + (signals.internalControl === true ? 0 : 1),
        referenceIds: [...new Set([...mentioned, ...previous.referenceIds])],
        ...(requestedRatio || previous.uniformImageRatio
          ? { uniformImageRatio: requestedRatio ?? previous.uniformImageRatio }
          : {}),
        ...(ecommerce || previous.ecommerceArtDirection
          ? { ecommerceArtDirection: true }
          : {}),
        ...(typography || previous.ecommerceTypographyRequired
          ? { ecommerceTypographyRequired: true }
          : {}),
      },
      continued: true,
      reason,
    }
  }
  return {
    task: {
      id: env.newId(),
      brief: briefOf(signals.text),
      startedAt: env.now,
      updatedAt: env.now,
      turns: 1,
      referenceIds: mentioned,
      ...(requestedRatio ? { uniformImageRatio: requestedRatio } : {}),
      ...(ecommerce ? { ecommerceArtDirection: true } : {}),
      ...(typography ? { ecommerceTypographyRequired: true } : {}),
    },
    continued: false,
    reason,
  }
}

export function normalizeAgentTaskRef(value: unknown): AgentTaskRef | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const row = value as Record<string, unknown>
  if (typeof row.id !== 'string' || !row.id) return undefined
  const startedAt = typeof row.startedAt === 'number' ? row.startedAt : 0
  const review = normalizeReferenceReview(row.referenceReview)
  return {
    id: row.id,
    brief: typeof row.brief === 'string' ? row.brief.slice(0, BRIEF_LIMIT + 1) : '',
    startedAt,
    updatedAt: typeof row.updatedAt === 'number' ? row.updatedAt : startedAt,
    turns:
      typeof row.turns === 'number' && Number.isFinite(row.turns) && row.turns > 0
        ? Math.trunc(row.turns)
        : 1,
    referenceIds: Array.isArray(row.referenceIds)
      ? [...new Set(row.referenceIds.filter(
          (id): id is string => typeof id === 'string' && id.length > 0,
        ))]
      : [],
    ...(typeof row.uniformImageRatio === 'string' && /^\d{1,2}:\d{1,2}$/.test(row.uniformImageRatio) ? { uniformImageRatio: row.uniformImageRatio } : {}),
    ...(row.ecommerceArtDirection === true ? { ecommerceArtDirection: true } : {}),
    ...(row.ecommerceTypographyRequired === true ? { ecommerceTypographyRequired: true } : {}),
    ...(row.seriesStage === 'logo_first' ? { seriesStage: 'logo_first' as const } : {}),
    ...(review ? { referenceReview: review } : {}),
  }
}
