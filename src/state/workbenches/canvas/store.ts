import { createStore as createVanilla } from 'zustand/vanilla'
import type { AppStore, CommandResult, TransactionBoundary } from '../../shared/types'

/**
 * zustand 5 的 createStore 类型（Mutate / StoreMutators 条件类型）与本项目装好的
 * TypeScript 6 泛型推断冲突，直接调用会报「Expected 2 arguments」类错误。
 * 这里把它收敛成一个等价的极简工厂签名（运行时仍是 zustand，行为一致）。
 */
type MiniStore<T> = {
  getState: () => T
  setState: (partial: Partial<T> | ((prev: T) => Partial<T>)) => void
  subscribe: (listener: (state: T, previous: T) => void) => () => void
}
type StoreFactory = <T>(init: () => T) => MiniStore<T>
const createVanillaStore = createVanilla as unknown as StoreFactory
import type { Command } from '../../commands'
import { graphRevisionOf, retireCanvasDispatchers, type GraphSnapshot } from '../../../domain/canvas/model/graph'
import type { Patch, PersistPlan, TableName } from '../../../domain/patch/types'
import type { Viewport } from '../../../domain/canvas/geometry/coords'
import type { SnapGap, SnapGuide } from '../../../domain/canvas/layout/snap'
import type { LightboxSourceRectSnapshot } from '../../../domain/canvas/model/lightbox'
import type { CanvasLightboxState } from './lightboxState'
import type { LinkSide } from '../../../domain/canvas/menu/linkMenu'
import { createId } from '../../../shared/id'
import { reduce } from '../../commands/reducer'
import { clampZoom } from '../../../domain/canvas/geometry/transform'
import type { Size } from '../../../domain/canvas/geometry/rect'
import type { NoticeTone } from '../../../domain/ui/notice'

/**
 * 提示语气（`info` / `error`）**定义在 `domain/ui/notice.ts`** —— 画布瞬时提示与页面级状态行
 * 共用同一张牌，映射到 role / aria-live 也只有那一处（`noticeA11y`）。
 * 这里再导出一次，是为了不让既有的画布侧导入路径（如 `useAssetFolderActions`）被迫改道。
 */
export type { NoticeTone }
import type { NodeType } from '../../../domain/canvas/model/node'
import { getSpec } from '../../../domain/canvas/nodeSpecs'
import { applyGraphPatches, toPersistPlan } from './persist'
import type { PlatformKit, Row } from '../../../platform/ports'
import {
  ensureAssetPreview,
  ensureAssetThumb,
  needsPreview,
  needsThumb,
  rowBytesBlob,
} from '../../../platform/assetThumb'
import { ensureFreshDisplayThumb } from '../../../platform/freshAssets'

export interface CanvasStoreOptions {
  platform: PlatformKit
  projectId: string
  initial?: GraphSnapshot
  debounceMs?: number
}

/**
 * 拖动吸附要画的东西（对账 #257）：参考线 + 间距读数。
 *
 * 只取 `SnapResult` 的这两项 —— 位移（`dx`/`dy`）是**命令层**的事，
 * 界面层不该也不需要知道"吸了多远"。
 */
export interface SnapHints {
  guides: SnapGuide[]
  gaps: SnapGap[]
}
interface UndoGroup {
  key: string
  label: string
  forward: Patch[] // 正向补丁（redo 用）
  inverse: Patch[] // 逆向补丁（undo 用，应用前需逆序）
}

/**
 * spec 的默认尺寸 × 档位系数（项目偏好 #379 C5「新节点默认尺寸」）。
 *
 * 取 `sizing.min` 与 reducer 里那条默认完全同源 —— 这里是**同一个默认值**乘系数，
 * 不是另造一套尺寸表。下限 1px：系数哪怕被传成 0.0001 也不该建出 0 尺寸的节点。
 */
function scaledNodeSize(type: NodeType, factor: number): Size {
  const min = getSpec(type)?.sizing.min ?? { w: 200, h: 160 }
  return {
    w: Math.max(1, Math.round(min.w * factor)),
    h: Math.max(1, Math.round(min.h * factor)),
  }
}

