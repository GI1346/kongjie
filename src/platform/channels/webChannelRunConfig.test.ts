import { describe, expect, it } from 'vitest'
import { defaultWebChannels, findWebChannelModel, type WebChannelId } from '../../domain/shared/webChannels'
import { formatWebRunPrompt, webRunConfig } from './webChannelRunConfig'

const site = (id: WebChannelId) => defaultWebChannels().find((item) => item.id === id)!

describe('web channel run config', () => {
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

  it('Gemini 网页无比例/画质控件时补全生图前缀及一句自然语言要求（不写张数）', () => {
    const model = findWebChannelModel(site('gemini'), 'image')!
    const prompt = formatWebRunPrompt('gemini', '一只橘猫', model, webRunConfig(model, { ratio: '3:4', resolution: '2K', count: 2 }))
    expect(prompt).toContain('一只橘猫')
    expect(prompt).toContain('画面比例 3:4')
    expect(prompt).toContain('分辨率 2K')
    expect(prompt).not.toContain('生成 2 张')
    expect(prompt).not.toContain('【节点参数】')
  })

  it('旧节点的未知选项回落到当前模型默认值', () => {
    const model = findWebChannelModel(site('flow'), 'nano-banana-2.1')!
    expect(webRunConfig(model, { resolution: '已下线清晰度' }).resolution).toBe('1K')
  })
})
