import { describe, expect, it } from 'vitest'
import { RATIO_OPTIONS, QUALITY_OPTIONS, RESOLUTION_OPTIONS, COUNT_OPTIONS } from './modelParams/imageFallback'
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
  webChannelProtocol,
  webChannelVendor,
  webChannelViewId,
  webModelId,
} from './webChannels'

describe('webChannels', () => {
  it('对话站点从实际模型表派生参数，Grok 自动数量与单张可区分', () => {
    const sites = defaultWebChannels()
    const model = (id: string, key: string) => findWebChannelModel(sites.find(site => site.id === id), key)!
    const gemini = model('gemini', 'image')
    const banana = imageParamsFor('Nano Banana 2.1')!
    expect(gemini.ratios).toBe(banana.ratios)
    expect(gemini.counts).toBe(banana.counts)
    expect(gemini.resolutions?.map(item => item.value)).toEqual(banana.sizes)
    expect(model('chatgpt', 'image')).toMatchObject({ ratios: RATIO_OPTIONS, qualities: QUALITY_OPTIONS, resolutions: RESOLUTION_OPTIONS, counts: COUNT_OPTIONS })
    expect(model('grok', 'image')).toMatchObject({ ratios: ['Auto', '2:3', '3:2', '1:1', '9:16', '16:9'], counts: [1, 2, 3, 4], defaultCount: 1 })
    expect(defaultWebModelParams(model('grok', 'image'))).toEqual({ ratio: 'Auto', count: 1 })
    expect(defaultWebModelParams(model('deepseek', 'chat-thinking'))).toEqual({ deepThinking: true, smartSearch: false })
    expect(defaultWebModelParams(model('deepseek', 'chat'))).toEqual({ deepThinking: false, smartSearch: false })
    const yuanbao = sites.find(s => s.id === 'yuanbao')!
    expect(webChannelVendor(yuanbao.id)).toBe('tencent')
    expect(yuanbao.models.filter(m => m.category === 'chat').map(m => m.name)).toEqual(['Hy4', 'Hy3', 'DeepSeek'])
    expect(model('yuanbao', 'deepseek').vendor).toBe('deepseek')
    expect(model('yuanbao', 'hy3').answerModes?.map(m => m.value)).toEqual(['快速回答', '深度思考', '专家模式'])
    expect(model('yuanbao', 'hy-image-3.5-preview')).toMatchObject({ name: 'Hy Image3.5 preview', ratios: ['智能比例', '1:1', '4:3', '3:4', '16:9', '9:16'], resolutions: [{ value: '1.5K' }, { value: '2K' }], counts: [1, 2, 4], defaultCount: 4 })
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

  it('mergeWebChannels 保留开关；新接入（未实测）站点默认不启用、用户可手动启用', () => {
    const merged = mergeWebChannels([
      { id: 'flow', enabled: false, url: 'https://labs.google/fx/zh/tools/flow' },
      { id: 'deepseek', enabled: true },
    ])
    expect(merged.find((s) => s.id === 'flow')).toMatchObject({
      enabled: false,
      url: 'https://labs.google/fx/zh/tools/flow',
    })
    expect(merged.find((s) => s.id === 'deepseek')?.enabled).toBe(true)
    expect(merged.find((s) => s.id === 'grok')?.enabled).toBe(false)
    for (const id of ['deepseek', 'grok', 'chatgpt', 'gemini']) {
      const site = merged.find((s) => s.id === id)
      expect(site?.ready).toBe(true)
      expect(site?.description).toContain('未实测')
    }
  })

  it('旧版占位模型 id 映射到新的通用模型名', () => {
    const sites = defaultWebChannels()
    expect(findWebChannelModel(sites.find((s) => s.id === 'grok'), 'aurora')?.id).toBe('image')
    expect(findWebChannelModel(sites.find((s) => s.id === 'chatgpt'), 'gpt-image')?.id).toBe('image')
    expect(findWebChannelModel(sites.find((s) => s.id === 'gemini'), 'imagen')?.id).toBe('image')
    expect(findWebChannelModel(sites.find((s) => s.id === 'deepseek'), 'chat')?.name).toBe('默认模型')
  })
})
