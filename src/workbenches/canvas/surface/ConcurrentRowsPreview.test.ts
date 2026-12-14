// @ts-expect-error -- tests read CSS source without adding Node types
import fs from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { TableRunRow } from '../../../domain/canvas/table/tableModel'

vi.mock('../../../features/shared/assets', () => ({
  useAssetThumb: (hash: string) => ({ url: 'https://example.invalid/' + hash, thumb: true }),
}))

import { ConcurrentRowsPreview } from './ConcurrentRowsPreview'

interface ReactElLike {
  type?: unknown
  props?: Record<string, unknown>
}

function expandElement(el: unknown): unknown {
  if (!el || typeof el !== 'object') return el
  if (Array.isArray(el)) return el.map(expandElement)
  const node = el as ReactElLike
  if (typeof node.type === 'function') {
    return expandElement((node.type as (props: Record<string, unknown>) => unknown)(node.props ?? {}))
  }
  if (node.props && 'children' in node.props) {
    return { ...node, props: { ...node.props, children: expandElement(node.props.children) } }
  }
  return node
}

function findAll(tree: unknown, predicate: (el: ReactElLike) => boolean, out: ReactElLike[] = []): ReactElLike[] {
  if (!tree || typeof tree !== 'object') return out
  if (Array.isArray(tree)) {
    for (const child of tree) findAll(child, predicate, out)
    return out
  }
  const el = tree as ReactElLike
  if (predicate(el)) out.push(el)
  if (el.props && 'children' in el.props) findAll(el.props.children, predicate, out)
  return out
}

const sampleRows: TableRunRow[] = [
  {
    id: 'row-1',
    index: 0,
    prompt: '第一行长提示词\n第二行\n第三行\n第四行\n第五行',
    inputs: [{ kind: 'asset', nodeId: 'n1', assetHash: 'hash-1', mime: 'image/png' }],
  },
]

describe('ConcurrentRowsPreview 列表滚轮统一与独立选择整行点选', () => {
  it('行内提示词区与缩略图区不拦截滚轮且不启用内部纵向滚动', () => {
    const tree = expandElement(
      ConcurrentRowsPreview({
        rows: sampleRows,
        rowStates: new Map(),
        activeIds: new Set(['row-1']),
        independent: false,
        disabled: false,
        toggleRow: vi.fn(),
        emit: vi.fn(),
      }),
    )

    const wheelTraps = findAll(
      tree,
      (el) => Boolean(el.props && ('onWheel' in el.props || 'data-wheel-owner' in el.props)),
    )
    expect(wheelTraps).toHaveLength(0)

    const textEl = findAll(tree, (el) => Boolean(el.props && 'data-concurrent-row-text' in el.props))[0]
    expect(textEl).toBeDefined()
    expect(String(textEl?.props?.className ?? '')).not.toContain('nowheel')

    const css: string = fs.readFileSync(
      new URL('../nodes/concurrent/ConcurrentNodeView.module.css', import.meta.url),
      'utf8',
    )
    const rowTextRule = /\.rowText\s*\{[^}]*\}/.exec(css)?.[0] ?? ''
    expect(rowTextRule).toContain('overflow: hidden')
    expect(rowTextRule).toContain('-webkit-line-clamp')
    expect(rowTextRule).not.toContain('overflow-y: auto')
    expect(rowTextRule).not.toContain('overscroll-behavior')
    expect(css).toMatch(/\.row\[data-selectable='true'\]\s*\{[^}]*cursor:\s*pointer[^}]*user-select:\s*none/)
    expect(css).toMatch(/\.row\[data-selectable='true'\]\s+\.rowText\s*\{[^}]*user-select:\s*none/)
  })

  it('开启独立选择时点击整行任意位置（含提示词区与缩略图）均可切换选中，不误开灯箱', () => {
    const toggleRow = vi.fn()
    const emit = vi.fn()
    const tree = expandElement(
      ConcurrentRowsPreview({
        rows: sampleRows,
        rowStates: new Map(),
        activeIds: new Set(['row-1']),
        independent: true,
        disabled: false,
        toggleRow,
        emit,
      }),
    )

    const rowEl = findAll(tree, (el) => el.props?.['data-concurrent-row'] === 'row-1')[0]
    expect(rowEl?.props?.['data-selectable']).toBe('true')

    // 点击缩略图：独立选择下不打开灯箱、不阻断冒泡，由整行 onClick 切换选中
    const thumbBtn = findAll(tree, (el) => el.type === 'button' && el.props?.['aria-label'] === '预览行参考素材')[0]
    const thumbStop = vi.fn()
    ;(thumbBtn!.props!.onClick as (e: { stopPropagation: () => void }) => void)({ stopPropagation: thumbStop })
    expect(emit).not.toHaveBeenCalled()
    expect(thumbStop).not.toHaveBeenCalled()

    // 模拟点击行内提示词区 / 缩略图 / 空白处冒泡到 <li>
    const rowStop = vi.fn()
    ;(rowEl!.props!.onClick as (e: { target: { closest: () => null }; stopPropagation: () => void }) => void)({
      target: { closest: () => null },
      stopPropagation: rowStop,
    })
    expect(rowStop).toHaveBeenCalledTimes(1)
    expect(toggleRow).toHaveBeenCalledWith('row-1')

    // 点击复选框 label 不在 <li> onClick 中重复触发（交由 input onChange）
    toggleRow.mockClear()
    ;(rowEl!.props!.onClick as (e: { target: { closest: (sel: string) => unknown }; stopPropagation: () => void }) => void)({
      target: { closest: (sel: string) => (sel.includes('label') ? {} : null) },
      stopPropagation: vi.fn(),
    })
    expect(toggleRow).not.toHaveBeenCalled()
  })

  it('关闭独立选择后恢复原有行为：点缩略图开灯箱，点行空白不切换选中', () => {
    const toggleRow = vi.fn()
    const emit = vi.fn()
    const tree = expandElement(
      ConcurrentRowsPreview({
        rows: sampleRows,
        rowStates: new Map(),
        activeIds: new Set(['row-1']),
        independent: false,
        disabled: false,
        toggleRow,
        emit,
      }),
    )

    const rowEl = findAll(tree, (el) => el.props?.['data-concurrent-row'] === 'row-1')[0]
    expect(rowEl?.props?.['data-selectable']).toBeUndefined()
    ;(rowEl!.props!.onClick as (e: { target: { closest: () => null }; stopPropagation: () => void }) => void)({
      target: { closest: () => null },
      stopPropagation: vi.fn(),
    })
    expect(toggleRow).not.toHaveBeenCalled()

    const thumbBtn = findAll(tree, (el) => el.type === 'button' && el.props?.['aria-label'] === '预览行参考素材')[0]
    const thumbStop = vi.fn()
    ;(thumbBtn!.props!.onClick as (e: { stopPropagation: () => void }) => void)({ stopPropagation: thumbStop })
    expect(thumbStop).toHaveBeenCalledTimes(1)
    expect(emit).toHaveBeenCalledWith({ type: 'openLightbox', assetHash: 'hash-1' })
  })
})
