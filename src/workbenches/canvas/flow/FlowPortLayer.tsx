import { memo, useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { useStore } from '@xyflow/react'
import { useCanvasStore, useGraph, useSelection } from '../storeContext'
import type { NodeSnapshot } from '../../../domain/canvas/model/node'
import {
  PORT_EDGE_GAP,
  PORT_MIN_SCALE,
  PORT_REVEAL_FULL,
  PORT_SIZE,
  activePortNode,
  portReveal,
  type PortNodeRect,
} from '../../../domain/canvas/geometry/portReveal'
import { NO_MAGNET, portMagnet } from '../../../domain/canvas/geometry/portMagnet'
import { useSelectionKeyHeld } from '../../../features/canvas/useSelectionKeyHeld'
import { IconPlus } from '../toolbar/icons'
import {
  portHitAcceptsPointer,
  collectionPortHidden, COLLECTION_PORT_SIZE,
  portHitsInView,
  portHitsOfNode,
  portInverseScale,
  portMatchesDraftTarget,
  shouldRevealPortsOnMove,
  type PortHit,
} from './portHits'
import type { LinkDraft } from '../../../features/canvas/useEdgeDrag'
import styles from './FlowPortLayer.module.css'
import collectionStyle from './CollectionPort.module.css'
import { coalescePointerMove } from '../../../shared/rafThrottle'

type PortDown = (e: ReactPointerEvent, nodeId: string, portId: string) => void
interface PortHitCacheEntry {
  node: NodeSnapshot
  parent: NodeSnapshot | null
  selected: boolean
  hits: PortHit[]
}

/**
 * 端点命中层（见 `.module.css` 里的长注释：为什么不能让 RF 的 `Handle` 收手势）。
 *
 * 只画**顶层节点**的端口：容器子节点按 §6.11 隐藏端口（与老表面 `NodeFrame.portsHidden` 一致）。
 * 层本身铺满 surface，只有端点是可点的 —— 节点选框、平移、框选照常落在下面那层。
 *
 * 位置分两段算（**别合成一个组件**）：世界坐标只跟图走，视口换算挂成一个 transform；
 * 端点子树再用 `1 / zoom` 反向缩放，保持屏幕尺寸恒定。
 */
export function FlowPortLayer({
  onPortDown,
  edgeDraft = null,
}: {
  onPortDown: PortDown
  edgeDraft?: LinkDraft | null
}) {
  const store = useCanvasStore()
  const sourceGraph = useGraph()
  const frozenGraphRef = useRef(sourceGraph)
  const draggingId = store.getDraggingId()
  // 只有顶层拖动（由 DOM follower 接管端口层）时冻结图快照；分组内子节点拖动走 store 实时更新，不能冻结
  const freezeForDirectDrag =
    draggingId !== null &&
    !sourceGraph.nodes.some((node) => node.id === draggingId && node.parentId != null)
  if (!freezeForDirectDrag) frozenGraphRef.current = sourceGraph
  const graph = freezeForDirectDrag ? frozenGraphRef.current : sourceGraph
  /** 容器子节点的端点只在选中时出现（理由见 `portHitsOf` 的 `selection` 参数） */
  const selection = useSelection()
  const multi = store.getSelectionMode() === 'multi' && selection.length >= 2
  /** 端点在世界坐标里是常量（节点不动就不动）⇒ 只跟图走，**不跟视口走** */
  const hitCache = useRef<Map<string, PortHitCacheEntry>>(new Map())
  const hits = useMemo<PortHit[]>(() => {
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))
    const nextCache = new Map<string, PortHitCacheEntry>()
    const all: PortHit[] = []
    for (const node of graph.nodes) {
      if (collectionPortHidden(node, selection, multi, graph)) continue
      const selected = selection.includes(node.id)
      const parent = node.parentId ? (byId.get(node.parentId) ?? null) : null
      const previous = hitCache.current.get(node.id)
      const nodeHits =
        previous?.node === node &&
        previous.parent === parent &&
        previous.selected === selected
          ? previous.hits
          : portHitsOfNode(node, graph, selection)
      nextCache.set(node.id, { node, parent, selected, hits: nodeHits })
      all.push(...nodeHits)
    }
    hitCache.current = nextCache
    return all
  }, [graph, selection, multi])
  return <PortHitViewport hits={hits} onPortDown={onPortDown} edgeDraft={edgeDraft} />
}

