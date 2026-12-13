import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { useCanvasStore, useGraph, useSelection } from '../storeContext'
import { containerMinSize } from '../../../domain/canvas/layout/packContainer'
import {
  NODE_HEADER_HEIGHT,
  NODE_HEADER_SIDE_INSET,
  nodeHeaderLabels,
  type NodeHeaderLabel,
} from './nodeHeaders'
import {
  nodeHeaderOcclusions,
  type NodeHeaderOcclusion,
} from './nodeHeaderOcclusion'
import styles from './FlowNodeHeaderLayer.module.css'
export function FlowNodeHeaderLayer() {
  const graph = useGraph()
  const selection = useSelection()
  const store = useCanvasStore()
  const labelCache = useRef<{
    nodes: typeof graph.nodes
    labels: ReturnType<typeof nodeHeaderLabels>
  }>({ nodes: [], labels: [] })
  const labels = useMemo(() => {
    const next = nodeHeaderLabels(
      graph.nodes,
      labelCache.current.nodes,
      labelCache.current.labels,
    )
    labelCache.current = { nodes: graph.nodes, labels: next }
    return next
  }, [graph])
  const occlusions = useMemo(
    () => nodeHeaderOcclusions(labels, graph.nodes, selection),
    [labels, graph.nodes, selection],
  )
  useEffect(() => {
    const counts = new Map<string, number>()
    for (const node of graph.nodes) {
      if (node.parentId) counts.set(node.parentId, (counts.get(node.parentId) ?? 0) + 1)
    }
    for (const node of graph.nodes) {
      if (node.type !== 'batch') continue
      const count = counts.get(node.id) ?? 0
      if (count === 0) continue
      const fit = containerMinSize('batch', count)
      if (node.w >= fit.w && node.h >= fit.h) continue
      store.dispatch({ kind: 'node.refitContainer', id: node.id, mode: 'hug', transient: true })
    }
  }, [graph, store])
  return <HeaderViewport labels={labels} occlusions={occlusions} />
}

const HeaderViewport = memo(function HeaderViewport({
  labels,
  occlusions,
}: {
  labels: readonly NodeHeaderLabel[]
  occlusions: ReadonlyMap<string, NodeHeaderOcclusion>
}) {
  const store = useCanvasStore()
  const layerRef = useRef<HTMLDivElement>(null)

  const applyTransform = useCallback(() => {
    const viewport = store.getViewport()
    const zoom = viewport.zoom || 1
    if (!layerRef.current) return
    layerRef.current.style.transform =
      `translate(${-viewport.x * zoom}px, ${-viewport.y * zoom}px) scale(${zoom})`
  }, [store])

  useEffect(() => {
    applyTransform()
    return store.subscribeViewport(applyTransform)
  }, [applyTransform, store])

  const renamingId = useSyncExternalStore(
    store.subscribe,
    store.getRenamingId,
    store.getRenamingId,
  )
  const viewport = store.getViewport()
  const zoom = viewport.zoom || 1

  return (
    <div className={styles.clip} data-flow-node-header-layer>
      <div
        ref={layerRef}
        className={styles.layer}
        style={{
          transform: `translate(${-viewport.x * zoom}px, ${-viewport.y * zoom}px) scale(${zoom})`,
        } as CSSProperties}
      >
        {labels.map((label) => (
          <HeaderLabel
            key={label.id}
            label={label}
            editing={renamingId === label.id}
            occlusion={occlusions.get(label.id)}
          />
        ))}
      </div>
    </div>
  )
})

const HeaderLabel = memo(function HeaderLabel({
  label,
  editing,
  occlusion,
}: {
  label: NodeHeaderLabel
  editing: boolean
  occlusion?: NodeHeaderOcclusion
}) {
  const store = useCanvasStore()
  const [draft, setDraft] = useState(label.title)
  const inputRef = useRef<HTMLInputElement>(null)
  const cancelled = useRef(false)

  useEffect(() => setDraft(label.title), [label.title])
  useEffect(() => {
    if (!editing) return
    cancelled.current = false
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [editing])

  const select = (event: ReactPointerEvent<HTMLElement>) => {
    event.stopPropagation()
    const selection = store.getSelection()
    const additive = event.shiftKey || event.ctrlKey || event.metaKey
    if (
      !additive &&
      selection.length === 1 &&
      selection[0] === label.id &&
      store.getSelectionMode() === 'single'
    ) {
      return
    }
    const next = additive
      ? selection.includes(label.id)
        ? selection.filter((id) => id !== label.id)
        : [...selection, label.id]
      : [label.id]
    if (additive) store.setSelectionAsMulti(next)
    else store.setSelectionAfterDrag(next)
  }

  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false
      return
    }
    const title = draft.trim() || label.title
    if (title !== label.title) store.dispatch({ kind: 'node.rename', id: label.id, title })
    store.endRename()
  }

  const cancel = () => {
    cancelled.current = true
    setDraft(label.title)
    store.endRename()
  }

  return (
    <div
      className={styles.header}
      style={{
        left: label.x - NODE_HEADER_SIDE_INSET * label.scale,
        top: label.y - (NODE_HEADER_HEIGHT + label.gap) * label.scale,
        width: label.w / label.scale + NODE_HEADER_SIDE_INSET * 2,
        transform: `scale(${label.scale})`,
        transformOrigin: 'top left',
        zIndex: occlusion?.zIndex,
        visibility: occlusion?.hidden && !editing ? 'hidden' : undefined,
        pointerEvents: occlusion?.hidden && !editing ? 'none' : undefined,
        clipPath: !editing && occlusion?.clipPath ? occlusion.clipPath : undefined,
      }}
      data-flow-node-header={label.id}
    >
      {editing ? (
        <input
          ref={inputRef}
          className={styles.titleInput}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit()
            else if (event.key === 'Escape') cancel()
          }}
          aria-label="节点名称"
        />
      ) : (
        <span
          className={styles.title}
          data-node-title
          onPointerDown={select}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => {
            event.stopPropagation()
            store.beginRename(label.id)
          }}
        >
          {label.title}
        </span>
      )}
      {label.pixels ? (
        <span className={styles.pixels} data-node-pixels>
          {label.pixels}
        </span>
      ) : null}
    </div>
  )
})
