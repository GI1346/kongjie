import { describe, expect, it } from 'vitest'
import { defaultWebChannels, findWebChannelModel, type WebChannelId } from '../../domain/shared/webChannels'
import { formatWebRunPrompt, webRunConfig } from './webChannelRunConfig'

const site = (id: WebChannelId) => defaultWebChannels().find((item) => item.id === id)!

describe('web channel run config', () => {
  it('DeepSeek 两个开关进入驱动配置，正文保持干净', () => {
    const model = findWebChannelModel(site('deepseek'), 'chat-thinking')!
    const cfg = webRunConfig(model, { deepThinking: true, smartSearch: true })
    expect(cfg).toMatchObject({ deepThinking: true, smartSearch: true })
    expect(formatWebRunPrompt('deepseek', '整理需求', model, cfg)).toBe('整理需求')
  })

  it('Google Flow 全部参数走网页原生控件，正文严格保持用户原句', () => {
    const model = findWebChannelModel(site('flow'), 'nano-banana-2.1')!
    const cfg = webRunConfig(model, { ratio: '3:4', resolution: '2K', count: 4, quality: 'high' })
    expect(formatWebRunPrompt('flow', '变成短发美女', model, cfg)).toBe('变成短发美女')
    for (const ratio of ['8:1', '4:1', '21:9', '16:9', '3:2', '4:3', '5:4', '1:8', '1:4', '9:16', '2:3', '3:4', '4:5', '1:1']) {
      expect(webRunConfig(model, { ratio }).ratio).toBe(ratio)
    }
  })

  it('豆包原生选模型/比例/背景，按节点数量（含 1 张）与 2K/4K 画质追加提示词', () => {
    const model = findWebChannelModel(site('doubao'), 'seedream-5.5')!
    expect(formatWebRunPrompt('doubao', '变成短发美女', model, webRunConfig(model, { ratio: '9:16', count: 1 }))).toBe('变成短发美女，生成1张图片')
    expect(formatWebRunPrompt('doubao', '变成短发美女，生成1张图片', model, webRunConfig(model, { ratio: '9:16', count: 1 }))).toBe('变成短发美女，生成1张图片')
    expect(formatWebRunPrompt('doubao', '小猫钓鱼', model, webRunConfig(model, { ratio: '9:16', count: 2 }))).toBe('小猫钓鱼，生成2张图片')
    expect(formatWebRunPrompt('doubao', '小猫钓鱼', model, webRunConfig(model, { resolution: '2K', count: 2 }))).toBe('小猫钓鱼，生成2张图片（2K画质）')
  })

  it('元宝生图原生选模型/比例/分辨率，仅当指定非默认张数且原句未含张数时注入提示词', () => {
    const yuanbao = site('yuanbao')
    const image = findWebChannelModel(yuanbao, 'hy-image-3.5-preview')!
    expect(formatWebRunPrompt('yuanbao', '生成小猫钓鱼图片', image, webRunConfig(image, { ratio: '3:4', resolution: '2K', count: 4 }))).toBe('生成小猫钓鱼图片')
    expect(formatWebRunPrompt('yuanbao', '生成一张高级感jk少女', image, webRunConfig(image, { ratio: '3:4', resolution: '2K', count: 1 }))).toBe('生成一张高级感jk少女')
    expect(formatWebRunPrompt('yuanbao', '变成短发美女', image, webRunConfig(image, { ratio: '9:16', resolution: '1.5K', count: 1 }))).toBe('变成短发美女，生成1张图片')

    const chat = findWebChannelModel(yuanbao, 'hy4')!
    expect(formatWebRunPrompt('yuanbao', '解释需求', chat, webRunConfig(chat, { answerMode: '专家模式' }))).toBe('解释需求')
  })

  it('Gemini 与 ChatGPT 网页无比例/画质控件时补全生图前缀及一句自然语言要求（不写张数）', () => {
    for (const id of ['gemini', 'chatgpt'] as const) {
      const model = findWebChannelModel(site(id), 'image')!
      const prompt = formatWebRunPrompt(id, '一只橘猫', model, webRunConfig(model, { ratio: '3:4', resolution: '2K', count: 2 }))
      expect(prompt).toContain('一只橘猫')
      expect(prompt).toContain('画面比例 3:4')
      expect(prompt).toContain('分辨率 2K')
      expect(prompt).not.toContain('生成 2 张')
      expect(prompt).not.toContain('【节点参数】')
    }
  })

  it('Grok 首页已支持原生比例与张数菜单，提示词不再重复拼接比例或张数', () => {
    const model = findWebChannelModel(site('grok'), 'image')!
    const cfg = webRunConfig(model, { ratio: '3:2', count: 2, forceNewWebSession: true })
    expect(cfg).toMatchObject({ ratio: '3:2', count: 2, forceNewWebSession: true })
    expect(formatWebRunPrompt('grok', '一只鸟', model, cfg)).toBe('生成图片：一只鸟')
    expect(formatWebRunPrompt('grok', '画一只鸟', model, cfg)).toBe('画一只鸟')
    expect(formatWebRunPrompt('grok', '变成短发美女', model, webRunConfig(model, { ratio: '9:16', count: 1 }))).toBe('生成图片：变成短发美女')
  })

  it('旧节点的未知选项回落到当前模型默认值', () => {
    const model = findWebChannelModel(site('yuanbao'), 'hy3')!
    expect(webRunConfig(model, { answerMode: '已下线模式' }).answerMode).toBe('快速回答')
  })
})
