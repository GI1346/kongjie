import { chatWebChannels } from './webChatCatalog'

export type WebChannelId = 'gemini' | 'flow' | 'doubao' | 'deepseek' | 'grok' | 'chatgpt' | 'yuanbao' | 'jimeng' | 'muse'

export type WebChannelCapability = 'image' | 'video' | 'chat'

export type WebChannelVendor = 'google' | 'doubao' | 'deepseek' | 'xai' | 'openai' | 'tencent' | 'jimeng' | 'muse'

export interface WebChannelOption {
  value: string
  label: string
  hint?: string
}

export interface WebChannelModel {
  id: string
  name: string
  category: WebChannelCapability
  hint: string
  vendor?: WebChannelVendor
  deepSeekToggles?: boolean
  answerModes?: readonly WebChannelOption[]
  defaultAnswerMode?: string
  qualities?: readonly WebChannelOption[]
  ratios?: readonly string[]
  ratioHints?: Readonly<Record<string, string>>
  defaultRatio?: string
  backgroundOptions?: readonly WebChannelOption[]
  promptQuality?: boolean
  resolutions?: readonly WebChannelOption[]
  defaultResolution?: string
  counts?: readonly number[]
  defaultCount?: number
  thinkingLevels?: readonly WebChannelOption[]
  defaultThinkingLevel?: 'low' | 'medium' | 'high'
  videoModes?: readonly WebChannelOption[]
  defaultVideoMode?: string
  videoSizes?: readonly WebChannelOption[]
  defaultVideoSize?: string
  durations?: readonly number[]
  defaultDuration?: number
}

export interface WebChannelSite {
  id: WebChannelId
  name: string
  shortLabel: string
  url: string
  enabled: boolean
  /** 已有站点驱动（webSites/*）。DeepSeek / Grok / ChatGPT / Gemini 2026-11-30 接入但未实测，默认不启用。 */
  ready: boolean
  description: string
  /** 设置页展示的能力标签（为空时从 models.category 派生） */
  capabilityLabels?: readonly string[]
  models: WebChannelModel[]
}

export const WEB_MODEL_PREFIX = 'web:'
export const WEB_CHANNEL_PROTOCOL_PREFIX = 'web-channel:'

const SITE_VENDOR: Record<WebChannelId, WebChannelVendor> = {
  jimeng: 'jimeng',
  muse: 'muse',
  gemini: 'google',
  flow: 'google',
  doubao: 'doubao',
  deepseek: 'deepseek',
  grok: 'xai',
  chatgpt: 'openai',
  yuanbao: 'tencent',
}

export function webChannelVendor(siteId: WebChannelId): WebChannelVendor {
  return SITE_VENDOR[siteId]
}

export function webModelId(siteId: string, modelId: string): string {
  return `${WEB_MODEL_PREFIX}${siteId}:${modelId}`
}

export function parseWebModelId(model: string | undefined): { siteId: WebChannelId; modelId: string } | null {
  const text = String(model ?? '').trim()
  if (!text.startsWith(WEB_MODEL_PREFIX)) return null
  const rest = text.slice(WEB_MODEL_PREFIX.length)
  const sep = rest.indexOf(':')
  if (sep <= 0) return null
  const siteId = rest.slice(0, sep) as WebChannelId
  const modelId = rest.slice(sep + 1).trim()
  if (!modelId) return null
  return { siteId, modelId }
}

export function webChannelProtocol(siteId: WebChannelId): string {
  return `${WEB_CHANNEL_PROTOCOL_PREFIX}${siteId}`
}

/** 统一多标签页项目浏览器的稳定视图 ID（符合 /^[a-z0-9-]{1,32}$/ 规则）。 */
export function webChannelViewId(siteId: WebChannelId): string {
  return `web-${siteId}`
}

export { formatDoubaoImagePrompt } from './doubaoPrompt'

export function siteIdOfWebProtocol(protocol: string | undefined): WebChannelId | null {
  const text = String(protocol ?? '').trim()
  if (!text.startsWith(WEB_CHANNEL_PROTOCOL_PREFIX)) return null
  const id = text.slice(WEB_CHANNEL_PROTOCOL_PREFIX.length) as WebChannelId
  return id || null
}

const CAPABILITY_LABEL: Record<WebChannelCapability, string> = {
  image: '图片',
  video: '视频',
  chat: '对话',
}

export function webCapabilityLabel(cap: WebChannelCapability): string {
  return CAPABILITY_LABEL[cap]
}

const ORDERED_CAPS: readonly WebChannelCapability[] = ['chat', 'image', 'video']

