import { useState, useSyncExternalStore } from 'react'
import { useChannels, useModelDisplayName } from '../../../../app/providers/ChannelStoreProvider'
import { switchSourcePatch } from '../../../../domain/canvas/model/generationSource'
import type { GenerationData } from '../../../../domain/canvas/model/node'
import { capabilityOfLogical } from '../../../../domain/project/modelCatalog'
import { concurrencyLimit, concurrentRows, isUnlimitedConcurrency, unfinishedRowPositions, type ConcurrentData } from '../../../../domain/canvas/table/concurrentModel'
import { rowsForTable } from '../../../../domain/canvas/table/tableProjection'
import { ConcurrentRowsPreview } from '../../surface/ConcurrentRowsPreview'
import { ParamPickerPortalProvider } from '../../panels/ParamPicker'
import { concurrentRunsOf } from '../../../../features/canvas/execution/concurrentTableRun'
import { directTable } from '../../../../features/canvas/execution/tableGraphCommands'
import { ModelIcon } from '../../../../features/shared/modelIcon/ModelIcon'
import { ChannelIcon } from '../../../../features/shared/channelIcon/ChannelIcon'
import { openGlobalSettings } from '../../../../state/ui/globalSettings'
import {
  rememberConcurrentConcurrency,
  rememberConcurrentGeneration,
  rememberConcurrentMode,
  resolveConcurrentGenerationForMode,
} from '../../../../state/ui/concurrentMemory'
import { errorTextOf } from '../../../../shared/result'
import type { NodeViewProps } from '../registry'
import { useCanvasStore, useGraph } from '../../storeContext'
import { useCanvasExecution } from '../../execution/CanvasExecutionProvider'
import { useCreationSourceMenu } from '../../panels/creation/useCreationSourceMenu'
import { WebParameterControls } from '../../panels/creation/WebParameterControls'
import { ConcurrentApiParameters } from '../../surface/ConcurrentApiParameters'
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
  const set = (change: Partial<GenerationData>) => {
    const next = { ...config, ...change }
    patch({ generation: next })
    rememberConcurrentGeneration(data.mode, next)
  }
  const onEvent = (e: PanelEvent) => {
    switch (e.type) {
      case 'selectSource': set(switchSourcePatch({ ...config, source: e.from }, e.pick)); break
      case 'setRatio': set({ ratio: e.ratio }); break
      case 'setResolution': set({ resolution: e.resolution }); break
      case 'setQuality': set({ quality: e.quality as GenerationData['quality'] }); break
      case 'setBackground': set({ background: e.background }); break
      case 'setThinkingLevel': set({ thinkingLevel: e.thinkingLevel }); break
      case 'setIncludeThoughts': set({ includeThoughts: e.includeThoughts }); break
      case 'setOutputMode': set({ outputMode: e.outputMode }); break
      case 'setCount': set({ count: e.count }); break
      case 'setSize': set({ size: e.size }); break
      case 'setDurationSec': set({ durationSec: e.sec }); break
      case 'setVideoMode': set({ videoMode: e.videoMode as GenerationData['videoMode'] }); break
      case 'setGenerateAudio': set({ generateAudio: e.generateAudio }); break
      case 'adoptSource': set({ source: e.source }); break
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
  const run = (retryFailed: boolean) => { void exec.runNode(node.id, { retryFailed }).catch((error: unknown) => store.notify(errorTextOf(error), 'error')) }
  const done = currentStatus.filter((row) => row.status !== 'queued' && row.status !== 'running').length
  const available = !!upstream && !!config.model && !!config.channelId && !source.blockedReason
  const unlimited = isUnlimitedConcurrency(data.concurrency)
  const limit = concurrencyLimit(data.concurrency, activeRows.length)
  const updateConcurrency = (next: number) => {
    patch({ concurrency: next })
    rememberConcurrentConcurrency(next)
  }
  const manualDecrease = () => updateConcurrency(unlimited ? Math.max(1, activeRows.length - 1) : Math.max(1, limit - 1))
  const manualIncrease = () => updateConcurrency(unlimited ? Math.max(1, activeRows.length + 1) : limit + 1)
  const onConcurrencyInput = (raw: string) => {
    const digits = raw.replace(/[^\d]/g, '')
    if (!digits) { updateConcurrency(0); return }
    const next = Math.floor(Number(digits))
    updateConcurrency(Number.isFinite(next) && next > 0 ? next : 0)
  }
  return <ParamPickerPortalProvider><div className={styles.card} data-concurrent-node>
    <div className={concurrent.progress} role="progressbar" aria-label="并发进度" aria-valuemin={0} aria-valuemax={currentStatus.length || 1} aria-valuenow={done}>
      <span style={{ width: (100 * done / (currentStatus.length || 1)) + '%' }} />
    </div>
    <div className={concurrent.header} data-concurrent-header>
      <strong>并发生成 · {rows.length} 行</strong>
      <div className={concurrent.modes} role="group" aria-label="生成模式">
        {([['image', '图'], ['video', '视'], ['text', '文']] as const).map(([mode, label]) => <button type="button" key={mode} className="nodrag"
          aria-label={mode === 'image' ? '图片模式' : mode === 'video' ? '视频模式' : '文本模式'} aria-pressed={data.mode === mode} disabled={disabled}
          onClick={() => { if (data.mode === mode) return; rememberConcurrentMode(mode); patch({ mode, generation: resolveConcurrentGenerationForMode(mode, enabled) }); close() }}>{label}</button>)}
      </div>
      <span className={concurrent.badge} title={unlimited ? '不限上限：待运行行全部同时并发发出' : `最多同时运行 ${limit} 行`}>{unlimited ? '全并发' : `×${limit}`}</span>
    </div>
    <div className={concurrent.pickers}>
      <div className={concurrent.pickerSlot}>{source.picker}</div>
      {source.source === 'web' && <div className={concurrent.pickerSlot + ' ' + concurrent.webPickers}><WebParameterControls siteId={source.webSiteId} model={source.webModel} data={config} promptMode={data.mode === 'text'} videoMode={video}
        blockedReason={source.blockedReason} openPicker={picker} onTogglePicker={toggle} onClosePicker={close} onEvent={onEvent} disabled={disabled} singlePerRun /></div>}
      {source.source === 'api' && data.mode !== 'text' && config.model && <div className={concurrent.pickerSlot}>
        <ConcurrentApiParameters key={config.model} data={config} activeModel={capabilityOfLogical(allChannels, config.model, config.channelId)}
          channel={allChannels.find((c) => c.id === config.channelId)}
          hasSourceImage={rows.some(row => row.inputs.some(input => input.kind === 'asset' && input.mime.startsWith('image/')))}
          video={video} picker={picker} toggle={toggle} close={close} disabled={disabled} set={set} />
      </div>}
    </div>
    <div className={styles.grid + ' nowheel'} data-wheel-owner="1" data-concurrent-scroll onWheel={(e) => e.stopPropagation()}>
      {!rows.length && <p className={styles.hint}>{source.blockedReason || (upstream ? '上游表格暂无数据行。' : '请连接上游多维表格。')}</p>}
      <ConcurrentRowsPreview rows={rows} rowStates={rowStates} activeIds={activeIds} independent={independent}
        disabled={disabled} additional={data.additionalPrompt} toggleRow={toggleRow} emit={emit} />
    </div>
    <div className={concurrent.controls} data-concurrent-footer>
      <div className={concurrent.controlRow}>
        <div className={concurrent.stepper}>并发
          <button type="button" className={concurrent.stepperAll + ' nodrag'} aria-label="全部同时并发" aria-pressed={unlimited} disabled={disabled}
            onClick={() => updateConcurrency(0)}>全部</button>
          <button type="button" className={concurrent.stepperStep + ' nodrag'} aria-label="减少并发" disabled={disabled || (!unlimited && limit <= 1)} onClick={manualDecrease}>−</button>
          <input type="text" inputMode="numeric" className={concurrent.stepperInput + ' nodrag'} aria-label="并发数量" placeholder="不限" disabled={disabled}
            value={unlimited ? '' : String(limit)} onChange={(e) => onConcurrencyInput(e.target.value)} />
          <button type="button" className={concurrent.stepperStep + ' nodrag'} aria-label="增加并发" disabled={disabled} onClick={manualIncrease}>+</button>
        </div>
        <div className={concurrent.range}><label className="nodrag">从第 <input type="number" className="nodrag" aria-label="起始行" min={1} max={500} disabled={disabled}
          value={data.startRow || 1} onPointerDown={() => { if (independent) patch({ range: 'from' }) }}
          onChange={(e) => patch({ range: 'from', startRow: Math.max(1, Math.min(500, Number(e.target.value) || 1)) })} /> 行</label>
        <label className="nodrag"><input className="nodrag" type="checkbox" checked={independent} disabled={disabled} onChange={(e) => {
          patch({ range: e.target.checked ? 'selected' : 'from', selectedRowIds: data.selectedRowIds ?? selected })
        }} />独立选择</label></div>
      </div>
      <textarea className="nodrag nowheel" data-wheel-owner="1" rows={2} aria-label="附加提示词" disabled={disabled}
        placeholder="附加提示词（可空，追加到每行末尾）" value={data.additionalPrompt ?? ''}
        onWheel={(e) => e.stopPropagation()} onChange={(e) => emit({ type: 'updateData', patch: { additionalPrompt: e.target.value }, transient: true })} />
      <div className={concurrent.controlRow}>
        <button type="button" className="nodrag" disabled={disabled || !available || !pending.length} onClick={() => run(true)}>重试未完成行</button>
        {status.active ? <button type="button" className={concurrent.stop + ' nodrag'} onClick={() => exec.cancel(node.id)}>停止</button>
          : <button type="button" className={styles.primary + ' nodrag'} disabled={disabled || !available || !activeRows.length} onClick={() => run(false)}>运行 {activeRows.length} 行</button>}
      </div>
    </div>
  </div></ParamPickerPortalProvider>
}