interface CanvasState {
  graph: GraphSnapshot
  undoStack: UndoGroup[]
  redoStack: UndoGroup[]
  selection: string[]
  /** 被单击选中的连线（产品文档 §6.14：进入可删除状态）；与节点选择互斥 */
  selectedEdgeIds: string[]
  viewport: Viewport
  /**
   * 画布级瞬时提示（§6.12「另一种类型拖入被拒绝并给出弱提示」/ §6.10 对比超 2 张）。
   * 纯展示态：不进撤销栈、不落库，由 UI 侧计时自动清除。
   */
  /**
   * `tone` 决定**无障碍播报的强度**（产品文档 §4.5「动态播报：错误 `role=alert`，状态 `role=status`」）：
   * `info` = 正常提示（已保存 / 已解组 / 生成完成…）；`error` = 被拒绝或被中止（缺渠道、技能缺上游…）。
   * 它只影响播报语义，不影响任何业务分支。
   */
  notice: { id: string; text: string; tone: NoticeTone } | null
  /**
   * 是否正在拖动节点（§6.15「拖动期间…创作参数面板立即隐藏」）。
   * 纯展示态：不进撤销栈、不落库。
   */
  dragging: boolean
  /**
   * 正在被拖的那个节点 id（`dragging` 为 false 时是 null）。
   *
   * 为什么需要"是哪一个"：容器里的子节点**位置由容器决定**（批量是格位、分组是 local 坐标），
   * 视图要让"拖动看得见"就得知道**谁在拖**（用户第 15 批 #335-③：
   * 「批量节点内部的子节点可以点击+拖动出批量节点，但是我看不到拖动」）。
   * 纯展示态：不进撤销栈、不落库。
   */
  draggingId: string | null
  /**
   * 面板是否因**真实拖动**被收起（§6.15）。
   *
   * 与 `dragging` 的分工：`dragging` 只管「进行中」；这个标记管「拖过之后的后遗症」——
   * 发生过位移的拖动，松手后面板**保持隐藏**，直到下一次显式选中（`setSelection`）
   * 才复位。没有它，松手瞬间 `dragging` 归 false 面板就会弹回来，而节点还停在
   * 拖后的位置上，视觉上面板「追着人跑」。
   * 纯展示态：不进撤销栈、不落库。
   */
  panelDismissed: boolean
  /** 拖动吸附的提示（参考线 + 间距读数，对账 #257）。纯展示态，见 `setSnapHints` */
  snapHints: SnapHints | null
  /**
   * 右键菜单（§4.1）。纯展示态：不进撤销栈、不落库。
   * 坐标是**屏幕坐标**（菜单浮层不随画布变换，与创作面板 §6.8 同理）。
   * `target` 决定菜单项：node = 节点菜单，canvas = 画布空白菜单。
   */
  menu: { x: number; y: number; target: { kind: 'node'; nodeId: string } | { kind: 'canvas' } } | null
  /**
   * 端点拖线在**空白处松手**弹出的可连接菜单（§6.14「空白松手菜单」）。
   *
   * 与右键菜单 `menu` 刻意分成两个字段：两者长得像，但**生命周期完全不同**——
   * 右键菜单要点外部 / Esc / 滚动才关，这个是指针一离开就关（§6.14），
   * 且锚点是「指针右侧 12px」而不是指针本身。合成一个字段就得分岔出
   * `kind` 两套关闭条件，读起来是省了、改起来必错。
   *
   * 坐标与 `menu` 同口径：**surface 局部屏幕坐标**（浮层不随画布变换）。
   * 纯展示态：不进撤销栈、不落库。
   */
  /**
   * 空白处松手后的「可连接菜单」。
   *
   * `also` = 这次拖拽**还要连的其它源**（多选「共有端点」拖出来的那些）。
   * 用户 2026-10-05 第 4 批：「框选多个节点新建节点然后连接，新建的节点只连接了一个上游」——
   * 根因就是 `setLinkMenu` 只记住了被拖的那一个，`also` 在这一步被丢掉。
   */
  linkMenu: {
    x: number
    y: number
    nodeId: string
    side: LinkSide
    portId?: string
    also?: string[]
    /**
     * **这次菜单是键盘打开的**（对账 #472）。
     *
     * 为什么要这个标记：键盘用户的焦点得真的**进到菜单里**（否则方向键还在画布上飞），
     * 而指针用户从拖线过来 —— 给他们自动抢焦点会平白多一圈焦点环，是看得见的变化。
     * 所以只对键盘这条路开焦点管理，指针那条路一字不动。
     */
    keyboard?: boolean
  } | null
  /** 正在重命名标题的节点（§4.1 右键「重命名」/ §4.3 单击标题） */
  renamingId: string | null
  /**
   * 撤销条（§6.12「底部撤销条保留 6 秒」）：删除等可撤销操作后弹出，
   * 提供「撤销 / 重做」入口。纯展示态：不进撤销栈、不落库，由 UI 侧计时自动清除。
   */
  undoBar: { id: string; text: string } | null
  /** Transient media / editor lightbox. See `CanvasLightboxState`. */
  lightbox: CanvasLightboxState | null
  /*
   * 原先这里还有 `rotate` / `annotate` 两个平行的瞬时态。2026-10-16 两个编辑器
   * （旋转与镜像、标注）都搬进灯箱之后它们就成了**谁都不写的死字段**——留着只会让
   * 下一个人以为「开编辑器」要改两处状态。两个模式的真相都收进上面那个 `lightbox`
   * 里（`rotateFor` / `annotateFor`），`getRotate` / `getAnnotate` 从它反推，对外
   * 的 API 名字一个没变。
   */
  /**
   * 文本编辑灯箱（产品文档 §6.7，用户 2026-09-21）：提示词正文的**大编辑框**。
   *
   * 与素材灯箱 `lightbox` 分开存，而不是合成一个联合类型：两者的**内容形态
   * 完全不同**（一个是图片 + 缩放平移，一个是文本框），共用字段只会让两边
   * 都多出一堆 `if`。但它们**互斥**——打开一个就关掉另一个，见 `openTextEditor`。
   *
   * 只存 nodeId：正文本身在 `graph` 里（编辑要走命令，进撤销栈），
   * 这里存一份副本就会出现「两份真相」。
   */
  textEditor: { nodeId: string } | null
  /** 正在为某个节点挑选新的上游；纯瞬态，不落库。 */
  upstreamPick: string | null
  selectionMode: 'single' | 'multi'
  /** 框选手势进行中：屏蔽 RF 临时单选状态，避免 HUD 闪现。 */
  selectionMarqueeActive: boolean
}

