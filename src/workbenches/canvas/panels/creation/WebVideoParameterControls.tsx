import {
  defaultWebModelParams,
  type WebChannelModel,
} from '../../../../domain/shared/webChannels'
import type { GenerationData } from '../../../../domain/canvas/model/node'
import type { PanelEvent } from '../panelModel'
import { ParamPicker } from '../ParamPicker'
import { creationStyles } from './creationStyles'

interface WebVideoParameterControlsProps {
  model: WebChannelModel | null
  data: Pick<GenerationData, 'ratio' | 'count' | 'background' | 'videoMode' | 'size' | 'durationSec'>
  blockedReason: string | null
  openPicker: string | null
  onTogglePicker: (key: string) => void
  onClosePicker: () => void
  onEvent: (event: PanelEvent) => void
  disabled?: boolean
}

export function WebVideoParameterControls({
  model,
  data,
  blockedReason,
  openPicker,
  onTogglePicker,
  onClosePicker,
  onEvent,
  disabled,
}: WebVideoParameterControlsProps) {
  const defaults = model ? defaultWebModelParams(model) : {}
  const videoModeVal = data.videoMode || defaults.videoMode || 'ingredients'
  const videoModeLabel = model?.videoModes?.find((o) => o.value === videoModeVal)?.label || videoModeVal
  const ratioVal = data.ratio || defaults.ratio || '16:9'
  const sizeVal = data.size || defaults.size || '720p'
  const sizeLabel = model?.videoSizes?.find((o) => o.value === sizeVal)?.label || sizeVal
  const durationVal = String(model?.durations?.find(s => s === data.durationSec) ?? defaults.durationSec ?? 8)
  const countVal = String(data.count || defaults.count || 1)

  return <>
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
            sections={[
              {name:'count-presets',label:'网页渠道数量',variant:'pill',options:model.counts.map(n=>({value:String(n),label:n+' 个'})),value:countVal,onSelect:v=>onEvent({type:'setCount',count:Number(v)})},
              {name:'custom-count',label:'自定义数量（网页渠道上限 '+Math.max(...model.counts)+'）',variant:'text',options:[],value:countVal,onSelect:v=>onEvent({type:'setCount',count:Number(v)}),
                control:{kind:'count',value:Number(countVal),max:Math.max(...model.counts),allowed:model.counts.filter(n=>n>0),onApply:count=>onEvent({type:'setCount',count})}},
            ]}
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
}
