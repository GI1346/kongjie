import { useState, useSyncExternalStore } from 'react'
import { useChannels } from '../../../../app/providers/ChannelStoreProvider'
import { generationSpec } from '../../../../domain/canvas/nodeSpecs/generation'
import { switchSourcePatch } from '../../../../domain/canvas/model/generationSource'
import type { GenerationData } from '../../../../domain/canvas/model/node'
import { capabilityOfLogical, channelIdForLogical } from '../../../../domain/project/modelCatalog'
import { imageParamsFor } from '../../../../domain/canvas/layout/imageParams'
import { videoParamsFor } from '../../../../domain/canvas/layout/videoParams'
import type { ConcurrentData } from '../../../../domain/canvas/table/concurrentModel'
import { concurrentRunsOf, type ConcurrentRowStatus } from '../../../../features/canvas/execution/concurrentTableRun'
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

const statusLabels: Record<ConcurrentRowStatus, string> = { queued: '排队', running: '生成中', succeeded: '成功', failed: '失败', stopped: '已停止' }

export function ConcurrentNodeView({ node, emit }: NodeViewProps) {
  const data = node.data as ConcurrentData
  const store = useCanvasStore()
  const graph = useGraph()
  const exec = useCanvasExecution()
  const runs = concurrentRunsOf(store)
  const status = useSyncExternalStore(runs.subscribe, () => runs.get(node.id))
  const upstream = directTable(graph, node, 'up')
  const [picker, setPicker] = useState<string | null>(null)
  const toggle = (id: string) => setPicker((prev) => prev === id ? null : id)
  const close = () => setPicker(null)
  const channels = useChannels()
  const allChannels = useSyncExternalStore(channels.subscribe, () => channels.getState().channels)
  const category = data.mode === 'text' ? 'chat' : data.mode
  const config = data.generation
  const disabled = node.disabled || status.active
  const patch = (change: Partial<ConcurrentData>) => emit({ type: 'updateData', patch: change, transient: false })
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
    apiLabel: config.model || '选择模型', iconForModel: (id) => {
      const model = channels.globalModelOf(id)
      return model?.vendor ? <ModelIcon vendor={model.vendor} /> : <ChannelIcon protocol={model?.protocol ?? ''} icon={model?.channelIcon} />
    },
    recipeFor: () => ({ mode: config.mode, channelId: config.channelId, model: config.model, params: {} }),
    openPicker: picker, onTogglePicker: toggle, onClosePicker: close, onEvent,
    apiOnly: true, enabledMenu: true, disabled,
    onSelectApiModel: (model) => set(switchSourcePatch(config, { source: 'api', model, channelId: channelIdForLogical(enabled, model, config.channelId) ?? '' })),
  })
  const video = data.mode === 'video'
  const quality = deriveCreationQualityParams({ data: config, activeModel: capabilityOfLogical(allChannels, config.model, config.channelId),
    imageSpec: video ? undefined : imageParamsFor(config.model), videoSpec: video ? videoParamsFor(config.model) : undefined,
    hasSourceImage: Boolean(upstream), customModeOn: false })
  const run = (retryFailed: boolean) => { void exec.runNode(node.id, { retryFailed }).catch((error: unknown) => store.notify(errorTextOf(error), 'error')) }
  const done = status.rows.filter((row) => row.status !== 'queued' && row.status !== 'running').length
  const available = !!upstream && !!config.model && !!config.channelId && !source.blockedReason
  return <div className={styles.card} data-concurrent-node>
    <progress className={styles.progress} aria-label="并发进度" max={status.rows.length || 1} value={done} />
    <div className={styles.bar + ' nodrag nopan'}>
      <label>⚡ <select aria-label="并发数" disabled={disabled} value={data.concurrency} onChange={(e) => patch({ concurrency: Number(e.target.value) })}>
        {Array.from({ length: 8 }, (_, i) => <option key={i} value={i + 1}>×{i + 1}</option>)}
      </select></label>
      <select aria-label="生成模式" value={data.mode} disabled={disabled} onChange={(e) => {
        const mode = e.target.value as ConcurrentData['mode']
        patch({ mode, generation: { ...generationSpec.createDefaultData(), mode: mode === 'video' ? 'video' : 'image' } })
        close()
      }}><option value="image">图片</option><option value="video">视频</option><option value="text">文本</option></select>
      <select aria-label="运行范围" value={data.range} disabled={disabled} onChange={(e) => patch({ range: e.target.value as ConcurrentData['range'] })}>
        <option value="all">全部行</option><option value="selected">仅勾选行</option><option value="from">从第 N 行</option>
      </select>
      {data.range === 'from' && <input type="number" aria-label="起始行" min={1} max={500} disabled={disabled} value={data.startRow}
        onChange={(e) => patch({ startRow: Math.max(1, Math.min(500, Number(e.target.value) || 1)) })} />}
    </div>
    <div className={styles.bar + ' nodrag nopan'}>
      {source.picker}
      {source.source === 'web' ? <WebParameterControls siteId={source.webSiteId} model={source.webModel} data={config} promptMode={data.mode === 'text'} videoMode={video}
        blockedReason={source.blockedReason} openPicker={picker} onTogglePicker={toggle} onClosePicker={close} onEvent={onEvent} disabled={disabled} singlePerRun /> : null}
      {source.source === 'api' && data.mode !== 'text' && config.model && <>
        <Choices label="比例" disabled={disabled} value={config.ratio} items={quality.ratios} onPick={(ratio) => set({ ratio })} />
        {video ? <>
          <Choices label="视频清晰度" disabled={disabled} value={config.size} items={quality.sizeChoices.map(({ value }) => value)} onPick={(size) => set({ size })} />
          {quality.showDuration && <label>时长 <input type="number" aria-label="视频时长" disabled={disabled} min={quality.minSec} max={quality.maxSec} defaultValue={quality.duration}
            onBlur={(e) => set({ durationSec: Math.max(quality.minSec, Math.min(quality.maxSec, Number(e.target.value) || quality.duration)) })} /></label>}
          {quality.showVideoMode && <Choices label="参考模式" disabled={disabled} value={config.videoMode} items={quality.videoModeOptions.filter((option) => !option.disabled).map(({ value }) => value)} onPick={(value) => set({ videoMode: value as GenerationData['videoMode'] })} />}
          {quality.showGenerateAudio && <label><input type="checkbox" disabled={disabled} checked={quality.generateAudio} onChange={(e) => set({ generateAudio: e.target.checked })} />生成音频</label>}
        </> : <>
          <Choices label="分辨率" disabled={disabled} value={config.resolution} items={quality.resolutions} onPick={(resolution) => set({ resolution })} />
          <Choices label="画质" disabled={disabled} value={config.quality} items={quality.qualityChoices} onPick={(quality) => set({ quality: quality as GenerationData['quality'] })} />
          <Choices label="背景" disabled={disabled} value={config.background} items={quality.backgroundChoices} onPick={(background) => set({ background: background as GenerationData['background'] })} />
        </>}
      </>}
    </div>
    <div className={styles.grid + ' nodrag nopan nowheel'} data-wheel-owner="1" onWheel={(e) => e.stopPropagation()}>
      {!status.rows.length && <p className={styles.hint}>{source.blockedReason || (upstream ? '上游：' + upstream.title + ' · ' + upstream.data.selectedRows.length + ' 行已勾选' : '请连接上游多维表格。')}</p>}
      <ul className={styles.results}>{status.rows.map((row) => <li key={row.id} data-row-status={row.status}><strong>第 {row.index + 1} 行</strong><span>{statusLabels[row.status]}</span>{row.error && <span>{row.error}</span>}</li>)}</ul>
    </div>
    <div className={styles.footer + ' nodrag nopan'}>
      <span>{done} / {status.rows.length} 行</span>
      {status.active ? <button type="button" className={styles.primary} onClick={() => exec.cancel(node.id)}>停止</button> : <>
        <button type="button" disabled={disabled || !available || !status.rows.some((row) => row.status === 'failed')} onClick={() => run(true)}>仅重试失败行</button>
        <button type="button" className={styles.primary} disabled={disabled || !available} onClick={() => run(false)}>开始生成</button>
      </>}
    </div>
  </div>
}

function Choices({ label, value, items, disabled, onPick }: { label: string; value?: string; items: readonly string[]; disabled: boolean; onPick(value: string): void }) {
  if (!items.length) return null
  return <select aria-label={label} title={label} disabled={disabled} value={value ?? ''} onChange={(e) => onPick(e.target.value)}>
    <option value="" disabled>{label}</option>{items.map((item) => <option key={item} value={item}>{item}</option>)}
  </select>
}
