import {
  defaultWebModelParams,
  type WebChannelModel,
} from '../../../../domain/shared/webChannels'
import type { GenerationData } from '../../../../domain/canvas/model/node'
import type { PanelEvent } from '../panelModel'
import { ParamPicker, type ParamSection } from '../ParamPicker'
import { creationStyles } from './creationStyles'

export interface WebParameterControlsProps {
  model: WebChannelModel | null
  data: Pick<GenerationData, 'ratio' | 'resolution' | 'quality' | 'background' | 'count' | 'videoMode' | 'size' | 'durationSec'>
  promptMode: boolean
  videoMode: boolean
  blockedReason: string | null
  openPicker: string | null
  onTogglePicker: (key: string) => void
  onClosePicker: () => void
  onEvent: (event: PanelEvent) => void
  disabled?: boolean
}

/** 网页模型的图片参数分区。 */
export function buildWebImageSections(
  model: WebChannelModel,
  data: Pick<GenerationData, 'ratio' | 'resolution' | 'quality' | 'background' | 'count'>,
  handlers: {
    onSelectRatio: (v: string) => void
    onSelectResolution: (v: string) => void
    onSelectQuality: (v: string) => void
    onSelectCount: (v: string) => void
    onSelectBackground: (v: string) => void
  },
): { label: string; sections: ParamSection[] } {
  const defaults = defaultWebModelParams(model)
  const ratio = data.ratio || defaults.ratio || '16:9'
  const resolution = model.resolutions?.find(r => r.value === data.resolution)?.value ?? defaults.resolution ?? '1K'
  const count = data.count || defaults.count || 1
  const thinking = data.quality || defaults.quality || 'high'

  const sections: ParamSection[] = []
  if (model.ratios?.length) {
    sections.push({
      name: 'ratio',
      label: '宽高比',
      variant: 'ratioGrid',
      options: model.ratios.map((r) => ({ value: r, label: r })),
      value: ratio,
      onSelect: handlers.onSelectRatio,
    })
  }
  if (model.resolutions?.length) {
    sections.push({
      name: 'resolution',
      label: model.promptQuality ? '画质要求（随提示词发送）' : '清晰度（选 2K / 4K 生成后自动重塑并下载）',
      variant: 'pill',
      options: model.resolutions.map((r) => ({ value: r.value, label: r.label, title: r.hint })),
      value: resolution,
      onSelect: handlers.onSelectResolution,
    })
  }
  if (model.counts && model.counts.length > 1) {
    sections.push({
      name: 'count',
      label: '输出数量',
      variant: 'pill',
      options: model.counts.map((n) => ({ value: String(n), label: `${n} 张` })),
      value: String(count),
      onSelect: handlers.onSelectCount,
    })
  }
  const background = model.backgroundOptions?.find(o => o.value === data.background) ?? model.backgroundOptions?.[0]
  if (background && model.backgroundOptions) {
    sections.push({ name: 'background', label: '背景', variant: 'pill', options: model.backgroundOptions.map(o => ({ ...o })), value: background.value, onSelect: handlers.onSelectBackground })
  }
  if (model.thinkingLevels?.length) {
    sections.push({
      name: 'thinkingLevel',
      label: '思考等级（仅 2.1 支持）',
      variant: 'pill',
      options: model.thinkingLevels.map((o) => ({ value: o.value, label: o.label, title: o.hint })),
      value: thinking,
      onSelect: handlers.onSelectQuality,
    })
  }

  const thinkingLabel = model.thinkingLevels?.find((o) => o.value === thinking)?.label
  const parts: string[] = []
  if (model.ratios?.length) parts.push(ratio)
  if (model.resolutions?.length) parts.push(model.resolutions.find(r => r.value === resolution)?.label ?? resolution)
  if (model.counts && model.counts.length > 1) parts.push(`${count} 张`)
  if (background) parts.push(background.label)
  if (thinkingLabel) parts.push(`${thinkingLabel}思考`)
  return { label: parts.join(' · ') || '参数', sections }
}

