import { useState, useSyncExternalStore } from 'react'
import { useChannels, useModelDisplayName } from '../../../../app/providers/ChannelStoreProvider'
import { generationSpec } from '../../../../domain/canvas/nodeSpecs/generation'
import { switchSourcePatch } from '../../../../domain/canvas/model/generationSource'
import type { GenerationData } from '../../../../domain/canvas/model/node'
import { capabilityOfLogical } from '../../../../domain/project/modelCatalog'
import { imageParamsFor } from '../../../../domain/canvas/layout/imageParams'
import { videoParamsFor } from '../../../../domain/canvas/layout/videoParams'
import { concurrencyLimit, concurrentRows, unfinishedRowPositions, type ConcurrentData } from '../../../../domain/canvas/table/concurrentModel'
import { rowsForTable } from '../../../../domain/canvas/table/tableProjection'
import { ConcurrentRowsPreview } from '../../surface/ConcurrentRowsPreview'
import { ParamPickerPortalProvider } from '../../panels/ParamPicker'
import { concurrentRunsOf } from '../../../../features/canvas/execution/concurrentTableRun'
import { directTable } from '../../../../features/canvas/execution/tableGraphCommands'
import { ModelIcon } from '../../../../features/shared/modelIcon/ModelIcon'
import { ChannelIcon } from '../../../../features/shared/channelIcon/ChannelIcon'
import { openGlobalSettings } from '../../../../state/ui/globalSettings'
import { errorTextOf } from '../../../../shared/result'
import type { NodeViewProps } from '../registry'
import { useCanvasStore, useGraph } from '../../storeContext'
import { useCanvasExecution } from '../../execution/CanvasExecutionProvider'
import { useCreationSourceMenu } from '../../panels/creation/useCreationSourceMenu'
import { WebParameterControls } from '../../panels/creation/WebParameterControls'
import { deriveCreationQualityParams } from '../../panels/creation/creationQualityParams'
import type { PanelEvent } from '../../panels/panelModel'
import styles from '../table/TableNodeView.module.css'
import concurrent from './ConcurrentNodeView.module.css'

