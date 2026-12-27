import { beforeEach, describe, expect, it } from 'vitest'
import { registerAllSpecs, getSpec } from './index'
import { portDeclsOf } from './ports'
import { canConnect } from '../graph/canConnect'
import { canvasMenuItems, CREATABLE_TYPES, nodeMenuItems } from '../menu/contextMenu'
import { linkMenuSections } from '../menu/linkMenu'
import type { GraphSnapshot } from '../model/graph'
import type { NodeSnapshot, StickyData } from '../model/node'

function makeNode(id: string, type: NodeSnapshot['type']): NodeSnapshot {
  const spec = getSpec(type)!
  return {
    id,
    projectId: 'p1',
    type,
    parentId: null,
    x: 0,
    y: 0,
    w: spec.sizing.min.w,
    h: spec.sizing.min.h,
    title: spec.label,
    disabled: false,
    data: spec.createDefaultData(),
  }
}

describe('#1375 纯文字便签节点规格与边界不变量', () => {
  beforeEach(() => {
    registerAllSpecs()
  })

  it('无输入/输出端口、不收集推理输入、默认暖黄标准字号', () => {
    const spec = getSpec('sticky')
    expect(spec).not.toBeNull()
    expect(spec!.ports).toEqual({ input: false, output: false })
    expect(portDeclsOf(spec!.ports)).toEqual([])
    expect(spec!.accepts.upstream).toEqual([])
    expect(spec!.createDefaultData()).toEqual({ text: '', color: 'yellow', fontSize: 'md' })
    expect(spec!.generate).toBeUndefined()

    const sticky = makeNode('s1', 'sticky') as NodeSnapshot<StickyData>
    sticky.data = { text: '这里记的是评审备注，绝对不进生图 prompt', color: 'mint', fontSize: 'lg' }
    const graph: GraphSnapshot = { projectId: 'p1', nodes: [sticky], edges: [] }
    expect(spec!.collectInputs({ node: sticky, graph })).toEqual([])
  })

  it('既不能连入也不能连出，拖线空白新建菜单绝不列出便签', () => {
    const sticky = makeNode('s1', 'sticky')
    const prompt = makeNode('p1', 'prompt')
    const gen = makeNode('g1', 'generation')
    const graph: GraphSnapshot = { projectId: 'p1', nodes: [sticky, prompt, gen], edges: [] }

    expect(canConnect(prompt, sticky, graph).ok).toBe(false)
    expect(canConnect(sticky, gen, graph).ok).toBe(false)
    expect(canConnect(sticky, prompt, graph).ok).toBe(false)

    const outMenu = linkMenuSections({ nodeId: 'p1', side: 'output', graph })
    const inMenu = linkMenuSections({ nodeId: 'g1', side: 'input', graph })
    const allIds = [...outMenu, ...inMenu].flatMap((s) => s.items.map((i) => i.id))
    expect(allIds).not.toContain('create:sticky')
  })

  it('同时出现在画布右键新建菜单与底部加号 CREATABLE_TYPES，右键节点菜单仅含编辑/删除项', () => {
    expect(CREATABLE_TYPES.some((t) => t.type === 'sticky' && t.label === '纯文字便签')).toBe(true)
    const canvasIds = canvasMenuItems().map((i) => i.id)
    expect(canvasIds).toContain('create:sticky')

    const stickyMenu = nodeMenuItems('sticky').map((i) => i.id)
    expect(stickyMenu).toEqual(['duplicate', 'rename', 'delete'])
  })
})
