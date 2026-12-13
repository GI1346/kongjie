import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePlatform } from '../../../app/providers/PlatformProvider'
import { useChannels } from '../../../app/providers/ChannelStoreProvider'
import { useCanvasStore } from '../storeContext'
import { useAsset } from '../../../features/shared/assets/index'
import { openThumbnailLightbox } from '../../../features/canvas/lightboxOpen'
import { redownloadHistoryFailure } from '../../../features/assets/redownloadArtifact'
import { subscribeRunRecordChanged } from '../execution/runRecordEvents'
import type { RunRecord } from '../../../domain/canvas/model/runRecord'
import { LOCAL_RUN_CHANNEL_ID } from '../../../domain/canvas/model/runRecord'
import { normalizeRetryableArtifactUrls } from '../../../domain/shared/execution/retryableArtifactUrls'
import {
  pixelSummaryOf,
  routeAttemptSummaryOf as routeAttemptSummary,
} from '../../../domain/shared/execution/runRecord'
import type { GenerationData } from '../../../domain/canvas/model/node'
import { NODE_MINIMUMS } from '../../../domain/canvas/layout/constants'
import { createId } from '../../../shared/id'
import { createRunLogRepository } from '../../../state/shared/runLogRepository'
import {
  runLogFastFirstPage,
  runLogFastPage,
} from '../../../state/shared/runLogFastPage'
import {
  readRunLogFastPageCache,
  rememberRunLogFastPage,
} from '../../../state/shared/runLogFastPageCache'
import { canvasLogAppendPage } from './canvasLogQuery'
import styles from './LogPanel.module.css'

export { routeAttemptSummary }

/** 画布日志只展示生成 / 本地合成；Agent 与提示词工具的对话模型调用留在总审计里。 */
export function shouldShowInCanvasLog(record: { params: unknown }): boolean {
  const params =
    record.params && typeof record.params === 'object' && !Array.isArray(record.params)
      ? (record.params as Record<string, unknown>)
      : {}
  return params.kind !== 'text'
}

/** 只有点在遮罩本身才收起；点在面板内部（事件已冒泡）不能误关。 */
export function isLogBackdropPointerDown(
  target: EventTarget | null,
  currentTarget: EventTarget | null,
): boolean {
  return target !== null && target === currentTarget
}

const CANVAS_LOG_PAGE_SIZE = 60
const RUN_RECORD_REFRESH_DELAY_MS = 50

export function canvasLogRecordsOf(records: readonly RunRecord[]): RunRecord[] {
  return records.filter(shouldShowInCanvasLog)
}

/**
 * 日志面板（产品文档 §6.18）：顶栏「日志」打开的浮层，按项目倒序列出 RunRecord。
 * 每条：上排胶囊（状态 / 平台 / 模型 / 时长）+ 粗体日期与输出信息 + 提示词小字
 * + 右侧缩略图与「发送到画布」。提示词点击复制并显示「已复制」微标（1.5s 淡出）。
 * 日志按项目隔离、可清空；数据源为 runRecords 表（写入由 runEngine 的 node.runRecord.append 完成）。
 */