export interface CanvasStore extends AppStore<GraphSnapshot, Command> {
  /** 图语义版本；选中、视口、菜单和提示等瞬态不计入。 */
  getRevision?(): number
  setSelection(ids: string[]): void
  getSelection(): string[]
  setSelectionAsMulti(ids: string[]): void
  /** 拖动结束后选中节点，但保持创作面板关闭，避免松手时重建重面板。 */
  setSelectionAfterDrag(ids: string[]): void
  getSelectionMode(): 'single' | 'multi'
  setSelectionMarqueeActive(active: boolean): void
  isSelectionMarqueeActive(): boolean
  beginUpstreamPick(nodeId: string): void
  endUpstreamPick(): void
  getUpstreamPick(): string | null
  /** 选中连线（清空节点选择，二者互斥，§6.14） */
  setEdgeSelection(ids: string[]): void
  getEdgeSelection(): string[]
  setViewport(vp: Partial<Viewport>): void
  getViewport(): Viewport
  /** 当前画布可见区尺寸；纯运行时值，用于小地图与跨页面落点。 */
  setSurfaceSize(size: Size): void
  getSurfaceSize(): Size | null
  /** 只订阅视口变化；平移 / 缩放帧不唤醒全量的视图订阅者。 */
  subscribeViewport(listener: () => void): () => void
  /** 只订阅拖动开始 / 结束；开始拖动不唤醒整张画布。 */
  subscribeDragging(listener: () => void): () => void
  /** 测试与卸载时手动冲刷防抖持久化 */
  flush(): Promise<void>
  /**
   * 新节点默认尺寸的缩放档（项目偏好 #379 C5）。
   *
   * 只作用于**调用方没给尺寸**的 `node.create` —— 模板与显式指定尺寸的调用
   * （它们自带版面设计）一概不动。纯运行时值：不落库（来源是项目行）、不进撤销栈。
   */
  setNodeScale(factor: number): void
  /**
   * 从持久化读回后整体替换图（非用户操作：不进撤销栈、不触发持久化）。
   * 由 CanvasPage 在挂载时按 projectId 从 IndexedDB 调用。
   */
  hydrate(snapshot: GraphSnapshot): void
  /** 弹出瞬时提示（弱提示）；不落库、不进撤销栈。`tone='error'` 只影响无障碍播报强度（§4.5） */
  notify(text: string, tone?: NoticeTone): void
  getNotice(): { id: string; text: string; tone: NoticeTone } | null
  /** 关闭提示（当前条不是预期的 id 时忽略，避免竞态误关新提示） */
  clearNotice(id?: string): void
  /** 弹出撤销条（§6.12：删除等可撤销操作后提供「撤销 / 重做」入口） */
  showUndoBar(text: string): void
  getUndoBar(): { id: string; text: string } | null
  /** 关闭撤销条（当前条不是预期的 id 时忽略，避免竞态误关新条） */
  clearUndoBar(id?: string): void
  /** 拖动进行中（§6.15：拖动期间隐藏创作参数面板）；`id` = 正在拖的那个节点 */
  setDragging(on: boolean, id?: string | null): void
  /** 正在被拖的节点 id（没有在拖就是 null） */
  getDraggingId(): string | null
  isDragging(): boolean
  /**
   * 拖动收尾（§6.15）：发生过位移的拖动，松手后面板保持隐藏，直到下一次显式选中。
   * 由 useNodeDrag 在 pointerup 时调用；普通单击（未移动）不调用，面板照常出现。
   */
  setPanelDismissed(on: boolean): void
  isPanelDismissed(): boolean
  /**
   * 拖动吸附的**参考线与间距读数**（对账 #257）。
   *
   * 纯展示态：不进撤销栈、不落库，拖动一结束（`node.move` 的 `end` 阶段）就清空。
   * 只放"画什么"（线 + 数字），不放"位移"——位移是命令层的事（见 `domain/.../snap.ts`）。
   */
  setSnapHints(hints: SnapHints | null): void
  getSnapHints(): SnapHints | null
  /** 打开右键菜单（§4.1）；坐标是屏幕坐标 */
  setMenu(
    x: number,
    y: number,
    target: { kind: 'node'; nodeId: string } | { kind: 'canvas' },
  ): void
  /** 关闭右键菜单（§4.1：Esc / 空白单击 / 滚动 / 平移时） */
  closeMenu(): void
  getMenu(): CanvasState['menu']
  /**
   * 打开连线菜单（§6.14「空白松手菜单」）：端点拖线在空白处松手时，
   * 于指针右侧 12px 打开。`side` 是被拖的那一端（output → 找下游）。
   */
  setLinkMenu(
    x: number,
    y: number,
    nodeId: string,
    side: LinkSide,
    portId?: string,
    also?: readonly string[],
    /** 键盘打开时为 true（菜单自己会把焦点收进去；指针那条路不传） */
    keyboard?: boolean,
  ): void
  closeLinkMenu(): void
  getLinkMenu(): CanvasState['linkMenu']
  /** 进入重命名态（§4.1 右键「重命名」/ §4.3 单击标题） */
  beginRename(nodeId: string): void
  endRename(): void
    getRenamingId(): string | null
    /** 打开 / 关闭素材灯箱（§6.17）；只存 hash，本体由灯箱自己按 hash 读回 */
  /**
   * 打开素材灯箱。
   *
   * `compareWith`（可选）：**显式指定「跟哪张比」**。不传时灯箱会自己去产物节点上找
   * `data.compareWith`（融合那条链就是这么配对的，见 `LightboxLayer`）。
   * 对比节点传它 —— 那两张图分别来自两个不同的上游节点，节点上没有 `compareWith` 可读。
   */
  openLightbox: (
    assetHash: string,
    opts?: { toneFor?: string; compareWith?: string; compareKind?: 'result' | 'pair'; sourceNodeId?: string; sourceRect?: LightboxSourceRectSnapshot },
  ) => void
  /** 打开多选灯箱；只收集有素材的图片 / 视频节点。 */
  openLightboxGallery: (nodeIds: readonly string[], opts?: { sourceRect?: LightboxSourceRectSnapshot }) => void
  /** 在多选灯箱里切上一张 / 下一张（会循环）。普通素材灯箱下无操作。 */
  navigateLightbox: (delta: number) => void
  /** 多选灯箱：直接跳到指定缩略图。 */
  selectLightboxIndex: (index: number) => void
  /**
   * 以框选模式打开灯箱（用户口径：在素材灯箱里框选局部图）。
   *
   * `plain: true` = **裁剪**（按框原样切一块、不写选区上下文，对账 #553）；
   * 不给 = **提取选区**（外扩一圈 + 写上下文，能融回原图）。
   */
  openCropLightbox: (nodeId: string, opts?: { plain?: boolean; sourceRect?: LightboxSourceRectSnapshot }) => void
  openFaceLightbox: (nodeId: string, opts?: { sourceRect?: LightboxSourceRectSnapshot }) => void
  closeLightbox: () => void
  getLightbox: () => CanvasLightboxState | null
  /**
   * 打开 / 关闭「旋转与镜像」编辑（第 10 条）。
   *
   * ⚠️ 2026-10-16 起**它就是「开灯箱 + 进旋转模式」**（原来是一个独立的全屏层，
   * 与灯箱互斥）。名字与调用点保持不变，换的是落点 —— 工具条与预览现在住在灯箱里。
   */
  openRotateEditor: (nodeId: string, opts?: { sourceRect?: LightboxSourceRectSnapshot }) => void
  closeRotateEditor: () => void
  getRotate: () => { nodeId: string } | null
  /**
   * 打开 / 关闭「标注」编辑（第 10 条）。
   *
   * ⚠️ 2026-10-16 起与旋转同一条落点：**它就是「开灯箱 + 进标注模式」**。
   * 名字与调用点不变，换的是落点 —— 画笔 / 矩形 / 文字那套工具条现在住在灯箱里，
   * 于是它天然继承了灯箱的**滚轮缩放 / 中键拖动平移**（用户要的「交互不变」）。
   */
  openAnnotateEditor: (nodeId: string, opts?: { sourceRect?: LightboxSourceRectSnapshot }) => void
  closeAnnotateEditor: () => void
  getAnnotate: () => { nodeId: string } | null
  /** 打开 / 关闭文本编辑灯箱（§6.7）。与素材灯箱互斥 */
  openTextEditor: (nodeId: string) => void
  closeTextEditor: () => void
  getTextEditor: () => { nodeId: string } | null
  /**
   * 开启一次多步事务（架构 §5.5）：开启后到 endPlan() 之间的所有命令
   * 合并进同一个撤销单元——整次拓扑生成只占一步撤销。
   */
  beginPlan(planId: string, label: string): void
  endPlan(): void
  dispose(): void
}

