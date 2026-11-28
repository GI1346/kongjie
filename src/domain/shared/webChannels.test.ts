import { describe, expect, it } from 'vitest'
import {
  defaultWebChannels,
  mergeWebChannels,
  parseWebModelId,
  siteIdOfWebProtocol,
  webCapabilityLabel,
  webChannelProtocol,
  webModelId,
} from './webChannels'

describe('webChannels', () => {
  it('webModelId 与 parseWebModelId 支持往返', () => {
    expect(webModelId('flow', 'imagen4')).toBe('web:flow:imagen4')
    expect(parseWebModelId('web:flow:imagen4')).toEqual({ siteId: 'flow', modelId: 'imagen4' })
    expect(parseWebModelId('web:doubao:chat')).toEqual({ siteId: 'doubao', modelId: 'chat' })
    expect(parseWebModelId('GPT Image 2')).toBeNull()
    expect(parseWebModelId('web:flow:')).toBeNull()
  })

  it('webChannelProtocol 与 siteIdOfWebProtocol 支持往返', () => {
    expect(webChannelProtocol('doubao')).toBe('web-channel:doubao')
    expect(siteIdOfWebProtocol('web-channel:doubao')).toBe('doubao')
    expect(siteIdOfWebProtocol('openai-chat')).toBeNull()
  })

  it('默认启用已接入的 Google Flow（图+视）和豆包（图+对话+视）', () => {
    const sites = defaultWebChannels()
    const flow = sites.find((s) => s.id === 'flow')!
    const doubao = sites.find((s) => s.id === 'doubao')!
    expect(flow.ready).toBe(true)
    expect(flow.enabled).toBe(true)
    expect(flow.models.map((m) => m.category)).toEqual(['image', 'image', 'video'])
    expect(doubao.ready).toBe(true)
    expect(doubao.enabled).toBe(true)
    expect(doubao.models.map((m) => m.category)).toEqual(['image', 'chat', 'video'])
    expect(webCapabilityLabel('video')).toBe('视频')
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
