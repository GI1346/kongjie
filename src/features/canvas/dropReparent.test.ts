import { describe, it, expect, beforeEach } from 'vitest'
import { resolveDropReparent } from './dropReparent'
import { registerAllSpecs, resetSpecs } from '../../domain/canvas/nodeSpecs'
import { packContainerChildren } from '../../domain/canvas/layout/packContainer'
import type { GraphSnapshot } from '../../domain/canvas/model/graph'
import type { NodeSnapshot } from '../../domain/canvas/model/node'

function node(over: Partial<NodeSnapshot> & { id: string; type: NodeSnapshot['type'] }): NodeSnapshot {
  return {
    projectId: 'p1',
    parentId: null,
    x: 0,
    y: 0,
    w: 200,
    h: 160,
    title: over.id,
    disabled: false,
    data: {},
    ...over,
  } as NodeSnapshot
}

function graph(nodes: NodeSnapshot[]): GraphSnapshot {
  return { projectId: 'p1', nodes, edges: [] }
}

beforeEach(() => {
  resetSpecs()
  registerAllSpecs()
})

/**
 * 分组的范围：x 100..340、y 100..292（240×192）。
 * 「进组 / 出组」的判据是**节点矩形是否完整落在组框里**，与指针落在哪无关
 * （用户 2026-10-06 第 14 批第 1 条）。
 */
describe('拖拽落点归属 · 分组（§6.11 拖入 / 拖出）', () => {
  const group = () =>
    node({ id: 'grp', type: 'group', x: 100, y: 100, w: 240, h: 192, data: { childIds: [] } as never })
  const gen = (over: Partial<NodeSnapshot> = {}) =>
    node({ id: 'gen', type: 'generation', x: 800, y: 100, w: 200, h: 160, ...over })

  it('★ 整个拖进组里（矩形完整落进框内）→ 归属该分组，落在它被拖到的地方', () => {
    const g = graph([group(), gen({ x: 120, y: 130 })])
    const drop = resolveDropReparent('gen', { x: 150, y: 150 }, g)
    expect(drop?.toParent).toBe('grp')
    /** 不再吸附到 3×3 格位：拖进去落在哪就是哪（组是背景板，不排网格） */
    expect(drop?.at).toEqual({ x: 120, y: 130 })
  })

  it('★ 落点在组框外面 → 不进组（根层节点落在空白处，什么也不发生）', () => {
    const g = graph([group(), gen({ x: 300, y: 150 })])
    expect(resolveDropReparent('gen', { x: 900, y: 600 }, g)).toBeNull()
  })

  /**
   * ★★ 口径在用户第 15 批 #334-④ 改过：
   * 「节点拖出去要**完整的**拖出去才会是真正的离开了分组，如果只拖了一半的话要适应分组边缘
   *  与节点的留白规则」⇒「探出一半」不再是移出，节点**留在组里**，由调用方把框贴上去
   *（`node.refitContainer(mode:'hug')`，见 `useNodeDrag` 的收尾）。
   */
  it('★★ 只拖出一半（边缘探出组框）→ **留在组里**，不脱离', () => {
    /** 局部 (170, 60) ⇒ 世界 (270,160)-(470,320)，与组框（100..340）仍然重叠 */
    const g = graph([group(), gen({ parentId: 'grp', x: 170, y: 60 })])
    expect(resolveDropReparent('gen', { x: 270, y: 160 }, g)).toBeNull()
  })

  it('★ 组内节点被**完整**拖出去（与组框一点都不重叠）→ 脱离回根层（世界位置原样带出去）', () => {
    /** 局部 (-250, 20) ⇒ 世界 (-150,120)-(50,280)，与组框（100..340）完全不相交 */
    const g = graph([group(), gen({ parentId: 'grp', x: -250, y: 20 })])
    const drop = resolveDropReparent('gen', { x: 900, y: 600 }, g)
    expect(drop).toEqual({ toParent: null, at: { x: -150, y: 120 } })
  })

  /**
   * ★★ 口径在用户第 15 批 #334-④ 改过：
   * 「节点拖出去要**完整的**拖出去才会是真正的离开了分组，如果只拖了一半的话要适应分组边缘
   *  与节点的留白规则」⇒ 「探出一半」不再是移出，节点**留在组里**，由调用方把框贴上去
   *（`node.refitContainer(mode:'hug')`，见 `useNodeDrag` 的收尾）。
   */
  it('★★ 只拖出一半（边缘探出组框）→ **留在组里**，不脱离', () => {
    /** 局部 (170, 60) ⇒ 世界 (270,160)-(470,320)，与组框（100..340）仍然重叠 */
    const g = graph([group(), gen({ parentId: 'grp', x: 170, y: 60 })])
    expect(resolveDropReparent('gen', { x: 270, y: 160 }, g)).toBeNull()
  })

  it('★★ 单击组内节点（矩形一点没动）→ 判定与按下前一致，绝不会被甩出组', () => {
    const g = graph([group(), gen({ parentId: 'grp', x: 20, y: 20 })])
    /** 指针可以落在任何地方（快速甩动 / 点在节点探出组框的那一块上）——都不影响归属 */
    expect(resolveDropReparent('gen', { x: 900, y: 600 }, g)).toBeNull()
    expect(resolveDropReparent('gen', { x: 120, y: 120 }, g)).toBeNull()
  })

  it('已经在组里、松手时也还在框内 → 不重复 reparent', () => {
    const g = graph([group(), gen({ parentId: 'grp', x: 20, y: 20 })])
    expect(resolveDropReparent('gen', { x: 150, y: 150 }, g)).toBeNull()
  })

  it('容器自身拖动不改变归属（只改坐标）', () => {
    const g = graph([group(), gen()])
    expect(resolveDropReparent('grp', { x: 150, y: 150 }, g)).toBeNull()
  })
})

/**
 * 批量**不适用**"完整包含"：它的单元是固定的 200×160 网格位，
 * 指针落进去就吸到空位（素材比容器大也得能进）。
 */

describe('容器动态最小尺寸与打包结果一致', () => {
  it('分组 4 个孩子的最小尺寸 = 内容 + 四边等距（不再归一 5:4）', () => {
    const { containerMin } = packContainerChildren(4)
    expect(containerMin).toEqual({ w: 3 * 200 + 2 * 16 + 40, h: 2 * 160 + 16 + 40 })
  })
})
