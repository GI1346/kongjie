import { createElement } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAllSpecs } from '../../../domain/canvas/nodeSpecs'
import {
  CONTAINER_HEADER,
  GROUP_DRAG_BAR_HEIGHT,
  GROUP_PADDING_TOP,
} from '../../../domain/canvas/layout/constants'
import { groupFitSize } from '../../../domain/canvas/layout/packContainer'
import { createMemoryPlatform } from '../../../platform/memory'
import { createCanvasStore, type CanvasStore } from '../../../state/workbenches/canvas/store'
import { groupNodes } from '../../../features/canvas/groupNodes'
import { CanvasStoreProvider } from '../storeContext'
import {
  CanvasExecutionValueProvider,
  type CanvasExecutionApi,
} from '../execution/CanvasExecutionProvider'
import {
  resetCanvasRunStatesForTests,
  setCanvasGroupRunProgress,
} from '../execution/canvasRunState'
import { nodeHeaderLabels } from '../flow/nodeHeaders'
import { GroupBody } from './GroupBody'

const reactActEnvironment = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean
}
reactActEnvironment.IS_REACT_ACT_ENVIRONMENT = true

beforeEach(() => {
  registerAllSpecs()
  resetCanvasRunStatesForTests()
})

afterEach(() => {
  resetCanvasRunStatesForTests()
})

function makeStore(): CanvasStore {
  return createCanvasStore({
    platform: createMemoryPlatform() as never,
    projectId: 'p1',
    debounceMs: 0,
  }) as CanvasStore
}

function makeExec(overrides: Partial<CanvasExecutionApi> = {}): CanvasExecutionApi {
  return {
    runNode: vi.fn(async () => undefined),
    runGroup: vi.fn(async () => undefined),
    cancel: vi.fn(),
    nodeStateOf: () => undefined,
    nodeStates: new Map(),
    isRunning: false,
    appendRecord: vi.fn(async () => undefined),
    completeText: vi.fn(async () => ''),
    ...overrides,
  }
}

