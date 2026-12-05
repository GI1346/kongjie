import type { TableRunRow } from '../../../domain/canvas/table/tableModel'
import { concurrentPrompt } from '../../../domain/canvas/table/concurrentModel'
import type { ConcurrentSnapshot, ConcurrentRowStatus } from '../../../features/canvas/execution/concurrentTableRun'
import { useAssetThumb } from '../../../features/shared/assets'
import { Clapperboard, Icon, Image } from '../../../ui/icon'
import type { NodeViewProps } from '../nodes/registry'
import concurrent from '../nodes/concurrent/ConcurrentNodeView.module.css'

const statusLabels: Record<ConcurrentRowStatus, string> = { queued: '排队', running: '生成中', succeeded: '成功', failed: '失败', stopped: '已停止' }

export function ConcurrentRowsPreview({ rows, rowStates, activeIds, independent, disabled, additional, toggleRow, emit }: {
  rows: TableRunRow[]; rowStates: ReadonlyMap<string, ConcurrentSnapshot['rows'][number]>; activeIds: ReadonlySet<string>;
  independent: boolean; disabled: boolean; additional?: string; toggleRow(id: string): void; emit: NodeViewProps['emit'];
}) {
  return <ul className={concurrent.rows}>{rows.map((row) => {
    const state = rowStates.get(row.id)
    const assets = row.inputs.filter((item) => item.kind === 'asset')
    const on = activeIds.has(row.id)
    const images = assets.filter((asset) => asset.mime.startsWith('image/')).length
    return <li key={row.id} className={concurrent.row} data-concurrent-row={row.id} data-selected={on} data-row-status={state?.status}
      onClick={(event) => { if (!(event.target as Element).closest('.nodrag')) toggleRow(row.id) }}>
      <div className={concurrent.rowHead}>
        <label className="nodrag"><input className="nodrag" type="checkbox" aria-label={'运行第 ' + (row.index + 1) + ' 行'}
          checked={on} disabled={!independent || disabled} onChange={() => toggleRow(row.id)} /></label>
        <strong>#{row.index + 1}</strong>{images > 0 && <span>{images} 图</span>}
        {state && <span className={concurrent.status} title={state.error}>{statusLabels[state.status]}</span>}
      </div>
      <div className={concurrent.rowBody}>
        {assets.length > 0 && <div className={concurrent.thumbs + ' nowheel'} data-wheel-owner="1" onWheel={(e) => e.stopPropagation()}>
          {assets.map((asset, index) => <RowMedia key={asset.assetHash + ':' + index} hash={asset.assetHash} mime={asset.mime}
            onClick={() => emit({ type: 'openLightbox', assetHash: asset.assetHash })} />)}
        </div>}
        <div className={concurrent.rowText + ' nodrag nowheel'} data-wheel-owner="1" onWheel={(e) => e.stopPropagation()}>{concurrentPrompt(row.prompt, additional) || '无提示词'}</div>
      </div>
    </li>
  })}</ul>
}

function RowMedia({ hash, mime, onClick }: { hash: string; mime: string; onClick(): void }) {
  const { url, thumb } = useAssetThumb(hash)
  const video = mime.startsWith('video/')
  return <button type="button" className={concurrent.thumb + ' nodrag'} aria-label="预览行参考素材" onClick={onClick}>
    {url && (!video || thumb) ? <img src={url} alt="" draggable={false} /> : <Icon icon={video ? Clapperboard : Image} size="sm" />}
  </button>
}
