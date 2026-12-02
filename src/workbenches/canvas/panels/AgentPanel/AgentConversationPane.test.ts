import { createElement, createRef } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { AgentSession } from '../../../../state/agent/sessionStore'
import { createAgentSessionStore } from '../../../../state/agent/sessionStore'
import { createMemoryPlatform } from '../../../../platform/memory'
import { AgentConversationPane } from './AgentConversationPane'

const session: AgentSession = {
  id: 'session-1',
  projectId: 'project-1',
  title: '会话一',
  channelId: '',
  model: 'model-1',
  imageModel: 'image-1',
  videoModel: '',
  messages: [],
  pendingSteers: [],
  queuedTurns: [],
  createdAt: 1,
  updatedAt: 1,
}

function renderPane(
  patch: Partial<Parameters<typeof AgentConversationPane>[0]> = {},
): string {
  const callbacks = {
    onConversationScroll: vi.fn(),
    onCopyReply: vi.fn(),
    onRetry: vi.fn(),
    onToggleStep: vi.fn(),
    onAdvanceToNext: vi.fn(),
    onContinueTask: vi.fn(),
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
    onJumpToLatest: vi.fn(),
    onGuideQueuedTurn: vi.fn(),
    onRemoveQueued: vi.fn(),
    onQueueMenuIdChange: vi.fn(),
    onQueueMenuPositionChange: vi.fn(),
    onBeginQueueEdit: vi.fn(),
    onCommitQueueEdit: vi.fn(),
    onEditingQueueIdChange: vi.fn(),
    onEditingQueueTextChange: vi.fn(),
    onResumeQueue: vi.fn(),
  }
  return renderToStaticMarkup(
    createElement(AgentConversationPane, {
      current: session,
      status: { kind: 'idle' },
      items: [],
      visibleItems: [],
      latestProcessIndex: -1,
      streamingTextIndex: -1,
      liveActivities: [],
      liveProcess: '',
      runTasks: undefined,
      copiedKey: null,
      expanded: new Set<string>(),
      hashOfNode: new Map<string, string>(),
      thumbOf: () => null,
      currentTurnHasProcess: false,
      skillCount: 12,
      onUseSuggestion: vi.fn(),
      pendingPlan: null,
      advancingTaskPlan: false,
      scrollRef: createRef<HTMLDivElement>(),
      showJumpToLatest: false,
      queueMenuId: null,
      queueMenuPosition: null,
      editingQueueId: null,
      editingQueueTurn: null,
      editingQueueText: '',
      ...callbacks,
      ...patch,
    }),
  )
}