/**
 * 只订阅视口的一层：平移 / 缩放帧只改**一个 transform**，圆点子树的 props 不变
 * ⇒ `memo` 直接跳过整棵子树（与老画布 `EdgeLayer` 的 `EdgeWorld` 同一条手法；那个文件已随 P5 收口删除）。
 *
 * 换算口径：`屏幕 = (世界 − 视口) × zoom`（`storeViewport` 的语义，见 `viewportBridge.ts`）。
 * **不要**照抄 RF 视口的 `x/y`（那是屏幕像素位移，同名不同义）。
 */
const PortHitViewport = memo(function PortHitViewport({
  hits,
  onPortDown,
  edgeDraft,
}: {
  hits: PortHit[]
  onPortDown: PortDown
  edgeDraft: LinkDraft | null
}) {
  const store = useCanvasStore()
  const viewport = store.getViewport()
  const zoom = viewport.zoom || 1
  const surfaceW = useStore((state) => state.width)
  const surfaceH = useStore((state) => state.height)
  const layerRef = useRef<HTMLDivElement>(null)
  const surfaceRef = useRef<HTMLElement | null>(null)
  const listenersRef = useRef(new Set<() => void>())
  const sourceHits = useRef(hits)
  const visibleCache = useRef<PortHit[]>(
    portHitsInView(hits, viewport, surfaceW, surfaceH),
  )

  const applyTransform = useCallback(() => {
    const current = store.getViewport()
    const currentZoom = current.zoom || 1
    const layer = layerRef.current
    if (!layer) return
    layer.style.transform =
      `translate(${-current.x * currentZoom}px, ${-current.y * currentZoom}px) scale(${currentZoom})`
    layer.style.setProperty('--port-inverse-scale', String(portInverseScale(currentZoom)))
  }, [store])

  const visibleStore = useMemo(
    () => ({
      subscribe(listener: () => void) {
        const surface =
          layerRef.current?.closest<HTMLElement>('[data-canvas-surface]') ?? null
        surfaceRef.current = surface
        listenersRef.current.add(listener)
        const resume = () => {
          if (surface?.hasAttribute('data-viewport-moving')) return
          applyTransform()
          listener()
        }
        const observer = surface ? new MutationObserver(resume) : null
        observer?.observe(surface!, {
          attributes: true,
          attributeFilter: ['data-viewport-moving'],
        })
        if (!surface?.hasAttribute('data-viewport-moving')) applyTransform()
        const unsubscribe = store.subscribeViewport(() => {
          if (surface?.hasAttribute('data-viewport-moving')) return
          applyTransform()
          listener()
        })
        return () => {
          listenersRef.current.delete(listener)
          unsubscribe()
          observer?.disconnect()
        }
      },
      getSnapshot() {
        if (surfaceRef.current?.hasAttribute('data-viewport-moving')) {
          return visibleCache.current
        }
        const next = portHitsInView(hits, store.getViewport(), surfaceW, surfaceH)
        if (
          sourceHits.current !== hits ||
          !samePortHitList(visibleCache.current, next)
        ) {
          sourceHits.current = hits
          visibleCache.current = next
        }
        return visibleCache.current
      },
    }),
    [applyTransform, hits, store, surfaceW, surfaceH],
  )
  const visibleHits = useSyncExternalStore(
    visibleStore.subscribe,
    visibleStore.getSnapshot,
    visibleStore.getSnapshot,
  )
  /**
   * 按住 Ctrl / ⌘（框选键）时，命中层**整层不吃指针** —— 这一层挂在 `.react-flow__pane` 外面，
   * 它一旦接住按下，RF 的框选就不会启动（见 `useSelectionKeyHeld` 的说明）。
   */
  const selecting = useSelectionKeyHeld()
  return (
    /**
     * 两层是**必需**的（别合成一层）：外层 `inset: 0` + `overflow: hidden` 把内层的溢出**收在这里**。
     * 单层版本会让整层（连同它的 transform）超出 surface ⇒ surface 就有了可滚余量，
     * 浏览器在"把某个控件 scrollIntoView"时会顺手把它滚一下 ⇒ 画布上的节点整体平移（G76/G104 实测）。
     */
    <div className={styles.clip} data-flow-port-layer data-port-selecting={selecting ? '1' : undefined}>
      <div
        ref={layerRef}
        className={styles.layer}
        style={{
          transform: `translate(${-viewport.x * zoom}px, ${-viewport.y * zoom}px) scale(${zoom})`,
          '--port-inverse-scale': String(portInverseScale(zoom)),
        } as CSSProperties}
      >
        <PortDots hits={visibleHits} onPortDown={onPortDown} edgeDraft={edgeDraft} />
      </div>
    </div>
  )
})

