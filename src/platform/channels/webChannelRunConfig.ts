import {
  defaultWebModelParams,
  formatDoubaoImagePrompt,
  type WebChannelId,
  type WebChannelModel,
  type WebChannelOption,
} from '../../domain/shared/webChannels'
import { formatChatImagePrompt } from './webSites/chatCommon'

/** 同一份选项同时交给网页驱动与提示词。旧节点的空值按当前模型目录补齐。 */
export function webRunConfig(model: WebChannelModel, params: Record<string, unknown>) {
  const defaults = defaultWebModelParams(model)
  function option(key: string, options?: readonly WebChannelOption[], fallback?: string) {
    if (!options?.length) return undefined
    const raw = params[key]
    return options.find(item => item.value === raw)?.value
      ?? (typeof raw === 'string' ? options.find(item => item.value.toLowerCase() === raw.toLowerCase())?.value : undefined)
      ?? fallback
      ?? options[0]?.value
  }
  const count = model.counts?.includes(Number(params.count)) && typeof params.count === 'number' ? params.count : defaults.count
  const ratio = model.ratios?.includes(String(params.ratio)) ? String(params.ratio) : defaults.ratio
  const background = option('background', model.backgroundOptions)
  return {
    ratio,
    resolution: option('resolution', model.resolutions, defaults.resolution),
    size: option('size', model.videoSizes, defaults.size),
    count,
    thinkingLevel: option('quality', model.thinkingLevels, defaults.quality),
    quality: option('quality', model.qualities, defaults.quality),
    background,
    backgroundLabel: model.backgroundOptions?.find(o => o.value === background)?.label,
    videoMode: option('videoMode', model.videoModes, defaults.videoMode),
    durationSec: model.durations?.includes(Number(params.durationSec)) && typeof params.durationSec === 'number' ? params.durationSec : defaults.durationSec,
    ...(model.deepSeekToggles ? {
      deepThinking: typeof params.deepThinking === 'boolean' ? params.deepThinking : model.id === 'chat-thinking',
      smartSearch: params.smartSearch === true,
    } : {}),
    answerMode: option('answerMode', model.answerModes, model.defaultAnswerMode),
    forceNewWebSession: params.forceNewWebSession === true,
  }
}

export type WebRunConfig = ReturnType<typeof webRunConfig>

function labelOf(options: readonly WebChannelOption[] | undefined, value: string | undefined): string | undefined {
  if (!value || value === 'auto') return undefined
  return options?.find(o => o.value === value)?.label ?? value
}

const COUNT_ZH = ['一', '二两', '三', '四']
function hasCountInPrompt(prompt: string, count?: number): boolean {
  if (!count || !Number.isInteger(count) || count < 1 || count > 4) return false
  const zh = COUNT_ZH[count - 1]!
  const re = new RegExp(`(?:[，,。\\s]|^|生成|画|输出)(?:${count}|[${zh}])\\s*张(?:图片|图)?|\\b${count}\\s*images?\\b`, 'i')
  return re.test(prompt)
}

function hasRatioInPrompt(prompt: string, ratio?: string): boolean {
  if (!ratio || !/^\d+:\d+$/.test(ratio)) return false
  const escaped = ratio.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|[^\\d])${escaped}(?:$|[^\\d])`, 'i').test(prompt.replace(/：/g, ':'))
}

function hasResolutionInPrompt(prompt: string, res?: string): boolean {
  if (!res) return false
  const escaped = res.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|[^\\w])${escaped}(?:$|[^\\w])`, 'i').test(prompt)
}

function hasQualityInPrompt(prompt: string, quality?: string): boolean {
  if (!quality) return false
  const escaped = quality.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`画质\\s*${escaped}|${escaped}\\s*画质`, 'i').test(prompt)
}

/**
 * 网页渠道提示词规范化（唯一事实源）：
 * - 网页有原生控件的维度（Flow 全量、Grok 比例/张数、豆包模型/比例/背景、元宝模型/比例/分辨率、DeepSeek 双开关）**不污染原提示词**；
 * - 网页无原生控件但提示词可生效的维度（豆包生图张数/2K·4K画质、元宝生图张数、Gemini/ChatGPT 比例与画质），
 *   按站点精确追加一句自然语言要求，并避免重复拼接用户原句中已有的数量/比例/画质词。
 */
export function formatWebRunPrompt(
  siteId: WebChannelId,
  prompt: string,
  model: WebChannelModel,
  cfg: WebRunConfig,
): string {
  const trimmed = prompt.trim()
  if (!trimmed || model.category === 'chat') return trimmed

  if (siteId === 'flow') return trimmed

  if (siteId === 'doubao') {
    if (model.category === 'image') {
      const withCount = hasCountInPrompt(trimmed, cfg.count) ? trimmed : formatDoubaoImagePrompt(trimmed, cfg.count)
      return (cfg.resolution === '2K' || cfg.resolution === '4K') && !hasResolutionInPrompt(withCount, cfg.resolution)
        ? `${withCount}（${cfg.resolution}画质）`
        : withCount
    }
    const wishes = [
      cfg.size && !hasResolutionInPrompt(trimmed, cfg.size) ? `${cfg.size}画质` : '',
      cfg.background === 'transparent' ? '透明背景' : cfg.background === 'auto' ? '保留背景' : '',
      labelOf(model.videoModes, cfg.videoMode),
    ].filter(Boolean)
    return wishes.length ? `${trimmed}（${wishes.join('，')}）` : trimmed
  }

  if (siteId === 'yuanbao') {
    if (model.category !== 'image') return trimmed
    // 元宝默认出 4 张，网页无张数控件但提示词里写张数生效；仅当明确指定非默认张数且原句未写时引导
    if (typeof cfg.count === 'number' && cfg.count >= 1 && cfg.count !== 4 && !hasCountInPrompt(trimmed, cfg.count)) {
      return `${trimmed}，生成${cfg.count}张图片`
    }
    return trimmed
  }

  if (siteId === 'grok') {
    return formatChatImagePrompt(trimmed, {}, '生成图片：')
  }

  if (siteId === 'gemini' || siteId === 'chatgpt') {
    const prefix = siteId === 'gemini' ? '请生成图片：' : '请用图像生成功能绘制：'
    const base = formatChatImagePrompt(trimmed, {}, prefix)
    const resLabel = labelOf(model.resolutions, cfg.resolution)
    const qualLabel = labelOf(model.qualities, cfg.quality)
    const parts = [
      cfg.ratio && /^\d+:\d+$/.test(cfg.ratio) && !hasRatioInPrompt(base, cfg.ratio) ? `画面比例 ${cfg.ratio}` : '',
      resLabel && !hasResolutionInPrompt(base, resLabel) ? `分辨率 ${resLabel}` : '',
      qualLabel && !hasQualityInPrompt(base, qualLabel) ? `画质 ${qualLabel}` : '',
    ].filter(Boolean)
    return parts.length ? `${base}（${parts.join('，')}）` : base
  }

  return trimmed
}