describe('GroupBody · 36px 顶部拖动栏与包络偏移', () => {
  it('打组与 groupFitSize 为顶部预留 GROUP_PADDING_TOP（36px 拖动栏 + 子节点标题安全区）且不生成重复外置标题', () => {
    expect(GROUP_DRAG_BAR_HEIGHT).toBe(36)
    expect(GROUP_PADDING_TOP).toBe(GROUP_DRAG_BAR_HEIGHT + CONTAINER_HEADER + 10)

    const store = makeStore()
    store.dispatch({ kind: 'node.create', projectId: 'p1', type: 'generation', at: { x: 100, y: 120 } })
    const n1 = store.getSnapshot().nodes.at(-1)!.id
    store.dispatch({ kind: 'node.create', projectId: 'p1', type: 'prompt', at: { x: 400, y: 120 } })
    const n2 = store.getSnapshot().nodes.at(-1)!.id

    const groupId = groupNodes(store, [n1, n2])!
    const graph = store.getSnapshot()
    const group = graph.nodes.find((n) => n.id === groupId)!
    const children = graph.nodes.filter((n) => n.parentId === groupId)

    expect(Math.min(...children.map((c) => c.y))).toBe(GROUP_PADDING_TOP)
    expect(group.y).toBe(120 - GROUP_PADDING_TOP)
    const fit = groupFitSize(children)
    expect(group.h).toBe(fit.h)

    // 外置标题层不再为 group 渲染重复悬浮标题
    const labels = nodeHeaderLabels(graph.nodes)
    expect(labels.some((label) => label.id === groupId)).toBe(false)
    expect(labels.some((label) => label.id === n1)).toBe(true)
  })

  it('渲染顶部拖动栏、双击组名进入原地重命名、点击整组运行触发 runGroup', () => {
    const store = makeStore()
    store.dispatch({ kind: 'node.create', projectId: 'p1', type: 'generation', at: { x: 0, y: 0 } })
    const c1 = store.getSnapshot().nodes.at(-1)!.id
    store.dispatch({ kind: 'node.create', projectId: 'p1', type: 'prompt', at: { x: 300, y: 0 } })
    const c2 = store.getSnapshot().nodes.at(-1)!.id
    const groupId = groupNodes(store, [c1, c2])!

    const runGroup = vi.fn(async () => undefined)
    const exec = makeExec({ runGroup })
    const graph = store.getSnapshot()
    const group = graph.nodes.find((n) => n.id === groupId)!
    const children = graph.nodes.filter((n) => n.parentId === groupId)

    let tree!: TestRenderer.ReactTestRenderer
    act(() => {
      tree = TestRenderer.create(
        createElement(
          CanvasStoreProvider,
          { store } as never,
          createElement(
            CanvasExecutionValueProvider,
            { value: exec } as never,
            createElement(GroupBody, { node: group, children }),
          ),
        ),
      )
    })

    // 拖动栏本身不带 nodrag，允许平滑拖动分组
    const dragBar = tree.root.find((el) => el.props['data-group-drag-bar'] === groupId)
    expect(String(dragBar.props.className)).not.toContain('nodrag')

    // 节点数量徽标
    const countBadge = tree.root.find((el) => el.props['data-group-count'] === true)
    expect(countBadge.children).toEqual(['2'])

    // 右侧整组运行按钮带 nodrag 并触发 runGroup
    const runBtn = tree.root.find((el) => el.props['data-group-run'] === true)
    expect(String(runBtn.props.className)).toContain('nodrag')
    const stopPropagation = vi.fn()
    act(() => {
      runBtn.props.onPointerDown({ stopPropagation })
      runBtn.props.onClick({ stopPropagation })
    })
    expect(stopPropagation).toHaveBeenCalled()
    expect(runGroup).toHaveBeenCalledWith([groupId, ...children.map((c) => c.id)])

    // 双击组名触发 beginRename 并渲染带 nodrag 的输入框
    const titleEl = tree.root.find((el) => el.props['data-group-title'] === true)
    act(() => {
      titleEl.props.onDoubleClick({ stopPropagation: vi.fn() })
    })
    expect(store.getRenamingId()).toBe(groupId)
    const inputEl = tree.root.find((el) => el.props['data-group-title-input'] === true)
    expect(String(inputEl.props.className)).toContain('nodrag')
    act(() => {
      inputEl.props.onChange({ target: { value: '主视觉组' } })
    })
    act(() => {
      inputEl.props.onKeyDown({ key: 'Enter', stopPropagation: vi.fn() })
    })
    expect(store.getSnapshot().nodes.find((n) => n.id === groupId)?.title).toBe('主视觉组')
    expect(store.getRenamingId()).toBeNull()
  })

  it('运行中进度分母只统计可执行任务数（5 节点组内 3 个可执行 → 并发中 3/3 → 1/3）并切换为停止按钮', () => {
    const store = makeStore()
    const created: string[] = []
    for (let i = 0; i < 5; i += 1) {
      store.dispatch({
        kind: 'node.create',
        projectId: 'p1',
        type: i < 3 ? 'generation' : 'prompt',
        at: { x: i * 260, y: 0 },
      })
      created.push(store.getSnapshot().nodes.at(-1)!.id)
    }
    const groupId = groupNodes(store, created)!

    const cancel = vi.fn()
    const exec = makeExec({ cancel })
    const graph = store.getSnapshot()
    const group = graph.nodes.find((n) => n.id === groupId)!
    const children = graph.nodes.filter((n) => n.parentId === groupId)
    expect(children).toHaveLength(5)

    setCanvasGroupRunProgress('p1', groupId, {
      planId: 'plan-1',
      total: 3,
      running: 3,
      done: 0,
    })

    let tree!: TestRenderer.ReactTestRenderer
    act(() => {
      tree = TestRenderer.create(
        createElement(
          CanvasStoreProvider,
          { store } as never,
          createElement(
            CanvasExecutionValueProvider,
            { value: exec } as never,
            createElement(GroupBody, { node: group, children }),
          ),
        ),
      )
    })

    const progress = tree.root.find((el) => el.props['data-group-progress'] === true)
    expect(progress.children.join('')).toBe('并发中 3/3')

    act(() => {
      setCanvasGroupRunProgress('p1', groupId, {
        planId: 'plan-1',
        total: 3,
        running: 1,
        done: 2,
      })
    })
    expect(tree.root.find((el) => el.props['data-group-progress'] === true).children.join('')).toBe(
      '并发中 1/3',
    )

    const stopBtn = tree.root.find((el) => el.props['data-group-stop'] === true)
    expect(String(stopBtn.props.className)).toContain('nodrag')
    act(() => {
      stopBtn.props.onClick({ stopPropagation: vi.fn() })
    })
    expect(cancel).toHaveBeenCalledWith(groupId)
  })
})
