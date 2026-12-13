import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createMemoryPlatform } from '../../../platform/memory'
import { createStore } from '../../../state/createStore'
import { registerAllSpecs } from '../../../domain/canvas/nodeSpecs'
import { addTableColumn, emptyTable } from '../../../domain/canvas/table/tableModel'
import type { NodeSnapshot } from '../../../domain/canvas/model/node'
import { connectConcurrentCommands } from '../../../features/canvas/execution/tableGraphCommands'

const connectMock = vi.fn()
const tableData = addTableColumn(emptyTable())

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react')
  return {
    ...actual,
    useRef: <T,>(initial: T) => ({ current: initial }),
  }
})

vi.mock('./useTableActions', () => ({
  useTableActions: () => ({
    project: () => ({ table: tableData, inputColumns: [] }),
    reorder: vi.fn(),
    edit: vi.fn(),
    importImage: vi.fn(),
    connect: connectMock,
  }),
}))

import { TableNodeView } from '../nodes/table/TableNodeView'

function findElementByProp(
  node: unknown,
  prop: string,
): { props: Record<string, unknown> } | null {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElementByProp(child, prop)
      if (hit) return hit
    }
    return null
  }
  const el = node as { props?: Record<string, unknown> }
  if (el.props && prop in el.props) return { props: el.props }
  if (el.props && 'children' in el.props) {
    return findElementByProp(el.props.children, prop)
  }
  return null
}

beforeAll(() => {
  registerAllSpecs()
})

describe('连接并发节点仅单选并发节点', () => {
  it('clears table selection and single-selects only the target concurrent node without multi mode', () => {
    const projectId = 'proj-table-connect'
    const platform = createMemoryPlatform()
    const store = createStore({ workbench: 'canvas', platform, projectId })
    const tableNode: NodeSnapshot = {
      id: 'table-1',
      projectId,
      parentId: null,
      disabled: false,
      x: 100,
      y: 120,
      w: 440,
      h: 265,
      title: '多维表格',
      type: 'table',
      data: tableData,
    }
    store.hydrate({ projectId, nodes: [tableNode], edges: [] })
    store.setSelection(['table-1'])

    const { id: target, commands } = connectConcurrentCommands(store.getSnapshot(), tableNode)
    for (const command of commands) store.dispatch(command)
    store.setSelection([target])

    expect(store.getSelection()).toEqual([target])
    expect(store.getSelection()).not.toContain('table-1')
    expect(store.getSelectionMode()).toBe('single')
  })

  it('stops pointer/mouse/click propagation on 连接并发节点 button so React Flow never re-selects the table node', () => {
    connectMock.mockClear()
    const tableNode: NodeSnapshot = {
      id: 'table-1',
      projectId: 'proj-table-connect',
      parentId: null,
      disabled: false,
      x: 0,
      y: 0,
      w: 440,
      h: 265,
      title: '多维表格',
      type: 'table',
      data: tableData,
    }
    const tree = TableNodeView({
      node: tableNode,
      size: { w: 440, h: 265 },
      scale: 1,
      selected: false,
      running: false,
      runMode: 'idle',
      error: null,
      emit: vi.fn(),
    })
    const button = findElementByProp(tree, 'data-table-connect-concurrent')
    expect(button).not.toBeNull()

    const pointerStop = vi.fn()
    const mouseStop = vi.fn()
    const clickStop = vi.fn()
    ;(button!.props.onPointerDown as (e: { stopPropagation: () => void }) => void)({
      stopPropagation: pointerStop,
    })
    ;(button!.props.onMouseDown as (e: { stopPropagation: () => void }) => void)({
      stopPropagation: mouseStop,
    })
    ;(button!.props.onClick as (e: { stopPropagation: () => void }) => void)({
      stopPropagation: clickStop,
    })

    expect(pointerStop).toHaveBeenCalledTimes(1)
    expect(mouseStop).toHaveBeenCalledTimes(1)
    expect(clickStop).toHaveBeenCalledTimes(1)
    expect(connectMock).toHaveBeenCalledTimes(1)
  })
})
