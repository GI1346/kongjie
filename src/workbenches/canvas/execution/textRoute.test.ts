import { describe, expect, it } from 'vitest'
import type { CatalogChannelLike } from '../../../domain/project/modelCatalog'
import { resolveTextRoute } from './textRoute'

const chat = (id: string) => ({
  id,
  category: 'chat' as const,
  inputTypes: ['text' as const],
})

const channel = (
  id: string,
  patch: Partial<CatalogChannelLike> = {},
): CatalogChannelLike => ({
  id,
  enabled: true,
  models: [],
  modelCache: [],
  ...patch,
})

describe('resolveTextRoute', () => {
  it('旧渠道只剩未勾选缓存时，改走真正勾选并提供该模型的启用渠道', () => {
    const channels = [
      channel('soonstudio', {
        models: [chat('gemini-nano-banana-2.1')],
        modelCache: [chat('deepseek-v4-flash')],
      }),
      channel('workbuddy', {
        models: [chat('deepseek-v4-flash')],
      }),
    ]

    expect(resolveTextRoute(channels, 'soonstudio', 'deepseek-v4-flash')).toEqual({
      channelId: 'workbuddy',
      model: 'deepseek-v4-flash',
    })
  })

  it('首选渠道确实支持该模型时保持原选择', () => {
    const channels = [
      channel('preferred', { models: [chat('deepseek-v4-flash')] }),
      channel('other', { models: [chat('deepseek-v4-flash')] }),
    ]

    expect(resolveTextRoute(channels, 'preferred', 'deepseek-v4-flash')).toEqual({
      channelId: 'preferred',
      model: 'deepseek-v4-flash',
    })
  })

  it('首选渠道已停用时改走启用渠道', () => {
    const channels = [
      channel('old', {
        enabled: false,
        models: [chat('deepseek-v4-flash')],
      }),
      channel('live', { models: [chat('deepseek-v4-flash')] }),
    ]

    expect(resolveTextRoute(channels, 'old', 'deepseek-v4-flash')?.channelId).toBe('live')
  })

  it('启用渠道都不支持该模型时返回 null，不回退旧渠道', () => {
    const channels = [
      channel('soonstudio', {
        models: [chat('gemini-nano-banana-2.1')],
        modelCache: [chat('deepseek-v4-flash')],
      }),
    ]

    expect(resolveTextRoute(channels, 'soonstudio', 'deepseek-v4-flash')).toBeNull()
  })

  it('请求保持真实模型 ID', () => {
    const channels = [
      channel('relay', {
        models: [chat('deepseek-v4-flash')],
      }),
    ]

    expect(resolveTextRoute(channels, undefined, 'deepseek-v4-flash')).toEqual({
      channelId: 'relay',
      model: 'deepseek-v4-flash',
    })
  })

  it('网页模型保留站点前缀，交给网页渠道执行器', () => {
    expect(resolveTextRoute([], 'web:deepseek', 'web:deepseek:chat-thinking')).toEqual({
      channelId: 'web:deepseek',
      model: 'web:deepseek:chat-thinking',
    })
  })
})