function samePortHitList(a: readonly PortHit[], b: readonly PortHit[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]?.key !== b[i]?.key) return false
  }
  return true
}

/**
 * 端点圆点的**吸附最大位移**（屏幕像素）。
 *
 * 与出场阈值一样固定在屏幕坐标，缩放画布不会让吸附距离变短。
 */
const MAX_PULL = 8

/**
 * 端点里那个加号的尺寸。
 *
 * 画布左工具栏的「新建节点」按钮是 **36px 的圆 + 26px 的加号**（比例 0.72）——
 * 用户第 15 批说"照它的静态显示来"，所以这里按同一比例换算到 42px 的端点：
 * `42 × 0.72 ≈ 30`。
 */
const PORT_PLUS_SIZE = Math.round(PORT_SIZE * (26 / 36))

/**
 * 圆点本身：props 只在图变化时变 ⇒ 平移 / 缩放帧不重排（`hits` 与 `onPortDown` 都是稳定引用）。
 *
 * ## 出场由**指针距离**驱动（用户 2026-10-06 第 14 批第 4 条）
 *
 * 三件事都在一个 `pointermove` 里做完，**全部是命令式 DOM 写入、不 setState**：
 * ① 展开度（0-50 全开 / 50-70 收回，见 `portReveal`）→ `--port-pop` 与 `data-port-open`；
 * ② 吸附鼠标（靠近时往指针方向挪一点，`portMagnet`）→ `--port-pull-x/y`；
 * ③ 热态标记（完全展开时）→ `data-port-hot`（样式用它做一点点加强）。
 *
 * 为什么不用 React 状态：一次 pointermove 要更新**每个**端点的样式，而端点数 =
 * 节点数 × 口数（用户手上有几百个节点的图）。走 setState 等于每帧重渲染上千个元素；
 * 命令式只改真正变化的属性，且两端一致（与 `NodeFrame` 那套磁吸同一条手法）。
 *
 * 换算只有一处要注意：**层内的世界 → 屏幕是 `× zoom`**，所以指针坐标要 `/ zoom`
 * 换回世界单位再交给 `portReveal`（详见 `portReveal` 顶部"单位只有一套"那段）。
 */
