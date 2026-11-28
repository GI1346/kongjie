import { describe, expect, it } from 'vitest'
import {
  defaultWebChannels,
  defaultWebModelParams,
  findWebChannelModel,
  mergeWebChannels,
  parseWebModelId,
  siteIdOfWebProtocol,
  webCapabilityLabel,
  webChannelProtocol,
  webModelId,
} from './webChannels'

describe('webChannels', () => {
  it('webModelId 与 parseWebModelId 支持往返', () => {
    expect(webModelId('flow', 'nano-banana-2.1')).toBe('web:flow:nano-banana-2.1')
    expect(parseWebModelId('web:flow:nano-banana-2.1')).toEqual({ siteId: 'flow', modelId: 'nano-banana-2.1' })
    expect(parseWebModelId('web:doubao:chat-thinking')).toEqual({ siteId: 'doubao', modelId: 'chat-thinking' })
    expect(parseWebModelId('GPT Image 2')).toBeNull()
    expect(parseWebModelId('web:flow:')).toBeNull()
  })

  it('webChannelProtocol 与 siteIdOfWebProtocol 支持往返', () => {
    expect(webChannelProtocol('doubao')).toBe('web-channel:doubao')
    expect(siteIdOfWebProtocol('web-channel:doubao')).toBe('doubao')
    expect(siteIdOfWebProtocol('openai-chat')).toBeNull()
  })

  it('Google Flow 与豆包模型/参数准确：仅 2.1 有思考等级，视频含 360p/720p/1080p/4K/GIF', () => {
    const sites = defaultWebChannels()
    const flow = sites.find((s) => s.id === 'flow')!
    const doubao = sites.find((s) => s.id === 'doubao')!

    const flowImages = flow.models.filter((m) => m.category === 'image')
    const flowVideos = flow.models.filter((m) => m.category === 'video')
    expect(flowImages.map((m) => m.name)).toEqual(['Nano Banana Pro', 'Nano Banana 2 Lite', 'Nano Banana 2.1'])
    expect(flowVideos.map((m) => m.name)).toEqual([
      'Omni 1.2 Flash',
      'Omni 1.1 Flash',
      'Veo 3.1 - Lite',
      'Veo 3.1 - Fast',
      'Veo 3.1 - Quality',
    ])
    expect(flow.models.filter((m) => m.category === 'chat')).toEqual([])

    const nbPro = findWebChannelModel(flow, 'nano-banana-pro')!
    const nb21 = findWebChannelModel(flow, 'nano-banana-2.1')!
    expect(nbPro.thinkingLevels).toBeUndefined()
    expect(nb21.thinkingLevels?.map((o) => o.value)).toEqual(['low', 'medium', 'high'])
    expect(defaultWebModelParams(nbPro)).toEqual({ ratio: '16:9', resolution: '1K', count: 1 })
    expect(defaultWebModelParams(nb21)).toEqual({ ratio: '16:9', resolution: '1K', count: 1, quality: 'high' })

    const omni12 = findWebChannelModel(flow, 'omni-1.2-flash')!
    const omni11 = findWebChannelModel(flow, 'omni-1.1-flash')!
    expect(omni12.durations).toContain(15)
    expect(omni11.durations).toEqual([4, 6, 8, 10])
    expect(omni12.videoSizes?.map((s) => s.value)).toEqual(['360p', '720p', '1080p', '4K', '270p-gif'])

    expect(doubao.models.filter((m) => m.category === 'image').map((m) => m.id)).toEqual(['seedream-5', 'seedream-4'])
    expect(doubao.models.filter((m) => m.category === 'video').map((m) => m.id)).toEqual(['seedance-2'])
    expect(doubao.models.filter((m) => m.category === 'chat').map((m) => m.id)).toEqual(['chat-fast', 'chat-thinking'])
    expect(webCapabilityLabel('video')).toBe('视频')
  })

  it('findWebChannelModel 兼容旧版模型 ID 别名', () => {
    const flow = defaultWebChannels().find((s) => s.id === 'flow')!
    const doubao = defaultWebChannels().find((s) => s.id === 'doubao')!
    expect(findWebChannelModel(flow, 'imagen4')?.id).toBe('nano-banana-2.1')
    expect(findWebChannelModel(flow, 'veo3')?.id).toBe('veo-3.1-lite')
    expect(findWebChannelModel(doubao, 'seedream')?.id).toBe('seedream-5')
    expect(findWebChannelModel(doubao, 'chat')?.id).toBe('chat-fast')
  })

  it('mergeWebChannels 保留开关并锁住未接入站点', () => {
    const merged = mergeWebChannels([
      { id: 'flow', enabled: false, url: 'https://labs.google/fx/zh/tools/flow' },
      { id: 'deepseek', enabled: true },
    ])
    expect(merged.find((s) => s.id === 'flow')).toMatchObject({
      enabled: false,
      url: 'https://labs.google/fx/zh/tools/flow',
    })
    expect(merged.find((s) => s.id === 'deepseek')?.enabled).toBe(false)
  })
})
