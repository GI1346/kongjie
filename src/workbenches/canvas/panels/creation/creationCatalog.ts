/** 面板档位目录与纯函数：不读 store、不读 DOM，只决定展示候选与文案。 */
import type { ModelCapability } from '../../../../domain/shared/capability'
import { RATIO_FOLLOW_SOURCE } from '../../../../domain/canvas/layout/constants'

import { QUALITY_OPTIONS, RATIO_OPTIONS, RESOLUTION_OPTIONS } from '../../../../domain/shared/modelParams/imageFallback'
export { COUNT_OPTIONS, QUALITY_OPTIONS, RATIO_OPTIONS, RESOLUTION_OPTIONS } from '../../../../domain/shared/modelParams/imageFallback'

export { RATIO_FOLLOW_SOURCE }

export const RESOLUTION_CUSTOM = '自定义'
export const CUSTOM_SIZE_SEED = '1024x1024'

export const SIZE_OPTIONS: { value: 'auto' | '480p' | '720p' | '1080p'; label: string }[] = [
  { value: 'auto', label: '自动' },
  { value: '480p', label: '480p' },
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p' },
]

export const CATEGORY_OPTIONS: { value: 'image' | 'video'; label: string }[] = [
  { value: 'image', label: '图片' },
  { value: 'video', label: '视频' },
]

export const DEFAULT_DURATION = 5

export const QUALITY_LABELS: Record<string, string> = {
  auto: '自动',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '超高',
  max: '极致',
}

export const BACKGROUND_LABELS: Record<string, string> = {
  auto: '默认',
  transparent: '透明底',
}

export const THINKING_LEVEL_LABELS: Record<string, string> = {
  minimal: '极简',
  medium: '适中',
  high: '深度',
}

export const OUTPUT_MODE_LABELS: Record<string, string> = {
  standard: '标准出图',
  raster_layer: '光栅分层 PNG',
  svg_layer: 'SVG 分层',
}

export function resolutionsOf(cap?: ModelCapability): string[] {
  void cap
  return RESOLUTION_OPTIONS.map((option) => option.value)
}

export function ratiosOf(cap?: ModelCapability, withFollowSource = false): string[] {
  void cap
  return withFollowRatio(RATIO_OPTIONS, withFollowSource)
}

export function withFollowRatio(ratios: readonly string[], withFollowSource: boolean): string[] {
  if (!withFollowSource || ratios.includes(RATIO_FOLLOW_SOURCE)) return [...ratios]
  return [...ratios, RATIO_FOLLOW_SOURCE]
}

export function promptNeedsExpand(scrollHeight: number, clientHeight: number): boolean {
  return scrollHeight > clientHeight + 1
}

export function resolutionLabelOf(value: string): string {
  return RESOLUTION_OPTIONS.find((option) => option.value === value)?.label ?? value.toUpperCase()
}

export function qualityLabelOf(value: string): string {
  return QUALITY_LABELS[value] ?? QUALITY_OPTIONS.find((option) => option.value === value)?.label ?? value
}

export function backgroundLabelOf(value: string): string {
  return BACKGROUND_LABELS[value] ?? value
}

export function thinkingLevelLabelOf(value: string): string {
  return THINKING_LEVEL_LABELS[value] ?? value
}

export function outputModeLabelOf(value: string): string {
  return OUTPUT_MODE_LABELS[value] ?? value
}

export function resolutionValueOf(size: string): string {
  return /^\d+(?:\.\d+)?k$/i.test(size) ? size.toLowerCase() : size
}
