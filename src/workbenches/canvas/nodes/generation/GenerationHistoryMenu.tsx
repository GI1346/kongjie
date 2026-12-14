import { useState } from 'react'
import { MAX_GENERATION_HISTORY } from '../../../../domain/canvas/model/generationHistory'
import type { GenerationHistoryItem } from '../../../../domain/canvas/model/node'
import { useAssetThumb } from '../../../../features/shared/assets/index'
import { Icon, History } from '../../../../ui/icon'
import styles from './GenerationNodeView.module.css'

function HistoryThumbnail({ version }: { version: GenerationHistoryItem }) {
  const { url, mime } = useAssetThumb(version.assetHash)
  if (!url) return <span aria-hidden="true" className={styles.historyThumb} />
  return (mime ?? version.assetMime)?.startsWith('video/')
    ? <video className={styles.historyThumb} src={url} preload="metadata" muted playsInline aria-hidden="true" />
    : <img className={styles.historyThumb} src={url} alt="" draggable={false} decoding="async" loading="lazy" />
}

export function GenerationHistoryMenu({ history, active, running, onSelect }: {
  history: readonly GenerationHistoryItem[]
  active?: number
  running: boolean
  onSelect: (index: number) => void
}) {
  const [open, setOpen] = useState(false)
  if (history.length < 2) return null
  const visible = open && !running
  const current = active ?? history.length - 1
  return (
    <div className={`${styles.historyControl} nodrag nopan nowheel`} data-generation-history data-wheel-owner="1"
      onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()} onWheel={(event) => event.stopPropagation()}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}
      onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape') setOpen(false) }}>
      <button type="button" className={styles.historyTrigger} data-generation-history-toggle
        aria-label="生成历史" aria-expanded={visible} disabled={running} title="生成历史"
        onClick={() => setOpen((value) => !value)}>
        <Icon icon={History} px={14} />
        {history.length}/{MAX_GENERATION_HISTORY}
      </button>
      {visible && <div className={styles.historyMenu} data-generation-history-menu>
        {[...history].reverse().map((version, offset) => {
          const index = history.length - 1 - offset
          return <button key={version.id} type="button" className={styles.historyOption}
            data-generation-history-version={index} aria-pressed={index === current}
            onClick={() => { onSelect(index); setOpen(false) }}>
            <HistoryThumbnail version={version} />
            <span>{version.createdAt ? new Date(version.createdAt).toLocaleString() : '原版本'}</span>
            {index === current && <span className={styles.historyCurrent}>当前</span>}
          </button>
        })}
      </div>}
    </div>
  )
}
