import { useState } from 'react'
import type { HistoryFailure } from '../../domain/shared/assetHistory'
import { normalizeRetryableArtifactUrls } from '../../domain/shared/execution/retryableArtifactUrls'
import type { NoticeTone } from '../../domain/ui/notice'
import type { PlatformKit } from '../../platform/ports'
import type { AssetLibraryStore } from '../../state/project/assetLibraryStore'
import { redownloadHistoryFailure } from '../../features/assets/redownloadArtifact'
import styles from './AssetsPage.module.css'

export function FailedHistoryCard({
  item,
  timeLabel,
  platform,
  store,
  onStatus,
}: {
  item: HistoryFailure
  timeLabel: string
  platform: PlatformKit
  store: AssetLibraryStore
  onStatus: (text: string, tone?: NoticeTone) => void
}) {
  const [redownloading, setRedownloading] = useState(false)
  const retryableUrls = normalizeRetryableArtifactUrls(
    item.retryableOutputUrls,
    item.errorText,
  )
  const handleRedownload = async () => {
    if (redownloading) return
    setRedownloading(true)
    try {
      const res = await redownloadHistoryFailure({
        platform,
        recordId: item.id,
        projectId: item.projectId,
        nodeId: item.nodeId,
        urls: item.retryableOutputUrls,
        errorText: item.errorText,
        fallbackMode: item.mode,
      })
      if (!res.ok) {
        onStatus(res.error, 'error')
        return
      }
      store.replaceFailedWithOutput(item.id, {
        hash: res.asset.hash,
        mime: res.asset.mime,
        bytes: res.asset.bytes.byteLength,
        width: res.asset.width,
        height: res.asset.height,
      })
      onStatus(res.backfilledNode ? '已重新下载产物并回填画布节点' : '已重新下载产物')
    } finally {
      setRedownloading(false)
    }
  }
  return (
    <div className={styles.failedCard} data-history-failed={item.id}>
      <div className={styles.failedHeader}>
        <span className={styles.failedBadge}>生成失败</span>
        {retryableUrls.length > 0 && (
          <button
            type="button"
            className={styles.failedRedownloadBtn}
            data-history-redownload={item.id}
            disabled={redownloading}
            onClick={() => void handleRedownload()}
          >
            {redownloading ? '下载中…' : '重新下载'}
          </button>
        )}
      </div>
      <p className={styles.failedPrompt}>
        {item.prompt?.trim() ? item.prompt : '（这一条没有留下提示词）'}
      </p>
      <p className={styles.failedMeta}>
        {[item.model, item.projectName, timeLabel].filter(Boolean).join(' · ')}
      </p>
    </div>
  )
}