const PortDots = memo(function PortDots({
  hits,
  onPortDown,
  edgeDraft,
}: {
  hits: PortHit[]
  onPortDown: PortDown
  edgeDraft: LinkDraft | null
}) {
  const refs = useRef(new Map<string, HTMLSpanElement | null>())
  const hitsRef = useRef(hits)
  hitsRef.current = hits
  const edgeDraftRef = useRef(edgeDraft)
  edgeDraftRef.current = edgeDraft
  const hitsByNodeRef = useRef<Map<string, PortHit[]>>(new Map())

  useEffect(() => {
    if (edgeDraft !== null) return
    for (const el of refs.current.values()) {
      if (!el) continue
      delete el.dataset.portTargetMatch
      if (el.dataset.portPersistent !== 'true') {
        el.dataset.portOpen = '0'
        el.dataset.portPointer = '0'
        delete el.dataset.portHot
        el.style.removeProperty('--port-pop')
        el.style.removeProperty('--port-progress')
        el.style.removeProperty('--port-scale')
        el.style.removeProperty('--port-pull-x')
        el.style.removeProperty('--port-pull-y')
      }
    }
  }, [edgeDraft])

  useEffect(() => {
    const byNode = new Map<string, PortHit[]>()
    for (const hit of hits) {
      const bucket = byNode.get(hit.nodeId)
      if (bucket) bucket.push(hit)
      else byNode.set(hit.nodeId, [hit])
    }
    hitsByNodeRef.current = byNode
  }, [hits])

  /**
   * 指针这一点上**该算哪只端点**。
   *
   * 为什么不能直接用"事件落在哪个元素上"：端点现在停在节点**外面** 20px
   * （用户 2026-10-06 第 14 批第 4 条），相邻两只端点（A 的输出 = A 右边 +27、
   * B 的输入 = B 左边 -27）之间只要隔不到 54px，命中方块就会**叠在一起**，
   * 而浏览器只把事件交给 DOM 上层的那个 —— 于是"拖 A 的输出端"实际会变成
   * "拖 B 的输入端"（实测：G92 的「生成 → 融合」那条边就是这么丢的，
   * 上游节点的输出端正好压在下游节点的输入端上）。
   *
   * 判据改成**离指针最近的那只**（与"落点选最近的输入口"同一套口径），
   * 于是谁被拖由几何决定，不再受 DOM 层序影响。
   */
  const nearestPortAt = useCallback(
    (x: number, y: number): PortHit | null => {
      let best: PortHit | null = null
      let bestDist = Infinity
      for (const hit of hitsRef.current) {
        const el = refs.current.get(hit.key)
        if (!el) continue
        const r = el.getBoundingClientRect()
        /** 命中块经过反向缩放，data 锚点偏移已经是屏幕像素 */
        /**
         * 距离从**锚点**（节点边缘上、线的起点）算，**不是**从命中块的中心算：
         * 命中块为了罩住"从边缘起拖"往节点里探了一段（`PORT_HIT_INNER_PAD`），圆点又浮在边缘外面 ⇒
         * 它的几何中心两头不靠。按中心算会把"按住 A 的输出端起拖"判给
         * **隔壁那个面对面节点的输入口**（实测：融合节点那组第二张局部图连不上）。
         * 锚点才是这次手势真正的起点（冒烟 / 探针也正是按它起拖的）。
         */
        const ax = r.left + Number(el.dataset.portAnchorX ?? 0)
        const ay = r.top + Number(el.dataset.portAnchorY ?? 0)
        if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue
        if (hit.exteriorOnly && (hit.side === 'left' ? x > ax : x < ax)) continue
        const d = Math.hypot(x - ax, y - ay)
        if (d < bestDist) {
          bestDist = d
          best = hit
        }
      }
      return best
    },
    [],
  )

  useEffect(() => {
    let lastActiveNodeId: string | null = null

    const reset = () => {
      for (const el of refs.current.values()) {
        if (!el) continue
        el.dataset.portOpen = el.dataset.portPersistent === 'true' ? '1' : '0'
        el.dataset.portPointer = el.dataset.portOpen
        delete el.dataset.portHot
        delete el.dataset.portTargetMatch
        el.style.removeProperty('--port-pop')
        el.style.removeProperty('--port-progress')
        el.style.removeProperty('--port-scale')
        el.style.removeProperty('--port-pull-x')
        el.style.removeProperty('--port-pull-y')
      }
    }

    const resetAll = () => {
      reset()
      lastActiveNodeId = null
    }

    const onMove = (e: PointerEvent) => {
      const map = refs.current
      /** 任何一个端点元素都行：它的父级就是那个带 transform 的世界层 */
      const sample = map.values().next().value
      const layer = sample?.parentElement
      if (!layer) return
      const surface = layer.closest<HTMLElement>('[data-canvas-surface]')
      const box = layer.getBoundingClientRect()
      const draft = edgeDraftRef.current
      const edgeDragging = draft !== null
      if (
        !shouldRevealPortsOnMove({
          viewportMoving: Boolean(surface?.hasAttribute('data-viewport-moving')),
          buttons: e.buttons,
          edgeDragging,
          layerClientWidth: layer.clientWidth,
          layerRectWidth: box.width,
        })
      ) {
        if (lastActiveNodeId !== null) resetAll()
        return
      }
      /** `clientWidth` 是**布局**宽度（不含 transform）⇒ 比值就是 zoom，不必再从 store 传一个进来 */
      const zoom = box.width / layer.clientWidth || 1
      const currentHits = hitsRef.current

      if (edgeDragging && draft) {
        let targetNodeId = draft.invalid ? null : draft.hoverNodeId
        if (!targetNodeId && !draft.invalid) {
          const rects = new Map<string, PortNodeRect>()
          for (const hit of currentHits) {
            if (hit.nodeId === draft.nodeId || rects.has(hit.nodeId)) continue
            rects.set(hit.nodeId, {
              id: hit.nodeId,
              left: box.left + hit.nodeLeft * zoom,
              right: box.left + hit.nodeRight * zoom,
              top: box.top + hit.nodeTop * zoom,
              bottom: box.top + hit.nodeBottom * zoom,
            })
          }
          targetNodeId = activePortNode(
            { x: e.clientX, y: e.clientY },
            [...rects.values()],
            currentHits
              .filter((h) => h.nodeId !== draft.nodeId && portMatchesDraftTarget(h.kind, draft.side))
              .map((h) => ({
                nodeId: h.nodeId,
                x: box.left + h.edgeX * zoom,
                y: box.top + h.y * zoom,
              })),
          )
        }
        if (targetNodeId !== lastActiveNodeId) {
          reset()
          lastActiveNodeId = targetNodeId
        }
        if (!targetNodeId) return
        const candidates = (hitsByNodeRef.current.get(targetNodeId) ?? []).filter((hit) =>
          portMatchesDraftTarget(hit.kind, draft.side),
        )
        let matchedPortId = draft.hoverPortId ?? null
        if (!matchedPortId && candidates.length > 0) {
          let bestDist = Infinity
          for (const hit of candidates) {
            const d = Math.hypot(box.left + hit.edgeX * zoom - e.clientX, box.top + hit.y * zoom - e.clientY)
            if (d < bestDist) {
              bestDist = d
              matchedPortId = hit.portId
            }
          }
        }
        for (const hit of hitsByNodeRef.current.get(targetNodeId) ?? []) {
          const el = map.get(hit.key)
          if (!el) continue
          if (!portMatchesDraftTarget(hit.kind, draft.side)) {
            if (!hit.persistent) {
              el.dataset.portOpen = '0'
              el.dataset.portPointer = '0'
              delete el.dataset.portHot
              delete el.dataset.portTargetMatch
              el.style.removeProperty('--port-pop')
              el.style.removeProperty('--port-progress')
              el.style.removeProperty('--port-scale')
            }
            continue
          }
          const isMatched = hit.portId === matchedPortId
          el.dataset.portOpen = '1'
          el.dataset.portPointer = '0'
          el.style.setProperty('--port-pop', '0px')
          el.style.setProperty('--port-progress', '1')
          el.style.setProperty('--port-scale', isMatched ? '1.08' : '1')
          if (isMatched) {
            el.dataset.portHot = '1'
            el.dataset.portTargetMatch = '1'
          } else {
            delete el.dataset.portHot
            delete el.dataset.portTargetMatch
          }
          el.style.removeProperty('--port-pull-x')
          el.style.removeProperty('--port-pull-y')
        }
        return
      }

      /**
       * ★★ 先定出**唯一的活动节点**（用户 2026-10-07 图二：「我选择悬停左边的节点的时候，
       * 右边也会出现端点」）——挨得近的两个节点各自按"指针到自己边缘的距离"判断，
       * 就会一起冒端点；定了活动节点，其余节点一律不露。
       */
      const rects = new Map<string, PortNodeRect>()
      for (const hit of currentHits) {
        if (rects.has(hit.nodeId)) continue
        rects.set(hit.nodeId, {
          id: hit.nodeId,
          left: box.left + hit.nodeLeft * zoom,
          right: box.left + hit.nodeRight * zoom,
          top: box.top + hit.nodeTop * zoom,
          bottom: box.top + hit.nodeBottom * zoom,
        })
      }
      /** 端点也一起交进去：指针正戳在端点上时，那只端点所属的节点优先（见 `activePortNode`） */
      const active = activePortNode(
        { x: e.clientX, y: e.clientY },
        [...rects.values()],
        /**
         * ⚠️ 交**锚点**（节点边缘上、线的起点），**不是圆点圆心**：
         * 圆点自第 16 批起浮在边缘外面 20px，用户（和冒烟 / 探针）却是**按住节点边缘**
         * 起拖的 —— 拿圆心当判据，那一下就会离圆心 30px 开外、判给"指针所在的别的节点"
         *（实测：下游节点压在端点上时，`activePortNode` 选了压在下面的那个，
         *  这只口于是**不展开**（`pointer-events: none`），整段拖线手势静默失效）。
         */
        currentHits.map((h) => ({
          nodeId: h.nodeId,
          x: box.left + h.edgeX * zoom,
          y: box.top + h.y * zoom,
        })),
      )

      if (active !== lastActiveNodeId) {
        reset()
        lastActiveNodeId = active
      }
      if (!active) return

      for (const hit of hitsByNodeRef.current.get(active) ?? []) {
        const el = map.get(hit.key)
        if (!el) continue
        if (hit.persistent) { el.dataset.portOpen='1'; el.dataset.portPointer='1'; continue }
        const reveal =
          hit.nodeId === active
            ? portReveal({
                edgeGap:
                  hit.side === 'left'
                    ? box.left + hit.edgeX * zoom - e.clientX
                    : e.clientX - (box.left + hit.edgeX * zoom),
                pointerY: e.clientY,
                nodeTop: box.top + hit.nodeTop * zoom,
                nodeBottom: box.top + hit.nodeBottom * zoom,
              })
          : { progress: 0, hot: false, scale: PORT_MIN_SCALE, pop: PORT_EDGE_GAP }
        el.dataset.portOpen = reveal.progress > 0 ? '1' : '0'
        el.dataset.portPointer = portHitAcceptsPointer({
          zoom,
          pointer: { x: e.clientX, y: e.clientY },
          exterior: hit.exteriorOnly ? { edgeX: box.left + hit.edgeX * zoom, side: hit.side } : undefined,
          dotCenter: {
            x: box.left + hit.x * zoom,
            y: box.top + hit.y * zoom,
          },
        })
          ? '1'
          : '0'
        /**
         * 出场 = **从节点边缘沿横向渐显弹出**（用户第 14 批第 4 条，第 16 批第 3 条要它回来）：
         * `--port-pop` 把圆点从静止位**朝节点边缘**推回去（收回量），左右两侧方向相反；
         * `--port-progress` 管不透明度、`--port-scale` 管尺寸。
         */
        el.style.setProperty('--port-pop', `${(hit.side === 'left' ? 1 : -1) * reveal.pop}px`)
        el.style.setProperty('--port-progress', String(reveal.progress))
        el.style.setProperty('--port-scale', String(reveal.scale))

        const magnet = reveal.hot
          ? portMagnet(
              { x: box.left + hit.x * zoom, y: box.top + hit.y * zoom },
              { x: e.clientX, y: e.clientY },
              { radius: PORT_REVEAL_FULL, maxPull: MAX_PULL },
            )
          : NO_MAGNET
        if (magnet.hot) {
          el.dataset.portHot = '1'
          el.style.setProperty('--port-pull-x', `${magnet.dx}px`)
          el.style.setProperty('--port-pull-y', `${magnet.dy}px`)
        } else {
          delete el.dataset.portHot
          el.style.removeProperty('--port-pull-x')
          el.style.removeProperty('--port-pull-y')
        }
      }
    }

    const move = coalescePointerMove(onMove)
    const surface = document.querySelector<HTMLElement>('[data-canvas-surface]')
    const observer = surface ? new MutationObserver(resetAll) : null
    observer?.observe(surface!, { attributes: true, attributeFilter: ['data-viewport-moving'] })
    window.addEventListener('pointermove', move)
    window.addEventListener('wheel', resetAll, { passive: true })
    /** 指针离开窗口（切标签 / 移出视口）也要复位，否则端点停在展开或吸附的位置 */
    window.addEventListener('pointerleave', resetAll)
    window.addEventListener('blur', resetAll)
    return () => {
      move.cancel()
      observer?.disconnect()
      window.removeEventListener('pointermove', move)
      window.removeEventListener('wheel', resetAll)
      window.removeEventListener('pointerleave', resetAll)
      window.removeEventListener('blur', resetAll)
    }
  }, [])

  return (
    <>
      {hits.map((hit) => {
        /** 命中块左上角（世界坐标）—— 圆点与锚点都按它算相对偏移 */
        const hitLeft = hit.hitX - hit.size / 2
        const hitTop = hit.hitY - hit.size / 2
        return (
          <span
            key={hit.key}
            className={styles.hit}
            data-flow-port-hit={`${hit.nodeId}:${hit.portId}`}
            data-port-side={hit.side}
            data-port-exterior={hit.exteriorOnly ? '1' : undefined}
            data-port-kind={hit.kind}
            data-port-collection={hit.collection || undefined}
            data-port-persistent={hit.persistent || undefined}
            data-port-open={hit.persistent ? '1' : '0'}
            data-port-pointer={hit.persistent ? '1' : '0'}
            /** 锚点（节点边缘上、线的起点）相对命中块左上角的偏移（屏幕像素，命中手势按它算远近） */
            data-port-anchor-x={hit.edgeX - hitLeft}
            data-port-anchor-y={hit.y - hitTop}
            title={hit.label}
            aria-label={hit.label}
            ref={(el) => {
              if (el) refs.current.set(hit.key, el)
              else refs.current.delete(hit.key)
            }}
            style={{
              left: hitLeft,
              top: hitTop,
              width: hit.size,
              height: hit.size,
              ...(hit.exteriorOnly ? { clipPath: hit.side === 'left' ? 'inset(0 ' + (hitLeft + hit.size - hit.edgeX) + 'px 0 0)' : 'inset(0 0 0 ' + (hit.edgeX - hitLeft) + 'px)' } : {}),
              transform: 'scale(var(--port-inverse-scale))',
              transformOrigin: `${hit.edgeX - hitLeft}px ${hit.y - hitTop}px`,
            }}
            onPointerDown={(e) => {
              e.stopPropagation()
              /** 叠在一起时按"离指针最近"的那只算（见 `nearestPortAt` 的说明） */
              const target = hit.collection ? hit : nearestPortAt(e.clientX, e.clientY) ?? hit
              onPortDown(e, target.nodeId, target.portId)
            }}
          >
            {/* 看得见的那颗圆点（含中间的加号）：尺寸与 `portReveal.PORT_SIZE` 同一份口径 */}
            <span
              className={styles.dot + (hit.collection ? ' ' + collectionStyle.dot : '')}
              data-port-dot={hit.portId}
              /**
               * 圆点**不居中**在命中块里（命中块为了罩住"从边缘起拖"往节点那边多探了一段）：
               * 位置按圆心算 —— 它才是用户看到的那颗点，命中块只是手势范围。
               */
              style={{
                width: hit.collection ? COLLECTION_PORT_SIZE : PORT_SIZE,
                height: hit.collection ? COLLECTION_PORT_SIZE : PORT_SIZE,
                left: hit.x - hitLeft - (hit.collection ? COLLECTION_PORT_SIZE : PORT_SIZE) / 2,
                top: hit.y - hitTop - (hit.collection ? COLLECTION_PORT_SIZE : PORT_SIZE) / 2,
              }}
              aria-hidden="true"
            >
              {/*
                加号是**真矢量**，与画布左工具栏那个「新建节点」按钮**同一个 `IconPlus`**
                —— 用户第 15 批：「你直接参考我画布工作区左侧功能栏的第一个按钮的静态显示」。
              */}
              <IconPlus size={hit.collection ? 24 : PORT_PLUS_SIZE} />
              {hit.collection && <span className={collectionStyle.label}>{hit.label}</span>}
            </span>
          </span>
        )
      })}
    </>
  )
})