export function webChannelCapabilityLabels(site: Pick<WebChannelSite, 'capabilityLabels' | 'models'>): readonly string[] {
  if (site.capabilityLabels && site.capabilityLabels.length > 0) return site.capabilityLabels
  return ORDERED_CAPS.filter((cap) => site.models.some((m) => m.category === cap)).map(webCapabilityLabel)
}

const LEGACY_MODEL_ALIASES: Record<string, string> = {
  'flow:imagen4': 'nano-banana-2.1',
  'flow:nano-banana-2': 'nano-banana-2.1',
  'flow:nano-banana-pro': 'nano-banana-3',
  'flow:veo3': 'veo-3.1-lite',
  'doubao:seedream': 'seedream-5.5',
  'doubao:seedream-5': 'seedream-5.5',
  'doubao:seedream-4': 'seedream-4.0',
  'doubao:seedance': 'seedance-2.0',
  'doubao:seedance-2': 'seedance-2.0',
  'doubao:chat': 'chat-fast',
  'grok:aurora': 'image',
  'chatgpt:gpt-image': 'image',
  'gemini:imagen': 'image',
}

export function findWebChannelModel(
  site: Pick<WebChannelSite, 'id' | 'models'> | null | undefined,
  modelId: string | undefined,
): WebChannelModel | null {
  if (!site || !modelId) return null
  const trimmed = modelId.trim()
  const exact = site.models.find((m) => m.id === trimmed)
  if (exact) return exact
  const alias = LEGACY_MODEL_ALIASES[`${site.id}:${trimmed}`]
  return alias ? (site.models.find((m) => m.id === alias) ?? null) : null
}

export interface WebModelDefaultParams {
  ratio?: string
  resolution?: string
  count?: number
  quality?: 'auto' | 'low' | 'medium' | 'high'
  answerMode?: string
  deepThinking?: boolean
  smartSearch?: boolean
  videoMode?: string
  size?: string
  durationSec?: number
}

export function defaultWebModelParams(model: WebChannelModel): WebModelDefaultParams {
  return {
    ...(model.deepSeekToggles ? { deepThinking: model.id === 'chat-thinking', smartSearch: false } : {}),
    ...(model.defaultAnswerMode ? { answerMode: model.defaultAnswerMode } : {}),
    ...(model.qualities?.length ? { quality: 'auto' as const } : {}),
    ...(model.defaultRatio ? { ratio: model.defaultRatio } : {}),
    ...(model.defaultResolution ? { resolution: model.defaultResolution } : {}),
    ...(model.defaultCount !== undefined ? { count: model.defaultCount } : {}),
    ...(model.thinkingLevels?.length && model.defaultThinkingLevel ? { quality: model.defaultThinkingLevel } : {}),
    ...(model.defaultVideoMode ? { videoMode: model.defaultVideoMode } : {}),
    ...(model.defaultVideoSize ? { size: model.defaultVideoSize } : {}),
    ...(model.defaultDuration !== undefined ? { durationSec: model.defaultDuration } : {}),
  }
}

export const FLOW_IMAGE_RATIO_HINTS: Readonly<Record<string, string>> = {
  '8:1': '宽横幅',
  '4:1': '全景',
  '21:9': '电影宽屏',
  '16:9': '宽屏',
  '3:2': '照片',
  '4:3': '电视',
  '5:4': '印刷',
  '1:8': '摩天大楼',
  '1:4': '高横幅',
  '9:16': '故事',
  '2:3': '海报',
  '3:4': '纵向',
  '4:5': '社交',
  '1:1': '头像',
}

const FLOW_THINKING_LEVELS = [{ value: 'low', label: '低' }, { value: 'medium', label: '中' }, { value: 'high', label: '高', hint: '深入透彻' }] as const
const FLOW_IMAGE_SHARED = {
  ratios: ['8:1', '4:1', '21:9', '16:9', '3:2', '4:3', '5:4', '1:8', '1:4', '9:16', '2:3', '3:4', '4:5', '1:1'],
  ratioHints: FLOW_IMAGE_RATIO_HINTS,
  defaultRatio: '16:9',
  resolutions: [{ value: '1K', label: '1K', hint: '原始尺寸' }, { value: '2K', label: '2K', hint: '生成后自动高清重塑并下载' }, { value: '4K', label: '4K', hint: '高清重塑（需账号支持）' }],
  defaultResolution: '1K',
  counts: [1, 2, 3, 4],
  defaultCount: 1,
} as const

