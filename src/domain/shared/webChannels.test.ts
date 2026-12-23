import { describe, expect, it } from 'vitest'
import { imageParamsFor } from './modelParams/imageParams'
import {
  defaultWebChannels,
  defaultWebModelParams,
  findWebChannelModel,
  formatDoubaoImagePrompt,
  mergeWebChannels,
  parseWebModelId,
  siteIdOfWebProtocol,
  webCapabilityLabel,
  webChannelCapabilityLabels,
  webChannelProtocol,
  webChannelVendor,
  webChannelViewId,
  webModelId,
} from './webChannels'

describe('webChannels', () => {
  it('显示 6 个网页渠道并声明准确的能力标签', () => {
    const sites = defaultWebChannels()
    expect(sites.map((s) => s.id)).toEqual(['gemini', 'flow', 'doubao', 'jimeng', 'muse', 'chatgpt'])
    expect(sites.map((s) => [s.name, webChannelCapabilityLabels(s)])).toEqual([
      ['Gemini', ['对话', '图片', 'GIF', '视频', '音频']],
      ['Google Flow', ['对话', '图片', '视频']],
      ['豆包', ['对话', '图片', '视频', '音频']],
      ['即梦', ['网页']], ['Muse', ['网页']], ['ChatGPT', ['网页']],
    ])
    const gemini = findWebChannelModel(sites.find((s) => s.id === 'gemini'), 'image')!
    const banana = imageParamsFor('Nano Banana 2.1')!
    expect(gemini.ratios).toBe(banana.ratios)
    expect(gemini.counts).toBe(banana.counts)
    expect(gemini.resolutions?.map((item) => item.value)).toEqual(banana.sizes)
  })
  it('webModelId 与 parseWebModelId 支持往返', () => {
    expect(webModelId('flow', 'nano-banana-2.1')).toBe('web:flow:nano-banana-2.1')
    expect(parseWebModelId('web:flow:nano-banana-2.1')).toEqual({ siteId: 'flow', modelId: 'nano-banana-2.1' })
    expect(parseWebModelId('web:doubao:chat-thinking')).toEqual({ siteId: 'doubao', modelId: 'chat-thinking' })
    expect(parseWebModelId('GPT Image 2')).toBeNull()
    expect(parseWebModelId('web:flow:')).toBeNull()
  })

  it('webChannelProtocol 与 webChannelVendor 映射到真实品牌厂商', () => {
    expect(webChannelProtocol('doubao')).toBe('web-channel:doubao')
    expect(siteIdOfWebProtocol('web-channel:doubao')).toBe('doubao')
    expect(siteIdOfWebProtocol('openai-chat')).toBeNull()
    expect(webChannelVendor('flow')).toBe('google')
    expect(webChannelVendor('doubao')).toBe('doubao')
    expect(webChannelVendor('chatgpt')).toBe('openai')
    expect(webChannelViewId('flow')).toBe('web-flow')
    expect(webChannelViewId('doubao')).toBe('web-doubao')
  })

  it('formatDoubaoImagePrompt 为豆包生图提示词自动拼接数量（含 1 张），并避免重复拼接', () => {
    expect(formatDoubaoImagePrompt('变成短发美女', 1)).toBe('变成短发美女，生成1张图片')
    expect(formatDoubaoImagePrompt('变成短发美女，生成1张图片', 1)).toBe('变成短发美女，生成1张图片')
    expect(formatDoubaoImagePrompt('  雪山小猫  ', 3)).toBe('雪山小猫，生成3张图片')
    expect(formatDoubaoImagePrompt('雪山小猫，帮我画 2 张', 3)).toBe('雪山小猫，帮我画 2 张，生成3张图片')
    expect(formatDoubaoImagePrompt('   ', 2)).toBe('')
  })

  it('Google Flow 与豆包模型/参数准确：纯模型名（无豆包前缀），豆包对齐 5 款 Seedream 与 8 档比例', () => {
    const sites = defaultWebChannels()
    const flow = sites.find((s) => s.id === 'flow')!
    const doubao = sites.find((s) => s.id === 'doubao')!

    expect(flow.models.filter((m) => m.category === 'image').map((m) => m.name)).toEqual([
      'Nano Banana 2 Lite',
      'Nano Banana 2.1',
      'Nano Banana 3',
    ])
    expect(flow.models.filter((m) => m.category === 'video').map((m) => m.name)).toEqual([
      'Omni 1.2 Flash',
      'Omni 1.1 Flash',
      'Veo 3.1 - Lite',
      'Veo 3.1 - Fast',
      'Veo 3.1 - Quality',
    ])
    expect(flow.models.filter((m) => m.category === 'chat')).toEqual([])

    const nbLite = findWebChannelModel(flow, 'nano-banana-2-lite')!
    const nb21 = findWebChannelModel(flow, 'nano-banana-2.1')!
    const nb3 = findWebChannelModel(flow, 'nano-banana-3')!
    expect(nbLite.ratios).toEqual([
      '8:1', '4:1', '21:9', '16:9', '3:2', '4:3', '5:4',
      '1:8', '1:4', '9:16', '2:3', '3:4', '4:5', '1:1',
    ])
    expect(nb21.ratioHints).toEqual({
      '8:1': '宽横幅', '4:1': '全景', '21:9': '电影宽屏', '16:9': '宽屏',
      '3:2': '照片', '4:3': '电视', '5:4': '印刷', '1:8': '摩天大楼',
      '1:4': '高横幅', '9:16': '故事', '2:3': '海报', '3:4': '纵向',
      '4:5': '社交', '1:1': '头像',
    })
    expect(nbLite.thinkingLevels).toBeUndefined()
    expect(nb21.thinkingLevels?.map((o) => o.value)).toEqual(['low', 'medium', 'high'])
    expect(nb3.thinkingLevels?.map((o) => o.value)).toEqual(['low', 'medium', 'high'])
    expect(nb3.resolutions?.map((o) => o.value)).toEqual(['1K', '2K'])
    expect(nb3.counts).toEqual([1, 2, 3, 4])
    expect(defaultWebModelParams(nbLite)).toEqual({ ratio: '16:9', resolution: '1K', count: 1 })
    expect(defaultWebModelParams(nb21)).toEqual({ ratio: '16:9', resolution: '1K', count: 1, quality: 'high' })
    expect(defaultWebModelParams(nb3)).toEqual({ ratio: '16:9', resolution: '1K', count: 1, quality: 'high' })

    const doubaoImages = doubao.models.filter((m) => m.category === 'image')
    expect(doubaoImages.map((m) => m.name)).toEqual([
      'Seedream 5.5',
      'Seedream 5.0 Pro',
      'Seedream 5.0 Flash',
      'Seedream 4.5',
      'Seedream 4.0',
    ])
    expect(doubaoImages[0]!.ratios).toEqual(['自动', '9:16', '2:3', '3:4', '1:1', '4:3', '3:2', '16:9'])
    expect(doubaoImages[0]!.counts).toEqual([1, 2, 3, 4])
    expect(defaultWebModelParams(doubaoImages[0]!)).toEqual({ ratio: '自动', resolution: 'auto', count: 1 })
    expect(doubao.models.filter((m) => m.category === 'video').map((m) => m.name)).toEqual(['Seedance 2.0 Mini', 'Seedance 2.0 Fast', 'Seedance 2.0'])
    expect(doubao.models.filter((m) => m.category === 'chat').map((m) => m.name)).toEqual(['快速对话', '深度思考'])
    expect(webCapabilityLabel('video')).toBe('视频')
  })

  it('findWebChannelModel 兼容旧版模型 ID 别名', () => {
    const flow = defaultWebChannels().find((s) => s.id === 'flow')!
    const doubao = defaultWebChannels().find((s) => s.id === 'doubao')!
    expect(findWebChannelModel(flow, 'imagen4')?.id).toBe('nano-banana-2.1')
    expect(findWebChannelModel(flow, 'nano-banana-pro')?.id).toBe('nano-banana-3')
    expect(findWebChannelModel(flow, 'veo3')?.id).toBe('veo-3.1-lite')
    expect(findWebChannelModel(doubao, 'seedream')?.id).toBe('seedream-5.5')
    expect(findWebChannelModel(doubao, 'seedream-5')?.id).toBe('seedream-5.5')
    expect(findWebChannelModel(doubao, 'chat')?.id).toBe('chat-fast')
  })

  it('mergeWebChannels 保留开关并自动过滤已移除的旧站点', () => {
    const merged = mergeWebChannels([
      { id: 'flow', enabled: false, url: 'https://flow.google.com' },
      { id: 'libtv', enabled: false },
      { id: 'deepseek', enabled: true },
    ])
    expect(merged.map((s) => s.id)).toEqual(['gemini', 'flow', 'doubao', 'jimeng', 'muse', 'chatgpt'])
    expect(merged.find((s) => s.id === 'flow')?.enabled).toBe(false)
    expect(merged.map(s => s.id)).not.toContain('libtv')
    expect(merged.find((s) => s.id === 'gemini')?.enabled).toBe(true)
    expect(merged.find((s) => s.id === 'deepseek')).toBeUndefined()
  })

  it('旧版占位模型 id 映射到新的通用模型名', () => {
    const sites = defaultWebChannels()
    expect(findWebChannelModel(sites.find((s) => s.id === 'gemini'), 'imagen')?.id).toBe('image')
  })
})
