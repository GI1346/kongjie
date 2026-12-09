import { IMAGE_PARAM_SPECS } from './modelParams/imageParams'
import type { WebChannelSite } from './webChannels'

/** 网页渠道中的 Gemini 与 LibTV 定义（与 Flow、豆包共同组成 4 个标准网页渠道）。 */
export function chatWebChannels(): WebChannelSite[] {
  const banana = IMAGE_PARAM_SPECS['gemini-nano-banana-2.1']!
  return [
    {
      id: 'gemini',
      name: 'Gemini',
      shortLabel: 'Gemini',
      url: 'https://gemini.google.com',
      enabled: true,
      ready: true,
      description: '使用右侧网页渠道登录的 Gemini 账号进行对话、图片、GIF、视频与音频创作。',
      capabilityLabels: ['对话', '图片', 'GIF', '视频', '音频'],
      models: [
        {
          id: 'image',
          name: '默认生图',
          category: 'image',
          hint: '按 Nano Banana 2.1 的画布参数生成',
          ratios: banana.ratios,
          defaultRatio: '1:1',
          resolutions: banana.sizes.map((value) => ({ value, label: value })),
          defaultResolution: '1K',
          counts: banana.counts,
          defaultCount: 1,
        },
        { id: 'chat', name: '默认模型', category: 'chat', hint: 'Gemini 网页对话' },
      ],
    },
    {
      id: 'libtv',
      name: 'LibTV',
      shortLabel: 'LibTV',
      url: 'https://www.liblib.tv/LibTV',
      enabled: true,
      ready: true,
      description: '使用右侧网页渠道登录的 LibTV 账号进行对话、生图、生视频与音频创作。',
      capabilityLabels: ['对话', '图片', '视频', '音频'],
      models: [
        { id: 'image', name: '默认生图', category: 'image', hint: 'LibTV 网页生图' },
        { id: 'video', name: '默认视频', category: 'video', hint: 'LibTV 网页视频' },
        { id: 'chat', name: '默认对话', category: 'chat', hint: 'LibTV 网页对话' },
      ],
    },
  ]
}
