export type PresetVendor =
  | 'openai'
  | 'google'
  | 'midjourney'
  | 'bytedance'
  | 'minimax'
  | 'fal'
  | 'alibaba'
  | 'agnes'
  | 'deepseek'
  | 'zhipu'
  | 'tencent'
  | 'anthropic'
  | 'xai'
  | 'mistral'
  | 'moonshot'
  | 'baidu'
  | 'cohere'
  | 'perplexity'
  | 'stability'
  | 'runway'
  | 'luma'
  | 'ideogram'
  | 'bfl'
  | 'recraft'
  | 'kling'
  | 'suno'
  | 'elevenlabs'
  | 'ollama'
  | 'huggingface'
  | 'openrouter'
  | 'siliconcloud'
  | 'modelscope'
  | 'doubao'
  | 'volcengine'
  | 'flux'
  | 'jimeng'

const vendors: readonly [RegExp, PresetVendor][] = [
  [/(?:openai|codex|(?:^|[-/:])gpt(?:[-_.]|$)|dall[-_.]?e|^o[1-9](?:-|$)|sora|whisper)/, 'openai'],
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

/** 只推断图标归属；真实模型 ID 不做任何改写。 */
export function inferModelVendor(modelId: string): PresetVendor | undefined {
  return vendors.find(([pattern]) => pattern.test(modelId.toLowerCase()))?.[1]
}
