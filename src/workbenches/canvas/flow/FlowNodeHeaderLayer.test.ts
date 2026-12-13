// @ts-expect-error -- tests read CSS source without adding Node types
import fs from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { createMemoryPlatform } from '../../../platform/memory'
import { createStore } from '../../../state/createStore'
import { registerAllSpecs } from '../../../domain/canvas/nodeSpecs'
import { generationSpec } from '../../../domain/canvas/nodeSpecs/generation'
import type { NodeSnapshot } from '../../../domain/canvas/model/node'

registerAllSpecs()

const projectId = 'proj-header-flicker'
const platform = createMemoryPlatform()
const store = createStore({ workbench: 'canvas', platform, projectId })
const node: NodeSnapshot = {
  id: 'n-header-1',
  projectId,
  parentId: null,
  disabled: false,
  x: 120,
  y: 160,
  w: 240,
  h: 192,
  title: '第 4 行 · 并发生成',
  type: 'generation',
  data: generationSpec.createDefaultData(),
}
store.hydrate({ projectId, nodes: [node], edges: [] })

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react')
  return {
    ...actual,
    memo: <T,>(comp: T) => comp,
    useMemo: <T,>(fn: () => T) => fn(),
    useCallback: <T,>(fn: T) => fn,
    useEffect: () => {},
    useRef: <T,>(initial: T) => ({ current: initial }),
    useState: <T,>(initial: T | (() => T)) => [
      typeof initial === 'function' ? (initial as () => T)() : initial,
      vi.fn(),
    ],
    useSyncExternalStore: (_sub: unknown, get: () => unknown) => get(),
  }
})

vi.mock('../storeContext', () => ({
  useCanvasStore: () => store,
  useGraph: () => store.getSnapshot(),
  useSelection: () => store.getSelection(),
}))

import { FlowNodeHeaderLayer } from './FlowNodeHeaderLayer'

interface ReactElLike {
  type?: unknown
  props?: Record<string, unknown>
}

function expandElement(el: unknown): unknown {
  if (!el || typeof el !== 'object') return el
  if (Array.isArray(el)) return el.map(expandElement)
  const nodeEl = el as ReactElLike
  if (typeof nodeEl.type === 'function') {
    return expandElement((nodeEl.type as (props: Record<string, unknown>) => unknown)(nodeEl.props ?? {}))
  }
  if (nodeEl.props && 'children' in nodeEl.props) {
    return { ...nodeEl, props: { ...nodeEl.props, children: expandElement(nodeEl.props.children) } }
  }
  return nodeEl
}

function findByProp(tree: unknown, predicate: (el: ReactElLike) => boolean): ReactElLike | null {
  if (!tree || typeof tree !== 'object') return null
  if (Array.isArray(tree)) {
    for (const child of tree) {
      const hit = findByProp(child, predicate)
      if (hit) return hit
    }
    return null
  }
  const el = tree as ReactElLike
  if (predicate(el)) return el
  if (el.props && 'children' in el.props) return findByProp(el.props.children, predicate)
  return null
}

describe('FlowNodeHeaderLayer 标题点击/双击防闪烁', () => {
  it('单击与双击标题均阻断事件冒泡，且已选中节点不再重复触发选中写入', () => {
    store.setSelection([])
    store.endRename()
    const selectAfterDragSpy = vi.spyOn(store, 'setSelectionAfterDrag')
    const beginRenameSpy = vi.spyOn(store, 'beginRename')

    const tree = expandElement(FlowNodeHeaderLayer())
    const titleEl = findByProp(tree, (el) => Boolean(el.props && 'data-node-title' in el.props))
    expect(titleEl).not.toBeNull()

    const stop1 = vi.fn()
    const stopClick1 = vi.fn()
    const stopMouse1 = vi.fn()
    ;(titleEl!.props!.onPointerDown as (e: { stopPropagation: () => void; shiftKey?: boolean }) => void)({
      stopPropagation: stop1,
    })
    ;(titleEl!.props!.onMouseDown as (e: { stopPropagation: () => void }) => void)({
      stopPropagation: stopMouse1,
    })
    ;(titleEl!.props!.onClick as (e: { stopPropagation: () => void }) => void)({
      stopPropagation: stopClick1,
    })

    expect(stop1).toHaveBeenCalledTimes(1)
    expect(stopMouse1).toHaveBeenCalledTimes(1)
    expect(stopClick1).toHaveBeenCalledTimes(1)
    expect(store.getSelection()).toEqual(['n-header-1'])
    expect(selectAfterDragSpy).toHaveBeenCalledTimes(1)

    // 模拟双击的第二下：节点已在单选态，不重复写选中态，并阻断 click/dblclick 冒泡
    const stop2 = vi.fn()
    const stopClick2 = vi.fn()
    const stopDbl = vi.fn()
    ;(titleEl!.props!.onPointerDown as (e: { stopPropagation: () => void }) => void)({
      stopPropagation: stop2,
    })
    ;(titleEl!.props!.onClick as (e: { stopPropagation: () => void }) => void)({
      stopPropagation: stopClick2,
    })
    ;(titleEl!.props!.onDoubleClick as (e: { stopPropagation: () => void }) => void)({
      stopPropagation: stopDbl,
    })

    expect(stop2).toHaveBeenCalledTimes(1)
    expect(stopClick2).toHaveBeenCalledTimes(1)
    expect(stopDbl).toHaveBeenCalledTimes(1)
    expect(selectAfterDragSpy).toHaveBeenCalledTimes(1)
    expect(beginRenameSpy).toHaveBeenCalledWith('n-header-1')
    expect(store.getSelection()).toEqual(['n-header-1'])

    selectAfterDragSpy.mockRestore()
    beginRenameSpy.mockRestore()
  })

  it('重命名输入框同样阻断 pointer/mouse/click/dblclick 冒泡，避免失焦或清空选中态', () => {
    store.setSelection(['n-header-1'])
    store.beginRename('n-header-1')

    const tree = expandElement(FlowNodeHeaderLayer())
    const inputEl = findByProp(tree, (el) => el.type === 'input')
    expect(inputEl).not.toBeNull()

    const stops = [vi.fn(), vi.fn(), vi.fn(), vi.fn()]
    ;(inputEl!.props!.onPointerDown as (e: { stopPropagation: () => void }) => void)({ stopPropagation: stops[0]! })
    ;(inputEl!.props!.onMouseDown as (e: { stopPropagation: () => void }) => void)({ stopPropagation: stops[1]! })
    ;(inputEl!.props!.onClick as (e: { stopPropagation: () => void }) => void)({ stopPropagation: stops[2]! })
    ;(inputEl!.props!.onDoubleClick as (e: { stopPropagation: () => void }) => void)({ stopPropagation: stops[3]! })
    for (const fn of stops) expect(fn).toHaveBeenCalledTimes(1)

    ;(inputEl!.props!.onKeyDown as (e: { key: string }) => void)({ key: 'Escape' })
    expect(store.getRenamingId()).toBeNull()
  })

  it('文本态与重命名输入态保持 22px 同高，切换无高度跳动', () => {
    const css: string = fs.readFileSync(
      new URL('./FlowNodeHeaderLayer.module.css', import.meta.url),
      'utf8',
    )
    expect(css).toMatch(/\.title\s*\{[^}]*line-height:\s*22px/)
    expect(css).toMatch(/\.titleInput\s*\{[^}]*height:\s*22px/)
    expect(css).toMatch(/\.titleInput\s*\{[^}]*line-height:\s*22px/)
    expect(css).toMatch(/\.titleInput\s*\{[^}]*box-sizing:\s*border-box/)
  })
})