/**
 * 这几张表的写入**不等防抖**，合并完立即冲刷。
 *
 * 只有 `assets`：节点拿到 `assetHash` 的那一刻 UI 就要按 hash 去读素材画出来，
 * 而 `useAsset` 只认 IndexedDB（内存里没有第二份）。素材若跟着 800ms 防抖走，
 * 就有一段**固定空窗**——用户上传完先看到空白节点；批量连传时每张的 SHA-1 /
 * 解码还会占住主线程，把防抖计时器一并推迟，空窗会长到「看起来没传上去」。
 *
 * 素材是**内容寻址的幂等 upsert**（id = 内容哈希），提前写没有副作用，
 * 故让它插队是安全的。其余表（nodes/edges/…）仍走防抖——它们写得很频繁
 * （拖动每一次指针移动都是一次 `node.move`），逐次落库才是真的卡。
 */
const URGENT_TABLES: ReadonlySet<TableName> = new Set<TableName>(['assets'])

function isUrgent(p: PersistPlan): boolean {
  return (
    p.upserts.some((u) => URGENT_TABLES.has(u.table)) ||
    p.deletes.some((d) => URGENT_TABLES.has(d.table))
  )
}

/** 持久化器：把 PersistPlan 按 800ms 防抖合并后写入 platform.storage */
function createPersister(platform: PlatformKit, debounceMs: number) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending: PersistPlan = { tables: [], upserts: [], deletes: [] }
  /**
   * 冲刷**串行链**：素材插队会与被合并的其它表并发写同一批表，
   * 串起来保证「后一次看到的 pending 一定包含前一次之后的新改动」，不会交错丢写。
   */
  let chain: Promise<void> = Promise.resolve()

  const merge = (p: PersistPlan) => {
    for (const u of p.upserts) {
      /**
       * ★★ **同一行"后写覆盖先写"必须跨批次也成立**（2026-10-12 实修）。
       *
       * 落库器把一批待写操作**先全部 upsert、再全部 delete**。于是"删掉节点 → 800ms 防抖窗口内
       * 按 Ctrl+Z 撤销"这一串会攒成 `pending = [upsert(恢复的行), delete(那次删除)]` ⇒
       * **删在后面** ⇒ 内存里节点好好的、**库里那行没了** —— 刷新一次就真丢（数据丢失，不是显示问题）。
       * 修法：合并新计划时让**后来的操作把先前的相反操作抵消掉**（按 id 对消，与 `writeOnce`
       * 自己"先 upsert 后 delete"的语义一致 —— 单个计划内部不会出现同一行的先删后写）。
       */
      const upsertIds = new Set(u.rows.map((r) => r.id))
      pending.deletes = pending.deletes
        .map((d) => (d.table === u.table ? { ...d, ids: d.ids.filter((id) => !upsertIds.has(id)) } : d))
        .filter((d) => d.ids.length > 0)
      const found = pending.upserts.find((x) => x.table === u.table)
      if (found) found.rows.push(...u.rows)
      else pending.upserts.push({ table: u.table, rows: [...u.rows] })
    }
    for (const d of p.deletes) {
      // 反过来：后到的删除要把先前排队的那几行丢掉（同一行不能让"先写后删"翻回去）
      const delIds = new Set(d.ids)
      pending.upserts = pending.upserts
        .map((u) => (u.table === d.table ? { ...u, rows: u.rows.filter((r) => !delIds.has(r.id)) } : u))
        .filter((u) => u.rows.length > 0)
      const found = pending.deletes.find((x) => x.table === d.table)
      if (found) found.ids.push(...d.ids)
      else pending.deletes.push({ table: d.table, ids: [...d.ids] })
    }
    pending.tables = [...new Set([...pending.tables, ...p.tables])]
  }

  /** 真正写一次：取走当前 pending 并落库；失败恢复本批并把错误交给 flush 调用者。 */
  const writeOnce = async (): Promise<unknown | null> => {
    const plan = pending
    pending = { tables: [], upserts: [], deletes: [] }
    if (!plan.upserts.length && !plan.deletes.length) return null
    /** 素材行：**落库成功后**再镜像到素材文件夹（把写盘塞进 DB 事务里是错的语义） */
    const assetRows: Row[] = []
    const freshThumbs = new Map<string, Uint8Array>()
    for (const upsert of plan.upserts) {
      if (upsert.table !== 'assets') continue
      for (const row of upsert.rows) {
        if (!needsThumb(row)) continue
        const thumb = await ensureFreshDisplayThumb(row.id)
        if (thumb) freshThumbs.set(row.id, new Uint8Array(await thumb.arrayBuffer()))
      }
    }
    try {
      await platform.storage.transaction(plan.tables as TableName[], async (tx) => {
        for (const u of plan.upserts) {
          const rows =
            u.table === 'assets'
              ? u.rows.map((row) =>
                  freshThumbs.has(row.id) ? { ...row, thumb: freshThumbs.get(row.id) } : row,
                )
              : u.rows
          await tx.bulkPut(u.table, rows as never)
          if (u.table === 'assets') assetRows.push(...rows)
        }
        for (const d of plan.deletes) for (const id of d.ids) await tx.delete(d.table, id)
      })
    } catch (err) {
      /**
       * 普通交互仍然不抛：这里会把失败标记在 pendingFlushError，
       * UI / Agent 在需要持久化屏障时显式等待并抛出。
       */
      console.error('[persist] flush failed', err)
      // 失败期间可能又来了新改动。先恢复旧批，再合并新批，保持“后写覆盖先写”。
      const newer = pending
      pending = { tables: [], upserts: [], deletes: [] }
      merge(plan)
      merge(newer)
      return err
    }
    if (assetRows.length > 0) {
      /**
       * 落库之后**顺手补一张缩略图**（对账 #232）—— 刻意**不 await**：
       * 这一行的字节刚在手上，而画布节点只显示约 240px；不补的话，每次打开项目都要按原图解码
       * （一张 4K 图 ≈ 33MB，几十张就是 GB 级）。
       *
       * 这里是**所有素材行的唯一落库出口**（用户导入与模型产物都走它），所以在这里补一次就全覆盖；
       * 生成在限流槽里排队（同时最多 2 张），一次导入几百张也不会把前台压垮。
       * 补失败什么都不做 —— 缩略图是优化，不是功能。
       */
      for (const row of assetRows) {
        const blob = rowBytesBlob(row)
        if (!blob) continue
        if (needsThumb(row)) void ensureAssetThumb(platform, row, blob)
        if (needsPreview(row)) void ensureAssetPreview(platform, row, blob)
      }
    }
    return null
  }

  const flush = (): Promise<void> => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    const run = async () => {
      const error = await writeOnce()
      if (error) throw error
    }
    const result = chain.then(run, run)
    // 单次失败只反馈给这次调用者，不能让后续持久化链永久 rejected。
    chain = result.catch(() => undefined)
    return result
  }

  const schedule = (p: PersistPlan) => {
    merge(p)
    // 素材插队：立刻把已合并的一切（含本条）落库，不再排 800ms
    if (isUrgent(p)) {
      void flush().catch(() => undefined)
      return
    }
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void flush().catch(() => undefined), debounceMs)
  }

  return { schedule, flush }
}

