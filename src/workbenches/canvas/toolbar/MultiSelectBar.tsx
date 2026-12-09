import { useCallback, useEffect, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { usePlatform } from '../../../app/providers/PlatformProvider'
import { ARRANGE_MODES, sortNodesInReadingOrder } from '../../../domain/canvas/layout/arrangeModes'
import { useArrangeTools } from '../../../features/canvas/useArrangeTools'
import { groupNodes } from '../../../features/canvas/groupNodes'
import { saveAssetToLibrary } from '../../../features/canvas/saveAssetToLibrary'
import { noOverlapDelta } from '../../../features/canvas/duplicatePlacement'
import { sendSelectionToAgent } from '../../../features/canvas/agentHandoff'
import { sendNodesToChannelWebview } from '../../../features/canvas/channelWebviewActions'
import { Globe, Icon } from '../../../ui/icon'
import { lightboxSourceRectForNode } from '../../../features/canvas/lightboxSourceRect'
import { createId } from '../../../shared/id'
import { useCanvasStore, useGraph, useSelection, useSelectionMode, useViewportStateWhen } from '../storeContext'
import { FOLLOW_BAR_HEIGHT } from './followBarAnchor'
import {
  IconDownload,
  IconDuplicate,
  IconGridArrange,
  IconGroup,
  IconGallery,
  IconMention,
  IconStar,
} from './icons'
import styles from './MultiSelectBar.module.css'
import collectionStyle from '../flow/CollectionPort.module.css'
import { COLLECTION_PORT_SIZE, COLLECTION_PORT_OFFSET } from '../flow/portHits'
import { IconPlus } from './icons'
import { visualWorldRectInGraph } from '../../../domain/canvas/layout/packContainer'

/**
 * 多选 HUD 与节点内容之间的留白（屏幕 px）。
 *
 * 上边 30：让出节点标题带；左右下 22：让出节点内容与共有端点。
 * 功能栏和端点共用这组几何偏移，避免各自漂移。
 */
export const MULTI_BOX_INSET = { top: 30, side: 22, bottom: 22 } as const
/** 端点直径（与 `.endpoint` 的 width/height 一致）：居中到框沿要用它的一半 */
const ENDPOINT_SIZE = COLLECTION_PORT_SIZE
/**
 * 端点的纵向位置：**虚线框的纵向中点**，不是选区的中点。
 *
 * 框的外扩上下不对称（上面多让 30px 给标题带、下面 22px），两者的中点因此差
 * `(bottom − top) / 2` —— 端点若不补这个差值，就会比框的中线低 4px（G103 抓到过）。
 */
const ENDPOINT_TOP_OFFSET = (MULTI_BOX_INSET.bottom - MULTI_BOX_INSET.top) / 2

/**
 * **多选浮层**：上方功能栏 + 左右两个「共有端点」（用户 2026-10-05 第 11 / 12 条，
 * 参考图四）。虚线框已按最终确认移除。
 *
 * 功能栏与端点各自接管自己的交互；端点拖出去落在一个节点上 = 把**每个**选中节点都
 * 连到它（右侧 = 连下游、左侧 = 连上游）。
 */

export function MultiSelectBar({
  onDownload,
  onDownloadMany,
  onStartLink,
}: {
  /** 单个节点的下载（与单选跟随栏同一个实现，由画布表面注入） */
  onDownload?: (nodeId: string) => void
  /** 批量下载（≥2 张自动导出到新建子文件夹） */
  onDownloadMany?: (nodeIds: readonly string[], folderLabel?: string) => void
  /** 拖端点建连：`side` 决定「连下游（output）」还是「连上游（input）」 */
  onStartLink: (
    e: ReactPointerEvent,
    nodeId: string,
    portId: string,
    also: readonly string[],
  ) => void
}) {
  const store = useCanvasStore()
  const graph = useGraph()
  const selection = useSelection()
  const selectionMode = useSelectionMode()
  const platform = usePlatform()
  const { arrange, arrangeMode } = useArrangeTools(store)
  const [menuOpen, setMenuOpen] = useState(false)

  const nodes = sortNodesInReadingOrder(
    selection
      .map((id) => graph.nodes.find((n) => n.id === id))
      .filter((n): n is NonNullable<typeof n> => Boolean(n)),
    graph,
  )
  const viewport = useViewportStateWhen(selectionMode === 'multi' && nodes.length >= 1)

  /**
   * 选中集合一变就把展开的菜单收掉（用户 2026-10-06 第 13 批第 8 条：
   * 「点击空白区域取消多选功能后，再次多选的时候那个整理节点的功能菜单依然打开」）。
   *
   * 根因：选中不足 2 个时这个组件只是 `return null`（**没有卸载**），于是 `menuOpen`
   * 那份组件内状态活到了下一次多选。状态跟着"这次选的是谁"走，才是它该有的生命周期。
   */
  const selectionKey = selection.join('|')
  useEffect(() => {
    setMenuOpen(false)
  }, [selectionKey])

  const run = useCallback(
    (mode?: (typeof ARRANGE_MODES)[number]['mode']) => {
      setMenuOpen(false)
      const r = mode ? arrangeMode(mode) : arrange()
      if (r.kind === 'cycle') store.notify(r.reason ?? '存在循环依赖，无法整理', 'error')
      else if (r.kind === 'too-few') store.notify('至少选中 2 个节点才能排列', 'error')
    },
    [arrange, arrangeMode, store],
  )

  const saveToLibrary = useCallback(() => {
    const withAsset = nodes.filter((n) => (n.data as { assetHash?: string }).assetHash)
    if (withAsset.length === 0) {
      store.notify('选中的节点里没有可保存的素材', 'error')
      return
    }
    void Promise.all(withAsset.map((n) => saveAssetToLibrary({ platform, store }, n.id))).then(
      (rs) => {
        const ok = rs.filter((r) => r.ok).length
        if (ok > 0) store.notify(`已保存 ${ok} 张到「我的素材」`)
        else store.notify('保存失败：素材已不在库里', 'error')
      },
    )
  }, [nodes, platform, store])

  const duplicate = useCallback(() => {
    const ids = selection
    if (ids.length === 0) return
    /** 副本落位：整组往右让开（集合内部的节点不算「别人」，否则彼此判成撞上） */
    const graph = store.getSnapshot()
    const picked = graph.nodes.filter((n) => ids.includes(n.id))
    const delta = noOverlapDelta(
      picked,
      graph.nodes.filter((n) => !ids.includes(n.id)),
    )
    store.dispatch({
      kind: 'node.duplicate',
      ids: [...ids],
      newIds: ids.map(() => createId('node')),
      dx: delta.dx,
      dy: delta.dy,
      rewire: true,
    })
  }, [selection, store])

  const group = useCallback(() => {
    if (groupNodes(store, selection)) store.showUndoBar('已打组')
  }, [selection, store])

  const openGallery = useCallback(() => {
    const mediaIds = nodes.flatMap((node) => {
      const hash = (node.data as { assetHash?: unknown }).assetHash
      return typeof hash === 'string' && hash ? [node.id] : []
    })
    if (mediaIds.length < 2) {
      store.notify('选中的节点里至少要有两张图片或视频', 'error')
      return
    }
    const first = nodes.find((node) => {
      const hash = (node.data as { assetHash?: unknown }).assetHash
      return typeof hash === 'string' && hash
    })
    const firstHash = (
      first?.data as { assetHash?: string } | undefined
    )?.assetHash
    store.openLightboxGallery(mediaIds, {
      sourceRect:
        first && firstHash
          ? lightboxSourceRectForNode(first.id, firstHash)
          : undefined,
    })
  }, [nodes, store])

  if (selectionMode !== 'multi' || nodes.length < 2) return null

  /** 选区在**屏幕坐标**下的外框（与跟随栏同一套换算：屏幕 =（世界 − 视口）× zoom） */
  const rects = nodes.map(node => visualWorldRectInGraph(node, graph))
  const minX = Math.min(...rects.map((n) => n.x))
  const minY = Math.min(...rects.map((n) => n.y))
  const maxX = Math.max(...rects.map((n) => n.x + n.w))
  const maxY = Math.max(...rects.map((n) => n.y + n.h))
  const left = (minX - viewport.x) * viewport.zoom
  const top = (minY - viewport.y) * viewport.zoom
  const width = (maxX - minX) * viewport.zoom
  const height = (maxY - minY) * viewport.zoom

  const [first, ...rest] = nodes
  const others = rest.map((n) => n.id)
  const imageNodeIds = nodes
    .filter((n) => {
      const data = n.data as { assetHash?: string; mode?: string; assetMime?: string }
      if (!data.assetHash) return false
      if (data.assetMime) return data.assetMime.startsWith('image/')
      return data.mode !== 'video'
    })
    .map((n) => n.id)

  return (
    <div
      className={styles.wrap}
      data-multi-select
      data-multi-ids={selection.join(' ')}
      style={{ left, top, width, height }}
      /** 浮层本体不吃画布手势（端点 / 功能栏各自显式接管） */
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className={styles.frame} data-multi-frame style={{ left: -MULTI_BOX_INSET.side, right: -MULTI_BOX_INSET.side, top: -MULTI_BOX_INSET.top, bottom: -MULTI_BOX_INSET.bottom }} />
      <div
        className={styles.bar}
        data-multi-select-bar
        /**
         * 功能栏挂在选区上沿之上再留 6px，避免压住节点内容。
         */
        style={{ top: -(MULTI_BOX_INSET.top + FOLLOW_BAR_HEIGHT + 6) }}
      >
        {/*
          六枚按钮都走「图标 + 常驻中文」——与单选跟随栏同一条口径（用户 2026-09-17：
          「中文始终显示，不要 hover 才出现」），也贴近参考图四那排的样子。
        */}
        <BarButton
          action="arrange"
          label="排列与整理"
          icon={<IconGridArrange size={16} />}
          onClick={() => setMenuOpen((v) => !v)}
        />
        <BarButton
          action="library"
          label="保存到资产"
          icon={<IconStar size={16} />}
          onClick={saveToLibrary}
        />
        <BarButton
          action="duplicate"
          label="创建副本"
          icon={<IconDuplicate size={16} />}
          onClick={duplicate}
        />
        <BarButton action="group" label="打组" icon={<IconGroup size={16} />} onClick={group} />
        <BarButton
          action="gallery"
          label="灯箱"
          icon={<IconGallery size={16} />}
          onClick={openGallery}
        />
        <BarButton
          action="download"
          label="下载"
          icon={<IconDownload size={16} />}
          onClick={() => {
            if (onDownloadMany) onDownloadMany(nodes.map((n) => n.id))
            else nodes.forEach((n) => onDownload?.(n.id))
          }}
        />
        {imageNodeIds.length > 0 && (
          <BarButton
            action="channel-webview"
            label="发到右侧网页"
            icon={<Icon icon={Globe} px={16} />}
            onClick={() => void sendNodesToChannelWebview({ platform, store }, imageNodeIds)}
          />
        )}
        <BarButton
          action="agent"
          label="添加到 agent"
          icon={<IconMention size={16} />}
          onClick={() =>
            sendSelectionToAgent(
              store.getSnapshot().projectId,
              nodes.map((n) => n.id),
            )}
        />
        {menuOpen && (
          <div className={styles.arrangeMenu} data-multi-arrange-menu>
            {ARRANGE_MODES.map((m) => (
              <button
                key={m.mode}
                type="button"
                className={styles.arrangeItem}
                data-multi-arrange={m.mode}
                onClick={() => run(m.mode)}
              >
                {m.label}
              </button>
            ))}
            <button
              type="button"
              className={styles.arrangeItem}
              data-multi-arrange="tidy"
              onClick={() => run()}
            >
              整理节点
            </button>
          </div>
        )}
      </div>

      {/*
        左右两个**共有端点**：拖出去落在某个节点上 = 把每个选中节点都连上它。
        左侧 >（连上游）、右侧 >（连下游）都走 `onStartLink`，方向由 portId 决定。
      */}
      <button
        type="button"
        className={styles.endpoint + ' ' + collectionStyle.dot}
        style={{
          left: -(MULTI_BOX_INSET.side + COLLECTION_PORT_OFFSET + ENDPOINT_SIZE / 2),
          top: `calc(50% + ${ENDPOINT_TOP_OFFSET}px)`,
        }}
        data-multi-endpoint="input"
        title="连上游（把每个选中节点都接到它）"
        aria-label="连上游"
        onPointerDown={(e) => onStartLink(e, first.id, 'input', others)}
      ><IconPlus size={24} /><span className={collectionStyle.label}>连上游 ×{nodes.length}</span></button>
      <button
        type="button"
        className={styles.endpoint + ' ' + collectionStyle.dot}
        style={{
          right: -(MULTI_BOX_INSET.side + COLLECTION_PORT_OFFSET + ENDPOINT_SIZE / 2),
          top: `calc(50% + ${ENDPOINT_TOP_OFFSET}px)`,
        }}
        data-multi-endpoint="output"
        title="连下游（每个选中节点都连到它）"
        aria-label="连下游"
        onPointerDown={(e) => onStartLink(e, first.id, 'output', others)}
      ><IconPlus size={24} /><span className={collectionStyle.label}>连下游 ×{nodes.length}</span></button>
    </div>
  )
}

/** 功能栏上的一枚按钮：**图标 + 常驻中文**（与单选跟随栏同一个形状与 hover 反馈） */
function BarButton({
  action,
  label,
  icon,
  onClick,
}: {
  action: string
  label: string
  icon: ReactNode
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={styles.btn}
      title={label}
      aria-label={label}
      data-multi-action={action}
      onClick={onClick}
    >
      <span className={styles.btnIcon} aria-hidden="true">
        {icon}
      </span>
      <span className={styles.btnLabel}>{label}</span>
    </button>
  )
}
