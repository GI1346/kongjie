import {
  defaultWebModelParams,
  parseWebModelId,
  type WebChannelId,
  type WebChannelModel,
} from '../../../../domain/shared/webChannels'
import type { GenerationData } from '../../../../domain/canvas/model/node'
import type { PanelEvent } from '../panelModel'
import { ParamPicker, type ParamSection } from '../ParamPicker'
import picker from '../ParamPicker.module.css'
import { creationStyles } from './creationStyles'
import { WebChatParameterControls } from './WebChatParameterControls'
import { WebVideoParameterControls } from './WebVideoParameterControls'

export interface WebParameterControlsProps {
  siteId?: WebChannelId | null
  model: WebChannelModel | null
  data: Pick<GenerationData, 'model' | 'ratio' | 'resolution' | 'quality' | 'background' | 'count' | 'videoMode' | 'size' | 'durationSec' | 'deepThinking' | 'smartSearch' | 'answerMode' | 'forceNewWebSession'>
  promptMode: boolean
  videoMode: boolean
  blockedReason: string | null
  openPicker: string | null
  onTogglePicker: (key: string) => void
  onClosePicker: () => void
  onEvent: (event: PanelEvent) => void
  disabled?: boolean
  singlePerRun?: boolean
}

export function forceNewSessionControl(
  checked: boolean,
  onEvent: (event: PanelEvent) => void,
  disabled?: boolean,
) {
  return <button type="button" role="switch" aria-checked={checked} aria-label="强制新对话"
    title="开启后下一轮将新建当天网页对话" className={picker.chip + ' nodrag'}
    data-web-new-session disabled={disabled}
    onClick={() => onEvent({ type: 'setWebChatParams', params: { forceNewWebSession: !checked } })}>
    新对话 · {checked ? '开' : '关'}
  </button>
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
  const ratio = model.ratios?.includes(data.ratio ?? '') ? data.ratio! : defaults.ratio ?? ''
  const resolution = model.resolutions?.find(r => r.value === data.resolution)?.value ?? defaults.resolution ?? '1K'
  const count = model.counts?.includes(data.count ?? -1) ? data.count! : defaults.count ?? 1
  const countLabel = (n: number) => model.counts?.includes(0) ? n === 0 ? 'Auto' : '×' + n : n + ' 张'
  const thinking = data.quality || defaults.quality || 'high'

  const sections: ParamSection[] = []
  if (model.ratios?.length) {
    sections.push({
      name: 'ratio',
      label: '宽高比',
      variant: 'ratioGrid',
      options: model.ratios.map((r) => ({
        value: r,
        label: r,
        ...(model.ratioHints?.[r] ? { hint: model.ratioHints[r] } : {}),
      })),
      value: ratio,
      onSelect: handlers.onSelectRatio,
    })
  }
  if (model.resolutions?.length) {
    sections.push({
      name: 'resolution',
      label: model.promptQuality ? '画质要求（随提示词发送）' : '分辨率',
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
      options: model.counts.map((n) => ({ value: String(n), label: countLabel(n) })),
      value: String(count),
      onSelect: handlers.onSelectCount,
    })
    const allowed = model.counts.filter(n=>n>0).sort((a,b)=>a-b)
    if (allowed.length>1) sections.push({name:'custom-count', label:'自定义张数（网页渠道上限 '+Math.max(...allowed)+'）', variant:'text',options:[],value:String(count),onSelect:handlers.onSelectCount,
      control:{kind:'count',value:count||allowed[0]!,max:Math.max(...allowed),allowed,onApply:value=>handlers.onSelectCount(String(value))}})
  }
  const quality = model.qualities?.find(o => o.value === data.quality) ?? model.qualities?.[0]
  if (quality && model.qualities) {
    sections.push({ name: 'quality', label: '质量', variant: 'pill', options: [...model.qualities], value: quality.value, onSelect: handlers.onSelectQuality })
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
  if (model.counts && model.counts.length > 1) parts.push(countLabel(count))
  if (quality) parts.push(quality.label)
  if (background) parts.push(background.label)
  if (thinkingLabel) parts.push(`${thinkingLabel}思考`)
  return { label: parts.join(' · ') || '参数', sections }
}

export function WebParameterControls({
  siteId,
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
  singlePerRun,
}: WebParameterControlsProps) {
  const resolvedSiteId = siteId ?? parseWebModelId(data.model)?.siteId ?? null
  const showNewSession = Boolean(model && resolvedSiteId !== 'flow')
  if (promptMode) {
    return <>
      <WebChatParameterControls
        model={model} data={data} blockedReason={blockedReason} openPicker={openPicker}
        onTogglePicker={onTogglePicker} onClosePicker={onClosePicker}
        onEvent={onEvent} disabled={disabled}
      />
      {showNewSession && forceNewSessionControl(data.forceNewWebSession === true, onEvent, disabled)}
    </>
  }

  if (!videoMode && model) {
    const { label, sections } = buildWebImageSections(singlePerRun ? { ...model, counts: undefined } : model, data, {
      onSelectRatio: (ratio) => onEvent({ type: 'setRatio', ratio }),
      onSelectResolution: (resolution) => onEvent({ type: 'setResolution', resolution }),
      onSelectQuality: (quality) => onEvent({ type: 'setQuality', quality }),
      onSelectBackground: (background) => onEvent({ type: 'setBackground', background }),
      onSelectCount: (v) => onEvent({ type: 'setCount', count: Number(v) }),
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
        {showNewSession && forceNewSessionControl(data.forceNewWebSession === true, onEvent, disabled)}
      </>
    )
  }

  return <>
    <WebVideoParameterControls
      model={model} data={data} blockedReason={blockedReason} openPicker={openPicker}
      onTogglePicker={onTogglePicker} onClosePicker={onClosePicker}
      onEvent={onEvent} disabled={disabled}
    />
    {showNewSession && forceNewSessionControl(data.forceNewWebSession === true, onEvent, disabled)}
  </>
}
