import type { ChatMessage, NodeInput, ToolDeclaration } from '../../../domain/shared/execution/types'
import type { AgentToolRequest } from '../../../domain/agent/toolRequest'
import { AGENT_CONFIRM_TOOL_NAMES, AGENT_READ_TOOL_NAMES, AGENT_WRITE_TOOL_NAMES, agentToolDefinitionOf } from '../../../domain/agent/toolRegistry'
import type { ChannelAdapter } from '../../../platform/channels/types'
import { errorTextOf } from '../../../shared/result'
import { createId } from '../../../shared/id'
import { AgentToolEffectBlockedError } from '../../../features/shared/agent/AgentToolEffectLedger'
import {
  BLOCKED_CLAIM_MESSAGE,
  claimsCanvasActionDone,
  createAgentCanvasClaimGuard,
  hasSuccessfulCanvasMutation,
  toolResultFailed as failedToolValue,
} from './agentCanvasClaimGuard'
import { finishOrRecoverNoToolsTurn, confirmRunNodeFromFinalAnswer, recoverRunNodeConfirmation } from './agentRunConfirmationGuard'
import { parseEscapedAgentAction, parseJsonAgentAction } from './jsonToolFallback'
import { lastBatchWasImageResearch, projectToolMessageForModel } from './agentResearchProjection'
import { parseAgentToolArguments } from './agentToolArgs'
import { reviewBeforeVisualDenial } from './agentVisualClaimGuard'
import { QUESTION_CARD_TOOL, questionCardTurn } from '../../../domain/agent/questionCard'

/**
 * Agent 循环（设计文档 §4）。
 *
 * 一轮对话就是「问模型 → 看它要不要调工具 → 调完回填 → 再问」的往复。
 * 这个文件只管循环本身，工具的具体实现调用方注入 —— 所以它能用假 adapter 完整单测，
 * 而循环的刹车（打转、轮数上限）恰恰是最不能靠手点验证的部分。
 *
 * ## 为什么「写」与「花钱」的工具要跳出循环
 *
 * 用户 2026-10-01 定的规矩：花钱的动作默认停下等确认（设计文档 §9）。
 * 实现上就是**不在循环里执行**这类工具，而是把请求交回界面 ——
 * 界面确认后再用 `resumeAgentTurn` 把执行结果喂回去继续。
 * 若在循环里直接执行，确认就成了一句空话。
 */

export const AGENT_DEFAULT_MAX_STEPS = 8

/** 读类：循环里直接跑，结果回填给模型 */
const READ_TOOLS = new Set<string>(AGENT_READ_TOOL_NAMES)
/**
 * 建图类：循环里**直接落地**，不问用户。
 *
 * 用户 2026-10-02 定了这条口径（对着参考产品的截图）：
 * 「他直接给我新建进去，但是生成与否需要让我确认，取消后也不会撤回已经新建到
 * 画布中的工作流（包括图片链接和提示词和新的节点的参数设置）」。
 *
 * 道理也站得住：**建节点不花钱**，而且整份计划是一次原子 dispatch（一次撤销全回退）。
 * 真正该拦的是花钱那一步。此前把建图也拦在确认卡后面，反而把「点确认 = 批准建图」
 * 和「点确认 = 批准花钱」混成了一件事 —— 用户点完发现画布还是空的（那是另一个
 * bug），体验上完全分不清发生了什么。
 */
const WRITE_TOOLS = new Set<string>(AGENT_WRITE_TOOL_NAMES)
/** 花钱 / 改已有节点：跳出循环，等用户确认 */
const CONFIRM_TOOLS = new Set<string>(AGENT_CONFIRM_TOOL_NAMES)

export type { AgentToolRequest } from '../../../domain/agent/toolRequest'

export interface AgentLoopCheckpoint {
  kind: 'max_steps'
  maxSteps: number
  completedSteps: number
}

export interface AgentLoopActivity {
  id: string
  phase: 'thinking' | 'tool'
  status: 'running' | 'done' | 'failed'
  tool?: string
  /** 渠道公开返回的真实过程摘要；只用于当前一行，不参与模型上下文。 */
  detail?: string
}