const FLOW_VIDEO_SHARED = {
  videoModes: [
    { value: 'ingredients', label: '素材', hint: '参考素材生视频' },
    { value: 'frames', label: '帧', hint: '首尾帧生视频' },
  ],
  defaultVideoMode: 'ingredients',
  ratios: ['16:9', '9:16'],
  defaultRatio: '16:9',
  videoSizes: [
    { value: '360p', label: '360p', hint: '初始生成 · 省点数' },
    { value: '720p', label: '720p', hint: '原始尺寸' },
    { value: '1080p', label: '1080p', hint: '生成后自动高清重塑下载' },
    { value: '4K', label: '4K', hint: '高清重塑（需账号支持）' },
    { value: '270p-gif', label: '270p GIF', hint: 'GIF 动画下载' },
  ],
  defaultVideoSize: '720p',
  counts: [1, 2, 3, 4],
  defaultCount: 1,
} as const

const DOUBAO_BACKGROUNDS = [{ value: 'auto', label: '保留背景' }, { value: 'transparent', label: '透明背景' }] as const
const DOUBAO_IMAGE_SHARED = {
  backgroundOptions: DOUBAO_BACKGROUNDS,
  promptQuality: true,
  resolutions: [{ value: 'auto', label: '默认' }, { value: '2K', label: '2K' }, { value: '4K', label: '4K' }],
  defaultResolution: 'auto',
  ratios: ['自动', '9:16', '2:3', '3:4', '1:1', '4:3', '3:2', '16:9'],
  defaultRatio: '自动',
  counts: [1, 2, 3, 4],
  defaultCount: 1,
} as const

