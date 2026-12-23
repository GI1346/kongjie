export type PresetVendor =
  | 'openai' | 'google' | 'midjourney' | 'bytedance' | 'minimax' | 'fal'
  | 'alibaba' | 'agnes' | 'deepseek' | 'zhipu' | 'tencent' | 'anthropic'
  | 'xai' | 'mistral' | 'moonshot' | 'baidu' | 'cohere' | 'perplexity'
  | 'stability' | 'runway' | 'luma' | 'ideogram' | 'bfl' | 'recraft'
  | 'kling' | 'suno' | 'elevenlabs' | 'ollama' | 'huggingface' | 'openrouter'
  | 'siliconcloud' | 'modelscope' | 'doubao' | 'volcengine' | 'flux' | 'jimeng' | 'muse'

export type ModelVendorGroupKey = PresetVendor | 'other'

const vendors: readonly [RegExp, PresetVendor][] = [
  [/(?:openai|codex|(?:^|[-/: ])gpt(?:[-_. ]|$)|dall[-_.]?e|^o[1-9](?:-|$)|sora|whisper|(?:^|[-/:])tts[-_]?1)/, 'openai'],
  [/(?:google|gemini|imagen|(?:^|[-/:])veo|banana)/, 'google'],
  [/anthropic|claude/, 'anthropic'], [/deepseek/, 'deepseek'],
  [/qwen|wanx|^wan[-2.]|alibaba/, 'alibaba'], [/midjourney|^mj[-_]/, 'midjourney'],
  [/seedance|seedream|seedvr2|volcengine|bytedance|ark[-/]/, 'bytedance'], [/doubao/, 'doubao'], [/jimeng/, 'jimeng'],
  [/agnes/, 'agnes'], [/minimax|hailuo|abab/, 'minimax'], [/glm|zhipu|cogvideo/, 'zhipu'],
  [/hunyuan|tencent/, 'tencent'], [/grok|^xai/, 'xai'], [/mistral|mixtral|codestral/, 'mistral'],
  [/moonshot|kimi/, 'moonshot'], [/ernie|baidu/, 'baidu'], [/cohere|^command[-_]/, 'cohere'],
  [/perplexity|^sonar/, 'perplexity'], [/stability|stable[-_]diffusion|^sdxl/, 'stability'],
  [/runway/, 'runway'], [/^luma|ray-[23]/, 'luma'], [/ideogram/, 'ideogram'],
  [/flux/, 'flux'], [/black-forest-labs|^bfl/, 'bfl'], [/recraft/, 'recraft'], [/kling/, 'kling'],
  [/suno/, 'suno'], [/elevenlabs/, 'elevenlabs'], [/ollama/, 'ollama'], [/huggingface/, 'huggingface'],
  [/openrouter/, 'openrouter'], [/siliconflow|siliconcloud/, 'siliconcloud'], [/modelscope/, 'modelscope'], [/^fal(?:[./:-]|$)/, 'fal'],
]

export const MODEL_VENDOR_GROUP_LABELS: Record<ModelVendorGroupKey, string> = {
  openai: 'OpenAI', google: 'Google · Gemini', anthropic: 'Anthropic · Claude', deepseek: 'DeepSeek',
  bytedance: '字节跳动', doubao: '豆包', jimeng: '即梦', muse: 'Muse', volcengine: '火山引擎',
  alibaba: '阿里 · 通义', flux: 'FLUX', bfl: 'Black Forest Labs', kling: '可灵',
  midjourney: 'Midjourney', minimax: 'MiniMax', zhipu: '智谱 GLM', tencent: '腾讯混元',
  xai: 'xAI · Grok', mistral: 'Mistral', moonshot: 'Moonshot · Kimi', baidu: '百度 · 文心',
  cohere: 'Cohere', perplexity: 'Perplexity', stability: 'Stability AI', runway: 'Runway',
  luma: 'Luma', ideogram: 'Ideogram', recraft: 'Recraft', suno: 'Suno',
  elevenlabs: 'ElevenLabs', ollama: 'Ollama', huggingface: 'Hugging Face', openrouter: 'OpenRouter',
  siliconcloud: '硅基流动', modelscope: 'ModelScope', fal: 'fal', agnes: 'Agnes', other: '其他模型',
}

const VENDOR_ORDER_LIST: readonly ModelVendorGroupKey[] = [
  'openai', 'google', 'anthropic', 'deepseek', 'bytedance', 'doubao', 'jimeng', 'volcengine',
  'alibaba', 'flux', 'bfl', 'kling', 'midjourney', 'minimax', 'zhipu', 'tencent', 'xai',
  'mistral', 'moonshot', 'baidu', 'stability', 'runway', 'luma', 'ideogram', 'recraft',
  'suno', 'elevenlabs', 'cohere', 'perplexity', 'ollama', 'huggingface', 'openrouter',
  'siliconcloud', 'modelscope', 'fal', 'agnes', 'other',
]

/** 只推断图标归属；真实模型 ID 不做任何改写。 */
export function inferModelVendor(modelId: string): PresetVendor | undefined {
  return vendors.find(([pattern]) => pattern.test(modelId.toLowerCase()))?.[1]
}

export function modelVendorGroupKey(modelId: string): ModelVendorGroupKey {
  return inferModelVendor(modelId) ?? 'other'
}

export function modelVendorGroupLabel(key: ModelVendorGroupKey): string {
  return MODEL_VENDOR_GROUP_LABELS[key] ?? '其他模型'
}

export function modelVendorGroupRank(key: ModelVendorGroupKey): number {
  const index = VENDOR_ORDER_LIST.indexOf(key)
  return index >= 0 ? index : VENDOR_ORDER_LIST.length
}