export function createCanvasStore(opts: CanvasStoreOptions): CanvasStore {
  const initialGraph: GraphSnapshot =
    opts.initial ?? { projectId: opts.projectId, nodes: [], edges: [] }
  const persister = createPersister(opts.platform, opts.debounceMs ?? 800)

  // zustand vanilla store（不依赖 React，可在 node 下单测）
  const store = createVanillaStore<CanvasState>(() => ({
    graph: initialGraph,
    undoStack: [],
    redoStack: [],
    selection: [],
    selectedEdgeIds: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    notice: null,
    dragging: false,
    draggingId: null,
    panelDismissed: false,
    snapHints: null,
    menu: null,
    linkMenu: null,
    renamingId: null,
    undoBar: null,
    lightbox: null,
    textEditor: null,
    upstreamPick: null,
    selectionMode: 'single',
    selectionMarqueeActive: false,
  }))

  const semanticListeners = new Set<() => void>()
  const viewportListeners = new Set<() => void>()
  const draggingListeners = new Set<() => void>()
  let viewportUpdate = false
  let draggingUpdate = false

  /**
   * 视口是每帧变化的高频值。把它从 vanilla store 的全量订阅里拆出来，
   * 否则一次平移会唤醒整张图、全部 NodeFrame 和所有面板订阅者；
   * 带 150 张真实缩略图的 300/500 画布会因此出现 90–120ms 长帧。
   */
  store.subscribe((state, previous) => {
    if (viewportUpdate) {
      if (state.viewport === previous.viewport) return
      for (const listener of viewportListeners) listener()
      return
    }
    if (draggingUpdate) {
      if (
        state.dragging === previous.dragging &&
        state.draggingId === previous.draggingId
      ) {
        return
      }
      for (const listener of draggingListeners) listener()
      return
    }
    for (const listener of semanticListeners) listener()
  })

  // 当前进行中的多步事务（拓扑生成）：非 null 时，所有命令都合并进同一个撤销单元
  let activePlan: { planId: string; label: string } | null = null

  /**
   * 新节点默认尺寸的缩放系数（项目偏好 #379 C5 的「新节点默认尺寸」档）。
   *
   * 为什么在 `dispatch` 这一处注入，而不是去改十来个建节点入口：
   * 入口每多一个就漏一次 —— 这个仓库在"新建节点默认配方"上正是这么栽过一次
   * （当年三个入口只有一个带默认值，见 `createNodeWithDefaults` 的文件注释）。
   * 收在命令进入 reducer 之前，任何新入口自动继承。
   */
  let nodeScale = 1
  let surfaceSize: Size | null = null

  function dispatch(cmd: Command, txOverride?: TransactionBoundary): CommandResult {
    /** 只在"调用方没给尺寸"时补：显式尺寸是调用方的版面决定，不许被偏好改掉 */
    const effective: Command =
      cmd.kind === 'node.create' && cmd.size === undefined && nodeScale !== 1
        ? { ...cmd, size: scaledNodeSize(cmd.type, nodeScale) }
        : cmd
    const { result, next } = reduce(effective, store.getState().graph)
    // 事务边界可由调用方覆盖（runEngine 的 multi-step 计划），缺省用命令自带边界
    const t: TransactionBoundary = txOverride ?? result.transaction
    store.setState({ graph: next })

    if (t.mode !== 'silent') {
      const key =
        t.mode === 'multi-step'
          ? t.planId
          : t.mode === 'coalesce'
            ? t.groupId
            : (activePlan?.planId ?? createId('undo'))
      const label = t.mode === 'standalone' && activePlan ? activePlan.label : t.label
      const mergeable = t.mode === 'coalesce' || t.mode === 'multi-step' || activePlan !== null

      store.setState((s) => {
        const stacks = s.undoStack
        const last = stacks[stacks.length - 1]
        if (mergeable && last && last.key === key) {
          const updated = stacks.slice()
          updated[updated.length - 1] = {
            ...last,
            forward: [...last.forward, ...result.patches],
            inverse: [...last.inverse, ...result.inverse],
          }
          return { undoStack: updated, redoStack: [] }
        }
        const group: UndoGroup = { key, label, forward: result.patches, inverse: result.inverse }
        return { undoStack: [...stacks, group], redoStack: [] }
      })
    }

    persister.schedule(result.persist)
    return { ...result, transaction: t }
  }

  function undo() {
    const s = store.getState()
    if (!s.undoStack.length) return
    store.setState((st) => {
      const stacks = st.undoStack.slice()
      const group = stacks.pop()!
      const nextGraph = applyGraphPatches(st.graph, [...group.inverse].reverse())
      persister.schedule(toPersistPlan(group.inverse, nextGraph))
      return { graph: nextGraph, undoStack: stacks, redoStack: [...st.redoStack, group] }
    })
  }

  function redo() {
    const s = store.getState()
    if (!s.redoStack.length) return
    store.setState((st) => {
      const stacks = st.redoStack.slice()
      const group = stacks.pop()!
      const nextGraph = applyGraphPatches(st.graph, group.forward)
      persister.schedule(toPersistPlan(group.forward, nextGraph))
      return { graph: nextGraph, redoStack: stacks, undoStack: [...st.undoStack, group] }
    })
  }

  return {
    workbench: 'canvas',
    getSnapshot: () => store.getState().graph,
    getRevision: () => graphRevisionOf(store.getState().graph),
    dispatch,
    setNodeScale: (factor) => {
      nodeScale = Number.isFinite(factor) && factor > 0 ? factor : 1
    },
    undo,
    redo,
    canUndo: () => store.getState().undoStack.length > 0,
    canRedo: () => store.getState().redoStack.length > 0,
    subscribe: (listener) => {
      semanticListeners.add(listener)
      return () => {
        semanticListeners.delete(listener)
      }
    },
    subscribeViewport: (listener) => {
      viewportListeners.add(listener)
      return () => {
        viewportListeners.delete(listener)
      }
    },
    subscribeDragging: (listener) => {
      draggingListeners.add(listener)
      return () => {
        draggingListeners.delete(listener)
      }
    },
    // 节点选择与连线选择互斥（§6.14 / §6.15）：选节点即清空连线选择，反之亦然
    setSelection: (ids) =>
      store.setState({ selection: ids, selectionMode: 'single', selectedEdgeIds: [], panelDismissed: false }),
    setSelectionAsMulti: (ids) =>
      store.setState({ selection: ids, selectionMode: 'multi', selectedEdgeIds: [], panelDismissed: false }),
    setSelectionAfterDrag: (ids) =>
      store.setState({ selection: ids, selectionMode: ids.length > 1 ? 'multi' : 'single', selectedEdgeIds: [], panelDismissed: true }),
    getSelection: () => store.getState().selection,
    getSelectionMode: () => store.getState().selectionMode,
    setSelectionMarqueeActive: (active) => store.setState({ selectionMarqueeActive: active }),
    isSelectionMarqueeActive: () => store.getState().selectionMarqueeActive,
    beginUpstreamPick: (nodeId) => store.setState({ upstreamPick: nodeId }),
    endUpstreamPick: () => store.setState({ upstreamPick: null }),
    getUpstreamPick: () => store.getState().upstreamPick,
    setEdgeSelection: (ids) => store.setState({ selectedEdgeIds: ids, selection: [], selectionMode: 'single' }),
    getEdgeSelection: () => store.getState().selectedEdgeIds,
    setViewport: (vp) => {
      viewportUpdate = true
      try {
        store.setState((s) => ({
        // 缩放统一在此 clamp 到 10% – 500%（产品文档 §6.3），避免任何调用方绕过
        viewport: { ...s.viewport, ...vp, zoom: clampZoom(vp.zoom ?? s.viewport.zoom) },
        }))
      } finally {
        viewportUpdate = false
      }
    },
    getViewport: () => store.getState().viewport,
    setSurfaceSize: (size) => {
      surfaceSize = {
        w: Math.max(0, size.w),
        h: Math.max(0, size.h),
      }
    },
    getSurfaceSize: () => surfaceSize,
    flush: () => persister.flush(),
    hydrate: (snapshot) => {
      snapshot = retireCanvasDispatchers(snapshot)
      store.setState({ graph: snapshot })
    },
    notify: (text, tone = 'info') => {
      store.setState({ notice: { id: createId('notice'), text, tone } })
    },
    getNotice: () => store.getState().notice,
    clearNotice: (id) => {
      store.setState((s) => (id && s.notice?.id !== id ? {} : { notice: null }))
    },
    /** 弹出撤销条（§6.12「底部撤销条保留 6 秒」）；不落库、不进撤销栈 */
    showUndoBar: (text) => {
      store.setState({ undoBar: { id: createId('undobar'), text } })
    },
    getUndoBar: () => store.getState().undoBar,
    /** 关闭撤销条（当前条不是预期的 id 时忽略，避免竞态误关新条） */
    clearUndoBar: (id) => {
      store.setState((s) => (id && s.undoBar?.id !== id ? {} : { undoBar: null }))
    },
    setDragging: (on, id) => {
      const current = store.getState()
      const nextId = on ? id ?? null : null
      if (current.dragging === on && current.draggingId === nextId) return
      if (on) {
        draggingUpdate = true
        try {
          store.setState({ dragging: true, draggingId: nextId })
        } finally {
          draggingUpdate = false
        }
        return
      }
      store.setState({ dragging: false, draggingId: null })
      for (const listener of draggingListeners) listener()
    },
    isDragging: () => store.getState().dragging,
    getDraggingId: () => store.getState().draggingId,
    setPanelDismissed: (on) => store.setState({ panelDismissed: on }),
    isPanelDismissed: () => store.getState().panelDismissed,
    setSnapHints: (hints) => store.setState({ snapHints: hints }),
    getSnapHints: () => store.getState().snapHints,
    setMenu: (x, y, target) => store.setState({ menu: { x, y, target } }),
    closeMenu: () => store.setState({ menu: null }),
    getMenu: () => store.getState().menu,
    setLinkMenu: (x, y, nodeId, side, portId, also, keyboard) =>
      // 拖线期间与拖线结束到菜单关闭期间，创作面板保持隐藏（§6.14「拖线状态」）。
      // 复用 panelDismissed：它本来就表达「这次交互不弹面板，等下一次显式选中」。
      store.setState({
        linkMenu: {
          x,
          y,
          nodeId,
          side,
          portId,
          ...(also?.length ? { also: [...also] } : {}),
          ...(keyboard ? { keyboard: true } : {}),
        },
        menu: null,
        panelDismissed: true,
      }),
    closeLinkMenu: () => store.setState({ linkMenu: null }),
    getLinkMenu: () => store.getState().linkMenu,
    beginRename: (nodeId) => store.setState({ renamingId: nodeId, panelDismissed: true }),
    endRename: () => store.setState({ renamingId: null }),
    getRenamingId: () => store.getState().renamingId,
    openLightbox: (assetHash, opts) =>
      store.setState({
        lightbox: {
          assetHash,
          ...(opts?.sourceNodeId ? { sourceNodeId: opts.sourceNodeId } : {}),
          ...(opts?.sourceRect ? { sourceRect: opts.sourceRect } : {}),
          ...(opts?.toneFor ? { toneFor: opts.toneFor } : {}),
          ...(opts?.compareWith ? { compareWith: opts.compareWith } : {}),
          ...(opts?.compareKind ? { compareKind: opts.compareKind } : {}),
        },
        textEditor: null,
    upstreamPick: null,
        menu: null,
      }),
    openLightboxGallery: (nodeIds, opts) => {
      const ids = new Set(nodeIds)
      const gallery = store
        .getState()
        .graph.nodes.filter((node) => ids.has(node.id))
        .flatMap((node) => {
          const hash = (node.data as { assetHash?: unknown }).assetHash
          return typeof hash === 'string' && hash
            ? [{ assetHash: hash, nodeId: node.id, title: node.title || '未命名素材' }]
            : []
        })
      const first = gallery[0]
      if (!first) return
      store.setState({
        lightbox: {
          assetHash: first.assetHash,
          sourceNodeId: first.nodeId,
          ...(opts?.sourceRect ? { sourceRect: opts.sourceRect } : {}),
          gallery,
          galleryIndex: 0,
        },
        textEditor: null,
    upstreamPick: null,
        menu: null,
      })
    },
    navigateLightbox: (delta) => {
      const lightbox = store.getState().lightbox
      if (!lightbox?.gallery?.length || !Number.isFinite(delta)) return
      const current = lightbox.galleryIndex ?? 0
      const index =
        ((Math.trunc(current + delta) % lightbox.gallery.length) + lightbox.gallery.length) %
        lightbox.gallery.length
      const next = lightbox.gallery[index]
      if (!next) return
      store.setState({
        lightbox: { ...lightbox, assetHash: next.assetHash, sourceNodeId: next.nodeId, galleryIndex: index },
      })
    },
    selectLightboxIndex: (index) => {
      const lightbox = store.getState().lightbox
      if (!lightbox?.gallery?.length || !Number.isInteger(index)) return
      if (index < 0 || index >= lightbox.gallery.length) return
      const next = lightbox.gallery[index]
      if (!next) return
      store.setState({
        lightbox: { ...lightbox, assetHash: next.assetHash, sourceNodeId: next.nodeId, galleryIndex: index },
      })
    },
    openCropLightbox: (nodeId, opts) => {
      const node = store.getState().graph.nodes.find((n) => n.id === nodeId)
      const hash = (node?.data as { assetHash?: string } | undefined)?.assetHash
      if (!hash) return
      store.setState({
        lightbox: {
          assetHash: hash,
          sourceNodeId: nodeId,
          cropFor: nodeId,
          ...(opts?.plain ? { cropPlain: true } : {}),
          ...(opts?.sourceRect ? { sourceRect: opts.sourceRect } : {}),
        },
        textEditor: null,
    upstreamPick: null,
        menu: null,
      })
    },
    /**
     * 「给情绪调节框脸」：自动识别认不出来时由面板开。
     *
     * 与「提取选区」共用同一套框选交互，但**确认后不建任何节点** —— 只把这个框
     * 写进该节点的 `data.faceBox`（见 `LightboxLayer`）。
     */
    openFaceLightbox: (nodeId, opts) => {
      const node = store.getState().graph.nodes.find((n) => n.id === nodeId)
      const hash = (node?.data as { assetHash?: string } | undefined)?.assetHash
      if (!hash) return
      store.setState({
        lightbox: {
          assetHash: hash,
          sourceNodeId: nodeId,
          faceFor: nodeId,
          ...(opts?.sourceRect ? { sourceRect: opts.sourceRect } : {}),
        },
        textEditor: null,
    upstreamPick: null,
        menu: null,
      })
    },
    closeLightbox: () => store.setState({ lightbox: null }),
    getLightbox: () => store.getState().lightbox,
    /**
     * 「旋转与镜像」= **开灯箱 + 进旋转模式**（2026-10-16 搬进灯箱，见 `openRotateEditor` 的说明）。
     *
     * 只带 `lightbox` 这一个状态：不再单独维护 `rotate`，否则「灯箱关掉了但 rotate 还挂着」
     * 会留下一个看不见却生效的模式。`getRotate` 从灯箱反推，对外 API 不变。
     */
    openRotateEditor: (nodeId, opts) => {
      const node = store.getState().graph.nodes.find((n) => n.id === nodeId)
      const hash = (node?.data as { assetHash?: string } | undefined)?.assetHash
      /** 没图的节点没有可旋转的东西：不打开，而不是开一个空灯箱 */
      if (!hash) return
      store.setState({
        lightbox: {
          assetHash: hash,
          sourceNodeId: nodeId,
          rotateFor: nodeId,
          ...(opts?.sourceRect ? { sourceRect: opts.sourceRect } : {}),
        },
        textEditor: null,
    upstreamPick: null,
        menu: null,
      })
    },
    closeRotateEditor: () => store.setState({ lightbox: null }),
    getRotate: () => {
      const lb = store.getState().lightbox
      return lb?.rotateFor ? { nodeId: lb.rotateFor } : null
    },
    /**
     * 「标注」= **开灯箱 + 进标注模式**（2026-10-16 搬进灯箱，见上面 `lightbox` 的说明）。
     *
     * 与 `openRotateEditor` 逐字同构：没图的节点不打开（而不是开一个空灯箱在那儿画空气）。
     */
    openAnnotateEditor: (nodeId, opts) => {
      const node = store.getState().graph.nodes.find((n) => n.id === nodeId)
      const hash = (node?.data as { assetHash?: string } | undefined)?.assetHash
      if (!hash) return
      store.setState({
        lightbox: {
          assetHash: hash,
          sourceNodeId: nodeId,
          annotateFor: nodeId,
          ...(opts?.sourceRect ? { sourceRect: opts.sourceRect } : {}),
        },
        textEditor: null,
    upstreamPick: null,
        menu: null,
      })
    },
    closeAnnotateEditor: () => store.setState({ lightbox: null }),
    getAnnotate: () => {
      const lb = store.getState().lightbox
      return lb?.annotateFor ? { nodeId: lb.annotateFor } : null
    },
    /* 与素材灯箱互斥：同一个屏幕位置不可能同时看图和改字，两个都开着只会互相盖住 */
    openTextEditor: (nodeId) =>
      store.setState({ textEditor: { nodeId }, lightbox: null, menu: null }),
    closeTextEditor: () => store.setState({ textEditor: null }),
    getTextEditor: () => store.getState().textEditor,
    beginPlan: (planId, label) => {
      activePlan = { planId, label }
    },
    endPlan: () => {
      activePlan = null
    },
    dispose: () => void persister.flush().catch(() => undefined),
  }
}