export function defaultWebChannels(): WebChannelSite[] {
  const [geminiSite] = chatWebChannels()
  return [
    geminiSite!,
    {
      id: 'flow',
      name: 'Google Flow',
      shortLabel: 'Flow',
      url: 'https://flow.google.com',
      enabled: true,
      ready: true,
      description: '使用右侧网页渠道登录的 Google Flow 账号进行对话、生图与生视频。',
      capabilityLabels: ['对话', '图片', '视频'],
      models: [
        { id: 'nano-banana-2-lite', name: 'Nano Banana 2 Lite', category: 'image', hint: 'Flow 轻量快速生图 · 1K/2K/4K', ...FLOW_IMAGE_SHARED },
        {
          id: 'nano-banana-2.1',
          name: 'Nano Banana 2.1',
          category: 'image',
          hint: 'Flow 思考生图 · 支持思考等级（低/中/高）',
          ...FLOW_IMAGE_SHARED,
          thinkingLevels: FLOW_THINKING_LEVELS,
          defaultThinkingLevel: 'high',
        },
        {
          id: 'nano-banana-3',
          name: 'Nano Banana 3',
          category: 'image',
          hint: 'Flow 旗舰生图 · 原生 1K/2K 与思考等级（低/中/高）',
          ...FLOW_IMAGE_SHARED,
          resolutions: [
            { value: '1K', label: '1K', hint: '原生 1K 分辨率' },
            { value: '2K', label: '2K', hint: '原生 2K 分辨率' },
          ],
          defaultResolution: '1K',
          thinkingLevels: FLOW_THINKING_LEVELS,
          defaultThinkingLevel: 'high',
        },
        { id: 'omni-1.2-flash', name: 'Omni 1.2 Flash', category: 'video', hint: 'Flow 视频 · 最长 15 秒', ...FLOW_VIDEO_SHARED, durations: [4, 6, 8, 10, 12, 15], defaultDuration: 8 },
        { id: 'omni-1.1-flash', name: 'Omni 1.1 Flash', category: 'video', hint: '4–10 秒 · 将于 12月5日停用', ...FLOW_VIDEO_SHARED, durations: [4, 6, 8, 10], defaultDuration: 8 },
        { id: 'veo-3.1-lite', name: 'Veo 3.1 - Lite', category: 'video', hint: 'Veo 3.1 轻量版 · 4–8 秒', ...FLOW_VIDEO_SHARED, durations: [4, 6, 8], defaultDuration: 8 },
        { id: 'veo-3.1-fast', name: 'Veo 3.1 - Fast', category: 'video', hint: '4–8 秒 · 将于 12月5日停用', ...FLOW_VIDEO_SHARED, durations: [4, 6, 8], defaultDuration: 8 },
        { id: 'veo-3.1-quality', name: 'Veo 3.1 - Quality', category: 'video', hint: '4–8 秒 · 将于 12月5日停用', ...FLOW_VIDEO_SHARED, durations: [4, 6, 8], defaultDuration: 8 },
      ],
    },
    {
      id: 'doubao',
      name: '豆包',
      shortLabel: '豆包',
      url: 'https://www.doubao.com',
      enabled: true,
      ready: true,
      description: '使用右侧网页渠道登录的豆包账号进行对话、生图、生视频与音频生成。',
      capabilityLabels: ['对话', '图片', '视频', '音频'],
      models: [
        { id: 'seedream-5.5', name: 'Seedream 5.5', category: 'image', hint: '旗舰生图', ...DOUBAO_IMAGE_SHARED },
        { id: 'seedream-5.0-pro', name: 'Seedream 5.0 Pro', category: 'image', hint: '专业出图 · 需升级', ...DOUBAO_IMAGE_SHARED },
        { id: 'seedream-5.0-flash', name: 'Seedream 5.0 Flash', category: 'image', hint: '专业快速', ...DOUBAO_IMAGE_SHARED },
        { id: 'seedream-4.5', name: 'Seedream 4.5', category: 'image', hint: '日常生成', ...DOUBAO_IMAGE_SHARED },
        { id: 'seedream-4.0', name: 'Seedream 4.0', category: 'image', hint: '基础生图', ...DOUBAO_IMAGE_SHARED },
        ...['Seedance 2.0 Mini', 'Seedance 2.0 Fast', 'Seedance 2.0'].map(name => ({
          id: name.toLowerCase().replaceAll(' ', '-'),
          name,
          promptQuality: true,
          backgroundOptions: DOUBAO_BACKGROUNDS,
          category: 'video' as const,
          hint: name === 'Seedance 2.0' ? '进阶画面表现 · 需升级' : '文/图生视频',
          videoModes: [
            { value: 'first-frame', label: '首帧', hint: '首帧图生视频' },
            { value: 'text-to-video', label: '文生', hint: '纯文本生成视频' },
            { value: 'first-last-frame', label: '首尾帧', hint: '首尾帧过渡生视频' },
          ],
          defaultVideoMode: 'first-frame',
          ratios: ['自动', '3:4', '4:3', '9:16', '16:9', '1:1', '21:9'],
          defaultRatio: '自动',
          videoSizes: [
            { value: '720p', label: '720p', hint: '标准清晰度' },
            { value: '1080p', label: '1080p', hint: '高清输出' },
          ],
          defaultVideoSize: '720p',
          durations: Array.from({ length: 12 }, (_, i) => i + 4),
          defaultDuration: 10,
          counts: [1, 2],
          defaultCount: 1,
        })),
        { id: 'chat-fast', name: '快速对话', category: 'chat', hint: '极速响应 · 提示词润色与扩写' },
        { id: 'chat-thinking', name: '深度思考', category: 'chat', hint: '深度推理 · 复杂分镜与脚本策划' },
      ],
    },
    { id: 'jimeng', name: '即梦', shortLabel: '即梦', url: 'https://jimeng.jianying.com', enabled: true, ready: true,
      description: '在右侧网页渠道中打开即梦，手动操作网页。', capabilityLabels: ['网页'], models: [] },
    { id: 'muse', name: 'Muse', shortLabel: 'Muse', url: 'https://muse.ai', enabled: true, ready: true,
      description: '在右侧网页渠道中打开Muse，手动操作网页。', capabilityLabels: ['网页'], models: [] },
    { id: 'chatgpt', name: 'ChatGPT', shortLabel: 'ChatGPT', url: 'https://chatgpt.com', enabled: true, ready: true,
      description: '在右侧网页渠道中打开ChatGPT，手动操作网页。', capabilityLabels: ['网页'], models: [] },
  ]
}

export function mergeWebChannels(saved: unknown): WebChannelSite[] {
  const defaults = defaultWebChannels()
  if (!Array.isArray(saved)) return defaults
  const byId = new Map<string, { enabled?: boolean; url?: string }>()
  for (const raw of saved) {
    if (!raw || typeof raw !== 'object') continue
    const rec = raw as Record<string, unknown>
    if (typeof rec.id !== 'string') continue
    byId.set(rec.id, {
      ...(typeof rec.enabled === 'boolean' ? { enabled: rec.enabled } : {}),
      ...(typeof rec.url === 'string' && rec.url.trim() ? { url: rec.url.trim() } : {}),
    })
  }
  return defaults.map((site) => {
    const patch = byId.get(site.id)
    if (!patch) return site
    return {
      ...site,
      enabled: site.ready ? (patch.enabled ?? site.enabled) : false,
      url: patch.url ?? site.url,
    }
  })
}