export function WebParameterControls({
  model,
  data,
  promptMode,
  videoMode,
  blockedReason,
  openPicker,
  onTogglePicker,
  onClosePicker,
  onEvent,
  disabled,
}: WebParameterControlsProps) {
  if (promptMode) {
    return blockedReason ? (
      <span className={creationStyles.paramHint} data-source-blocked="web" title={blockedReason}>
        {blockedReason}
      </span>
    ) : null
  }

  const defaults = model ? defaultWebModelParams(model) : {}

  if (!videoMode && model) {
    const { label, sections } = buildWebImageSections(model, data, {
      onSelectRatio: (ratio) => onEvent({ type: 'setRatio', ratio }),
      onSelectResolution: (resolution) => onEvent({ type: 'setResolution', resolution }),
      onSelectQuality: (quality) => onEvent({ type: 'setQuality', quality }),
      onSelectBackground: (background) => onEvent({ type: 'setBackground', background }),
      onSelectCount: (v) => onEvent({ type: 'setCount', count: Number(v) || 1 }),
    })
    return (
      <>
        {sections.length > 0 && (
          <>
            <span className={creationStyles.paramDivider} data-param-divider aria-hidden="true" />
            <ParamPicker
              name="web-gen-params"
              ariaLabel={`网页生图参数（${label}）`}
              label={label}
              sections={sections}
              open={openPicker === 'web-gen-params'}
              onToggle={() => onTogglePicker('web-gen-params')}
              onClose={onClosePicker}
              disabled={disabled}
            />
          </>
        )}
        {blockedReason ? (
          <span className={creationStyles.paramHint} data-source-blocked="web" title={blockedReason}>
            {blockedReason}
          </span>
        ) : null}
      </>
    )
  }

  const videoModeVal = data.videoMode || defaults.videoMode || 'ingredients'
  const videoModeLabel = model?.videoModes?.find((o) => o.value === videoModeVal)?.label || videoModeVal
  const ratioVal = data.ratio || defaults.ratio || '16:9'
  const sizeVal = data.size || defaults.size || '720p'
  const sizeLabel = model?.videoSizes?.find((o) => o.value === sizeVal)?.label || sizeVal
  const durationVal = String(model?.durations?.find(s => s === data.durationSec) ?? defaults.durationSec ?? 8)
  const countVal = String(data.count || defaults.count || 1)

  return (
    <>
      {model ? (
        <>
          <span className={creationStyles.paramDivider} data-param-divider aria-hidden="true" />
          {model.videoModes?.length ? (
            <ParamPicker
              name="videoMode"
              ariaLabel="视频参考模式"
              label={videoModeLabel}
              options={model.videoModes.map((o) => ({ value: o.value, label: o.label, hint: o.hint }))}
              value={videoModeVal}
              variant="list"
              open={openPicker === 'videoMode'}
              onToggle={() => onTogglePicker('videoMode')}
              onClose={onClosePicker}
              onSelect={(videoModeValue) => onEvent({ type: 'setVideoMode', videoMode: videoModeValue })}
              disabled={disabled}
            />
          ) : null}
          {model.ratios?.length ? (
            <ParamPicker
              name="ratio"
              ariaLabel="画面比例"
              label={ratioVal}
              options={model.ratios.map((r) => ({ value: r, label: r }))}
              value={ratioVal}
              variant="ratioGrid"
              open={openPicker === 'ratio'}
              onToggle={() => onTogglePicker('ratio')}
              onClose={onClosePicker}
              onSelect={(ratio) => onEvent({ type: 'setRatio', ratio })}
              disabled={disabled}
            />
          ) : null}
          {model.videoSizes?.length ? (
            <ParamPicker
              name="size"
              ariaLabel={model.promptQuality ? '视频画质要求（随提示词发送）' : '视频清晰度'}
              label={model.promptQuality ? sizeLabel + ' 画质要求' : sizeLabel}
              options={model.videoSizes.map((s) => ({ value: s.value, label: s.label, hint: s.hint }))}
              value={sizeVal}
              variant="list"
              open={openPicker === 'size'}
              onToggle={() => onTogglePicker('size')}
              onClose={onClosePicker}
              onSelect={(size) => onEvent({ type: 'setSize', size })}
              disabled={disabled}
            />
          ) : null}
          {model.backgroundOptions?.length ? (
            <ParamPicker name="background" ariaLabel="视频背景要求（随提示词发送）"
              label={(model.backgroundOptions.find(o => o.value === data.background)?.label ?? model.backgroundOptions[0]!.label) + '要求'}
              options={model.backgroundOptions.map(o => ({ ...o }))} value={data.background || 'auto'} variant="pill"
              open={openPicker === 'background'} onToggle={() => onTogglePicker('background')} onClose={onClosePicker}
              onSelect={background => onEvent({ type: 'setBackground', background })} disabled={disabled} />
          ) : null}
          {model.durations?.length ? (
            <ParamPicker
              name="duration"
              ariaLabel="视频时长"
              label={`${durationVal} 秒`}
              options={model.durations.map((sec) => ({ value: String(sec), label: `${sec} 秒` }))}
              value={durationVal}
              variant="pill"
              open={openPicker === 'duration'}
              onToggle={() => onTogglePicker('duration')}
              onClose={onClosePicker}
              onSelect={(sec) => {
                const val = Number(sec)
                if (Number.isFinite(val)) onEvent({ type: 'setDurationSec', sec: val })
              }}
              disabled={disabled}
            />
          ) : null}
          {model.counts && model.counts.length > 1 ? (
            <ParamPicker
              name="count"
              ariaLabel="生成数量"
              label={`${countVal} 个`}
              options={model.counts.map((n) => ({ value: String(n), label: `${n} 个` }))}
              value={countVal}
              variant="pill"
              open={openPicker === 'count'}
              onToggle={() => onTogglePicker('count')}
              onClose={onClosePicker}
              onSelect={(v) => onEvent({ type: 'setCount', count: Number(v) || 1 })}
              disabled={disabled}
            />
          ) : null}
        </>
      ) : null}
      {blockedReason ? (
        <span className={creationStyles.paramHint} data-source-blocked="web" title={blockedReason}>
          {blockedReason}
        </span>
      ) : null}
    </>
  )
}
