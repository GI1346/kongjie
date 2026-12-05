// @ts-expect-error -- tests read source CSS without adding Node types to the app
import fs from 'node:fs'
import { createElement } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { defaultCliTools } from '../../../../domain/shared/cliTools'
import { defaultWebChannels } from '../../../../domain/shared/webChannels'
import { SourceModelMenu, type SourceModelMenuProps } from './SourceModelMenu'
import { ChannelStoreContext } from '../../../../app/providers/ChannelStoreProvider'
import { createMemoryPlatform } from '../../../../platform/memory'
import { createChannelStore } from '../../../../state/channel/channelStore'
import { buildSourceMenu } from './sourceMenuModel'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
/** ParamPicker 的定位 / 点外关闭要 window / document：给最小桩（node 环境，无 jsdom） */
beforeAll(() => {
  vi.stubGlobal('window', { innerHeight: 900, innerWidth: 1440 })
  vi.stubGlobal('document', { addEventListener: () => {}, removeEventListener: () => {} })
})
afterAll(() => vi.unstubAllGlobals())

/**
 * 模型菜单交互（对账 #1133）：**只切标签不改节点、点了一行才切**；打开时停在节点当前来源；
 * 网页版 CLI 锁住；空标签一句话 + 去设置；第四枚设置动作跟随当前标签。
 */
const rect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 }
const fakeNode = () => ({
  getBoundingClientRect: () => rect,
  closest: () => null,
  querySelector: () => null,
  contains: () => false,
  scrollTo: () => {},
  offsetHeight: 0,
  offsetWidth: 0,
  offsetTop: 0,
  scrollTop: 0,
  style: {},
})

function tabs(desktop = true, empty = false) {
  return buildSourceMenu({
    apiModels: empty ? [] : [{ name: 'GPT Image 2', channelId: 'ch-a', channelName: '渠道 A' }],
    workflowRows: [],
    siteOf: () => '国内站',
    cli: { desktop, tools: defaultCliTools().map((tool) => ({ tool, status: 'ok' as const })) },
    wantedCategory: 'image',
    currentModel: '',
    currentInstance: 'default',
  })
}

function mount(over: Partial<SourceModelMenuProps> = {}, names: Record<string, string> = {}) {
  const store = createChannelStore(createMemoryPlatform(), { seedBuiltins: false })
  store.setState({ modelDisplayNames: names })
  const onPick = vi.fn()
  const onSettings = vi.fn()
  const onClose = vi.fn()
  const props: SourceModelMenuProps = {
    tabs: tabs(),
    source: 'api',
    selected: { api: 'api::GPT Image 2' },
    label: 'GPT Image 2',
    iconFor: () => null,
    open: true,
    onToggle: () => {},
    onClose,
    onPick,
    onSettings,
    ...over,
  }
  let renderer!: TestRenderer.ReactTestRenderer
  act(() => {
    renderer = TestRenderer.create(createElement(ChannelStoreContext.Provider, { value: store }, createElement(SourceModelMenu, props)), { createNodeMock: fakeNode })
  })
  const find = (attr: string, value?: string) =>
    renderer.root.findAll((node) => typeof node.type === 'string' && node.props[attr] !== undefined && (value === undefined || node.props[attr] === value))
  return { renderer, find, onPick, onSettings, onClose }
}

