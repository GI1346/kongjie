// @ts-expect-error -- tests read CSS source without adding Node types
import fs from 'node:fs'
import { createElement } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { describe, expect, it, vi } from 'vitest'
import { defaultCliTools } from '../../../../domain/shared/cliTools'
import { SourceModelMenu, type SourceModelMenuProps } from './SourceModelMenu'
import {
  apiProviderTabId,
  apiRowValue,
  buildSourceMenu,
  type SourceMenuTab,
} from './sourceMenuModel'

const mockAliases: Record<string, string> = {}

vi.mock('../../../../app/providers/ChannelStoreProvider', () => ({
  useModelDisplayName: () => (id: string) => mockAliases[id] ?? id,
}))

vi.mock('../ParamPicker', () => ({
  ParamPicker: ({ label, triggerTitle, triggerBadge, body }: { label: string; triggerTitle?: string; triggerBadge?: string; body: unknown }) =>
    createElement(
      'div',
      { 'data-mock-picker': '', 'data-label': label, 'data-title': triggerTitle, 'data-badge': triggerBadge },
      body as never,
    ),
}))

function sampleTabs(): SourceMenuTab[] {
  const jimeng = defaultCliTools().find((tool) => tool.id === 'jimeng')!
  return buildSourceMenu({
    apiModels: [
      { name: 'GPT Image 2', channelId: 'c1', channelName: '中转站 A' },
      { name: 'Flux 2', channelId: 'c2', channelName: '中转站 B' },
    ],
    apiProviders: [
      { channelId: 'c1', channelName: '中转站 A', models: ['GPT Image 2'] },
      { channelId: 'c2', channelName: '中转站 B', models: ['GPT Image 2', 'Flux 2'] },
    ],
    workflowRows: [
      {
        channelId: 'rh-cn',
        channelName: 'RunningHub',
        protocol: 'runninghub-api',
        entry: { id: '101', kind: 'app', provider: 'runninghub', title: '去水印', fields: [], fetchedAt: 0 },
      },
    ],
    siteOf: () => '国内站',
    cli: {
      desktop: true,
      tools: [{ tool: jimeng, status: 'ok' }],
    },
    wantedCategory: 'image',
    currentModel: '',
    currentInstance: 'default',
  })
}

function mount(overrides: Partial<SourceModelMenuProps> = {}) {
  const onPick = vi.fn()
  const onSettings = vi.fn()
  const onClose = vi.fn()
  const props: SourceModelMenuProps = {
    tabs: sampleTabs(),
    source: 'api',
    selected: { api: apiRowValue('GPT Image 2', 'c1') },
    label: 'GPT Image 2',
    providerLabel: '中转站 A',
    iconFor: () => null,
    open: true,
    onToggle: vi.fn(),
    onClose,
    onPick,
    onSettings,
    ...overrides,
  }
  let renderer: TestRenderer.ReactTestRenderer
  act(() => {
    renderer = TestRenderer.create(createElement(SourceModelMenu, props))
  })
  const find = (attr: string, value?: string) =>
    renderer!.root.findAll((node) => (value === undefined ? attr in node.props : node.props[attr] === value))
  return { renderer: renderer!, find, onPick, onSettings, onClose }
}