describe('AgentConversationPane', () => {
  it('空会话显示 Agent 能力和可点击起稿建议', () => {
    const html = renderPane()

    expect(html).toContain('data-agent-scroll-wrap')
    expect(html).toContain('data-agent-content')
    expect(html).toContain('data-agent-messages')
    expect(html).toContain('data-agent-welcome')
    expect(html).toContain('data-agent-welcome-title')
    expect(html).toContain('今天想画点什么？')
    expect(html).toContain('data-agent-welcome-suggestion="image"')
    expect(html).toContain('data-agent-welcome-suggestion="workflow"')
    expect(html).toContain('data-agent-welcome-suggestion="skill"')
  })

  it('★★ 计划卡位于唯一内容滚动区内，未来步骤不提前显示验收标签', () => {
    const html = renderPane({
      current: {
        ...session,
        taskPlan: {
          id: 'plan-scroll',
          title: '品牌视觉执行计划',
          steps: [
            {
              id: 'current',
              title: '生成首屏主视觉',
              status: 'in_progress',
              requiresConfirmation: true,
            },
            {
              id: 'future',
              title: '生成卖点分屏',
              status: 'pending',
              requiresConfirmation: true,
            },
          ],
          currentStepId: 'current',
          createdAt: 1,
          updatedAt: 1,
        },
      },
    })
    const contentAt = html.indexOf('data-agent-content')
    const dockAt = html.indexOf('data-agent-task-plan-dock')
    const messagesAt = html.indexOf('data-agent-messages')
    expect(contentAt).toBeGreaterThanOrEqual(0)
    expect(contentAt).toBeLessThan(dockAt)
    expect(dockAt).toBeLessThan(messagesAt)
    expect(html).toContain('data-agent-task-step="current"')
    expect(html).toContain('完成需验收')
    expect(html).toMatch(
      /data-agent-task-step="future"[\s\S]*?data-agent-task-step-status="pending"/,
    )
    expect(html).not.toMatch(
      /data-agent-task-step="future"[\s\S]*?完成需验收/,
    )
  })

  it('★★ 生成结果就绪后直接出现“等你验收”，不依赖模型再发确认', () => {
    const html = renderPane({
      current: {
        ...session,
        taskPlan: {
          id: 'plan-review',
          title: '电商主图套图',
          steps: [
            {
              id: 'hero',
              title: '首屏主视觉',
              status: 'in_progress',
              requiresConfirmation: true,
              resultsReadyAt: 20,
            },
            {
              id: 'detail',
              title: '详情页派生图',
              status: 'pending',
            },
          ],
          currentStepId: 'hero',
          createdAt: 1,
          updatedAt: 20,
        },
      },
      onAdvanceToNext: vi.fn(),
    })
    expect(html).toContain('data-agent-task-review')
    expect(html).toContain('结果已生成，正在等你验收')
    expect(html).toContain('验收通过，继续')
    expect(html).toContain('待你验收')
  })

  it('确认卡仍在对话流内，并保留批准与取消语义', () => {
    const html = renderPane({
      status: {
        kind: 'awaitingConfirm',
        request: {
          callId: 'call-1',
          name: 'runNode',
          args: { nodeIds: ['node-1'] },
        },
      },
      pendingPlan: {
        tool: 'runNode',
        title: '是否运行节点「主图」生成图片？',
        lines: ['跑 1 个节点（会花钱）'],
        action: '批准运行',
      },
    })

    expect(html).toContain('data-agent-preview="runNode"')
    expect(html).toContain('data-agent-confirm')
    expect(html).toContain('data-agent-cancel')
    expect(html).toContain('批准运行')
  })

  it('排队信息仍位于输入区之前', () => {
    const html = renderPane({
      current: {
        ...session,
        queuedTurns: [
          {
            id: 'turn-1',
            text: '排在后面',
            createdAt: 2,
            channelId: '',
            model: 'model-1',
          },
        ],
      },
    })

    expect(html).toContain('data-agent-queue')
    expect(html).toContain('排在后面')
    expect(html).toContain('data-agent-scroll-wrap')
  })

  it('检查点明确显示恢复了多少持久历史与工具账本', () => {
    const html = renderPane({
      current: {
        ...session,
        id: 'session-context-1234',
        messages: [
          { role: 'user', content: '做一套品牌图' },
          {
            role: 'assistant',
            content: '',
            toolCalls: [{ id: 'call-1', name: 'readGraph', args: '{}' }],
          },
          {
            role: 'tool',
            content: '读取完成',
            toolCallId: 'call-1',
            toolName: 'readGraph',
          },
        ],
        continuation: {
          reason: 'max_steps',
          maxSteps: 12,
          createdAt: 2,
        },
      },
      status: { kind: 'paused', message: '已达到检查点' },
    })

    expect(html).toContain('data-agent-context-recovery')
    expect(html).toContain('已保存 3 条历史')
    expect(html).toContain('1 条用户需求')
    expect(html).toContain('1 条工具结果')
    expect(html).toContain('data-agent-context-injection')
    expect(html).toContain('最近 1 条工具账本')
  })

  it('★★ 真实 store 领取后，活动回合不再渲染成等待队列行', async () => {
    const sessions = createAgentSessionStore(createMemoryPlatform().storage)
    const created = await sessions.create({
      projectId: 'project-1',
      channelId: '',
      model: 'model-1',
    })
    await sessions.enqueueTurn(created.id, {
      id: 'turn-active',
      text: '正在运行的手帕种草图',
      createdAt: 2,
      channelId: '',
      model: 'model-1',
    })
    const claimed = await sessions.claimNextQueuedTurn(created.id)
    expect(claimed?.session).toMatchObject({
      activeTurnId: 'turn-active',
      activeTurn: { id: 'turn-active' },
      queuedTurns: [],
    })

    const html = renderPane({
      current: claimed!.session,
      status: { kind: 'thinking' },
    })
    expect(html).not.toContain('data-agent-queue')
    expect(html).not.toContain('正在运行的手帕种草图')
  })

  it('最后一张未回答的问题卡渲染成可交互表单；用户接话后不再显示', () => {
    const step = {
      kind: 'step' as const,
      id: 'call-q',
      tool: 'askQuestions',
      label: '问题卡已发出',
      lines: ['1. 尺寸？'],
      nodeIds: [],
      failed: false,
      questions: [
        { id: 'size', question: '尺寸？', options: ['3:4'], multiple: false, allowFreeText: true },
      ],
    }
    const onAnswerQuestionCard = vi.fn()
    const html = renderPane({ items: [step], visibleItems: [step], onAnswerQuestionCard })
    expect(html).toContain('data-agent-question-card="call-q"')
    expect(html).toContain('data-agent-question-option="size:3:4"')
    const answered = [step, { kind: 'user' as const, text: '3:4' }]
    expect(
      renderPane({ items: answered, visibleItems: answered, onAnswerQuestionCard }),
    ).not.toContain('data-agent-question-card')
    expect(renderPane({ items: [step], visibleItems: [step] })).not.toContain(
      'data-agent-question-card',
    )
  })

  it('运行状态残留时，已发出问题卡仍然可点；提交会进入现有排队路径', () => {
    const step = {
      kind: 'step' as const,
      id: 'call-busy-q',
      tool: 'askQuestions',
      label: '问题卡已发出',
      lines: ['1. 尺寸？'],
      nodeIds: [],
      failed: false,
      questions: [
        { id: 'size', question: '尺寸？', options: ['3:4'], multiple: false, allowFreeText: true },
      ],
    }
    const html = renderPane({
      items: [step],
      visibleItems: [step],
      status: { kind: 'thinking' },
      onAnswerQuestionCard: vi.fn(),
    })

    expect(html).toContain('data-agent-question-option="size:3:4"')
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*data-agent-question-option/)
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*data-agent-question-skip/)
  })

  it('问题卡回答 / 跳过的用户消息折成一行摘要，不再铺开整段「问题卡回答：…」气泡', () => {
    const answered = {
      kind: 'user' as const,
      text: '问题卡回答：\n1. 尺寸？ → 3:4',
      questionAnswers: { skipped: false, answeredCount: 1, rows: [{ question: '尺寸？', answer: '3:4' }] },
    }
    const html = renderPane({ items: [answered], visibleItems: [answered] })
    expect(html).toContain('data-agent-question-summary="answered"')
    expect(html).toContain('已回答 1 题')
    expect(html).not.toContain('data-agent-bubble="user"')
    const skipped = { ...answered, questionAnswers: { ...answered.questionAnswers, skipped: true, answeredCount: 0 } }
    expect(renderPane({ items: [skipped], visibleItems: [skipped] })).toContain('已跳过')
  })
})
