export type WebChannelId = 'flow' | 'doubao' | 'deepseek' | 'grok' | 'chatgpt' | 'gemini'

export type WebChannelCapability = 'image' | 'video' | 'chat'

export interface WebChannelModel {
  id: string
  name: string
  category: WebChannelCapability
  hint: string
}

export interface WebChannelSite {
  id: WebChannelId
  name: string
  shortLabel: string
  url: string
  enabled: boolean
  /** 本批已实现真实适配器（Flow / 豆包 = true；DeepSeek / Grok / ChatGPT / Gemini 后续接入）。 */
  ready: boolean
  description: string
  models: WebChannelModel[]
}

export const WEB_MODEL_PREFIX = 'web:'
export const WEB_CHANNEL_PROTOCOL_PREFIX = 'web-channel:'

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

export function defaultWebChannels(): WebChannelSite[] {
  return [
    {
      id: 'flow',
      name: 'Google Flow',
      shortLabel: 'Flow',
      url: 'https://labs.google/fx/tools/flow',
      enabled: true,
      ready: true,
      description: '使用项目浏览器里已登录的 Google Flow 会员额度在画布中直接生图、生视频。',
      models: [
        { id: 'imagen4', name: 'Flow · Imagen 4', category: 'image', hint: 'Google Flow 高清生图' },
        { id: 'nano-banana-2', name: 'Flow · Nano Banana 2', category: 'image', hint: 'Google Flow 参考融合生图' },
        { id: 'veo3', name: 'Flow · Veo 3', category: 'video', hint: 'Google Flow 图/文生视频' },
      ],
    },
    {
      id: 'doubao',
      name: '豆包',
      shortLabel: '豆包',
      url: 'https://www.doubao.com/chat/',
      enabled: true,
      ready: true,
      description: '使用项目浏览器里已登录的豆包网页版进行对话润色、参考生图与视频生成。',
      models: [
        { id: 'seedream', name: '豆包 · 生图（Seedream）', category: 'image', hint: '豆包网页生图与垫图' },
        { id: 'chat', name: '豆包 · 对话模型', category: 'chat', hint: '豆包网页提示词对话 / 反推' },
        { id: 'seedance', name: '豆包 · 视频（Seedance）', category: 'video', hint: '豆包网页视频生成' },
      ],
    },
    {
      id: 'deepseek',
      name: 'DeepSeek',
      shortLabel: 'DeepSeek',
      url: 'https://chat.deepseek.com/',
      enabled: false,
      ready: false,
      description: '网页登录对话与提示词生成（后续接入）。',
      models: [{ id: 'chat', name: 'DeepSeek · 对话', category: 'chat', hint: '规划接入' }],
    },
    {
      id: 'grok',
      name: 'Grok',
      shortLabel: 'Grok',
      url: 'https://grok.com/',
      enabled: false,
      ready: false,
      description: 'Grok 网页生图与对话（后续接入）。',
      models: [
        { id: 'aurora', name: 'Grok · Aurora 生图', category: 'image', hint: '规划接入' },
        { id: 'chat', name: 'Grok · 对话', category: 'chat', hint: '规划接入' },
      ],
    },
    {
      id: 'chatgpt',
      name: 'ChatGPT',
      shortLabel: 'GPT',
      url: 'https://chatgpt.com/',
      enabled: false,
      ready: false,
      description: 'ChatGPT 网页 GPT Image 生图与对话（后续接入）。',
      models: [
        { id: 'gpt-image', name: 'GPT · 网页生图', category: 'image', hint: '规划接入' },
        { id: 'chat', name: 'GPT · 对话', category: 'chat', hint: '规划接入' },
      ],
    },
    {
      id: 'gemini',
      name: 'Gemini',
      shortLabel: 'Gemini',
      url: 'https://gemini.google.com/',
      enabled: false,
      ready: false,
      description: 'Gemini 网页对话与多模态生成（后续接入）。',
      models: [
        { id: 'imagen', name: 'Gemini · 网页生图', category: 'image', hint: '规划接入' },
        { id: 'chat', name: 'Gemini · 对话', category: 'chat', hint: '规划接入' },
      ],
    },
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