describe('模型菜单（两栏树形来源切换）', () => {
  it('首页对话菜单复用双栏并按选定渠道区别同名模型，不再套一层触发器', () => {
    const { find, onPick, onClose } = mount({ embedded: true, activeTabId: 'api:c1' })
    expect(find('data-mock-picker')).toHaveLength(0)
    expect(find('data-source-menu', 'api:c1')).toHaveLength(1)
    act(() => find('data-source-tab', 'api:c2')[0]!.props.onClick())
    const row = find('data-source-option', apiRowValue('GPT Image 2', 'c2'))[0]!
    expect(row.props['aria-selected']).toBe(false)
    act(() => row.props.onClick())
    expect(onPick.mock.calls[0]?.[0].pick.channelId).toBe('c2')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('首页切换到没有当前中转站的模态后，列表与高亮均回到全部 API', () => {
    const tabs = sampleTabs().filter(tab => tab.id === 'api' || tab.id === 'api:c1')
    const { find } = mount({ tabs, activeTabId: 'api:c2', popupSize: { width: 522, height: 398 } })
    expect(find('data-source-tab', 'api')[0]!.props['aria-selected']).toBe(true)
    expect(find('data-source-menu', 'api')).toHaveLength(1)
  })

  it('左栏平级顺排展示 工作流 / CLI / API / 各中转站（无折叠缩进）', () => {
    const { find } = mount()
    expect(find('data-source-tab').map((n) => n.props['data-source-tab'])).toEqual([
      'workflow',
      'cli',
      'api',
      'api:c1',
      'api:c2',
    ])
    act(() => find('data-source-tab', 'api')[0]!.props.onClick())
    expect(find('data-source-tab').map((n) => n.props['data-source-tab'])).toEqual([
      'workflow',
      'cli',
      'api',
      'api:c1',
      'api:c2',
    ])
  })

  it('全部 API 视图每行右侧带所属中转站角标，并支持按中转站名跨站搜索', () => {
    const { find, onPick } = mount()
    expect(find('data-source-provider-badge').map((n) => n.children.join(''))).toEqual([
      '中转站 A',
      '中转站 B',
      '中转站 B',
    ])
    act(() => find('data-source-search')[0]!.props.onChange({ target: { value: '中转站 B' } }))
    expect(find('data-source-option').map((n) => n.props['data-source-option'])).toEqual([
      apiRowValue('GPT Image 2', 'c2'),
      apiRowValue('Flux 2', 'c2'),
    ])
    act(() => find('data-source-option', apiRowValue('GPT Image 2', 'c2'))[0]!.props.onClick())
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({
      pick: expect.objectContaining({ source: 'api', model: 'GPT Image 2', channelId: 'c2' }),
    }))
  })

  it('选中具体中转站时只列该站模型（不重复贴右侧角标），搜索占位显示该中转站名', () => {
    const { find } = mount({ activeTabId: apiProviderTabId('c2') })
    expect(find('data-source-menu')[0]!.props['data-source-menu']).toBe('api:c2')
    expect(find('data-source-search')[0]!.props.placeholder).toBe('搜索 中转站 B...')
    expect(find('data-source-provider-badge')).toHaveLength(0)
    expect(find('data-source-option').map((n) => n.props['data-source-option'])).toEqual([
      apiRowValue('GPT Image 2', 'c2'),
      apiRowValue('Flux 2', 'c2'),
    ])
  })

  it('左栏底部固定为「模型设置」，点击跳转到模型服务（channels）', () => {
    const { find, onSettings } = mount()
    expect(find('data-source-settings', 'channels')).toHaveLength(1)
    act(() => find('data-source-tab', 'workflow')[0]!.props.onClick())
    expect(find('data-source-settings', 'channels')).toHaveLength(1)
    act(() => find('data-source-settings', 'channels')[0]!.props.onClick())
    expect(onSettings).toHaveBeenCalledWith('channels')
  })

  it('触发胶囊带所属中转站角标与悬停提示，并兼容自定义显示别名搜索', () => {
    mockAliases['GPT Image 2'] = '香蕉 2'
    try {
      const { find } = mount({ modelId: 'GPT Image 2', providerLabel: '中转站 A' })
      const pickerNode = find('data-mock-picker')[0]!
      expect(pickerNode.props['data-label']).toBe('香蕉 2')
      expect(pickerNode.props['data-badge']).toBe('中转站 A')
      expect(pickerNode.props['data-title']).toContain('中转站 A')
      expect(pickerNode.props['data-title']).toContain('GPT Image 2')

      act(() => find('data-source-search')[0]!.props.onChange({ target: { value: '香蕉' } }))
      expect(find('data-source-option').map((n) => n.props['data-source-option'])).toEqual([
        apiRowValue('GPT Image 2', 'c1'),
        apiRowValue('GPT Image 2', 'c2'),
      ])
    } finally {
      delete mockAliases['GPT Image 2']
    }
  })

  it('★ 只切标签不改节点：点 CLI 标签不发 onPick；点了一行才发', () => {
    const { find, onPick, onClose } = mount()
    act(() => find('data-source-tab', 'cli')[0]!.props.onClick())
    expect(onPick).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    act(() => find('data-source-option', 'cli::jimeng')[0]!.props.onClick())
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('网页版：CLI 标签置灰锁住并给原因；空标签给去设置', () => {
    const tabs = buildSourceMenu({
      apiModels: [],
      apiProviders: [],
      workflowRows: [],
      siteOf: () => '',
      cli: { desktop: false, tools: [] },
      wantedCategory: 'image',
      currentModel: '',
      currentInstance: 'default',
    })
    const { find, onSettings } = mount({ tabs, source: 'api', selected: {} })
    const cli = find('data-source-tab', 'cli')[0]!
    expect(cli.props.disabled).toBe(true)
    expect(cli.props['data-source-tab-locked']).toBe('true')
    act(() => find('data-source-empty-go', 'channels')[0]!.props.onClick())
    expect(onSettings).toHaveBeenCalledWith('channels')
  })

  it('多中转站标签时左栏保持固定高度内滚动，底部设置按钮不被挤出裁切', () => {
    const css = fs.readFileSync(new URL('./SourceModelMenu.module.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.tabs\s*\{[^}]*min-height:\s*0;[^}]*overflow:\s*hidden;/s)
    expect(css).toMatch(/\.railFooter\s*\{[^}]*flex:\s*0\s+0\s+auto;/s)
  })
})
