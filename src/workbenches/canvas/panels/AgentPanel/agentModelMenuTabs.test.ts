import { describe, expect, it } from 'vitest'
import type { Channel } from '../../../../domain/project/channel'
import { WEB_CHANNEL_PROTOCOL_PREFIX } from '../../../../domain/shared/webChannels'
import {
  buildAgentCategoryTabs,
  groupSourceRowsByVendor,
  isAgentApiChannel,
  resolveAgentChatMenuSelection,
} from './agentModelMenuTabs'

const makeChannel = (patch: Partial<Channel>): Channel =>
  ({
    id: 'ch',
    name: '渠道',
    protocol: 'openai',
    baseUrl: 'https://api.example.com/v1',
    enabled: true,
    models: [],
    modelCache: [],
    ...patch,
  }) as unknown as Channel

describe('agentModelMenuTabs · Agent 面板模型选择框投影', () => {
  it('按对话 / 图片 / 视频模态拆分渠道页签，并按厂商排序（排除 agnes-sys1-1.0）', () => {
    const agnes = makeChannel({
      id: 'ch_agnes',
      name: 'Agnes',
      protocol: 'agnes',
      models: [
        { id: 'agnes-3.0-pro', category: 'chat', inputTypes: ['text', 'image'] },
        { id: 'agnes-sys1-1.0', category: 'unknown', inputTypes: ['text'] },
        { id: 'agnes-image-2.5-flash', category: 'image', inputTypes: ['text', 'image'] },
        { id: 'agnes-video-2.5-flash', category: 'video', inputTypes: ['text', 'image'] },
      ],
    })
    const openai = makeChannel({
      id: 'ch_openai',
      name: 'OpenAI 站',
      models: [
        { id: 'gpt-4.1', category: 'chat', inputTypes: ['text'] },
        { id: 'gemini-2.5-pro', category: 'chat', inputTypes: ['text'] },
        { id: 'gpt-image-2', category: 'image', inputTypes: ['text', 'image'] },
      ],
    })
    const webCh = makeChannel({ id: 'ch_web', name: 'Web', protocol: `${WEB_CHANNEL_PROTOCOL_PREFIX}flow` })
    expect(isAgentApiChannel(agnes)).toBe(true)
    expect(isAgentApiChannel(webCh)).toBe(false)

    const chatTabs = buildAgentCategoryTabs({
      category: 'chat',
      enabledChannels: [agnes, openai, webCh],
      fallbackModels: [],
    })
    expect(chatTabs.map((t) => t.id)).toEqual(['api', 'api:ch_agnes', 'api:ch_openai'])
    expect(chatTabs[0]!.groups.map((g) => g.label)).toEqual(['OpenAI', 'Google · Gemini', 'Agnes'])
    expect(chatTabs[0]!.groups.flatMap((g) => g.rows.map((r) => r.pick.model))).not.toContain('agnes-sys1-1.0')

    const imgTabs = buildAgentCategoryTabs({
      category: 'image',
      enabledChannels: [agnes, openai],
      fallbackModels: [],
    })
    expect(imgTabs[0]!.groups.flatMap((g) => g.rows.map((r) => r.pick.model))).toEqual([
      'gpt-image-2',
      'agnes-image-2.5-flash',
    ])

    const vidTabs = buildAgentCategoryTabs({
      category: 'video',
      enabledChannels: [agnes, openai],
      fallbackModels: [],
    })
    expect(vidTabs.map((t) => t.id)).toEqual(['api', 'api:ch_agnes'])
    expect(vidTabs[0]!.groups.map((g) => g.label)).toEqual(['Agnes'])
    expect(vidTabs[0]!.groups[0]!.rows.map((r) => r.pick.model)).toEqual(['agnes-video-2.5-flash'])
  })

  it('resolveAgentChatMenuSelection 优先定位所属中转站并生成胶囊标签', () => {
    const agnes = makeChannel({
      id: 'ch_agnes',
      name: 'Agnes',
      protocol: 'agnes',
      models: [{ id: 'agnes-3.0-pro', category: 'chat', inputTypes: ['text'] }],
    })
    expect(
      resolveAgentChatMenuSelection({
        shownModel: 'agnes-3.0-pro',
        enabledChannels: [agnes],
      }),
    ).toEqual({
      activeTabId: 'api:ch_agnes',
      providerLabel: 'Agnes',
      selected: { api: 'api::ch_agnes::agnes-3.0-pro' },
    })
    expect(groupSourceRowsByVendor([])).toEqual([])
  })
})