export type AgentLoopOutcome =
  /** 模型给了文字回答，本轮结束 */
  | { kind: 'message'; text: string; messages: ChatMessage[] }
  /** 模型要做写 / 花钱的动作，等用户确认（界面据此出预览卡） */
  | { kind: 'confirm'; request: AgentToolRequest; messages: ChatMessage[] }
  /** 渠道 / 解析错误，中止本轮 */
  | {
      kind: 'error'
      message: string
      messages: ChatMessage[]
      /** 模型请求前的结构化失败阶段；用于 Job 事件定位，不进入对话正文。 */
      phase?: string
      /** 工具副作用可能已发生；界面必须转 needs_attention，不能当普通失败重试。 */
      needsAttention?: { toolCallId?: string; reason: string }
    }
  /** 触发刹车（轮数上限 / 反复调同一个工具） */
  | {
      kind: 'stopped'
      reason: string
      messages: ChatMessage[]
      /** 仅轮数预算耗尽时给出；用户可以带着现有工具结果继续。 */
      checkpoint?: AgentLoopCheckpoint
    }

export interface AgentLoopDeps {
  adapter: Pick<ChannelAdapter, 'completeText'>
  streamModel?: (
    request: Parameters<ChannelAdapter['completeText']>[0],
    signal: AbortSignal,
    onChunk: (chunk: {
      kind: 'reasoning' | 'content' | 'tool'
      text: string
    }) => void,
  ) => ReturnType<ChannelAdapter['completeText']>
  onProcess?: (
    kind: 'reasoning' | 'content' | 'tool',
    text: string,
  ) => void
  /** 丢弃本轮已经流到界面的废弃草稿，避免被门禁拦下的文字继续挂在过程区。 */
  onProcessReset?: () => void
  channelId: string
  model: string
  tools: readonly ToolDeclaration[]
  /**
   * 渐进式能力披露：`readCapabilities` 命中后，同一轮后续模型调用立即拿到
   * 匹配工具的完整 schema。返回的仍是普通工具声明，权限与确认逻辑不绕过。
   */
  discoverCapabilities?: (args: unknown) => Promise<{
    result: unknown
    tools: readonly ToolDeclaration[]
  }>
  /**
   * `native`：渠道支持 OpenAI `tools` / `tool_calls`（默认）。
   * `json`：渠道不返回 tool_calls，走设计文档 §7 路线 B ——
   * 提示词要求模型每次只输出一个 `{"tool":"...","args":{...}}`，系统解析后执行。
   */
  toolMode?: 'native' | 'json'
  /** 执行**读类**工具，返回要回填给模型的结果（失败也照常返回一个说明对象） */
  executeRead: (name: string, args: unknown, callId: string) => Promise<unknown>
  /** 执行**建图类**工具（`applyPlan`）：直接落到画布上，不等确认 */
  executeWrite: (name: string, args: unknown, callId: string) => Promise<unknown>
  /** 用户这次明确提供的节点素材；各轮模型请求复用同一批节点引用。 */
  inputs?: readonly NodeInput[]
  /**
   * 确认**之前**的预检（可选）。
   *
   * 返回 `{ ok: false, result }` 时**不弹确认卡**，直接把 `result` 回填给模型，
   * 让它在同一轮里自己改。存在的理由就是用户 2026-10-02 报的那件事：
   * 「重复让我确认新建工作流，重复了三次，画布上什么都没有」—— 计划不合法时
   * 还让用户先点一次确认，点完才告诉他不行，是最气人的那种交互。
   *
   * 为什么放在循环里而不是每个调用点自己记得：确认卡是**这里**弹的，
   * 预检就该和它挨着；散在调用点迟早有一条路径漏掉。
   */
  precheck?: (
    name: string,
    args: unknown,
  ) =>
    | { ok: true; args?: unknown }
    | { ok: false; result: unknown }
  /**
   * 取出在下一次模型调用前应插入的运行中引导。实现方必须按 id 去重；
   * 循环会在每个工具批次结束后再次调用，不会中断已经发出的模型请求。
   */
  takeSteering?: () =>
    | readonly ChatMessage[]
    | Promise<readonly ChatMessage[]>
  /** 公开工作进度：只上报真实的阶段与工具状态，不包含模型私有思维链。 */
  onActivity?: (activity: AgentLoopActivity) => void
  /** 推送当前消息快照，让过程正文在任务结束前就能进入时间线。 */
  onProgress?: (messages: readonly ChatMessage[]) => void
  signal: AbortSignal
  maxSteps?: number
}

