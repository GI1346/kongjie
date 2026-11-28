import { useEffect, useRef, type MouseEvent as ReactMouseEvent } from 'react'
import {
  assetKindOf,
  formatAssetSize,
  masonryAspectOf,
} from '../../domain/shared/assetLibrary'
import type { LibraryAsset } from '../../domain/shared/assetLibrary'
import type { AssetsView } from '../../state/project/assetLibraryStore'
import { useAssetMeta } from '../../features/shared/assets/index'
import { Check, Heart, Icon, Send } from '../../ui/icon'
import missingStyles from './AssetsMissing.module.css'
import styles from './AssetsPage.module.css'

/**
 * 素材库卡片。
 *
 * 卡片只承担两件事：把完整素材摆出来，以及接收选中 / 双击。
 * 项目、时间、体积等溯源信息全部移入双击后的灯箱，避免封面下方再出现一层
 * 与图片争夺注意力的文字。
 *
 * ## `saved` / `onSave`（对账 #264）
 *
 * 「全部生成历史」里绝大多数卡片**还没收藏**，那时菜单里该出现的是「收藏素材库」而不是
 * 「取消收藏」—— 同一个动作在不同状态下语义相反，菜单必须跟着状态走（否则用户点了
 * "取消收藏"，实际做的是收藏）。所以这两个 prop 由宿主按 `item.saved` 传进来。
 */
