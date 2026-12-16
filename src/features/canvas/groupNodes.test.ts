import { beforeEach, describe, expect, it } from 'vitest'
import { registerAllSpecs } from '../../domain/canvas/nodeSpecs'
import { createMemoryPlatform } from '../../platform/memory'
import { createCanvasStore, type CanvasStore } from '../../state/workbenches/canvas/store'
import { groupNodes } from './groupNodes'

/**
 * 打组（用户 2026-10-05 第 10 条：`Ctrl+G`；第 11 条多选功能栏里的「打组」按钮同源）。
 */

beforeEach(() => registerAllSpecs())

const store = (): CanvasStore =>
  createCanvasStore({ platform: createMemoryPlatform() as never, projectId: 'p1' })

function add(store: CanvasStore, x: number, y: number, w = 200, h = 160): string {
  const id = `node_${x}_${y}`
  store.dispatch({
    kind: 'node.create',
    projectId: 'p1',
    type: 'generation',
    id,
    at: { x, y },
    size: { w, h },
  })
  return id
}

describe('groupNodes · 把选中的节点收进新分组', () => {
  it('★★ 建组 + 把选中节点收进去，并选中新分组', () => {
    const s = store()
    const a = add(s, 0, 0)
    const b = add(s, 400, 200)
    const groupId = groupNodes(s, [a, b])

    expect(groupId).toBeTruthy()
    const g = s.getSnapshot()
    const group = g.nodes.find((n) => n.id === groupId)!
    expect(group.type).toBe('group')
    expect((group.data as { childIds?: string[] }).childIds).toEqual([a, b])
    expect(g.nodes.find((n) => n.id === a)!.parentId).toBe(groupId)
    expect(g.nodes.find((n) => n.id === b)!.parentId).toBe(groupId)
    /** 收完选中的是**组**：紧接着的拖动 / 删除作用在组上 */
    expect(s.getSelection()).toEqual([groupId])
  })

  it('★★ 分组的框包住选中的内容（不写死尺寸）', () => {
    const s = store()
    const a = add(s, 0, 0, 200, 160)
    const b = add(s, 400, 200, 300, 240)
    const groupId = groupNodes(s, [a, b])!
    const group = s.getSnapshot().nodes.find((n) => n.id === groupId)!
    expect(group.x).toBeLessThan(0)
    expect(group.y).toBeLessThan(0)
    expect(group.x + group.w).toBeGreaterThan(700)
    expect(group.y + group.h).toBeGreaterThan(440)
  })

  it('★★ 一整步撤销：组与两个归属一起回退', () => {
    const s = store()
    const a = add(s, 0, 0)
    const b = add(s, 400, 200)
    groupNodes(s, [a, b])
    expect(s.getSnapshot().nodes).toHaveLength(3)

    s.undo()
    const g = s.getSnapshot()
    expect(g.nodes).toHaveLength(2)
    expect(g.nodes.every((n) => n.parentId === null)).toBe(true)
  })

  it('★ 没有可收的节点（空选 / 已在别的容器里）→ 不建组', () => {
    const s = store()
    const a = add(s, 0, 0)
    expect(groupNodes(s, [])).toBeNull()
    /** 已经在容器里的不再套一层（先手动收一次，再对它打组） */
    const groupId = groupNodes(s, [a])!
    expect(groupNodes(s, [a])).toBeNull()
    expect(s.getSnapshot().nodes.filter((n) => n.type === 'group')).toHaveLength(1)
    expect(s.getSnapshot().nodes.find((n) => n.id === a)!.parentId).toBe(groupId)
  })

  it('★★ 混合 generation + fusion + prompt 打组后全部绑定 parentId，拖动分组全部跟随', () => {
    const s = store()
    s.dispatch({ kind: 'node.create', projectId: 'p1', type: 'generation', at: { x: 100, y: 100 } })
    const gen = s.getSnapshot().nodes.at(-1)!.id
    s.dispatch({ kind: 'node.create', projectId: 'p1', type: 'fusion', at: { x: 400, y: 100 } })
    const fusion = s.getSnapshot().nodes.at(-1)!.id
    s.dispatch({ kind: 'node.create', projectId: 'p1', type: 'prompt', at: { x: 700, y: 100 } })
    const prompt = s.getSnapshot().nodes.at(-1)!.id

    const groupId = groupNodes(s, [gen, fusion, prompt])!
    expect(groupId).toBeTruthy()
    const before = s.getSnapshot()
    const groupBefore = before.nodes.find((n) => n.id === groupId)!
    for (const id of [gen, fusion, prompt]) {
      expect(before.nodes.find((n) => n.id === id)!.parentId).toBe(groupId)
    }

    // 拖动分组移动 (+120, +80)，所有子节点的世界坐标同步跟随
    const worldBefore = [gen, fusion, prompt].map((id) => {
      const n = before.nodes.find((x) => x.id === id)!
      return { id, x: groupBefore.x + n.x, y: groupBefore.y + n.y }
    })
    s.dispatch({ kind: 'node.move', ids: [groupId], dx: 120, dy: 80, phase: 'end' })
    const after = s.getSnapshot()
    const groupAfter = after.nodes.find((n) => n.id === groupId)!
    expect(groupAfter.x).toBe(groupBefore.x + 120)
    expect(groupAfter.y).toBe(groupBefore.y + 80)
    for (const item of worldBefore) {
      const n = after.nodes.find((x) => x.id === item.id)!
      expect(groupAfter.x + n.x).toBe(item.x + 120)
      expect(groupAfter.y + n.y).toBe(item.y + 80)
    }
  })
})

/**
 * 「批量」= 把选中的收进一个**批量节点**（用户 2026-10-06 第 13 批第 5 条：
 * 「需要加一个批量的功能」——「点了把这些变成批量节点」）。
 *
 * 与打组共用 `wrapSelection`，只多一条**二选一**（`canAcceptIntoBatch` 的同一条口径）。
 */