export function LogPanel({ onClose }: { onClose: () => void }) {
  const platform = usePlatform()
  const channels = useChannels()
  const store = useCanvasStore()
  const projectId = store.getSnapshot().projectId
  const runLogs = useMemo(
    () => createRunLogRepository(platform.storage),
    [platform],
  )
  const filter = useMemo(
    () => ({ projectId, workbench: 'canvas' as const }),
    [projectId],
  )
  const initialCache = readRunLogFastPageCache(
    platform.storage,
    filter,
    CANVAS_LOG_PAGE_SIZE,
  )

  const [records, setRecords] = useState<RunRecord[]>(() =>
    canvasLogRecordsOf(
      (initialCache?.entries ?? []).map((entry) => entry.record as RunRecord),
    ),
  )
  const [hasMore, setHasMore] = useState(initialCache?.hasMore ?? false)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [redownloadingIds, setRedownloadingIds] = useState<Set<string>>(() => new Set())
  const listRef = useRef<HTMLDivElement | null>(null)
  const candidateOffsetRef = useRef(initialCache?.nextOffset ?? 0)
  const loadingMoreRef = useRef(false)
  const requestRevisionRef = useRef(0)

  const reload = useCallback(async () => {
    const revision = ++requestRevisionRef.current
    const cached = readRunLogFastPageCache(
      platform.storage,
      filter,
      CANVAS_LOG_PAGE_SIZE,
    )
    if (cached) {
      candidateOffsetRef.current = cached.nextOffset
      setRecords(
        canvasLogRecordsOf(
          cached.entries.map((entry) => entry.record as RunRecord),
        ),
      )
      setHasMore(cached.hasMore)
    }

    const page = await runLogFastFirstPage(
      (fastFilter) => runLogs.queryFast(fastFilter),
      filter,
      CANVAS_LOG_PAGE_SIZE,
    )
    rememberRunLogFastPage(
      platform.storage,
      filter,
      CANVAS_LOG_PAGE_SIZE,
      page,
    )
    if (revision !== requestRevisionRef.current) return

    candidateOffsetRef.current = page.nextOffset
    setRecords(
      canvasLogRecordsOf(
        page.entries.map((entry) => entry.record as RunRecord),
      ),
    )
    setHasMore(page.hasMore)
  }, [filter, platform.storage, runLogs])

  const loadMore = useCallback(async () => {
    const revision = requestRevisionRef.current
    const page = await runLogFastPage(
      (fastFilter) => runLogs.queryFast(fastFilter),
      filter,
      candidateOffsetRef.current,
      CANVAS_LOG_PAGE_SIZE,
    )
    if (revision !== requestRevisionRef.current) return

    candidateOffsetRef.current = page.nextOffset
    const appended = canvasLogAppendPage(
      records,
      canvasLogRecordsOf(
        page.entries.map((entry) => entry.record as RunRecord),
      ),
      page.hasMore,
      page.nextOffset,
    )
    setRecords(appended.entries)
    setHasMore(appended.hasMore)
  }, [filter, records, runLogs])

  const loadMoreIfVisible = useCallback(async () => {
    if (!hasMore) return
    if (loadingMoreRef.current) return
    loadingMoreRef.current = true
    try {
      await loadMore()
    } finally {
      loadingMoreRef.current = false
    }
  }, [hasMore, loadMore])

  useEffect(() => {
    void reload()
  }, [reload])

  /** 批量写入常连续发多个事件，合并成一次短延迟刷新。 */
  useEffect(() => {
    let timer: number | undefined
    const unsubscribe = subscribeRunRecordChanged(() => {
      if (timer !== undefined) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = undefined
        void reload()
      }, RUN_RECORD_REFRESH_DELAY_MS)
    })
    return () => {
      unsubscribe()
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [reload])

  useEffect(() => {
    if (!hasMore) return
    const list = listRef.current
    if (!list) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        void loadMoreIfVisible()
      }
    })
    observer.observe(list)
    return () => observer.disconnect()
  }, [hasMore, loadMoreIfVisible])

  /**
   * `Esc` 关闭（2026-09-27 补）。
   *
   * 原先只能点右上角「关闭」——而本项目其它每个浮层（素材灯箱、文本编辑灯箱、
   * 右键菜单、参数浮层、侧栏）都认 `Esc`。少这一个，用户按 Esc 会以为
   * 「没关掉」，而面板的遮罩层还盖在画布上，接着点什么都点不中
   * （全量冒烟里 G42 正是这么撞上的：脚本按了 Esc，面板没关，
   * 后面的节点点击全被遮罩吃掉）。
   *
   * 挂在 `window` 而不是面板自身：面板里没有初始焦点，
   * 挂在自己身上要用户先点一下才生效 —— 那等于没有。
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const copy = async (id: string, text: string) => {
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(id)
      setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 1500)
    } catch {
      /* 剪贴板不可用时静默失败 */
    }
  }

  const handleRedownload = useCallback(
    async (rec: RunRecord) => {
      if (redownloadingIds.has(rec.id)) return
      setRedownloadingIds((prev) => new Set(prev).add(rec.id))
      try {
        const params = rec.params as GenerationData | undefined
        const result = await redownloadHistoryFailure({
          platform,
          recordId: rec.id,
          projectId: rec.projectId,
          nodeId: rec.nodeId,
          urls: rec.retryableOutputUrls,
          errorText: rec.errorText,
          fallbackMode: params?.mode,
        })
        if (!result.ok) {
          store.notify(result.error, 'error')
          return
        }
        await reload()
      } finally {
        setRedownloadingIds((prev) => {
          const next = new Set(prev)
          next.delete(rec.id)
          return next
        })
      }
    },
    [platform, redownloadingIds, reload, store],
  )

  /** 在当前视口中心生成一个图片节点并填充内容与提示词（§6.18「发送到画布」） */
  const sendToCanvas = (rec: RunRecord) => {
    const params = rec.params as GenerationData
    const vp = store.getViewport()
    const el = document.querySelector<HTMLElement>('[data-canvas-surface]')
    const rect = el?.getBoundingClientRect()
    const cx = rect ? (rect.width / 2) / vp.zoom + vp.x : 0
    const cy = rect ? (rect.height / 2) / vp.zoom + vp.y : 0
    const min = NODE_MINIMUMS.generation
    const id = createId('node')
    store.dispatch({
      kind: 'node.create',
      projectId,
      type: 'generation',
      id,
      at: { x: cx - min.w / 2, y: cy - min.h / 2 },
      data: {
        ...params,
        assetHash: rec.outputHashes[0],
        thumbOrder: rec.outputHashes,
      },
    })
    store.setSelection([id])
  }

  const clear = async () => {
    const all = await runLogs.query({
      projectId,
      workbench: 'canvas',
      limit: Number.MAX_SAFE_INTEGER,
    })
    for (const entry of all.entries) {
      if (shouldShowInCanvasLog(entry.record as RunRecord)) {
        await platform.storage.delete('runRecords', entry.record.id)
      }
    }
    await reload()
  }

  /**
   * 渠道 id → 显示名。
   *
   * `LOCAL_RUN_CHANNEL_ID` 那一档是**本地执行**（目前只有融合节点，对账 #554）：
   * 它一次网络请求都不发，显示成「未知平台」会把人往"渠道没配对"的方向带。
   */
  const channelName = (chId: string) =>
    chId === LOCAL_RUN_CHANNEL_ID
      ? '本地'
      : (channels.getState().channels.find((c) => c.id === chId)?.name ?? chId ?? '未知平台')

  return (
    <div
      className={styles.overlay}
      data-log-panel
      onPointerDown={(e) => {
        e.stopPropagation()
        if (isLogBackdropPointerDown(e.target, e.currentTarget)) onClose()
      }}
      role="dialog"
      aria-label="日志面板"
    >
      <div className={styles.panel}>
        <div className={styles.header}>
          <span className={styles.title}>日志</span>
          <span className={styles.count}>{records.length} 条</span>
          <button className={styles.ghostBtn} onClick={() => void clear()} disabled={records.length === 0}>
            清空
          </button>
          <button className={styles.ghostBtn} onClick={onClose}>
            关闭
          </button>
        </div>
        <div className={styles.list} ref={listRef}>
          {records.length === 0 ? (
            <div className={styles.empty}>还没有生成记录</div>
          ) : (
            records.map((r) => (
              <LogRow
                key={r.id}
                record={r}
                /**
                 * 渠道名按**实际发出**的那条取（M7-3）：选路后可能换了渠道。
                 * 老记录没有 `sentChannelId` → 回落到 params（节点记录值），
                 * 与加此字段前完全一致。
                 */
                channelName={channelName(
                  r.sentChannelId ?? (r.params as GenerationData).channelId,
                )}
                intendedChannelName={channelName((r.params as GenerationData).channelId)}
                copied={copiedId === r.id}
                redownloading={redownloadingIds.has(r.id)}
                onCopy={() => void copy(r.id, (r.params as GenerationData).prompt ?? '')}
                onSend={() => sendToCanvas(r)}
                onRedownload={() => void handleRedownload(r)}
                onOpenThumb={(host) => {
                  const hash = r.outputHashes[0]
                  if (hash) openThumbnailLightbox(store, host, hash)
                }}
              />
            ))
          )}
        </div>
      </div>
    </div>
  )
}