/** G-R1：图片调研成功后结果卡就是回答，模型的收尾正文不进对话。 */
const finalTextAfterImageResearch = (messages: readonly ChatMessage[], text: string): string =>
  lastBatchWasImageResearch(messages) ? '' : text

const PARSE_FAILED = Symbol('parse-failed')

/** 参数解析失败**不抛**：把错误回填给模型让它重发，这是它能自己修的问题（§4） */
function parseArgs(raw: string): unknown | typeof PARSE_FAILED {
  try {
    return parseAgentToolArguments(raw)
  } catch {
    return PARSE_FAILED
  }
}

const toolResult = (callId: string, toolName: string, value: unknown): ChatMessage => ({
  role: 'tool',
  toolCallId: callId,
  toolName,
  content: JSON.stringify(value ?? {}),
  createdAt: Date.now(),
})

/** 工具调用的指纹，用于发现「反复调同一个」 */
const callFingerprint = (name: string, args: unknown): string =>
  `${name}:${JSON.stringify(args ?? {})}`

async function askModel(
  history: ChatMessage[],
  deps: AgentLoopDeps,
  tools: readonly ToolDeclaration[],
) {
  const request = {
    kind: 'text' as const,
    channelId: deps.channelId,
    model: deps.model,
    // 给了 messages 就以它为准；prompt 只是老路径的兜底，这里留空
    prompt: '',
    inputs: [...(deps.inputs ?? [])],
    params: {},
    tools: deps.toolMode === 'json' ? [] : tools,
    // G-R1：图片调研结果只给模型一句摘要（落盘的 tool 消息不变，画廊照常渲染）。
    messages: history.map((original) => {
      const protocolMessage = { ...projectToolMessageForModel(original) }
      delete protocolMessage.createdAt
      delete protocolMessage.reasoning
      delete protocolMessage.hiddenFromConversation
      return protocolMessage
    }),
  }
  if (!deps.streamModel) return deps.adapter.completeText(request, deps.signal)
  return deps.streamModel(request, deps.signal, (chunk) => {
    deps.onProcess?.(chunk.kind, chunk.text)
  })
}