export function ConcurrentNodeView({ node, emit }: NodeViewProps) {
  const data = node.data as ConcurrentData
  const store = useCanvasStore()
  const graph = useGraph()
  const exec = useCanvasExecution()
  const runs = concurrentRunsOf(store)
  const runState = () => runs.get(node.id)
  const status = useSyncExternalStore(runs.subscribe, runState, runState)
  const upstream = directTable(graph, node, 'up')
  const rows = upstream ? rowsForTable(upstream.data, graph, upstream.id) : []
  const currentStatus = status.tableId === upstream?.id ? status.rows : []
  const rowStates = new Map(currentStatus.map((row) => [row.id, row]))
  const selected = upstream?.data.selectedRows ?? []
  const activeRows = concurrentRows(rows, data, selected)
  const activeIds = new Set(activeRows.map(({ id }) => id))
  const pending = concurrentRows(rows, data, selected, new Set(unfinishedRowPositions(currentStatus).keys()))
  const independent = data.range === 'selected'
  const [picker, setPicker] = useState<string | null>(null)
  const toggle = (id: string) => setPicker((prev) => prev === id ? null : id)
  const close = () => setPicker(null)
  const channels = useChannels()
  const displayNameOf = useModelDisplayName()
  const getChannels = () => channels.getState().channels
  const allChannels = useSyncExternalStore(channels.subscribe, getChannels, getChannels)
  const category = data.mode === 'text' ? 'chat' : data.mode
  const config = data.generation
  const disabled = node.disabled || status.active
  const patch = (change: Partial<ConcurrentData>) => emit({ type: 'updateData', patch: change, transient: false })
  const toggleRow = (id: string) => {
    if (!independent || disabled) return
    const ids = new Set(data.selectedRowIds ?? selected)
    if (ids.has(id)) ids.delete(id)
    else ids.add(id)
    patch({ selectedRowIds: [...ids] })
  }
  const set = (change: Partial<GenerationData>) => patch({ generation: { ...config, ...change } })
  const onEvent = (e: PanelEvent) => {
    switch (e.type) {
      case 'selectSource': set(switchSourcePatch({ ...config, source: e.from }, e.pick)); break
      case 'setRatio': set({ ratio: e.ratio }); break
      case 'setResolution': set({ resolution: e.resolution }); break
      case 'setQuality': set({ quality: e.quality as GenerationData['quality'] }); break
      case 'setBackground': set({ background: e.background }); break
      case 'setCount': set({ count: e.count }); break
      case 'setSize': set({ size: e.size }); break
      case 'setDurationSec': set({ durationSec: e.sec }); break
      case 'setVideoMode': set({ videoMode: e.videoMode as GenerationData['videoMode'] }); break
      case 'setWebChatParams': set(e.params); break
      case 'openSettings': openGlobalSettings('channels'); break
    }
  }
  const enabled = allChannels.filter((channel) => channel.enabled)
  const source = useCreationSourceMenu({
    data: config, workflowSources: null, enabled, allChannels,
    globalModelIds: channels.globalModelsOf(category).map((model) => model.id),
    wantedCategory: category, categoryLabel: '并发模型', ownedChannelId: config.channelId,
    apiLabel: displayNameOf(config.model) || '选择模型', iconForModel: (id) => {
      const model = channels.globalModelOf(id)
      return model?.vendor ? <ModelIcon vendor={model.vendor} /> : <ChannelIcon protocol={model?.protocol ?? ''} icon={model?.channelIcon} />
    },
    recipeFor: () => ({ mode: config.mode, channelId: config.channelId, model: config.model, params: {} }),
    openPicker: picker, onTogglePicker: toggle, onClosePicker: close, onEvent,
    apiOnly: false, apiAndWeb: true, enabledMenu: true, disabled,
  })
  const video = data.mode === 'video'
  const quality = deriveCreationQualityParams({ data: config, activeModel: capabilityOfLogical(allChannels, config.model, config.channelId),
    imageSpec: video ? undefined : imageParamsFor(config.model), videoSpec: video ? videoParamsFor(config.model) : undefined,
    hasSourceImage: Boolean(upstream), customModeOn: false })
  const run = (retryFailed: boolean) => { void exec.runNode(node.id, { retryFailed }).catch((error: unknown) => store.notify(errorTextOf(error), 'error')) }
  const done = currentStatus.filter((row) => row.status !== 'queued' && row.status !== 'running').length
  const available = !!upstream && !!config.model && !!config.channelId && !source.blockedReason
  const limit = concurrencyLimit(data.concurrency)
  return <ParamPickerPortalProvider><div className={styles.card} data-concurrent-node>
    <div className={styles.bar} data-concurrent-header>
      <strong>并发生成 · {rows.length} 行</strong>
      <span className={concurrent.badge}>⚡ ×{limit}</span>
    </div>
    <progress className={styles.progress} aria-label="并发进度" max={currentStatus.length || 1} value={done} />
    <div className={styles.bar}>
      <select className="nodrag" aria-label="生成模式" value={data.mode} disabled={disabled} onChange={(e) => {
        const mode = e.target.value as ConcurrentData['mode']
        patch({ mode, generation: { ...generationSpec.createDefaultData(), mode: mode === 'video' ? 'video' : 'image' } })
        close()
      }}><option value="image">图片</option><option value="video">视频</option><option value="text">文本</option></select>
      {source.picker}
      {source.source === 'web' ? <WebParameterControls siteId={source.webSiteId} model={source.webModel} data={config} promptMode={data.mode === 'text'} videoMode={video}
        blockedReason={source.blockedReason} openPicker={picker} onTogglePicker={toggle} onClosePicker={close} onEvent={onEvent} disabled={disabled} singlePerRun /> : null}
      {source.source === 'api' && data.mode !== 'text' && config.model && <>
        <Choices label="比例" disabled={disabled} value={config.ratio} items={quality.ratios} onPick={(ratio) => set({ ratio })} />
        {video ? <>
          <Choices label="视频清晰度" disabled={disabled} value={config.size} items={quality.sizeChoices.map(({ value }) => value)} onPick={(size) => set({ size })} />
          {quality.showDuration && <label className="nodrag">时长 <input className="nodrag" type="number" aria-label="视频时长" disabled={disabled} min={quality.minSec} max={quality.maxSec} defaultValue={quality.duration}
            onBlur={(e) => set({ durationSec: Math.max(quality.minSec, Math.min(quality.maxSec, Number(e.target.value) || quality.duration)) })} /></label>}
          {quality.showVideoMode && <Choices label="参考模式" disabled={disabled} value={config.videoMode} items={quality.videoModeOptions.filter((option) => !option.disabled).map(({ value }) => value)} onPick={(value) => set({ videoMode: value as GenerationData['videoMode'] })} />}
          {quality.showGenerateAudio && <label className="nodrag"><input className="nodrag" type="checkbox" disabled={disabled} checked={quality.generateAudio} onChange={(e) => set({ generateAudio: e.target.checked })} />生成音频</label>}
        </> : <>
          <Choices label="分辨率" disabled={disabled} value={config.resolution} items={quality.resolutions} onPick={(resolution) => set({ resolution })} />
          <Choices label="画质" disabled={disabled} value={config.quality} items={quality.qualityChoices} onPick={(quality) => set({ quality: quality as GenerationData['quality'] })} />
          <Choices label="背景" disabled={disabled} value={config.background} items={quality.backgroundChoices} onPick={(background) => set({ background: background as GenerationData['background'] })} />
        </>}
      </>}
    </div>
    <div className={styles.grid + ' nowheel'} data-wheel-owner="1" data-concurrent-scroll onWheel={(e) => e.stopPropagation()}>
      {!rows.length && <p className={styles.hint}>{source.blockedReason || (upstream ? '上游表格暂无数据行。' : '请连接上游多维表格。')}</p>}
      <ConcurrentRowsPreview rows={rows} rowStates={rowStates} activeIds={activeIds} independent={independent}
        disabled={disabled} additional={data.additionalPrompt} toggleRow={toggleRow} emit={emit} />
    </div>
    <div className={concurrent.controls} data-concurrent-footer>
      <div className={styles.bar + ' ' + concurrent.controlRow}>
        <div className={concurrent.stepper}>并发
          <button type="button" className="nodrag" aria-label="减少并发" disabled={disabled || limit <= 1} onClick={() => patch({ concurrency: limit - 1 })}>−</button>
          <output>{limit}</output>
          <button type="button" className="nodrag" aria-label="增加并发" disabled={disabled || limit >= 8} onClick={() => patch({ concurrency: limit + 1 })}>+</button>
        </div>
        <label className="nodrag">从第 <input type="number" className="nodrag" aria-label="起始行" min={1} max={500} disabled={disabled}
          value={data.startRow || 1} onPointerDown={() => { if (independent) patch({ range: 'from' }) }}
          onChange={(e) => patch({ range: 'from', startRow: Math.max(1, Math.min(500, Number(e.target.value) || 1)) })} /> 行</label>
        <label className="nodrag"><input className="nodrag" type="checkbox" checked={independent} disabled={disabled} onChange={(e) => {
          patch({ range: e.target.checked ? 'selected' : 'from', selectedRowIds: data.selectedRowIds ?? selected })
        }} />独立选择</label>
      </div>
      <textarea className="nodrag nowheel" data-wheel-owner="1" rows={2} aria-label="附加提示词" disabled={disabled}
        placeholder="附加提示词（可空，追加到每行末尾）" value={data.additionalPrompt ?? ''}
        onWheel={(e) => e.stopPropagation()} onChange={(e) => emit({ type: 'updateData', patch: { additionalPrompt: e.target.value }, transient: true })} />
      <div className={styles.bar + ' ' + concurrent.controlRow}>
        <span className={concurrent.finished}>{done} / {currentStatus.length} 行</span>
        <button type="button" className="nodrag" disabled={disabled || !available || !pending.length} onClick={() => run(true)}>重试未完成行</button>
        {status.active ? <button type="button" className={styles.primary + ' nodrag'} onClick={() => exec.cancel(node.id)}>停止</button>
          : <button type="button" className={styles.primary + ' nodrag'} disabled={disabled || !available || !activeRows.length} onClick={() => run(false)}>运行 {activeRows.length} 行</button>}
      </div>
    </div>
  </div></ParamPickerPortalProvider>
}

function Choices({ label, value, items, disabled, onPick }: { label: string; value?: string; items: readonly string[]; disabled: boolean; onPick(value: string): void }) {
  if (!items.length) return null
  return <select className="nodrag" aria-label={label} title={label} disabled={disabled} value={value ?? ''} onChange={(e) => onPick(e.target.value)}>
    <option value="" disabled>{label}</option>{items.map((item) => <option key={item} value={item}>{item}</option>)}
  </select>
}
