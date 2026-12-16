import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react'
import type { NodeSnapshot } from '../../../domain/canvas/model/node'
import { groupFitSize } from '../../../domain/canvas/layout/packContainer'
import { GripVertical, Icon, Play, Square } from '../../../ui/icon'
import { useCanvasStore } from '../storeContext'
import { useCanvasExecution } from '../execution/CanvasExecutionProvider'
import {
  canvasGroupRunProgressOf,
  subscribeCanvasRunStates,
} from '../execution/canvasRunState'
import styles from './GroupBody.module.css'

export interface GroupBodyProps {
  /** 容器节点自身（取 childIds 作排序，与批量同一套） */
  node: NodeSnapshot
  /** 子节点快照（由 画布表面 注入，视图层不读图） */
  children?: NodeSnapshot[]
  /** 把子渲染成完整 frame（画布表面 注入） */
  renderChild?: (child: NodeSnapshot) => ReactNode
}

function stopDragPropagation(e: ReactPointerEvent | ReactMouseEvent): void {
  e.stopPropagation()
}

/**
 * 分组本体（打组背景板 + 顶部 36px 内置拖动栏）。
 *
 * 顶部拖动栏承担分组拖动、组名双击原地重命名、节点数徽标与「整组运行 / 停止」快捷控制；
 * 打组与自动包络计算已为顶部预留 `GROUP_PADDING_TOP`（36px 拖动栏 + 20px 留白），
 * 确保拖动栏绝不遮挡子节点。
 */
export function GroupBody({ node, children = [], renderChild }: GroupBodyProps) {
  const store = useCanvasStore()
  const exec = useCanvasExecution()
  const fit = groupFitSize(children)

  const projectId = node.projectId
  const renamingId = useSyncExternalStore(
    store.subscribe,
    store.getRenamingId,
    store.getRenamingId,
  )
  const editing = renamingId === node.id

  const groupProgress = useSyncExternalStore(
    useCallback(
      (listener: () => void) => subscribeCanvasRunStates(projectId, listener),
      [projectId],
    ),
    () => canvasGroupRunProgressOf(projectId, node.id),
    () => canvasGroupRunProgressOf(projectId, node.id),
  )

  const [draft, setDraft] = useState(node.title)
  const inputRef = useRef<HTMLInputElement>(null)
  const cancelledRef = useRef(false)

  useEffect(() => {
    setDraft(node.title)
  }, [node.title])

  useEffect(() => {
    if (!editing) return
    cancelledRef.current = false
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [editing])

  const commitRename = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false
      return
    }
    const nextTitle = draft.trim() || node.title
    if (nextTitle !== node.title) {
      store.dispatch({ kind: 'node.rename', id: node.id, title: nextTitle })
    }
    store.endRename()
  }

  const cancelRename = () => {
    cancelledRef.current = true
    setDraft(node.title)
    store.endRename()
  }

  const activeChildIds = children
    .filter((child) => {
      const state = exec.nodeStates.get(child.id)
      return state?.kind === 'queued' || state?.kind === 'running'
    })
    .map((child) => child.id)

  const isRunning = Boolean(groupProgress) || activeChildIds.length > 0
  const progressText = groupProgress
    ? `并发中 ${groupProgress.running > 0 ? groupProgress.running : groupProgress.done}/${groupProgress.total}`
    : activeChildIds.length > 0
      ? `并发中 ${activeChildIds.length}/${activeChildIds.length}`
      : null

  const handleRunGroup = (e: ReactMouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    if (children.length === 0) return
    void exec.runGroup([node.id, ...children.map((c) => c.id)]).catch(() => {})
  }

  const handleStopGroup = (e: ReactMouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    exec.cancel(node.id)
    for (const childId of activeChildIds) {
      exec.cancel(childId)
    }
  }

  return (
    <div
      className={styles.body}
      data-container-body
      data-group-body
      data-group-child-count={children.length}
      data-group-min={`${fit.w}x${fit.h}`}
    >
      <div className={styles.dragBar} data-group-drag-bar={node.id}>
        <div className={styles.dragLeft}>
          <span className={styles.grip} aria-hidden="true">
            <Icon icon={GripVertical} px={14} />
          </span>
          {editing ? (
            <input
              ref={inputRef}
              className={`${styles.titleInput} nodrag`}
              data-group-title-input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitRename}
              onPointerDown={stopDragPropagation}
              onMouseDown={stopDragPropagation}
              onClick={stopDragPropagation}
              onDoubleClick={stopDragPropagation}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename()
                else if (e.key === 'Escape') cancelRename()
                e.stopPropagation()
              }}
              aria-label="分组名称"
            />
          ) : (
            <span
              className={styles.title}
              data-group-title
              title="双击重命名分组"
              onDoubleClick={(e) => {
                e.stopPropagation()
                store.beginRename(node.id)
              }}
            >
              {node.title}
            </span>
          )}
          <span className={styles.countBadge} data-group-count>
            {children.length}
          </span>
        </div>

        <div
          className={`${styles.dragRight} nodrag`}
          onPointerDown={stopDragPropagation}
          onMouseDown={stopDragPropagation}
          onClick={stopDragPropagation}
        >
          {isRunning && progressText ? (
            <span className={styles.progressText} data-group-progress>
              {progressText}
            </span>
          ) : null}
          {isRunning ? (
            <button
              type="button"
              className={`${styles.stopBtn} nodrag`}
              data-group-stop
              title="停止整组并发运行"
              onPointerDown={stopDragPropagation}
              onMouseDown={stopDragPropagation}
              onClick={handleStopGroup}
            >
              <Icon icon={Square} px={11} />
              <span>停止</span>
            </button>
          ) : (
            <button
              type="button"
              className={`${styles.runBtn} nodrag`}
              data-group-run
              disabled={children.length === 0}
              title={children.length === 0 ? '组内暂无节点' : '并发运行组内所有可执行节点'}
              onPointerDown={stopDragPropagation}
              onMouseDown={stopDragPropagation}
              onClick={handleRunGroup}
            >
              <Icon icon={Play} px={11} />
              <span>整组运行</span>
            </button>
          )}
        </div>
      </div>

      {children.map((child) => (
        <div key={child.id} className={styles.placed} style={{ left: child.x, top: child.y }}>
          {renderChild?.(child)}
        </div>
      ))}
    </div>
  )
}