/** 跑一轮（可能是多步工具调用）：要么给出回答、要么要求确认、要么停下 */
export async function runAgentTurn(
  history: readonly ChatMessage[],
  deps: AgentLoopDeps,
): Promise<AgentLoopOutcome> {
  const messages = [...history]
  const maxSteps = deps.maxSteps ?? AGENT_DEFAULT_MAX_STEPS
  let activeTools = [...deps.tools]
  const allowedToolNames = new Set(activeTools.map((tool) => tool.name))
  const seenCalls = new Map<string, number>()
  let visualReviewRan = false
  const emitProgress = () => deps.onProgress?.([...messages])
  const pullSteering = async (): Promise<number> => {
    if (!deps.takeSteering) return 0
    const steering = await deps.takeSteering()
    if (steering.length > 0) {
      messages.push(...steering)
      emitProgress()
      /**
       * 引导是新的用户指令。它到达后，视觉验收“只读终点”只约束验收刚结束的旧回合，
       * 不能再把用户明确发出的下一步挡回去。
       */
      visualReviewRan = false
    }
    return steering.length
  }
  const emitActivity = (activity: AgentLoopActivity) => {
    deps.onActivity?.(activity)
  }
  const loadDiscoveredTools = (
    discovered: Awaited<ReturnType<NonNullable<AgentLoopDeps['discoverCapabilities']>>>,
  ): readonly string[] => {
    const known = new Set(activeTools.map((tool) => tool.name))
    const added = discovered.tools.filter((tool) => !known.has(tool.name))
    if (added.length === 0) return []
    activeTools = [...activeTools, ...added]
    for (const tool of added) allowedToolNames.add(tool.name)
    return added.map((tool) => tool.name)
  }
  const canvasClaimGuard = createAgentCanvasClaimGuard({
    messages,
    allowedToolNames,
    discoverCapabilities: deps.discoverCapabilities,
    loadDiscoveredTools,
    emitActivity,
    emitProgress,
  })
  const { discoverBeforeCapabilityDenial, guardFinalCanvasClaims, verifiedFinalText } =
    canvasClaimGuard
  const checkVisualDenial = async (
    text: string, step: number,
  ) => reviewBeforeVisualDenial({
      messages,
      text,
      step,
      tools: allowedToolNames,
      hasImageInputs: (deps.inputs ?? []).some(
        (item) => item.kind === 'asset' && item.mime.toLowerCase().startsWith('image/'),
      ),
      executeRead: deps.executeRead,
      onActivity: deps.onActivity,
      onProgress: deps.onProgress,
    })
  const unreliableVisualDescription = (): AgentLoopOutcome => {
    deps.onProcessReset?.()
    return { kind: 'error', message: '当前模型没有给出可靠图片描述', messages }
  }

  const recoveredRun = recoverRunNodeConfirmation(messages, allowedToolNames, deps.precheck)
  if (recoveredRun) return (emitProgress(), recoveredRun)
  let emptyCutoffRetries = 0
  for (let step = 0; step < maxSteps; step += 1) {
    await pullSteering()
    emitActivity({ id: `thinking-${step}`, phase: 'thinking', status: 'running' })
    let result: Awaited<ReturnType<typeof askModel>>
    try {
      result = await askModel(messages, deps, activeTools)
    } catch (e) {
      // 渠道错误（401 / 限流）**不回填**：那是配置问题，模型改不了（§4）
      return { kind: 'error', message: errText(e), messages }
    }
    if (result.reasoning?.trim()) {
      emitActivity({
        id: `reasoning-${step}`,
        phase: 'thinking',
        status: 'done',
        detail: result.reasoning.trim(),
      })
    }

    let calls = result.toolCalls ?? []
    let showAssistantText = true
    const escaped = calls.length === 0 ? parseEscapedAgentAction(result.text) : null
    if (escaped && allowedToolNames.has(escaped.name)) {
      calls = [{ id: createId('escapedcall'), name: escaped.name, args: JSON.stringify(escaped.args ?? {}) }]
      showAssistantText = false
    }
    /**
     * 路线 B：渠道不支持原生 tools 时，模型每次只输出一个 JSON 工具调用。
     * 解析不出来就如实拒绝，不让它把“我无法调用工具”当成最终回答。
     */
    if (calls.length === 0 && deps.toolMode === 'json') {
      const action = parseJsonAgentAction(result.text)
      if (action?.name === 'final') {
        if ((await pullSteering()) > 0) continue
        const finalArgs = (action.args ?? {}) as { message?: unknown }
        const message = typeof finalArgs.message === 'string' ? finalArgs.message : result.text
        const pendingJsonRun = confirmRunNodeFromFinalAnswer({ messages, allowedToolNames, precheck: deps.precheck, text: message }) // A6：JSON 模式收尾同样由程序弹运行确认
        if (pendingJsonRun) return (emitProgress(), pendingJsonRun)
        const visualGuard = await checkVisualDenial(message, step)
        if (visualGuard === 'unreliable') return unreliableVisualDescription()
        if (visualGuard === 'retry' || await discoverBeforeCapabilityDenial(message, step)) {
          deps.onProcessReset?.()
          continue
        }
        const guard = await guardFinalCanvasClaims(message, step)
        if (guard === 'continue') {
          deps.onProcessReset?.()
          continue
        }
        if (guard === 'blocked') {
          deps.onProcessReset?.()
          return { kind: 'error', message: BLOCKED_CLAIM_MESSAGE, messages }
        }
        const verified = finalTextAfterImageResearch(messages, verifiedFinalText(message)) // A7 + G-R1
        messages.push({
          role: 'assistant',
          content: verified,
          ...(result.reasoning ? { reasoning: result.reasoning } : {}),
          createdAt: Date.now(),
        })
        return { kind: 'message', text: verified, messages }
      }
      // 普通问答本来就可能不需要工具；有正文就交下方最终回答守卫。
      if (!action && !result.text.trim()) {
        return { kind: 'error', message: '这个对话模型没有返回可交付内容，也没有按要求输出 JSON 工具调用。请换一个支持 tools 的模型，或让它按 {"tool":"...","args":{...}} 输出。', messages }
      }
      if (action) {
        calls = [{ id: createId('jsoncall'), name: action.name, args: JSON.stringify(action.args ?? {}) }]
        showAssistantText = false
      }
    }
    if (calls.length === 0) {
      if ((await pullSteering()) > 0) continue
      const noTool = finishOrRecoverNoToolsTurn({
        retries: emptyCutoffRetries,
        finishReason: result.finishReason,
        messages,
        allowedToolNames,
        precheck: deps.precheck,
        text: showAssistantText ? result.text : '',
        reasoning: result.reasoning ?? '',
      })
      if (noTool?.kind === 'outcome') return (emitProgress(), noTool.outcome)
      if (noTool?.kind === 'error') return (deps.onProcessReset?.(), { kind: 'error', message: noTool.message, messages })
      if (noTool?.kind === 'retry') {
        emptyCutoffRetries = noTool.retries
        deps.onProcessReset?.()
        emitProgress()
        continue
      }
      const visualGuard = await checkVisualDenial(result.text, step)
      if (visualGuard === 'unreliable') return unreliableVisualDescription()
      if (visualGuard === 'retry' || await discoverBeforeCapabilityDenial(result.text, step)) {
        deps.onProcessReset?.()
        continue
      }
      const guard = await guardFinalCanvasClaims(result.text, step)
      if (guard === 'continue') {
        deps.onProcessReset?.()
        continue
      }
      if (guard === 'blocked') {
        deps.onProcessReset?.()
        return { kind: 'error', message: BLOCKED_CLAIM_MESSAGE, messages }
      }
      const verified = finalTextAfterImageResearch(messages, verifiedFinalText(result.text)) // A7 + G-R1
      messages.push({
        role: 'assistant',
        content: verified,
        ...(result.reasoning ? { reasoning: result.reasoning } : {}),
        createdAt: Date.now(),
      })
      return { kind: 'message', text: verified, messages }
    }

    const isPostReviewBlocked = (name: string) =>
      name !== 'requestTaskConfirmation' &&
      (WRITE_TOOLS.has(name) || CONFIRM_TOOLS.has(name))
    const terminalIndex = calls.findIndex(
      (call) => agentToolDefinitionOf(call.name)?.terminalAfter,
    )
    const reviewGuardActive =
      terminalIndex >= 0
        ? calls.some(
            (call, index) => index > terminalIndex && isPostReviewBlocked(call.name),
          )
        : visualReviewRan && calls.some((call) => isPostReviewBlocked(call.name))
    let reviewBlocksTurn = false
    if (reviewGuardActive) {
      /**
       * 引导可能恰好在这次模型请求期间到达。此时先取一次：
       * 有引导就丢掉这份旧动作、带着用户最新要求重新问模型；
       * 没有引导才过滤掉验收后的写操作，并把本轮正常收口成说明。
       */
      const steering = deps.takeSteering ? await deps.takeSteering() : []
      if (steering.length > 0) {
        messages.push(...steering)
        visualReviewRan = false
        continue
      }
      calls = calls.filter((call, index) => {
        if (terminalIndex >= 0) {
          return index <= terminalIndex || !isPostReviewBlocked(call.name)
        }
        return !isPostReviewBlocked(call.name)
      })
      reviewBlocksTurn = true
    }

    const prematureCompletion = claimsCanvasActionDone(result.text)
    const hidePrematureCompletion =
      showAssistantText &&
      !!prematureCompletion &&
      !hasSuccessfulCanvasMutation(messages, prematureCompletion.category)
    if (hidePrematureCompletion) {
      deps.onProcessReset?.()
      messages.push({
        role: 'system',
        content:
          '这次回答在工具结果返回前就声称画布动作已经完成。' +
          '该文本没有执行证据，已从对话中撤下；继续执行工具后必须按真实结果回答。',
        createdAt: Date.now(),
      })
    }

    messages.push({
      role: 'assistant',
      content: showAssistantText && !hidePrematureCompletion ? result.text : '',
      ...(result.reasoning ? { reasoning: result.reasoning } : {}),
      createdAt: Date.now(),
      toolCalls: calls.map((c) => ({ id: c.id, name: c.name, args: c.args })),
    })
    emitProgress()

    /**
     * 一次模型返回可能带多个 tool_calls。循环里任何“提前返回”都必须先给
     * 未执行的调用补上明确的未执行结果，否则下一轮模型请求会出现悬空 tool_call。
     */
    const finishWithUnexecutedResults = (
      outcome: AgentLoopOutcome,
      handledCallIds: ReadonlySet<string>,
      startCallId: string,
      currentResult?: ChatMessage,
    ): AgentLoopOutcome => {
      const startIndex = calls.findIndex((call) => call.id === startCallId)
      const from = startIndex >= 0 ? startIndex : calls.length
      const extras: ChatMessage[] = currentResult ? [currentResult] : []
      for (let index = from; index < calls.length; index += 1) {
        const call = calls[index]!
        if (handledCallIds.has(call.id) || call.id === currentResult?.toolCallId) {
          continue
        }
        extras.push(
          toolResult(call.id, call.name, {
            ok: false,
            canceled: outcome.kind === 'confirm',
            notStarted: true,
            error:
              outcome.kind === 'confirm'
                ? '前面的工具在等待用户确认，这次调用没有开始执行。'
                : '任务在这一步停止，这次调用没有开始执行。',
          }),
        )
      }
      if (extras.length === 0) return outcome
      return {
        ...outcome,
        messages: [...outcome.messages, ...extras],
      }
    }

    const handledCallIds = new Set<string>()
    for (const call of calls) {
      if (!allowedToolNames.has(call.name)) {
        messages.push(
          toolResult(call.id, call.name, {
            ok: false,
            error: `本轮未提供工具 ${call.name}，请只使用当前声明里的工具`,
          }),
        )
        handledCallIds.add(call.id)
        continue
      }
      let args = parseArgs(call.args)
      if (args === PARSE_FAILED) {
        messages.push(
          toolResult(call.id, call.name, {
            ok: false,
            error: 'arguments 不是合法 JSON，请重新发一次',
          }),
        )
        handledCallIds.add(call.id)
        continue
      }

      if (call.name === QUESTION_CARD_TOOL) {
        // 问题卡：不暂停工具；发出后本回合结束，回答作为下一条用户消息回来（questionCard.ts）。
        const card = questionCardTurn(call.id, args)
        handledCallIds.add(call.id)
        messages.push(card.toolMessage)
        if (card.text === null) continue
        emitActivity({ id: call.id, phase: 'tool', status: 'done', tool: call.name })
        const asked = finishWithUnexecutedResults({ kind: 'message', text: card.text, messages }, handledCallIds, call.id)
        messages.splice(0, messages.length, ...asked.messages, { role: 'assistant', content: card.text, createdAt: Date.now() })
        emitProgress()
        return { kind: 'message', text: card.text, messages }
      }

      if (call.name === 'readCapabilities' && deps.discoverCapabilities) {
        canvasClaimGuard.noteCapabilityDiscoveryRan()
        emitActivity({
          id: call.id,
          phase: 'tool',
          status: 'running',
          tool: call.name,
        })
        try {
          const discovered = await deps.discoverCapabilities(args)
          loadDiscoveredTools(discovered)
          emitActivity({
            id: call.id,
            phase: 'tool',
            status: failedToolValue(discovered.result) ? 'failed' : 'done',
            tool: call.name,
          })
          messages.push(toolResult(call.id, call.name, discovered.result))
        } catch (error) {
          emitActivity({
            id: call.id,
            phase: 'tool',
            status: 'failed',
            tool: call.name,
          })
          messages.push(
            toolResult(call.id, call.name, {
              ok: false,
              error: errText(error),
            }),
          )
        }
        handledCallIds.add(call.id)
        continue
      }

      /**
       * 刹车①：同一个工具 + 同样参数反复调。
       * 第 2 次提醒、第 3 次直接停 —— 这是模型打转最常见的形态（§4）。
       */
      const fp = callFingerprint(call.name, args)
      const times = (seenCalls.get(fp) ?? 0) + 1
      seenCalls.set(fp, times)
      if (times >= 3) {
        return finishWithUnexecutedResults(
          {
          kind: 'stopped',
          /**
           * 用户 2026-10-06 第七批 #189：「我换了一个 llm 之后规划就非常清晰的，基本上没有出错，
           * 是不是 llm 模型的问题」——**是**。规划能力确实跟对话模型强相关，
           * 而用户此刻最需要知道的不是「停下了」，而是**下一步该怎么办**。
           * 所以这句要把可行动作说出来：换个更擅长规划的对话模型（面板顶部就能换）。
           */
          reason:
            `反复调用同一个工具（${call.name}）且参数相同，已停下 —— ` +
            '这个对话模型这几轮没能给出可用的计划。换一个更擅长规划的对话模型（面板顶部那枚模型）再试一次通常就通了。',
          messages,
          },
          handledCallIds,
          call.id,
        )
      }
      if (times === 2) {
        messages.push(
          toolResult(call.id, call.name, {
            ok: false,
            error: `你刚做过同样的 ${call.name}，换个做法或直接给结论`,
          }),
        )
        handledCallIds.add(call.id)
        continue
      }

      /** 写操作与确认操作共用预检；返回的 args 会携带隐藏的前置条件。 */
      const pre = deps.precheck?.(call.name, args)
      if (pre && pre.ok === false) {
        messages.push(toolResult(call.id, call.name, pre.result))
        handledCallIds.add(call.id)
        continue
      }
      if (pre?.ok === true && pre.args !== undefined) args = pre.args
      if (CONFIRM_TOOLS.has(call.name)) {
        // 写 / 花钱：跳出循环，交界面等确认（§9）
        /**
         * 当前调用要等用户批准，后面同批调用也还没有开始。
         * 这里先不补结果：批准时由 `resumeAgentTurn` 按 call 顺序补
         * “当前真实结果 + 后续 notStarted”，取消时由确认结算一次补齐。
         */
        return {
          kind: 'confirm',
          request: { callId: call.id, name: call.name, args },
          messages,
        }
      }
      /**
       * 建图类：**直接执行**（不问用户），把自检结果回填 ——
       * 模型靠它决定补连线还是改图。
       */
      if (WRITE_TOOLS.has(call.name)) {
        emitActivity({
          id: call.id,
          phase: 'tool',
          status: 'running',
          tool: call.name,
        })
        let wrote: unknown
        try {
          wrote = await deps.executeWrite(call.name, args, call.id)
        } catch (e) {
          if (e instanceof AgentToolEffectBlockedError) {
            emitActivity({
              id: call.id,
              phase: 'tool',
              status: 'failed',
              tool: call.name,
            })
            return finishWithUnexecutedResults(
              {
              kind: 'error',
              message: e.message,
              messages,
              ...(e.status === 'needs_attention'
                ? {
                    needsAttention: {
                      toolCallId: e.outcome.effect.toolCallId,
                      reason: e.message,
                    },
                  }
                : {}),
              },
              handledCallIds,
              call.id,
              toolResult(call.id, call.name, {
                ok: false,
                error: e.message,
                ...(e.status === 'needs_attention' ? { needsAttention: true } : {}),
              }),
            )
          }
          wrote = { ok: false, problems: [errText(e)] }
        }
        emitActivity({
          id: call.id,
          phase: 'tool',
          status: failedToolValue(wrote) ? 'failed' : 'done',
          tool: call.name,
        })
        messages.push(toolResult(call.id, call.name, wrote))
        handledCallIds.add(call.id)
        continue
      }
      if (!READ_TOOLS.has(call.name)) {
        emitActivity({
          id: call.id,
          phase: 'tool',
          status: 'failed',
          tool: call.name,
        })
        messages.push(
          toolResult(call.id, call.name, { ok: false, error: `没有这个工具：${call.name}` }),
        )
        handledCallIds.add(call.id)
        continue
      }

      let outcome: unknown
      emitActivity({
        id: call.id,
        phase: 'tool',
        status: 'running',
        tool: call.name,
      })
      try {
        outcome = await deps.executeRead(call.name, args, call.id)
      } catch (e) {
        if (e instanceof AgentToolEffectBlockedError) {
          emitActivity({
            id: call.id,
            phase: 'tool',
            status: 'failed',
            tool: call.name,
          })
          return finishWithUnexecutedResults(
            {
            kind: 'error',
            message: e.message,
            messages,
            ...(e.status === 'needs_attention'
              ? {
                  needsAttention: {
                    toolCallId: e.outcome.effect.toolCallId,
                    reason: e.message,
                  },
                }
              : {}),
            },
            handledCallIds,
            call.id,
            toolResult(call.id, call.name, {
              ok: false,
              error: e.message,
              ...(e.status === 'needs_attention' ? { needsAttention: true } : {}),
            }),
          )
        }
        outcome = { ok: false, error: errText(e) }
      }
      emitActivity({
        id: call.id,
        phase: 'tool',
        status: failedToolValue(outcome) ? 'failed' : 'done',
        tool: call.name,
      })
      handledCallIds.add(call.id)
      messages.push(toolResult(call.id, call.name, outcome))
      if (agentToolDefinitionOf(call.name)?.terminalAfter) visualReviewRan = true
    }
    emitProgress()
    if (reviewBlocksTurn) {
      const message =
        '视觉验收已完成，问题清单已返回。子代理不会自动修改画布或重新生成；' +
        '请先查看验收摘要，再决定下一步。'
      messages.push({
        role: 'assistant',
        content: message,
        ...(result.reasoning ? { reasoning: result.reasoning } : {}),
        createdAt: Date.now(),
      })
      emitProgress()
      return { kind: 'message', text: message, messages }
    }
  }

  // 刹车②：轮数上限（§4）
  return {
    kind: 'stopped',
    reason:
      `本轮连续 ${maxSteps} 步仍在推进，已保存检查点。` +
      '可以点击“继续任务”接着跑，不需要重新描述要求。',
    messages,
    checkpoint: {
      kind: 'max_steps',
      maxSteps,
      completedSteps: maxSteps,
    },
  }
}

