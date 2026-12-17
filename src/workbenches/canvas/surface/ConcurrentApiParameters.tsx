import { useState } from 'react'
import type { GenerationData } from '../../../domain/canvas/model/node'
import type { ModelCapability } from '../../../domain/shared/capability'
import { imageParamsFor } from '../../../domain/canvas/layout/imageParams'
import { isAutoRatio, videoParamsFor } from '../../../domain/canvas/layout/videoParams'
import { mjSettingsOf } from '../../../domain/canvas/layout/mjParams'
import { ParamPicker, type ParamSection } from '../panels/ParamPicker'
import { creationParamSections, mjParamSections } from '../panels/creation/creationPromptCoordinator'
import { deriveCreationQualityParams, type CreationQualityParams } from '../panels/creation/creationQualityParams'

type Patch = (diff: Partial<GenerationData>) => void

export function concurrentVideoSections(q: CreationQualityParams, set: Patch): ParamSection[] {
  return [
    ...(q.showVideoMode ? [{ name: 'videoMode', label: '参考模式', variant: 'list' as const, options: q.videoModeOptions,
      value: q.videoModeValue, onSelect: (videoMode: string) => set({ videoMode: videoMode as GenerationData['videoMode'] }) }] : []),
    ...(q.sizeChoices.length ? [{ name: 'size', label: '清晰度', variant: 'pill' as const, options: q.sizeChoices,
      value: q.sizeValue, onSelect: (size: string) => set({ size }) }] : []),
    ...(q.showDuration ? [{ name: 'duration', label: '时长（秒）', variant: 'slider' as const, options: [],
      min: q.minSec, max: q.maxSec, step: 1, value: String(q.duration), onSelect: (v: string) => set({ durationSec: Number(v) }) }] : []),
    ...(q.showGenerateAudio ? [{ name: 'generateAudio', label: '生成音频', variant: 'pill' as const,
      options: [{ value: 'true', label: '开启' }, { value: 'false', label: '关闭' }], value: String(q.generateAudio),
      onSelect: (v: string) => set({ generateAudio: v === 'true' }) }] : []),
    ...(q.ratios.length ? [{ name: 'ratio', label: '比例', variant: 'ratioGrid' as const,
      options: q.ratios.map(value => ({ value, label: isAutoRatio(value) ? '自适应' : value })),
      value: q.shownRatio, onSelect: (ratio: string) => set({ ratio }) }] : []),
  ]
}

export function ConcurrentApiParameters({ data, activeModel, channel, hasSourceImage, video, picker, toggle, close, disabled, set }: {
  data: GenerationData; activeModel?: ModelCapability; channel?: { id?: string; protocol?: string; baseUrl?: string }; hasSourceImage: boolean; video: boolean; picker: string | null;
  toggle(id: string): void; close(): void; disabled: boolean; set: Patch;
}) {
  const [customModeOn, setCustomMode] = useState(false)
  const imageSpec = video ? undefined : imageParamsFor(data.model, {
    protocol: channel?.protocol,
    providerId: channel?.id,
    baseUrl: channel?.baseUrl,
  })
  const quality = deriveCreationQualityParams({ data, activeModel, imageSpec, videoSpec: video ? videoParamsFor(data.model) : undefined,
    hasSourceImage, customModeOn })
  const sections = video ? concurrentVideoSections(quality, set) : [
    ...creationParamSections({ ...quality, data, storedResolution: data.resolution ?? '', onCustomMode: setCustomMode,
      onDimensions: set, onResolution: (resolution) => set({ resolution }), onQuality: (value) => set({ quality: value as GenerationData['quality'] }),
      onBackground: (background) => set({ background: background as GenerationData['background'] }),
      onThinkingLevel: (value) => set({ thinkingLevel: value as GenerationData['thinkingLevel'] }),
      onIncludeThoughts: (includeThoughts) => set({ includeThoughts }),
      onOutputMode: (outputMode) => set({ outputMode }),
      onRatio: (ratio) => set({ ratio }) }),
    ...mjParamSections({ enabled: imageSpec?.dialect === 'midjourney', settings: mjSettingsOf({
      stylize: data.mjStylize, weird: data.mjWeird, chaos: data.mjChaos, personalize: data.mjPersonalize,
    }), onPersonalize: (mjPersonalize) => set({ mjPersonalize }), onSlider: (key, value) => {
      if (key === 'stylize') set({ mjStylize: value })
      else if (key === 'weird') set({ mjWeird: value })
      else set({ mjChaos: value })
    } }),
  ]
  const name = video ? 'video-params' : 'gen-params'
  const label = video ? [quality.sizeLabel, quality.showDuration ? quality.duration + 's' : '', quality.shownRatio || '比例'].filter(Boolean).join(' · ') : quality.paramsLabel
  if (!sections.length) return null
  return <ParamPicker name={name} ariaLabel={video ? '视频生成参数' : '图像生成参数'} sections={sections} label={label || '生成参数'}
    open={picker === name} onToggle={() => toggle(name)} onClose={close} disabled={disabled} />
}