function LogRow({
  record,
  channelName,
  intendedChannelName,
  copied,
  redownloading,
  onCopy,
  onSend,
  onRedownload,
  onOpenThumb,
}: {
  record: RunRecord
  channelName: string
  intendedChannelName: string
  copied: boolean
  redownloading: boolean
  onCopy: () => void
  onSend: () => void
  onRedownload: () => void
  onOpenThumb: (host: HTMLElement) => void
}) {
  const params = record.params as GenerationData
  const thumbUrl = useAsset(record.outputHashes[0] ?? '')
  const ok = record.status === 'succeeded'
  const canRedownload =
    record.status === 'failed' &&
    normalizeRetryableArtifactUrls(record.retryableOutputUrls, record.errorText).length > 0
  const seconds = (record.durationMs / 1000).toFixed(1)
  // §6.18「请求1024x1024  实际1024x1024」：未知即不显示（不显示 0x0、也不拿一侧顶另一侧）
  const pixels = pixelSummaryOf(record)
  /**
   * 显示**实际发出**的模型（M7-3）：选路后它已换成该渠道的上游 ID。
   * 老记录没有 `sentModel` → 回落到 `params.model`（逻辑名），行为不变。
   */
  const shownModel = record.sentModel ?? params.model ?? ''
  const routeAttemptInfo = routeAttemptSummary(record.routeAttempts)
  const intendedChannelId = params.channelId
  const routed =
    Boolean(record.sentChannelId) &&
    Boolean(intendedChannelId) &&
    record.sentChannelId !== intendedChannelId

  return (
    <div className={styles.record}>
      <div className={styles.recordMain}>
        <div className={styles.caps}>
          <span className={`${styles.cap} ${ok ? styles.capOk : styles.capFail}`}>
            {statusLabel(record.status)}
          </span>
          <span className={styles.cap}>{channelName}</span>
          <span className={styles.cap} data-log-model>
            {shownModel || '—'}
          </span>
          {routeAttemptInfo && (
            <span
              className={styles.cap}
              title={routeAttemptInfo.title}
              data-log-route-attempts={routeAttemptInfo.count}
            >
              路由 {routeAttemptInfo.count} 次
            </span>
          )}
          <span className={styles.cap}>{seconds}s</span>
        </div>
        <div className={styles.meta}>
          <b>{formatLogTime(record.createdAt)}</b>
          <span> · 输出 {record.outputHashes.length} 个</span>
          {pixels && (
            <span data-log-pixels>
              {' · '}
              {pixels}
            </span>
          )}
        </div>
        {/*
          失败原因（对账 #469）：页内提示把用户指到「原因见日志」，那这里就**必须真的写出原因** ——
          在此之前这一行只有状态胶囊上的「失败」两个字，用户照着提示打开日志，看不到任何可排查的信息。
        */}
        {record.errorText && (
          <div className={styles.errorText} data-log-error>
            {record.errorText}
          </div>
        )}
        {routed && (
          <div
            className={styles.routedText}
            data-log-routed
            data-log-intended={intendedChannelName}
            data-log-sent={channelName}
          >
            节点记录的渠道是「{intendedChannelName}」，实际发到「{channelName}」
          </div>
        )}
        {params.prompt && (
          <div
            className={styles.promptText}
            data-log-prompt
            title="点击复制提示词"
            onClick={onCopy}
          >
            {params.prompt}
          </div>
        )}
        {copied && <span className={styles.copied}>已复制</span>}
      </div>
      <div className={styles.recordSide}>
        {thumbUrl && (
          // §6.18「缩略图交互：点击进入灯箱」——改成按钮以便键盘可达（无障碍 §4.5）
          <button
            type="button"
            className={styles.thumb}
            data-log-thumb
            title="点击放大查看"
            aria-label="放大查看结果"
            onClick={(event) => onOpenThumb(event.currentTarget)}
          >
            <img src={thumbUrl} alt="" />
          </button>
        )}
        {canRedownload ? (
          <button
            type="button"
            className={styles.sendBtn}
            data-log-redownload={record.id}
            onClick={onRedownload}
            disabled={redownloading}
          >
            {redownloading ? '下载中…' : '重新下载'}
          </button>
        ) : (
          <button className={styles.sendBtn} onClick={onSend} disabled={record.outputHashes.length === 0}>
            发送到画布
          </button>
        )}
      </div>
    </div>
  )
}

/** 日志记录状态徽标文案（产品文档 §6.18 上排胶囊） */
export function statusLabel(status: RunRecord['status']): string {
  switch (status) {
    case 'succeeded':
      return '成功'
    case 'canceled':
      return '已取消'
    case 'interrupted':
      return '已中断'
    default:
      return '失败'
  }
}

/** 日志时间格式：`YYYY/MM/DD HH:mm:ss`（产品文档 §6.18） */
export function formatLogTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
