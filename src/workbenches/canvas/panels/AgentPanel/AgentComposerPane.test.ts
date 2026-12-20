import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { MentionEditorHandle } from '../../text/MentionEditor'
import type { AgentSession } from '../../../../state/agent/sessionStore'
import { AgentComposerPane } from './AgentComposerPane'
import { researchSelectionActions, researchSelectionStore } from './researchSelection'
import {
  __resetAgentWebResearchForTest,
  setAgentWebResearch,
} from '../../../../state/ui/agentWebResearch'

const session: AgentSession = {
  id: 'session-1',
  projectId: 'project-1',
  title: '会话一',
  channelId: '',
  model: 'GPT-6 Astra',
  imageModel: 'GPT Image 2',
  videoModel: '',
  messages: [],
  pendingSteers: [],
  queuedTurns: [],
  createdAt: 1,
  updatedAt: 1,
}

function renderComposer(
  patch: Partial<Parameters<typeof AgentComposerPane>[0]> = {},
): string {
  return renderToStaticMarkup(
    createElement(AgentComposerPane, {
      current: session,
      status: { kind: 'idle' },
      deliveryMode: 'steer',
      draft: '',
      composerHeight: 180,
      composerResizing: false,
      openPicker: null,
      shownModel: 'GPT-6 Astra',
      chatModelOptions: ['GPT-6 Astra'],
      modelOptionsByKind: {
        image: ['GPT Image 2'],
        video: ['视频模型'],
      },
      globalImageModels: ['GPT Image 2'],
      globalVideoModels: ['视频模型'],
      mentionedModels: new Set<string>(),
      graph: {
        nodes: [{ id: 'node-1', title: '主图', type: 'generation' }],
      },
      libraryAssets: [],
      allSkills: [],
      skillLabel: '技能',
      skillFavs: [],
      skills: { builtinSkills: [], userSkills: [] },
      thumbVersion: 0,
      editorRef: { current: null as MentionEditorHandle | null },
      composerRef: { current: null },
      fileRef: { current: null },
      skillFileRef: { current: null },
      skillDirRef: { current: null },
      composerAvailableHeight: () => 700,
      beginComposerResize: vi.fn(),
      resizeComposerWithKeyboard: vi.fn(),
      replaceDraft: vi.fn(),
      send: vi.fn(),
      stop: vi.fn(),
      attachFiles: vi.fn(),
      addFromLibrary: vi.fn(),
      pickModel: vi.fn(),
      setModelKind: vi.fn(),
      setSkill: vi.fn(),
      toggleSkillFavorite: vi.fn(),
      openSkillLibrary: vi.fn(),
      importSkills: vi.fn(),
      patchSession: vi.fn(),
      setAutoRun: vi.fn(),
      insertMention: vi.fn(),
      setDraft: vi.fn(),
      setOpenPicker: vi.fn(),
      thumbOf: () => null,
      channels: { globalModelOf: () => undefined },
      library: { load: async () => undefined },
      ...patch,
    }),
  )
}

