import type { Rect, Size } from '../geometry/rect'
import { toWorldRect, type NodeLike } from '../geometry/coords'
import {
  CONTAINER_GAP,
  CONTAINER_HEADER,
  CONTAINER_PADDING,
  GROUP_PADDING_TOP,
  PACKED_CELL,
  PACKED_MAX_COLUMNS,
  NODE_MINIMUMS,
} from './constants'

export interface PackResult {
  columns: number
  rows: number
  cellSize: Size
  /** 外部容器尺寸 = 内容 + 四边等距内边距（空容器 = 类型最小尺寸） */
  containerMin: Size
  /** 每个单元的 local 坐标，行优先 */
  positions: { x: number; y: number }[]
}

/**
 * 组的贴合尺寸（用户 2026-10-06 第 14 批第 1 条：**打组 = 一块背景板**）。
 *
 * 与批量的"网格贴合"（`containerMinSize`）刻意分开：
 * - **批量**：子节点进网格（固定 200×160 单元），尺寸由列数 / 行数算；
 * - **分组**：子节点**保持它们在画布上的位置与尺寸**（不重排、不缩放、不吸附），
 *   所以尺寸只能由它们的**实际矩形并集**算：包围盒 + 四边等距 `CONTAINER_PADDING`。
 *
 * 空组回落到类型最小尺寸（`NODE_MINIMUMS.group`）—— 一块空背景板也得有地方站。
 */
export function groupFitSize(
  children: readonly { x: number; y: number; w: number; h: number }[],
  type: 'group' | 'batch' = 'group',
): Size {
  if (children.length === 0) return { ...NODE_MINIMUMS[type] }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const c of children) {
    minX = Math.min(minX, c.x)
    minY = Math.min(minY, c.y)
    maxX = Math.max(maxX, c.x + c.w)
    maxY = Math.max(maxY, c.y + c.h)
  }
  const padTop = type === 'group' ? GROUP_PADDING_TOP : CONTAINER_PADDING
  return {
    w: Math.max(NODE_MINIMUMS[type].w, Math.ceil(maxX - minX + CONTAINER_PADDING * 2)),
    h: Math.max(NODE_MINIMUMS[type].h, Math.ceil(maxY - minY + padTop + CONTAINER_PADDING)),
  }
}

/**
 * 分组 / 批量的 3×3 行优先打包（产品文档 §6.11）。
 * 单元固定 200×160（5:4），间距 16，内边距 20；
 * **外部容器尺寸 = 内容包围盒 + 四边等距的 20px**。
 *
 * ⚠️ 这里曾经"归一为 5:4"（把容器撑到 5:4，内容挂在左上角）。用户 2026-10-06
 * 第 13 批第 7 条报掉的就是它：「节点素材进入批量节点的时候批量节点没有自适应，
 * **下方空出很多位置**」——2 个单元（2×200+16 = 416 宽、160 高）被撑成 456×365，
 * 下方实测空 **183px**。容器是"装东西的框"，就该**贴住内容**；
 * 单元自身的 5:4 不受影响（那才是文档要的"单元 5:4"）。
 */
export function packContainerChildren(
  childCount: number,
  minContainer?: Size,
  reserveTitleRow = false,
): PackResult {
  const count = Math.max(0, Math.floor(childCount))
  const columns = count === 0 ? 0 : Math.min(count, PACKED_MAX_COLUMNS)
  const rows = count === 0 ? 0 : Math.ceil(count / PACKED_MAX_COLUMNS)
  const titleRow = reserveTitleRow ? CONTAINER_HEADER : 0

  const positions: { x: number; y: number }[] = []
  for (let i = 0; i < count; i += 1) {
    const col = i % PACKED_MAX_COLUMNS
    const row = Math.floor(i / PACKED_MAX_COLUMNS)
    positions.push({
      x: CONTAINER_PADDING + col * (PACKED_CELL.w + CONTAINER_GAP),
      y: CONTAINER_PADDING + titleRow + row * (PACKED_CELL.h + titleRow + CONTAINER_GAP),
    })
  }

  const contentW = columns === 0 ? 0 : columns * PACKED_CELL.w + (columns - 1) * CONTAINER_GAP
  const contentH =
    rows === 0
      ? 0
      : rows * (PACKED_CELL.h + titleRow) + (rows - 1) * CONTAINER_GAP
  const needed: Size = {
    w: contentW + CONTAINER_PADDING * 2,
    h: contentH + CONTAINER_PADDING * 2,
  }

  const base = minContainer ?? (count === 0 ? NODE_MINIMUMS.group : { w: 0, h: 0 })
  /**
   * 贴住内容：四边各留 `CONTAINER_PADDING`，不额外撑高、不额外撑宽。
   * 空容器仍用类型最小尺寸（240×192）——那是"空态文案"的落位尺寸。
   */
  const containerMin: Size = {
    w: Math.max(needed.w, base.w),
    h: Math.max(needed.h, base.h),
  }

  return { columns, rows, cellSize: { ...PACKED_CELL }, containerMin, positions }
}

