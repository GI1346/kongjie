import {
  defaultWebModelParams,
  type WebChannelModel,
} from '../../../../domain/shared/webChannels'
import type { GenerationData } from '../../../../domain/canvas/model/node'
import type { PanelEvent } from '../panelModel'
import { ParamPicker } from '../ParamPicker'
import picker from '../ParamPicker.module.css'
import { creationStyles } from './creationStyles'

interface WebChatParameterControlsProps {
  model: WebChannelModel | null
  data: Pick<GenerationData, 'deepThinking' | 'smartSearch' | 'answerMode'>
  blockedReason: string | null
  openPicker: string | null
  onTogglePicker: (key: string) => void
  onClosePicker: () => void
  onEvent: (event: PanelEvent) => void
  disabled?: boolean
}

/** DeepSeek 双开关与元宝回答模式共用的对话参数行。 */
export function WebChatParameterControls({
  model,
  data,
  blockedReason,
  openPicker,
  onTogglePicker,
  onClosePicker,
  onEvent,
  disabled,
}: WebChatParameterControlsProps) {
  const defaults = model ? defaultWebModelParams(model) : {}
  return <>
    {model?.deepSeekToggles && (['deepThinking', 'smartSearch'] as const).map(key => {
      const checked = data[key] ?? defaults[key] ?? false
      return <button key={key} type="button" role="switch" aria-checked={checked} className={picker.chip + ' nodrag'}
        disabled={disabled} onClick={() => onEvent({ type: 'setWebChatParams', params: { [key]: !checked } })}>
        {key === 'deepThinking' ? '深度思考' : '智能搜索'} · {checked ? '开' : '关'}
      </button>
    })}
    {model?.answerModes && <ParamPicker name="answerMode" ariaLabel="回答模式"
      label={data.answerMode ?? defaults.answerMode ?? ''} value={data.answerMode ?? defaults.answerMode ?? ''}
      options={[...model.answerModes]} open={openPicker === 'answerMode'} disabled={disabled}
      onToggle={() => onTogglePicker('answerMode')} onClose={onClosePicker}
      onSelect={answerMode => onEvent({ type: 'setWebChatParams', params: { answerMode } })} />}
    {blockedReason ? (
      <span className={creationStyles.paramHint} data-source-blocked="web" title={blockedReason}>
        {blockedReason}
      </span>
    ) : null}
  </>
}
