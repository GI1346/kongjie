import { useEffect, useMemo, useRef, useState } from 'react'
import { IconMention } from '../../toolbar/icons'
import { ParamPicker } from '../ParamPicker'
import { LibraryThumb } from './AgentActivityViews'
import styles from './AgentAssetMentionMenu.module.css'

const INITIAL_ASSET_COUNT = 8
const CLICK_DELAY_MS = 190

export interface AgentMentionNode {
  id: string
  title?: string
  type: string
  data?: unknown
}

export interface AgentAssetMentionMenuProps {
  nodes: readonly AgentMentionNode[]
  open: boolean
  onToggle: () => void
  onClose: () => void
  onInsert: (id: string, label: string) => void
  onLocate?: (id: string) => void
}

/**
 * Agent 输入框「@」画布素材引用菜单（#1234）：
 * 仅展示画布上有生成素材的节点，4 列缩略图网格，默认显示近期 8 张；
 * 点击「显示更多」展开滚动浏览其余素材；单击加入对话框，双击定位到画布节点。
 */
export function AgentAssetMentionMenu({
  nodes,
  open,
  onToggle,
  onClose,
  onInsert,
  onLocate,
}: AgentAssetMentionMenuProps) {
  const [expanded, setExpanded] = useState(false)
  const clickTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (!open) setExpanded(false)
    return () => {
      if (clickTimerRef.current !== null) {
        window.clearTimeout(clickTimerRef.current)
        clickTimerRef.current = null
      }
    }
  }, [open])

  const assetNodes = useMemo(() => {
    const out: Array<{ id: string; label: string; hash: string }> = []
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const n = nodes[i]!
      const hash = (n.data as { assetHash?: string } | undefined)?.assetHash
      if (!hash) continue
      out.push({
        id: n.id,
        label: (n.title ?? '').trim() || n.type,
        hash,
      })
    }
    return out
  }, [nodes])

  const visible = expanded ? assetNodes : assetNodes.slice(0, INITIAL_ASSET_COUNT)
  const hiddenCount = Math.max(0, assetNodes.length - INITIAL_ASSET_COUNT)

  const handleClick = (item: { id: string; label: string }) => {
    if (clickTimerRef.current !== null) window.clearTimeout(clickTimerRef.current)
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null
      onInsert(item.id, item.label)
      onClose()
    }, CLICK_DELAY_MS)
  }

  const handleDoubleClick = (item: { id: string }) => {
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current)
      clickTimerRef.current = null
    }
    onLocate?.(item.id)
  }

  const body = (
    <div className={styles.menu} data-agent-asset-mention-menu>
      <div className={styles.head}>
        <span className={styles.title}>画布素材</span>
        <span className={styles.hint}>单击加入 · 双击定位</span>
      </div>
      {assetNodes.length === 0 ? (
        <div className={styles.empty} data-agent-asset-mention-empty>
          画布上还没有已生成的素材图片
        </div>
      ) : (
        <>
          <div
            className={expanded ? `${styles.grid} ${styles.gridExpanded}` : styles.grid}
            data-agent-asset-mention-grid
          >
            {visible.map((item) => (
              <button
                key={item.id}
                type="button"
                className={styles.cell}
                title={`${item.label}（单击加入对话，双击定位画布）`}
                data-agent-asset-mention-item={item.id}
                onClick={() => handleClick(item)}
                onDoubleClick={(e) => {
                  e.preventDefault()
                  handleDoubleClick(item)
                }}
              >
                <LibraryThumb hash={item.hash} />
              </button>
            ))}
          </div>
          {hiddenCount > 0 && (
            <button
              type="button"
              className={styles.more}
              data-agent-asset-mention-more
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? '收起（仅看近期 8 张）' : `显示更多（还有 ${hiddenCount} 张）`}
            </button>
          )}
        </>
      )}
    </div>
  )

  return (
    <ParamPicker
      name="agent-mention"
      ariaLabel="引用画布里的素材"
      label=""
      triggerIcon={<IconMention size={16} />}
      size="compact"
      body={body}
      open={open}
      onToggle={onToggle}
      onClose={onClose}
    />
  )
}