/**
 * 用户确认（或取消）之后把结果喂回去继续这一轮（§4）。
 *
 * 取消也要回填 —— 不回填的话模型不知道自己那条请求被拒了，会一直等，
 * 或者下一步基于「我已经建好了」这个错误前提继续说话。
 */
export async function resumeAgentTurn(
  history: readonly ChatMessage[],
  callId: string,
  payload: unknown,
  deps: AgentLoopDeps,
  toolName?: string,
): Promise<AgentLoopOutcome> {
  const messages = [...history]
  const existingResultIds = new Set(
    messages.flatMap((message) =>
      message.role === 'tool' && message.toolCallId ? [message.toolCallId] : [],
    ),
  )
  const requestMessage = [...messages]
    .reverse()
    .find(
      (message) =>
        message.role === 'assistant' &&
        message.toolCalls?.some((call) => call.id === callId),
    )
  const requestIndex =
    requestMessage?.toolCalls?.findIndex((call) => call.id === callId) ?? -1

  if (!existingResultIds.has(callId)) {
    messages.push(toolResult(callId, toolName ?? '', payload))
    existingResultIds.add(callId)
  }

  /**
   * 用户确认前，同一批 tool_calls 里排在前面的调用可以已经执行，后面的调用
   * 则明确没有开始。确认后要先把当前真实结果补上，再按原顺序补后续 notStarted；
   * 不能把结果提前塞在确认之前，否则模型会同时看到“未执行”和“真实结果”。
   */
  if (requestMessage?.toolCalls && requestIndex >= 0) {
    for (const later of requestMessage.toolCalls.slice(requestIndex + 1)) {
      if (existingResultIds.has(later.id)) continue
      messages.push(
        toolResult(later.id, later.name, {
          ok: false,
          canceled: false,
          notStarted: true,
          error: '前面的工具在等待用户确认，这次调用没有开始执行。',
        }),
      )
      existingResultIds.add(later.id)
    }
  }

  return runAgentTurn(messages, deps)
}

/** 保留既有公开名；异常转人话的真实实现仍唯一在 `shared/result`。 */
export const errText = errorTextOf