/** 第 index 个单元在容器内的 local 坐标（3×3 行优先）；与 packContainerChildren 同一套数学 */
export function packedCellAt(index: number, reserveTitleRow = true): { x: number; y: number } {
  const i = Math.max(0, Math.floor(index))
  const col = i % PACKED_MAX_COLUMNS
  const row = Math.floor(i / PACKED_MAX_COLUMNS)
  const titleRow = reserveTitleRow ? CONTAINER_HEADER : 0
  return {
    x: CONTAINER_PADDING + col * (PACKED_CELL.w + CONTAINER_GAP),
    y: CONTAINER_PADDING + titleRow + row * (PACKED_CELL.h + titleRow + CONTAINER_GAP),
  }
}

/**
 * 容器的动态最小尺寸（§6.11「尺寸」）：**= 内容 + 四边等距内边距**。
 *
 * 拖缩小手柄时停在这里（拖不动为止）——用户 2026-10-06 第 13 批第 7 条要的
 * 「保持四周的边距」就是它：再往里拖就会**遮住子节点**（子节点坐标以容器左上角
 * 为原点，右 / 下缩过去必然压住它们）。
 */
export function packedMinSize(childCount: number): Size {
  return packContainerChildren(childCount, undefined, true).containerMin
}

/** 外部容器尺寸（空容器 = 类型最小尺寸，有内容 = 内容 + 四边等距） */
export function containerMinSize(type: 'group' | 'batch', childCount: number): Size {
  const { containerMin } = packContainerChildren(
    childCount,
    NODE_MINIMUMS[type],
    type === 'batch',
  )
  return containerMin
}

/**
 * 容器当前的**等比放大系数**（用户第 15 批 #335-①）。
 *
 * 用户原话：「随时随地都要保持里面子容器和边缘的留白规则，一直保持那个数值的留白，
 * 如果放大批量节点的话，里面的子节点和素材同步放大，这样才能保持规则」。
 * ⇒ 拉大容器不能只是"多出一圈空白"，而要让**单元 + 素材 + 留白一起等比放大**，
 * 留白的**比例**才恒定。返回 `1` 表示"正好等于基准网格"（下限，缩不到更小）。
 *
 * 取 `min(宽比, 高比)` 是为了**不变形**：缩放的锁是自由的，用户可能只往一个方向拉，
 * 那时多出来的那一轴表现为更宽的留白 —— 总比把素材拉扁好。
 */
export function containerScale(
  type: 'group' | 'batch',
  childCount: number,
  size: Size,
): number {
  const base = containerMinSize(type, childCount)
  return Math.max(1, Math.min(size.w / base.w, size.h / base.h))
}

export interface VisualRectNodeLike extends NodeLike {
  type?: string
  data?: unknown
}

/**
 * 节点在画布上的**视觉世界矩形**（对账 #1229）。
 *
 * 普通节点与分组子节点直接按 `toWorldRect` 算；但**批量容器的子节点**由
 * `ContainerBody` 排在等比缩放 `k` 的 3×3 固定单元网格里（200×160），
 * 节点自身落库的 `w/h` 仍是进批量前的原图尺寸。跟随栏与创作面板按视觉矩形锚定，
 * 才不会在选中批量子节点时飘出几百像素的空隙。
 */
export function visualWorldRectInGraph(
  node: VisualRectNodeLike,
  graph: { nodes: readonly VisualRectNodeLike[] },
): Rect {
  const parent = node.parentId ? graph.nodes.find((n) => n.id === node.parentId) ?? null : null
  if (!parent || parent.type !== 'batch') return toWorldRect(node, parent)
  const siblings = graph.nodes.filter((n) => n.parentId === parent.id)
  const rawIds = ((parent.data as { childIds?: string[] } | undefined)?.childIds) ?? []
  const siblingIds = new Set(siblings.map((n) => n.id))
  const orderedIds: string[] = []
  const seen = new Set<string>()
  for (const id of rawIds) {
    if (siblingIds.has(id) && !seen.has(id)) {
      orderedIds.push(id)
      seen.add(id)
    }
  }
  for (const s of siblings) {
    if (!seen.has(s.id)) {
      orderedIds.push(s.id)
      seen.add(s.id)
    }
  }
  const index = orderedIds.indexOf(node.id)
  if (index < 0) return toWorldRect(node, parent)
  const packs = packContainerChildren(orderedIds.length, undefined, true)
  const cell = packs.positions[index]
  if (!cell) return toWorldRect(node, parent)
  const k = containerScale('batch', orderedIds.length, { w: parent.w, h: parent.h })
  return {
    x: parent.x + cell.x * k,
    y: parent.y + cell.y * k,
    w: PACKED_CELL.w * k,
    h: PACKED_CELL.h * k,
  }
}
