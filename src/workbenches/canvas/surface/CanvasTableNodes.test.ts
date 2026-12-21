import { parseHTML } from 'linkedom'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { GraphSnapshot } from '../../../domain/canvas/model/graph'
import type { NodeSnapshot } from '../../../domain/canvas/model/node'
import { concurrentSpec } from '../../../domain/canvas/nodeSpecs/concurrent'
import { generationSpec } from '../../../domain/canvas/nodeSpecs/generation'
import { addTableColumn, emptyTable } from '../../../domain/canvas/table/tableModel'
import { projectTable } from '../../../domain/canvas/table/tableProjection'
import { TableNodeView } from '../nodes/table/TableNodeView'
import { ConcurrentNodeView } from '../nodes/concurrent/ConcurrentNodeView'
import type { NodeViewProps } from '../nodes/registry'

const mocks = vi.hoisted(() => ({ graph: undefined as GraphSnapshot | undefined, source: vi.fn() }))
vi.mock('../storeContext', () => ({ useCanvasStore: () => ({}), useGraph: () => mocks.graph }))
vi.mock('./useTableActions', () => ({ useTableActions: (id: string) => ({ project: (data: ReturnType<typeof emptyTable>) => projectTable(data, mocks.graph!, id) }) }))
vi.mock('../execution/CanvasExecutionProvider', () => ({ useCanvasExecution: () => ({}) }))
vi.mock('../../../app/providers/ChannelStoreProvider', () => ({
  useModelDisplayName: () => (id: string) => id === 'real-model-id' ? '我的图像模型' : id,
  useChannels: () => ({ getState: () => ({ channels: [] }), subscribe: () => () => {}, globalModelsOf: () => [], globalModelOf: () => undefined }),
}))
vi.mock('../panels/creation/useCreationSourceMenu', () => ({ useCreationSourceMenu: (options: unknown) => {
  mocks.source(options)
  return { source: 'web', picker: null, blockedReason: null, webModel: null }
} }))
vi.mock('../../../features/shared/assets', () => ({ useAssetThumb: (hash: string) => ({ url: 'https://example.invalid/' + hash, thumb: true }) }))

const base = { projectId: 'p', parentId: null, disabled: false, x: 0, y: 0, w: 440, h: 265, title: 'fixture' }
const table: NodeSnapshot = { ...base, id: 'tab', type: 'table', data: addTableColumn(emptyTable()) }
const image: NodeSnapshot = { ...base, id: 'img', type: 'generation', title: '上游图', data: { ...generationSpec.createDefaultData(), assetHash: 'hash-1' } }
const data = { ...concurrentSpec.createDefaultData(), additionalPrompt: '使用冷色' }
data.generation = { ...data.generation, model: 'real-model-id', channelId: 'real-channel' }
const runner: NodeSnapshot = { ...base, id: 'runner', type: 'concurrent', data }
mocks.graph = { projectId: 'p', nodes: [image, table, runner], edges: [
  { id: 'one', projectId: 'p', source: image.id, target: table.id },
  { id: 'two', projectId: 'p', source: table.id, target: runner.id },
] }
const props = (node: NodeSnapshot): NodeViewProps => ({ node, size: { w: 440, h: 265 }, scale: 1, selected: true, running: false,
  runMode: 'idle', error: null, emit: vi.fn() })

it('places linked media in the input column and leaves the field column text only', () => {
  const html = renderToStaticMarkup(createElement(TableNodeView, props(table)))
  expect(html).toMatch(/data-table-input-header="input"[^]*?逐行配对[^]*?字段名称/)
  expect(html).toMatch(/data-table-input-cell="input"[^]*?预览 上游图[^]*?添加输入图片/)
  const field = html.split('data-table-field-cell="field-1"')[1]?.split('</td>')[0]
  expect(field).toContain('<textarea')
  expect(field).not.toContain('添加输入图片')
})

it('both nodes leave all three blank bands draggable while protecting actual controls and wheel regions', () => {
  for (const [component, node, prefix] of [[TableNodeView, table, 'table'], [ConcurrentNodeView, runner, 'concurrent']] as const) {
    const html = renderToStaticMarkup(createElement(component, props(node)))
    for (const region of ['header', 'scroll', 'footer']) {
      const tag = html.match(new RegExp('<div[^>]*data-' + prefix + '-' + region + '[^>]*>'))?.[0]
      expect(tag).toBeDefined()
      expect(tag).not.toMatch(/nodrag|nopan/)
      if (region === 'scroll') expect(tag).toMatch(/nowheel.*data-wheel-owner="1"/)
    }
    expect(html.match(/<textarea[^>]*class="nodrag nowheel"/)).toBeTruthy()
  }
})

it('shows media and final prompt before running, and exposes the real model alongside its display name', () => {
  const html = renderToStaticMarkup(createElement(ConcurrentNodeView, props(runner)))
  expect(html).toContain('data-concurrent-row="row-1"')
  // 全并发按钮的说明含“待运行”，行内容仍需在执行前显示真实预览。
  const { document } = parseHTML(html)
  const row = document.querySelector('[data-concurrent-row="row-1"]')
  expect(row?.textContent).not.toContain('待运行')
  expect(html).not.toContain('0 图')
  expect(html).not.toContain('<select')
  expect(html).toContain('https://example.invalid/hash-1')
  expect(html).toContain('使用冷色')
  expect(mocks.source).toHaveBeenLastCalledWith(expect.objectContaining({ apiOnly: false, apiAndWeb: true,
    apiLabel: '我的图像模型', data: expect.objectContaining({ model: 'real-model-id' }) }))
})
