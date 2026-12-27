import { useState } from 'react'
import { Eye, EyeOff, Icon, Music, Plus, Video } from '../../ui/icon'
import { IconClose } from '../../workbenches/canvas/toolbar/icons'
import type { HomeMediaKind } from './useHomeAgentAttachments'
import styles from './HomeAgentComposer.module.css'

const INITIAL_MENTION_COUNT = 8

export interface HomeAttachedFileItem {
  id: string
  file: File
  url: string
  label: string
  mediaKind: HomeMediaKind
  visible: boolean
}

export interface HomeAgentAssetsStripProps {
  attachments: readonly HomeAttachedFileItem[]
  onUploadClick: () => void
  onToggleVisible: (id: string) => void
  onRemove: (id: string) => void
  onPickThumb: (item: HomeAttachedFileItem) => void
}

function MediaCellContent({
  item,
  inGrid = false,
}: {
  item: HomeAttachedFileItem
  inGrid?: boolean
}) {
  if (item.mediaKind === 'audio') {
    return (
      <span
        className={inGrid ? styles.mentionAudioCell : styles.assetAudioCard}
        data-media-kind="audio"
      >
        <Icon icon={Music} px={inGrid ? 16 : 15} />
        <span className={inGrid ? styles.mentionAudioLabel : styles.assetAudioLabel}>
          {item.label}
        </span>
      </span>
    )
  }
  if (item.mediaKind === 'video') {
    return (
      <>
        <video src={item.url} muted playsInline preload="metadata" />
        <span
          className={inGrid ? styles.mentionKindTag : styles.assetKindBadge}
          data-media-kind="video"
          aria-hidden="true"
        >
          <Icon icon={Video} px={10} />
        </span>
      </>
    )
  }
  return <img src={item.url} alt={item.file.name} draggable={false} />
}

/**
 * 首页 Agent 启动框左上角参考素材缩略条（支持图片/视频/音频）：
 * 连续序号角标只编排未隐藏项；右下角小眼睛切换隐藏/启用；右上角 `×` 删除；末尾虚线 `+` 上传钮。
 */
export function HomeAgentAssetsStrip({
  attachments,
  onUploadClick,
  onToggleVisible,
  onRemove,
  onPickThumb,
}: HomeAgentAssetsStripProps) {
  const activeIndexMap = new Map<string, number>()
  let seq = 1
  for (const item of attachments) {
    if (item.visible) {
      activeIndexMap.set(item.id, seq)
      seq += 1
    }
  }

  return (
    <div className={styles.assetsStrip} data-home-assets-strip>
      {attachments.map((att) => {
        const activeNum = activeIndexMap.get(att.id)
        const cls = [styles.assetThumb, att.visible ? '' : styles.assetThumbHidden]
          .filter(Boolean)
          .join(' ')
        return (
          <div
            key={att.id}
            className={cls}
            data-home-asset-item={att.id}
            data-home-asset-kind={att.mediaKind}
            data-home-asset-index={activeNum ?? undefined}
            data-home-asset-hidden={att.visible ? undefined : 'true'}
          >
            <button
              type="button"
              className={styles.assetThumbFrame}
              data-home-asset-pick={att.id}
              title={
                att.visible
                  ? `点击在正文插入 @${att.label}（素材 ${activeNum}）`
                  : `${att.label}（已隐藏，点击右下角眼睛恢复参与）`
              }
              aria-label={att.visible ? `引用素材 ${activeNum} ${att.label}` : `${att.label}（已隐藏）`}
              onClick={() => onPickThumb(att)}
            >
              <MediaCellContent item={att} />
            </button>
            {activeNum !== undefined && (
              <span className={styles.assetBadge} data-home-asset-badge={att.id}>
                {activeNum}
              </span>
            )}
            <button
              type="button"
              className={styles.assetDeleteBadge}
              data-home-asset-remove={att.id}
              title={`移除 ${att.file.name}`}
              aria-label={`移除 ${att.file.name}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                onRemove(att.id)
              }}
            >
              <IconClose size={12} />
            </button>
            <button
              type="button"
              className={styles.assetEye}
              data-home-asset-eye={att.id}
              title={att.visible ? '本次生成包含该素材' : '本次生成跳过该素材'}
              aria-label={att.visible ? `隐藏 ${att.file.name}` : `启用 ${att.file.name}`}
              aria-pressed={att.visible}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                onToggleVisible(att.id)
              }}
            >
              <Icon icon={att.visible ? Eye : EyeOff} px={12} />
            </button>
          </div>
        )
      })}

      <button
        type="button"
        className={styles.assetAddBtn}
        data-home-add-asset
        title="上传图片、视频或音频参考素材"
        aria-label="上传本地图片、视频或音频素材"
        onClick={onUploadClick}
      >
        <Icon icon={Plus} px={18} />
      </button>
    </div>
  )
}

export interface HomeAgentMentionMenuProps {
  items: readonly HomeAttachedFileItem[]
  activeIdx: number
  onHover: (idx: number) => void
  onPick: (item: HomeAttachedFileItem) => void
}

/** 首页输入 `@` 时弹出的画布同款 4 列缩略图网格面板（支持图片 / 视频 / 音频及「显示更多」展开）。 */
export function HomeAgentMentionMenu({
  items,
  activeIdx,
  onHover,
  onPick,
}: HomeAgentMentionMenuProps) {
  const [expanded, setExpanded] = useState(false)
  if (items.length === 0) return null
  const visible = expanded ? items : items.slice(0, INITIAL_MENTION_COUNT)
  const hiddenCount = Math.max(0, items.length - INITIAL_MENTION_COUNT)

  return (
    <div
      className={styles.mentionMenu}
      data-home-mention-menu
      role="listbox"
      aria-label="选择要引用的已上传素材"
    >
      <div className={styles.mentionHead}>
        <span className={styles.mentionTitle}>已上传素材</span>
        <span className={styles.mentionHint}>单击插入</span>
      </div>
      <div
        className={expanded ? `${styles.mentionGrid} ${styles.mentionGridExpanded}` : styles.mentionGrid}
        data-home-mention-grid
      >
        {visible.map((att, idx) => (
          <button
            key={att.id}
            type="button"
            role="option"
            aria-selected={idx === activeIdx}
            title={`第 ${idx + 1} 项 · ${att.label}（单击插入）`}
            className={
              idx === activeIdx
                ? `${styles.mentionCell} ${styles.mentionCellActive}`
                : styles.mentionCell
            }
            data-home-mention-option={att.id}
            onMouseEnter={() => onHover(idx)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(att)}
          >
            <MediaCellContent item={att} inGrid />
            <span className={styles.mentionCellBadge}>{idx + 1}</span>
          </button>
        ))}
      </div>
      {hiddenCount > 0 && (
        <button
          type="button"
          className={styles.mentionMore}
          data-home-mention-more
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? '收起（仅看近期 8 项）' : `显示更多（还有 ${hiddenCount} 项）`}
        </button>
      )}
    </div>
  )
}