describe('AgentComposerPane', () => {
  it('G-R2: 调研勾选的图片以可移除小标签挂在输入框里，只有勾选也能发送', () => {
    researchSelectionActions('session-1').toggle({
      id: 'bing:0', title: '咖啡海报', url: 'https://www.behance.net/a',
      imageUrl: 'https://img.example.com/a.png', source: 'bing',
    })
    try {
      const html = renderComposer()
      expect(html).toContain('data-agent-research-selection-chip="bing:0"')
      expect(html).toContain('data-agent-research-selection-remove="bing:0"')
      expect(html).toContain('图片 1')
      expect(html).toContain('data-agent-send')
      expect(html).not.toContain('data-agent-send-idle')
      // 正文里不落 reference chip（发送前还没有台账 id）
      expect(html).not.toContain('reference:')
    } finally {
      researchSelectionStore.reset()
    }
    expect(renderComposer()).not.toContain('data-agent-research-selection-chip')
  })

  it('保留输入区、工具条、文件入口和高度锚点', () => {
    const html = renderComposer()

    expect(html).toContain('data-agent-llm-row')
    expect(html).toContain('data-agent-composer')
    expect(html).toContain('data-agent-composer-height="180"')
    expect(html).toContain('data-agent-composer-resize')
    expect(html).toContain('data-agent-input')
    expect(html).toContain('data-agent-add-asset')
    expect(html).toContain('data-param-chip="agent-mention"')
    expect(html).toContain('data-agent-skill-open')
    expect(html).toContain('data-agent-send-idle')
    expect(html).toContain('data-agent-file')
  })

  it('有草稿时显示发送，运行中显示停止', () => {
    const html = renderComposer({
      draft: '生成主图',
      status: { kind: 'thinking' },
    })

    expect(html).toContain('data-agent-send')
    expect(html).toContain('data-agent-stop')
    expect(html).not.toContain('data-agent-send-idle')
  })

  it('投递模式与自动生成状态由会话字段呈现', () => {
    const html = renderComposer({
      deliveryMode: 'queue',
      current: { ...session, autoRun: true, contextWindow: 20 },
    })

    expect(html).toContain('data-agent-delivery-mode="queue"')
    expect(html).toContain('回读 20 条')
    expect(html).toContain('自动生成：计划需你确认，之后自动执行')

    const expanded = renderComposer({
      current: { ...session, autoRun: true },
      openPicker: 'agent-autorun',
    })
    expect(expanded).toContain('计划需你确认，之后自动执行并扣费')
    expect(expanded).not.toContain('自动确认计划并直接消耗积分')
  })

  it('工具条里有「联网」开关，开关状态来自全局联网设置', () => {
    __resetAgentWebResearchForTest()
    const on = renderComposer()
    expect(on).toContain('data-agent-web-toggle="on"')
    expect(on).toContain('aria-pressed="true"')
    expect(on).toContain('联网')
    setAgentWebResearch(false)
    const off = renderComposer()
    expect(off).toContain('data-agent-web-toggle="off"')
    expect(off).toContain('aria-pressed="false"')
    __resetAgentWebResearchForTest()
  })

  it('对话与生成模型选择器支持按中转站页签切换、按厂商分组排序、图片/视频隔离并包含 Agnes 模型', () => {
    const enabledChannels = [
      {
        id: 'ch_agnes',
        name: 'Agnes',
        protocol: 'agnes' as const,
        baseUrl: 'https://apihub.agnes-ai.com/v1',
        enabled: true,
        models: [
          { id: 'agnes-3.0-pro', category: 'chat' as const, inputTypes: ['text' as const, 'image' as const] },
          { id: 'agnes-sys1-1.0', category: 'unknown' as const, inputTypes: ['text' as const] },
          { id: 'agnes-image-2.5-flash', category: 'image' as const, inputTypes: ['text' as const, 'image' as const] },
          { id: 'agnes-video-3.0-preview', category: 'video' as const, inputTypes: ['text' as const, 'image' as const] },
        ],
        modelCache: [],
      },
      {
        id: 'ch_openai',
        name: 'OpenAI 中转',
        protocol: 'openai' as const,
        baseUrl: 'https://api.example.com/v1',
        enabled: true,
        models: [
          { id: 'gpt-4.1', category: 'chat' as const, inputTypes: ['text' as const] },
          { id: 'claude-sonnet-4-5', category: 'chat' as const, inputTypes: ['text' as const] },
          { id: 'gpt-image-2', category: 'image' as const, inputTypes: ['text' as const, 'image' as const] },
        ],
        modelCache: [],
      },
    ] as unknown as Parameters<NonNullable<Parameters<typeof AgentComposerPane>[0]['channels']['enabledChannels']>> extends never[]
      ? ReturnType<NonNullable<Parameters<typeof AgentComposerPane>[0]['channels']['enabledChannels']>>
      : never

    // 1. 对话模型选择器打开（未选模型时停在 API 全量页签）：左栏展示 API + Agnes + OpenAI 中转，右栏按厂商分组排序且不含 agnes-sys1-1.0
    const chatAllHtml = renderComposer({
      openPicker: 'agent-chat-model',
      shownModel: '',
      chatModelOptions: ['agnes-3.0-pro', 'gpt-4.1', 'claude-sonnet-4-5'],
      channels: {
        globalModelOf: () => undefined,
        enabledChannels: () => enabledChannels,
      },
    })
    expect(chatAllHtml).toContain('data-source-tab="api"')
    expect(chatAllHtml).toContain('data-source-tab="api:ch_agnes"')
    expect(chatAllHtml).toContain('data-source-tab="api:ch_openai"')
    expect(chatAllHtml).toContain('data-source-group="OpenAI"')
    expect(chatAllHtml).toContain('data-source-group="Anthropic · Claude"')
    expect(chatAllHtml).toContain('data-source-group="Agnes"')
    expect(chatAllHtml).toContain('agnes-3.0-pro')
    expect(chatAllHtml).not.toContain('agnes-sys1-1.0')
    expect(chatAllHtml.indexOf('data-source-group="OpenAI"')).toBeLessThan(
      chatAllHtml.indexOf('data-source-group="Agnes"'),
    )

    // 选中 agnes-3.0-pro 时自动定位到 Agnes 渠道页签
    const chatAgnesHtml = renderComposer({
      openPicker: 'agent-chat-model',
      shownModel: 'agnes-3.0-pro',
      chatModelOptions: ['agnes-3.0-pro', 'gpt-4.1', 'claude-sonnet-4-5'],
      channels: {
        globalModelOf: () => undefined,
        enabledChannels: () => enabledChannels,
      },
    })
    expect(chatAgnesHtml).toContain('data-source-menu="api:ch_agnes"')
    expect(chatAgnesHtml).toContain('data-source-group="Agnes"')

    // 2. 生成模型选择器打开：默认图片模式，提供 图片/视频 切换且视频模型不混入图片列表
    const genHtml = renderComposer({
      openPicker: 'agent-model',
      modelOptionsByKind: {
        image: ['agnes-image-2.5-flash', 'gpt-image-2'],
        video: ['agnes-video-3.0-preview'],
      },
      channels: {
        globalModelOf: () => undefined,
        enabledChannels: () => enabledChannels,
      },
    })
    expect(genHtml).toContain('data-agent-gen-mode="image"')
    expect(genHtml).toContain('data-agent-gen-mode="video"')
    expect(genHtml).toContain('图片 (2)')
    expect(genHtml).toContain('视频 (1)')
    expect(genHtml).toContain('agnes-image-2.5-flash')
    expect(genHtml).toContain('gpt-image-2')
    expect(genHtml).not.toContain('agnes-video-3.0-preview')
  })
})
