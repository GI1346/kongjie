import { COUNT_OPTIONS, QUALITY_OPTIONS, RATIO_OPTIONS, RESOLUTION_OPTIONS } from './modelParams/imageFallback'
import { IMAGE_PARAM_SPECS } from './modelParams/imageParams'
import type { WebChannelSite } from './webChannels'

export function chatWebChannels(): WebChannelSite[] {
  const banana = IMAGE_PARAM_SPECS['gemini-nano-banana-2.1']!
  return [
    {
      id: 'deepseek',
      name: 'DeepSeek',
      shortLabel: 'DeepSeek',
      url: 'https://chat.deepseek.com/',
      enabled: false,
      ready: true,
      description: '使用项目浏览器里已登录的 DeepSeek 网页版对话（快速 / 深度思考）。真实账号生成未实测，首次使用请在设置里启用后先试一次。',
      models: [
        { id: 'chat', name: '默认模型', category: 'chat', hint: '深度思考与智能搜索', deepSeekToggles: true },
        { id: 'chat-thinking', name: '深度思考', category: 'chat', hint: '默认开启深度思考，可单独开关智能搜索', deepSeekToggles: true },
      ],
    },
    {
      id: 'grok',
      name: 'Grok',
      shortLabel: 'Grok',
      url: 'https://grok.com/',
      enabled: false,
      ready: true,
      description: '使用项目浏览器里已登录的 Grok 网页版对话与生图。真实账号生成未实测，首次使用请在设置里启用后先试一次。',
      models: [
        { id: 'image', name: 'Image', category: 'image', hint: '图片生成', ratios: ['Auto', '2:3', '3:2', '1:1', '9:16', '16:9'], defaultRatio: 'Auto', counts: [1, 2, 3, 4], defaultCount: 1 },
        { id: 'chat', name: '默认模型', category: 'chat', hint: '网页当前默认模型 · 未实测' },
      ],
    },
    {
      id: 'chatgpt',
      name: 'ChatGPT',
      shortLabel: 'GPT',
      url: 'https://chatgpt.com/',
      enabled: false,
      ready: true,
      description: '使用项目浏览器里已登录的 ChatGPT 网页版对话与生图。真实账号生成未实测，首次使用请在设置里启用后先试一次。',
      models: [
        { id: 'image', name: '默认生图', category: 'image', hint: '按 GPT Image 2.6 的画布参数生成',
          ratios: RATIO_OPTIONS, defaultRatio: '1:1', resolutions: RESOLUTION_OPTIONS, defaultResolution: 'auto',
          qualities: QUALITY_OPTIONS, counts: COUNT_OPTIONS, defaultCount: 1 },
        { id: 'chat', name: '默认模型', category: 'chat', hint: '网页当前默认模型 · 未实测' },
      ],
    },
    {
      id: 'gemini',
      name: 'Gemini',
      shortLabel: 'Gemini',
      url: 'https://gemini.google.com/app',
      enabled: false,
      ready: true,
      description: '使用项目浏览器里已登录的 Gemini 网页版对话与生图（只用原生输入）。真实账号生成未实测，首次使用请在设置里启用后先试一次。',
      models: [
        { id: 'image', name: '默认生图', category: 'image', hint: '按 Nano Banana 2.1 的画布参数生成',
          ratios: banana.ratios, defaultRatio: '1:1', resolutions: banana.sizes.map(value => ({ value, label: value })),
          defaultResolution: '1K', counts: banana.counts, defaultCount: 1 },
        { id: 'chat', name: '默认模型', category: 'chat', hint: '网页当前默认模型 · 未实测' },
      ],
    },
    {
      id: 'yuanbao', name: '腾讯元宝', shortLabel: '元宝', url: 'https://yuanbao.tencent.com/chat/naQivTmsDa',
      enabled: false, ready: true, description: '腾讯元宝对话与 AI 生图，使用项目浏览器登录的账号。',
      models: [
        { id: 'hy-image-3.5-preview', name: 'Hy Image3.5 preview', category: 'image', hint: 'AI 生图',
          ratios: ['智能比例', '1:1', '4:3', '3:4', '16:9', '9:16'], defaultRatio: '智能比例',
          resolutions: [{ value: '1.5K', label: '1.5K' }, { value: '2K', label: '2K' }], defaultResolution: '1.5K',
          counts: [1, 2, 4], defaultCount: 4 },
        ...['Hy4', 'Hy3', 'DeepSeek'].map(name => ({
          id: name.toLowerCase(), name, category: 'chat' as const, hint: '元宝对话',
          ...(name === 'DeepSeek' ? { vendor: 'deepseek' as const } : {}),
          answerModes: ['快速回答', '深度思考', '专家模式'].map(value => ({ value, label: value })),
          defaultAnswerMode: '快速回答',
        })),
      ],
    },
  ]
}