export function AssetCard({
  asset,
  layout = 'masonry',
  modelLabel,
  channelLabel,
  saved = true,
  selected,
  checked = false,
  selectionMode = false,
  onSelect,
  onOpen,
  confirming,
  menuOpen,
  onToggleMenu,
  onSave,
  onToggleFavorite,
  onRequestRemove,
  onConfirmRemove,
  onCancelRemove,
  onDownload,
  onRelocate,
  canSendToCanvas = false,
  onSendToCanvas,
}: {
  asset: LibraryAsset
  layout?: AssetsView
  modelLabel?: string
  channelLabel?: string
  /** 这张收藏了没有（默认 true：素材库里的卡片当然都收藏过） */
  saved?: boolean
  selected: boolean
  /** 选择模式下的勾选状态；普通模式的选中态仍由 `selected` 表达。 */
  checked?: boolean
  selectionMode?: boolean
  onSelect: (event: ReactMouseEvent<HTMLButtonElement>) => void
  onOpen: () => void
  confirming: boolean
  menuOpen: boolean
  onToggleMenu: () => void
  /** 「收藏素材库」——只有 `saved === false` 时才会被点到 */
  onSave?: () => void
  onToggleFavorite?: () => void
  onRequestRemove: () => void
  onConfirmRemove: () => void
  onCancelRemove: () => void
  onDownload: () => void
  /** 素材原文件缺失时的一键重定位回调（对账 #196 / #211） */
  onRelocate?: () => void
  /** 当前应用会话里是否已经有打开过的画布 */
  canSendToCanvas?: boolean
  onSendToCanvas?: () => void
}) {
  const { url, mime, missing, expectedPath } = useAssetMeta(asset.hash, { preferThumb: true })
  const isVideo = (mime ?? asset.mime).startsWith('video/')
  const videoRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const paint = () => {
      if (video.currentTime === 0 && video.duration > 0) video.currentTime = 0.01
    }
    video.addEventListener('loadedmetadata', paint)
    return () => video.removeEventListener('loadedmetadata', paint)
  }, [asset.hash])

  const aspect = masonryAspectOf(asset)
  const className = [
    styles.card,
    layout === 'list' ? styles.cardList : '',
    selected ? styles.cardSelected : '',
    checked ? styles.cardChecked : '',
    selectionMode ? styles.cardSelectionMode : '',
  ]
    .filter(Boolean)
    .join(' ')
  const kind = assetKindOf(mime ?? asset.mime)
  const size = formatAssetSize(asset) ?? '—'
  const tags = asset.tags ?? []

  return (
    <div
      className={className}
      data-asset-card={asset.hash}
      data-asset-selected={selected ? 'true' : 'false'}
      data-asset-checked={checked ? 'true' : 'false'}
    >
      {selectionMode && (
        <button
          type="button"
          className={styles.selectionBox}
          data-asset-select={asset.hash}
          aria-label={checked ? '取消选择这张素材' : '选择这张素材'}
          aria-pressed={checked}
          onClick={(event) => {
            event.stopPropagation()
            onSelect(event)
          }}
        >
          {checked && (
            <Icon icon={Check} size="sm" />
          )}
        </button>
      )}
      <button
        type="button"
        className={styles.cardMain}
        data-asset-open={asset.hash}
        onClick={onSelect}
        onDoubleClick={onOpen}
        aria-label="素材，单击选中，双击查看详情"
      >
        <span
          className={styles.thumb}
          data-asset-thumb
          data-asset-aspect={aspect.toFixed(3)}
          style={layout === 'masonry' ? { aspectRatio: `${aspect}` } : undefined}
        >
          {missing && !url ? (
            <span className={missingStyles.missingBody} data-asset-missing={asset.hash}>
              <span className={missingStyles.missingTitle}>素材缺失</span>
              {expectedPath ? (
                <span className={missingStyles.missingPath} data-asset-missing-path title={expectedPath}>
                  {expectedPath}
                </span>
              ) : (
                <span className={missingStyles.missingHint}>原文件未找到</span>
              )}
            </span>
          ) : isVideo ? (
            <video
              ref={videoRef}
              className={styles.media}
              data-asset-media
              src={url ?? undefined}
              muted
              playsInline
              preload="metadata"
            />
          ) : (
            <img
              className={styles.media}
              data-asset-media
              src={url ?? undefined}
              alt=""
              draggable={false}
            />
          )}
        </span>
      </button>

      {missing && !url && onRelocate && (
        <button
          type="button"
          className={
            layout === 'list'
              ? `${missingStyles.relocateBtn} ${missingStyles.relocateBtnList}`
              : missingStyles.relocateBtn
          }
          data-asset-relocate={asset.hash}
          onClick={(event) => {
            event.stopPropagation()
            onRelocate()
          }}
        >
          重定位文件
        </button>
      )}

      {layout === 'list' && (
        <div className={styles.listInfo} data-asset-list-info>
          <p className={styles.listPrompt}>{asset.prompt?.trim() || '没有提示词'}</p>
          <dl className={styles.listMeta}>
            <div>
              <dt>模型</dt>
              <dd>{modelLabel || asset.model || '—'}</dd>
            </div>
            <div>
              <dt>比例</dt>
              <dd>{asset.ratio || '—'}</dd>
            </div>
            <div>
              <dt>分类</dt>
              <dd>{kind === 'video' ? '视频' : kind === 'image' ? '图片' : '其他'}</dd>
            </div>
            <div>
              <dt>时间</dt>
              <dd>{formatDateTime(asset.savedAt)}</dd>
            </div>
            <div>
              <dt>尺寸</dt>
              <dd>{size}</dd>
            </div>
          </dl>
          {channelLabel ? <p className={styles.listChannel}>渠道：{channelLabel}</p> : null}
          {tags.length > 0 && (
            <p className={styles.listTags}>
              {tags.map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
            </p>
          )}
        </div>
      )}

      <button
        type="button"
        className={saved ? `${styles.favorite} ${styles.favoriteOn}` : styles.favorite}
        data-asset-favorite={asset.hash}
        aria-label={saved ? '取消收藏' : '收藏到素材库'}
        aria-pressed={saved}
        title={saved ? '取消收藏' : '收藏到素材库'}
        onClick={(event) => {
          event.stopPropagation()
          onToggleFavorite?.()
        }}
      >
        <Icon icon={Heart} size="sm" fill={saved ? 'currentColor' : 'none'} />
      </button>

      <div className={styles.cardActions}>
        {!confirming && (
          <button
            type="button"
            className={styles.menuBtn}
            data-asset-send={asset.hash}
            aria-label="发送到当前画布"
            title={canSendToCanvas ? '发送到当前画布' : '先打开一个画布'}
            disabled={!canSendToCanvas}
            onClick={(event) => {
              event.stopPropagation()
              onSendToCanvas?.()
            }}
          >
            <Icon icon={Send} size="sm" />
          </button>
        )}
        {confirming ? (
          <div className={styles.confirm}>
            <span className={styles.confirmText}>移除记录？</span>
            <button
              type="button"
              className={styles.confirmYes}
              data-asset-delete-yes
              onClick={(event) => {
                event.stopPropagation()
                onConfirmRemove()
              }}
            >
              确认
            </button>
            <button
              type="button"
              className={styles.confirmNo}
              data-asset-delete-no
              onClick={(event) => {
                event.stopPropagation()
                onCancelRemove()
              }}
            >
              取消
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={styles.menuBtn}
            data-asset-menu={asset.hash}
            aria-label="素材操作"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title="更多"
            onClick={(event) => {
              event.stopPropagation()
              onToggleMenu()
            }}
          >
            ⋯
          </button>
        )}

        {menuOpen && !confirming && (
          <div className={styles.menu} role="menu">
            <button
              type="button"
              className={styles.menuItem}
              role="menuitem"
              data-asset-download={asset.hash}
              onClick={(event) => {
                event.stopPropagation()
                onDownload()
              }}
            >
              下载
            </button>
            {!saved && (
              <button
                type="button"
                className={styles.menuItem}
                role="menuitem"
                data-asset-save={asset.hash}
                onClick={(event) => {
                  event.stopPropagation()
                  onSave?.()
                }}
              >
                收藏到素材库
              </button>
            )}
            <button
              type="button"
              className={`${styles.menuItem} ${styles.menuDanger}`}
              role="menuitem"
              data-asset-remove={asset.hash}
              onClick={(event) => {
                event.stopPropagation()
                onRequestRemove()
              }}
            >
              移除记录
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function formatDateTime(at: number): string {
  if (!at) return '—'
  const d = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
