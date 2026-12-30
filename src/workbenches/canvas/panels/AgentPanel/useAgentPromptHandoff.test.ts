import { createElement } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { describe, expect, it, vi } from 'vitest'
import type { CanvasStore } from '../../../../state/workbenches/canvas/store'
import {
  clearAgentHandoff,
  hasPendingPromptAgentHandoff,
  sendPromptToAgent,
  subscribePromptAgentHandoff,
  takePromptAgentHandoff,
} from '../../../../features/canvas/agentHandoff'
import { useAgentPromptHandoff } from './useAgentPromptHandoff'

function HookHarness(props: Parameters<typeof useAgentPromptHandoff>[0]) {
  useAgentPromptHandoff(props)
  return null
}

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20))
  })
}

describe('useAgentPromptHandoff & prompt agentHandoff', () => {
  it('按 projectId 隔离投递、支持一次性认领与 clearAgentHandoff 清理', () => {
    const pid = 'proj-handoff-1'
    const listener = vi.fn()
    const off = subscribePromptAgentHandoff(pid, listener)

    sendPromptToAgent(pid, { text: '生成三视图', skillId: 'sk-1', autoSend: true })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(hasPendingPromptAgentHandoff(pid)).toBe(true)

    const taken = takePromptAgentHandoff(pid)
    expect(taken).toEqual({ text: '生成三视图', skillId: 'sk-1', autoSend: true })
    expect(hasPendingPromptAgentHandoff(pid)).toBe(false)
    expect(takePromptAgentHandoff(pid)).toBeNull()

    sendPromptToAgent(pid, { text: '待清理', autoSend: false })
    clearAgentHandoff(pid)
    expect(hasPendingPromptAgentHandoff(pid)).toBe(false)
    off()
  })

  it('画布 Agent 会话就绪后挂参考图、切技能、切换 handoff.model 并发起发送', async () => {
    const pid = 'proj-handoff-2'
    const nodes: Array<Record<string, unknown>> = []
    const store = {
      getSnapshot: () => ({ nodes, edges: [] }),
    } as unknown as CanvasStore
    const setSkill = vi.fn().mockResolvedValue(undefined)
    const pickModel = vi.fn().mockResolvedValue(undefined)
    const sendText = vi.fn().mockResolvedValue(undefined)
    const setDraft = vi.fn()
    const attachFiles = vi.fn(async () => {
      nodes.push({ id: 'node-img-1', type: 'media', x: 0, y: 0, w: 200, h: 200, title: '参考主图', data: {} })
    })
    const file = new File(['abc'], 'ref.png', { type: 'image/png' })

    sendPromptToAgent(pid, {
      text: '按这张参考图做海报',
      skillId: 'sk-poster',
      model: 'Gemini 3.8 Flash',
      chatChannelId: 'station-2',
      files: [file],
      autoSend: true,
    })

    let tree!: TestRenderer.ReactTestRenderer
    await act(async () => {
      tree = TestRenderer.create(
        createElement(HookHarness, {
          active: true,
          projectId: pid,
          currentId: 'sess-1',
          store,
          attachFiles,
          setSkill,
          pickModel,
          setDraft,
          sendText,
          runPromiseDetached: (task) => {
            void task
          },
        }),
      )
    })
    await flush()

    expect(attachFiles).toHaveBeenCalledWith([file], { insertMentions: false })
    expect(setSkill).toHaveBeenCalledWith('sk-poster')
    expect(pickModel).toHaveBeenCalledWith('Gemini 3.8 Flash', 'station-2')
    expect(sendText).toHaveBeenCalledTimes(1)
    const sent = String(sendText.mock.calls[0][0])
    expect(sent).toContain('@[参考主图](node:node-img-1)')
    expect(sent).toContain('按这张参考图做海报')
    expect(setDraft).not.toHaveBeenCalled()

    await act(async () => {
      tree.unmount()
    })
  })

  it('空文本但携带对话/生成模型与回读/自动参数时：写入会话配置但不自动发送消息', async () => {
    const pid = 'proj-handoff-3'
    const store = {
      getSnapshot: () => ({ nodes: [], edges: [] }),
    } as unknown as CanvasStore
    const setSkill = vi.fn().mockResolvedValue(undefined)
    const pickModel = vi.fn().mockResolvedValue(undefined)
    const setModelKind = vi.fn().mockResolvedValue(undefined)
    const patchContextWindow = vi.fn().mockResolvedValue(undefined)
    const setAutoRun = vi.fn().mockResolvedValue(undefined)
    const sendText = vi.fn().mockResolvedValue(undefined)
    const setDraft = vi.fn()
    const attachFiles = vi.fn().mockResolvedValue(undefined)

    sendPromptToAgent(pid, {
      text: '',
      model: 'GPT-6 Astra',
      imageModel: 'Nano Banana 3',
      videoModel: 'Veo 3.1 Lite',
      contextWindow: 50,
      autoRun: true,
      autoSend: false,
    })

    let tree!: TestRenderer.ReactTestRenderer
    await act(async () => {
      tree = TestRenderer.create(
        createElement(HookHarness, {
          active: true,
          projectId: pid,
          currentId: 'sess-2',
          store,
          attachFiles,
          setSkill,
          pickModel,
          setModelKind,
          patchContextWindow,
          setAutoRun,
          setDraft,
          sendText,
          runPromiseDetached: (task) => {
            void task
          },
        }),
      )
    })
    await flush()

    expect(pickModel).toHaveBeenCalledWith('GPT-6 Astra')
    expect(setModelKind).toHaveBeenCalledWith('imageModel', 'Nano Banana 3')
    expect(setModelKind).toHaveBeenCalledWith('videoModel', 'Veo 3.1 Lite')
    expect(patchContextWindow).toHaveBeenCalledWith(50)
    expect(setAutoRun).toHaveBeenCalledWith(true)
    expect(sendText).not.toHaveBeenCalled()
    expect(setDraft).not.toHaveBeenCalled()

    await act(async () => {
      tree.unmount()
    })
  })

  it('按 attachments 顺序物化节点并原位替换正文里的草稿 @ 芯片，与图序号一致', async () => {
    const pid = 'proj-handoff-ordered'
    const nodes: Array<Record<string, unknown>> = []
    const store = {
      getSnapshot: () => ({ nodes, edges: [] }),
    } as unknown as CanvasStore
    const sendText = vi.fn().mockResolvedValue(undefined)
    const setDraft = vi.fn()
    const attachFiles = vi.fn(async (files: FileList | readonly File[] | null) => {
      const arr = files ? Array.from(files) : []
      arr.forEach((f, idx) => {
        nodes.push({
          id: `real-node-${idx + 1}`,
          type: 'media',
          x: 0,
          y: 0,
          w: 200,
          h: 200,
          title: f.name.replace(/\.[^.]+$/, ''),
          data: {},
        })
      })
    })
    const f1 = new File(['a'], '雨夜.png', { type: 'image/png' })
    const f2 = new File(['b'], '晴天.png', { type: 'image/png' })

    sendPromptToAgent(pid, {
      text: '把 @[雨夜](node:draft-1) 的氛围融入 @[晴天](node:draft-2) 构图',
      attachments: [
        { draftId: 'draft-1', file: f1, label: '雨夜' },
        { draftId: 'draft-2', file: f2, label: '晴天' },
      ],
      autoSend: true,
    })

    let tree!: TestRenderer.ReactTestRenderer
    await act(async () => {
      tree = TestRenderer.create(
        createElement(HookHarness, {
          active: true,
          projectId: pid,
          currentId: 'sess-ordered',
          store,
          attachFiles,
          setSkill: vi.fn().mockResolvedValue(undefined),
          pickModel: vi.fn().mockResolvedValue(undefined),
          setDraft,
          sendText,
          runPromiseDetached: (task) => {
            void task
          },
        }),
      )
    })
    await flush()

    expect(attachFiles).toHaveBeenCalledWith([f1, f2], { insertMentions: false })
    expect(sendText).toHaveBeenCalledWith(
      '把 @[雨夜](node:real-node-1) 的氛围融入 @[晴天](node:real-node-2) 构图',
      undefined,
    )

    await act(async () => {
      tree.unmount()
    })
  })

  it('首轮自动发送传 2 张图仅 @ 第 2 张或全用口头图序时，sendText 第 2 参读取最新落库 session（保序 pendingAssetIds + 全参数）且不写 draft', async () => {
    for (const scenario of [
      {
        pid: 'proj-handoff-stale-1',
        text: '在 @[晴天](node:draft-2) 中放入图一',
        expectedBody: '@[雨夜](node:real-1) 在 @[晴天](node:real-2) 中放入图一',
      },
      {
        pid: 'proj-handoff-stale-2',
        text: '把图一放到图二里',
        expectedBody: '@[雨夜](node:real-1) @[晴天](node:real-2) 把图一放到图二里',
      },
    ]) {
      const nodes: Array<Record<string, unknown>> = []
      const store = {
        getSnapshot: () => ({ nodes, edges: [] }),
      } as unknown as CanvasStore
      let liveSession: Record<string, unknown> = {
        id: `sess-${scenario.pid}`,
        projectId: scenario.pid,
        title: '默认',
        messages: [],
        queuedTurns: [],
        pendingAssetIds: [],
        model: undefined,
        skillId: undefined,
        imageModel: undefined,
        videoModel: undefined,
        contextWindow: 20,
        autoRun: false,
      }
      const sendText = vi.fn().mockResolvedValue(undefined)
      const setDraft = vi.fn()
      const attachFiles = vi.fn(async (files: FileList | readonly File[] | null) => {
        const arr = files ? Array.from(files) : []
        const addedIds: string[] = []
        arr.forEach((f, idx) => {
          const id = `real-${idx + 1}`
          addedIds.push(id)
          nodes.push({
            id,
            type: 'media',
            x: 0,
            y: 0,
            w: 200,
            h: 200,
            title: f.name.replace(/\.[^.]+$/, ''),
            data: {},
          })
        })
        liveSession = {
          ...liveSession,
          pendingAssetIds: [...(liveSession.pendingAssetIds as string[]), ...addedIds],
        }
      })
      const setSkill = vi.fn(async (skillId: string) => {
        liveSession = { ...liveSession, skillId }
      })
      const pickModel = vi.fn(async (model: string) => {
        liveSession = { ...liveSession, model }
      })
      const setModelKind = vi.fn(async (kind: 'imageModel' | 'videoModel', model: string) => {
        liveSession = { ...liveSession, [kind]: model }
      })
      const patchContextWindow = vi.fn(async (contextWindow: number) => {
        liveSession = { ...liveSession, contextWindow }
      })
      const setAutoRun = vi.fn(async (autoRun: boolean) => {
        liveSession = { ...liveSession, autoRun }
      })
      const loadLatestSession = vi.fn(async () => liveSession as never)

      const f1 = new File(['a'], '雨夜.png', { type: 'image/png' })
      const f2 = new File(['b'], '晴天.png', { type: 'image/png' })

      sendPromptToAgent(scenario.pid, {
        text: scenario.text,
        skillId: 'sk-merge',
        model: 'Deepseek 4.1 Flash',
        imageModel: 'Nano Banana 3',
        videoModel: 'Veo 3.1',
        contextWindow: 50,
        autoRun: true,
        attachments: [
          { draftId: 'draft-1', file: f1, label: '雨夜' },
          { draftId: 'draft-2', file: f2, label: '晴天' },
        ],
        autoSend: true,
      })

      let tree!: TestRenderer.ReactTestRenderer
      await act(async () => {
        tree = TestRenderer.create(
          createElement(HookHarness, {
            active: true,
            projectId: scenario.pid,
            currentId: String(liveSession.id),
            store,
            attachFiles,
            setSkill,
            pickModel,
            setModelKind,
            patchContextWindow,
            setAutoRun,
            setDraft,
            loadLatestSession,
            sendText,
            runPromiseDetached: (task) => {
              void task
            },
          }),
        )
      })
      await flush()

      expect(attachFiles).toHaveBeenCalledWith([f1, f2], { insertMentions: false })
      expect(setDraft).not.toHaveBeenCalled()
      expect(loadLatestSession).toHaveBeenCalledTimes(1)
      expect(sendText).toHaveBeenCalledTimes(1)
      const [sentBody, passedSession] = sendText.mock.calls[0]!
      expect(sentBody).toBe(scenario.expectedBody)
      expect(passedSession).toMatchObject({
        id: liveSession.id,
        pendingAssetIds: ['real-1', 'real-2'],
        skillId: 'sk-merge',
        model: 'Deepseek 4.1 Flash',
        imageModel: 'Nano Banana 3',
        videoModel: 'Veo 3.1',
        contextWindow: 50,
        autoRun: true,
      })

      await act(async () => {
        tree.unmount()
      })
    }
  })

  it('#1306 方案 A 按意图智能补全 @ 芯片并支持音视频 MIME（4 场景 + 口述序数解析）', async () => {
    const {
      parseOrdinalNumber,
      extractOralAssetIndices,
      buildHandoffAutoSendBody,
    } = await import('./handoffMentionResolution')

    expect(parseOrdinalNumber('三')).toBe(3)
    expect(parseOrdinalNumber('十一')).toBe(11)
    expect(parseOrdinalNumber('20')).toBe(20)
    expect(parseOrdinalNumber('0')).toBeNull()

    expect(extractOralAssetIndices('在 @[雨夜](node:r1) 中放入图三和音频2，忽略第 99 张', 4)).toEqual([2, 1])

    const nodes = [
      { id: 'r1', label: '雨夜', kind: 'node' as const },
      { id: 'r2', label: '开场视频', kind: 'video' as const },
      { id: 'r3', label: '配乐', kind: 'audio' as const },
    ]
    // ① 已有 @ 且无口头序号 → 不额外补
    expect(buildHandoffAutoSendBody('把 @[雨夜](node:r1) 裁为 16:9，再加入 @[配乐](audio:r3)', nodes)).toBe(
      '把 @[雨夜](node:r1) 裁为 16:9，再加入 @[配乐](audio:r3)',
    )
    // ② 既有 @ 又有口头序号 → 只补口头点到但尚未 @ 的
    expect(buildHandoffAutoSendBody('把 @[雨夜](node:r1) 接在视频2后面', nodes)).toBe(
      '@[开场视频](video:r2) 把 @[雨夜](node:r1) 接在视频2后面',
    )
    // ③ 无 @ 但有口头序号 → 只补口头点到的
    expect(buildHandoffAutoSendBody('让图一配合音频三做片头', nodes)).toBe(
      '@[雨夜](node:r1) @[配乐](audio:r3) 让图一配合音频三做片头',
    )
    // ④ 无 @ 也无口头序号 → 全量按序补在开头
    expect(buildHandoffAutoSendBody('把这些素材融合做个短片', nodes)).toBe(
      '@[雨夜](node:r1) @[开场视频](video:r2) @[配乐](audio:r3) 把这些素材融合做个短片',
    )
  })

  it('#1310 webChannelsReady=false 时不抢跑消费 handoff，就绪后立即带上 model/skill 芯片自动发送', async () => {
    const store = {
      getSnapshot: () => ({ nodes: [], edges: [] }),
    } as unknown as CanvasStore
    const attachFiles = vi.fn(async () => undefined)
    const setSkill = vi.fn(async () => undefined)
    const pickModel = vi.fn(async () => undefined)
    const setModelKind = vi.fn(async () => undefined)
    const setDraft = vi.fn()
    const sendText = vi.fn(async () => undefined)
    const loadLatestSession = vi.fn(async () => ({ id: 's-live', projectId: 'p-1310', channelId: 'ch-1', model: 'm' } as never))

    sendPromptToAgent('p-1310', {
      text: '@[豆包 · Seedream 5.5](model:web:doubao:seedream-5.5) @[分镜拆解](skill:sk-1) @[角色一致](skill:sk-2) 生成分镜图',
      skillId: 'sk-1',
      imageModel: 'web:doubao:seedream-5.5',
      autoSend: true,
    })

    function Harness({ webChannelsReady }: { webChannelsReady: boolean }) {
      useAgentPromptHandoff({
        active: true,
        projectId: 'p-1310',
        currentId: 's-live',
        webChannelsReady,
        store,
        attachFiles,
        setSkill,
        pickModel,
        setModelKind,
        setDraft,
        loadLatestSession,
        sendText,
        runPromiseDetached: (task) => {
          void task
        },
      })
      return null
    }

    let tree!: TestRenderer.ReactTestRenderer
    await act(async () => {
      tree = TestRenderer.create(createElement(Harness, { webChannelsReady: false }))
    })
    await flush()
    expect(sendText).not.toHaveBeenCalled()

    await act(async () => {
      tree.update(createElement(Harness, { webChannelsReady: true }))
    })
    await flush()

    expect(setSkill).toHaveBeenCalledWith('sk-1')
    expect(setModelKind).toHaveBeenCalledWith('imageModel', 'web:doubao:seedream-5.5')
    expect(sendText).toHaveBeenCalledTimes(1)
    expect((sendText.mock.calls as unknown[][])[0]![0]).toBe(
      '@[豆包 · Seedream 5.5](model:web:doubao:seedream-5.5) @[分镜拆解](skill:sk-1) @[角色一致](skill:sk-2) 生成分镜图',
    )

    await act(async () => {
      tree.unmount()
    })
  })

  it('#1315 L1-3: 未选用 web 模型时无需等待 webChannelsReady，且会话字段并发更新', async () => {
    const store = {
      getSnapshot: () => ({ nodes: [], edges: [] }),
    } as unknown as CanvasStore
    const attachFiles = vi.fn(async () => undefined)
    let releaseSkill!: () => void
    const setSkill = vi.fn(() => new Promise<void>((resolve) => { releaseSkill = resolve }))
    const pickModel = vi.fn(async () => undefined)
    const setModelKind = vi.fn(async () => undefined)
    const patchContextWindow = vi.fn(async () => undefined)
    const setAutoRun = vi.fn(async () => undefined)
    const setDraft = vi.fn()
    const sendText = vi.fn(async () => undefined)
    const loadLatestSession = vi.fn(async () => ({ id: 's-fast', projectId: 'p-1315', channelId: 'ch-1', model: 'gpt-4o' } as never))

    sendPromptToAgent('p-1315', {
      text: '直接开画',
      skillId: 'sk-1',
      model: 'gpt-4o',
      imageModel: 'flux-pro',
      contextWindow: 32,
      autoRun: true,
      autoSend: true,
    })

    function Harness() {
      useAgentPromptHandoff({
        active: true,
        projectId: 'p-1315',
        currentId: 's-fast',
        webChannelsReady: false,
        store,
        attachFiles,
        setSkill,
        pickModel,
        setModelKind,
        patchContextWindow,
        setAutoRun,
        setDraft,
        loadLatestSession,
        sendText,
        runPromiseDetached: (task) => {
          void task
        },
      })
      return null
    }

    let tree!: TestRenderer.ReactTestRenderer
    await act(async () => {
      tree = TestRenderer.create(createElement(Harness))
    })
    await flush()

    // 即使 setSkill 尚未 resolve，其余会话写库已并发发出（没有被串行阻塞）
    expect(setSkill).toHaveBeenCalledWith('sk-1')
    expect(pickModel).toHaveBeenCalledWith('gpt-4o')
    expect(setModelKind).toHaveBeenCalledWith('imageModel', 'flux-pro')
    expect(patchContextWindow).toHaveBeenCalledWith(32)
    expect(setAutoRun).toHaveBeenCalledWith(true)
    expect(sendText).not.toHaveBeenCalled()

    releaseSkill()
    await flush()
    expect(sendText).toHaveBeenCalledTimes(1)

    await act(async () => {
      tree.unmount()
    })
  })
})