describe('模型菜单（内嵌来源切换）', () => {
  it('shows aliases and full hover text, searches either name, and selects the real ID', () => {
    const id = 'GPT Image 2'
    const { find, onPick } = mount({ modelId: id }, { [id]: '插画主力' })
    const text = find('data-source-option', 'api::GPT Image 2')[0]!
    expect(text.props.title).toBe('插画主力（GPT Image 2）')
    expect(text.findAll((node) => node.props.children === '插画主力').length).toBeGreaterThan(0)
    expect(find('data-param-chip', 'model')[0]!.props.title).toBe('插画主力（GPT Image 2）')
    for (const q of ['插画', 'image 2', 'gpt 主力']) {
      act(() => find('data-source-search')[0]!.props.onChange({ target: { value: q } }))
      expect(find('data-source-option', 'api::GPT Image 2')).toHaveLength(1)
    }
    act(() => find('data-source-option', 'api::GPT Image 2')[0]!.props.onClick())
    expect(onPick.mock.calls[0]![0].pick.model).toBe(id)
  })
  it('打开时停在节点当前来源；标签带计数', () => {
    const { find } = mount({ source: 'cli', selected: { cli: 'cli::jimeng' } })
    expect(find('data-source-menu')[0]!.props['data-source-menu']).toBe('cli')
    const on = find('data-source-tab').filter((node) => node.props['aria-selected'])
    expect(on.map((node) => node.props['data-source-tab'])).toEqual(['cli'])
  })

  it('★ 只切标签不改节点：点 CLI 标签不发 onPick；点了一行才发', () => {
    const { find, onPick, onClose } = mount()
    act(() => find('data-source-tab', 'cli')[0]!.props.onClick())
    expect(onPick).not.toHaveBeenCalled()
    expect(find('data-source-menu')[0]!.props['data-source-menu']).toBe('cli')
    act(() => find('data-source-option', 'cli::jimeng')[0]!.props.onClick())
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick.mock.calls[0]![0].pick).toEqual({ source: 'cli', model: 'cli:jimeng', channelId: 'cli:jimeng' })
    expect(onClose).toHaveBeenCalled()
  })

  it('方案 A 双栏：右栏带搜索过滤，左栏底部设置动作跟随当前标签', () => {
    const { find, onSettings, onClose } = mount()
    const search = find('data-source-search')[0]!
    expect(search).toBeDefined()
    act(() => search.props.onChange({ target: { value: '不存在的模型' } }))
    expect(find('data-source-search-empty')).toHaveLength(1)
    expect(find('data-source-option')).toHaveLength(0)

    expect(find('data-source-settings', 'channels')).toHaveLength(1)
    act(() => find('data-source-tab', 'workflow')[0]!.props.onClick())
    expect(find('data-source-settings', 'workflows')).toHaveLength(1)
    act(() => find('data-source-settings', 'workflows')[0]!.props.onClick())
    expect(onSettings).toHaveBeenCalledWith('workflows')
    expect(onClose).toHaveBeenCalled()
    act(() => find('data-source-tab', 'cli')[0]!.props.onClick())
    expect(find('data-source-settings', 'cli')).toHaveLength(1)
    expect(find('data-source-search')[0]!.props.value).toBe('')
  })

  it('网页版：CLI 标签置灰锁住并给原因', () => {
    const { find } = mount({ tabs: tabs(false) })
    const cli = find('data-source-tab', 'cli')[0]!
    expect(cli.props.disabled).toBe(true)
    expect(cli.props.title).toMatch(/桌面版/)
  })

  it('空标签：一句话 + 去设置（走该标签的设置入口）', () => {
    const { find, onSettings } = mount({ tabs: tabs(true, true), selected: {} })
    expect(find('data-source-empty', 'api')).toHaveLength(1)
    act(() => find('data-source-empty-go', 'channels')[0]!.props.onClick())
    expect(onSettings).toHaveBeenCalledWith('channels')
  })

  it('API 行只显示模型名（不写「图片」这类类别）；只有「还没有渠道提供」这种有用的话才两行', () => {
    const api = tabs().slice()
    api[0] = {
      ...api[0]!,
      groups: [
        ...api[0]!.groups,
        { label: '未配置', rows: [{ value: 'api::Midjourney', label: 'Midjourney', hint: '还没有渠道提供', icon: { kind: 'model', name: 'Midjourney' }, pick: { source: 'api', model: 'Midjourney', channelId: '' } }] },
      ],
    }
    const { find } = mount({ tabs: api })
    const texts = (value: string) =>
      find('data-source-option', value)[0]!.findAll((node) => typeof node.type === 'string' && typeof node.props.children === 'string').map((node) => node.props.children)
    expect(texts('api::GPT Image 2')).toEqual(['GPT Image 2', '✓'])
    /** 单行：名字直接挂在行上，不包两行容器（不触发 `.row:has(> .rowBody)` 的 56px） */
    const plain = find('data-source-option', 'api::GPT Image 2')[0]!
    expect(plain.findAll((node) => node.type === 'span' && Array.isArray(node.props.children))).toHaveLength(0)
    expect(texts('api::Midjourney')).toEqual(['Midjourney', '还没有渠道提供'])
  })

  it('API 平铺：同名模型多渠道只一行，菜单里不出现渠道名', () => {
    const api = buildSourceMenu({
      apiModels: [
        { name: 'GPT Image 2', channelId: 'ch-a', channelName: '渠道 A' },
        { name: 'GPT Image 2', channelId: 'ch-b', channelName: '渠道 B' },
      ],
      workflowRows: [],
      siteOf: () => '国内站',
      cli: null,
      wantedCategory: 'image',
      currentModel: '',
      currentInstance: 'default',
    })
    const { find, onPick } = mount({ tabs: api })
    expect(find('data-source-option', 'api::GPT Image 2')).toHaveLength(1)
    const strings = find('data-source-menu', 'api')[0]!.findAll((node) => typeof node.props.children === 'string').map((node) => node.props.children)
    expect(strings.join('|')).not.toMatch(/渠道 A|渠道 B/)
    act(() => find('data-source-option', 'api::GPT Image 2')[0]!.props.onClick())
    expect(onPick.mock.calls[0]![0].pick).toEqual({ source: 'api', model: 'GPT Image 2', channelId: '' })
  })

  it('工作流 / CLI 行的副标题保留', () => {
    const { find } = mount({ source: 'cli', selected: {} })
    const hint = find('data-source-option', 'cli::jimeng')[0]!.findAll((node) => node.props.children === '本机账号额度 · 出图 / 出视频')
    expect(hint.length).toBeGreaterThan(0)
  })

  it('chip 不再渲染来源文字角标，只保留传入的品牌图标和模型名', () => {
    const { find } = mount({ source: 'workflow', open: false })
    expect(find('data-source-badge')).toHaveLength(0)
    expect(find('data-param-chip', 'model')).toHaveLength(1)
  })

  it('方案 B：左栏支持直接切到 Flow / 豆包网页渠道并选中模型', () => {
    const webTabs = buildSourceMenu({
      apiModels: [],
      workflowRows: [],
      siteOf: () => '国内站',
      cli: { desktop: true, tools: [] },
      webChannels: { desktop: true, sites: defaultWebChannels() },
      wantedCategory: 'image',
      currentModel: '',
      currentInstance: 'default',
    })
    const { find, onPick } = mount({ tabs: webTabs, source: 'web', activeTabId: 'web:flow', selected: {} })
    expect(find('data-source-menu')[0]!.props['data-source-menu']).toBe('web:flow')
    act(() => find('data-source-tab', 'web:doubao')[0]!.props.onClick())
    expect(find('data-source-menu')[0]!.props['data-source-menu']).toBe('web:doubao')
    act(() => find('data-source-option', 'web::doubao:seedream-5.5')[0]!.props.onClick())
    expect(onPick.mock.calls[0]![0].pick).toMatchObject({ source: 'web', model: 'web:doubao:seedream-5.5', channelId: 'web:doubao' })
  })

  it('★ 9 个以上标签时左栏保持固定高度内滚动，底部设置按钮不被挤出裁切', () => {
    const allSites = defaultWebChannels().map((s) => ({ ...s, enabled: true }))
    const webTabs = buildSourceMenu({
      apiModels: [],
      workflowRows: [],
      siteOf: () => '国内站',
      cli: { desktop: true, tools: [] },
      webChannels: { desktop: true, sites: allSites },
      wantedCategory: 'image',
      currentModel: '',
      currentInstance: 'default',
    })
    const { find } = mount({ tabs: webTabs, source: 'web', activeTabId: 'web:flow', selected: {} })
    expect(find('data-source-tab').length).toBeGreaterThanOrEqual(8)
    expect(find('data-source-settings')).toHaveLength(1)
    const css = fs.readFileSync(new URL('./SourceModelMenu.module.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.tabs\s*\{[^}]*min-height:\s*0;[^}]*overflow:\s*hidden;/s)
    expect(css).toMatch(/\.railFooter\s*\{[^}]*flex:\s*0\s+0\s+auto;/s)
  })
})
