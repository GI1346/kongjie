import { describe, expect, it } from 'vitest'
import { defaultCliTools } from '../../../../domain/shared/cliTools'
import type { WorkflowEntry } from '../../../../domain/project/workflowParams'
import {
  apiProviderTabId,
  apiRowValue,
  buildSourceMenu,
  cliCapabilityText,
  cliProtocolOf,
  cliStatusText,
  type SourceMenuInput,
} from './sourceMenuModel'
import { workflowSourceRows } from './workflowPanelSources'

const FLOW: WorkflowEntry = {
  id: 'w1',
  title: '视频超分',
  provider: 'runninghub',
  fetchedAt: 0,
  kind: 'workflow',
  fields: [
    {
      id: '6::text',
      nodeId: '6',
      fieldName: 'text',
      type: 'text',
      label: '提示词',
      value: 'a',
      enabled: true,
      group: '',
      options: [],
      min: null,
      max: null,
      step: null,
      seed: false,
      required: false,
      mediaOrder: 0,
    },
    {
      id: '7::seed',
      nodeId: '7',
      fieldName: 'seed',
      type: 'number',
      label: '种子',
      value: '1',
      enabled: false,
      group: '',
      options: [],
      min: null,
      max: null,
      step: null,
      seed: true,
      required: false,
      mediaOrder: 0,
    },
  ],
}
const APP: WorkflowEntry = { id: 'a1', title: '风格迁移', provider: 'runninghub', fetchedAt: 0, kind: 'app', fields: [] }

function input(overrides: Partial<SourceMenuInput> = {}): SourceMenuInput {
  const tools = defaultCliTools()
  return {
    apiModels: [
      { name: 'GPT Image 2', channelId: 'c1', channelName: '中转站 A' },
      { name: 'Flux 2', channelId: '', channelName: '' },
    ],
    workflowRows: workflowSourceRows({
      channels: [
        { id: 'rh-cn', name: 'RH', protocol: 'runninghub-api', baseUrl: 'https://www.runninghub.cn', entries: [FLOW] },
        { id: 'rh-ai', name: 'RH 国际', protocol: 'runninghub-api', baseUrl: 'https://www.runninghub.ai', entries: [APP] },
      ],
    }),
    siteOf: (id) => (id === 'rh-ai' ? '国际站' : '国内站'),
    cli: {
      desktop: true,
      tools: tools.map((tool) => ({ tool, status: tool.id === 'gemini' ? 'missing' : 'ok' })),
    },
    wantedCategory: 'image',
    currentModel: '',
    currentInstance: 'default',
    ...overrides,
  }
}

describe('标签与 API 服务商树', () => {
  it('左栏顺序为 工作流 / CLI / 分隔线 / API ↓ 各中转站服务商，且彻底不含网页渠道', () => {
    const toolsCount = defaultCliTools().length
    const tabs = buildSourceMenu(
      input({
        apiProviders: [
          { channelId: 'relay-a', channelName: '中转站 A', models: ['gpt-image-1', 'flux-pro'] },
          { channelId: 'relay-b', channelName: '中转站 B', models: ['gpt-image-1'] },
        ],
      }),
    )
    expect(tabs.map((tab) => [tab.id ?? tab.source, tab.label, tab.count, Boolean(tab.dividerBefore), tab.treeRole])).toEqual([
      ['workflow', '工作流', 2, false, undefined],
      ['cli', 'CLI', toolsCount, false, undefined],
      ['api', 'API', 3, true, 'api-root'],
      ['api:relay-a', '中转站 A', 2, false, 'api-provider'],
      ['api:relay-b', '中转站 B', 1, false, 'api-provider'],
    ])
    expect(tabs.some((tab) => tab.source === 'web')).toBe(false)
    expect(tabs.find((tab) => tab.id === 'api')?.settings).toEqual({ label: '模型设置', action: 'channels' })
  })

  it('全部 API 视图每行带所属中转站次要标签区分重名模型；单站视图只列该站模型且不重复贴角标', () => {
    const tabs = buildSourceMenu(
      input({
        apiProviders: [
          { channelId: 'relay-a', channelName: '中转站 A', models: ['gpt-image-1'] },
          { channelId: 'relay-b', channelName: '中转站 B', models: ['gpt-image-1'] },
        ],
      }),
    )
    const apiRoot = tabs.find((t) => t.id === 'api')!
    expect(apiRoot.groups[0]!.rows.map((r) => [r.value, r.label, r.providerBadge, r.pick.channelId])).toEqual([
      [apiRowValue('gpt-image-1', 'relay-a'), 'gpt-image-1', '中转站 A', 'relay-a'],
      [apiRowValue('gpt-image-1', 'relay-b'), 'gpt-image-1', '中转站 B', 'relay-b'],
    ])

    const relayB = tabs.find((t) => t.id === apiProviderTabId('relay-b'))!
    expect(relayB.searchPlaceholder).toBe('搜索 中转站 B...')
    expect(relayB.groups[0]!.rows.map((r) => [r.value, r.label, r.providerBadge, r.pick.channelId])).toEqual([
      [apiRowValue('gpt-image-1', 'relay-b'), 'gpt-image-1', undefined, 'relay-b'],
    ])
  })

  it('apiOnly（提示词节点 / 并发节点）：仅展示 API 及下属中转站树，不带工作流和 CLI', () => {
    const tabs = buildSourceMenu(
      input({
        apiOnly: true,
        apiProviders: [{ channelId: 'c1', channelName: 'OpenAI 中转', models: ['gpt-4o', 'claude-3.7'] }],
      }),
    )
    expect(tabs.map((tab) => [tab.id ?? tab.source, tab.dividerBefore])).toEqual([
      ['api', false],
      ['api:c1', undefined],
    ])
    expect(tabs[0]!.count).toBe(2)
  })

  it('中转站/API 右侧列表按厂商稳定归组，且同厂商内按自然版本排序', () => {
    const tabs = buildSourceMenu(
      input({
        apiProviders: [
          {
            channelId: 'soon',
            channelName: 'SoonStudio',
            models: [
              'custom-unknown-model',
              'wan2.6-i2v',
              'gemini-nano-banana-3',
              'gpt-image-2.6-sunburst',
              'kling-v2',
              'seedream-4.0',
              'gpt-image-2.5-1k',
              'gemini-nano-banana-2.1',
              'gpt-image-2.6-1k',
              'qwen-image',
              'gpt-image-2.5-flare',
            ],
          },
        ],
      }),
    )
    const providerTab = tabs.find((tab) => tab.id === apiProviderTabId('soon'))!
    const labels = providerTab.groups[0]!.rows.map((row) => row.label)
    expect(labels).toEqual([
      'gpt-image-2.5-1k',
      'gpt-image-2.5-flare',
      'gpt-image-2.6-1k',
      'gpt-image-2.6-sunburst',
      'gemini-nano-banana-2.1',
      'gemini-nano-banana-3',
      'seedream-4.0',
      'qwen-image',
      'wan2.6-i2v',
      'kling-v2',
      'custom-unknown-model',
    ])
  })

  it('空标签：计数 0、无分组，给一句话（菜单据此画「去设置」）', () => {
    const tabs = buildSourceMenu(input({ apiModels: [], apiProviders: [], workflowRows: [], cli: { desktop: true, tools: [] } }))
    for (const tab of tabs) {
      expect(tab.count).toBe(0)
      expect(tab.groups).toEqual([])
      expect(tab.empty.length).toBeGreaterThan(0)
    }
  })
})

describe('工作流标签', () => {
  it('保留 AI 应用分组，普通工作流前不再重复「工作流」标题；副标题仍完整', () => {
    const flow = buildSourceMenu(input()).find((t) => t.source === 'workflow')!
    expect(flow.groups.map((group) => group.label)).toEqual(['AI 应用', ''])
    expect(flow.groups[0]!.rows[0]).toMatchObject({
      label: '风格迁移',
      hint: '国际站 · 0 个参数',
      icon: { kind: 'channel', protocol: 'runninghub-api' },
    })
    expect(flow.groups[1]!.rows[0]).toMatchObject({
      label: '视频超分',
      hint: '国内站 · 1 个参数 · 24G',
    })
  })

  it('当前条目选了 48G：副标题跟着写 48G', () => {
    const flow = buildSourceMenu(input({ currentModel: 'workflow:w1', currentInstance: 'plus' })).find((t) => t.source === 'workflow')!
    expect(flow.groups[1]!.rows[0]!.hint).toBe('国内站 · 1 个参数 · 48G')
  })

  it('点了切成工作流来源，带上条目自己的默认提交体、实例回默认', () => {
    const wf = buildSourceMenu(input()).find((t) => t.source === 'workflow')!.groups[1]!.rows[0]!
    expect(wf.pick).toMatchObject({
      source: 'workflow',
      model: 'workflow:w1',
      channelId: 'rh-cn',
      defaults: { workflowInstance: 'default' },
    })
  })
})

describe('CLI 标签', () => {
  it('每个工具一行：状态点、副标题「本机账号额度 · 能力」、点了切成 cli:<tool>', () => {
    const cli = buildSourceMenu(input()).find((t) => t.source === 'cli')!
    const jimeng = cli.groups[0]!.rows.find((row) => row.value === 'cli::jimeng')!
    expect(jimeng).toMatchObject({
      value: 'cli::jimeng',
      status: 'ok',
      pick: { source: 'cli', model: 'cli:jimeng', channelId: 'cli:jimeng' },
    })
    expect(jimeng.hint).toMatch(/^本机账号额度 · /)
  })

  it('工具报不出这个类别 → 那一行置灰并说明（生图节点里的 Codex）', () => {
    const cli = buildSourceMenu(input()).find((t) => t.source === 'cli')!
    const codex = cli.groups[0]!.rows.find((row) => row.value === 'cli::codex')!
    expect(codex.disabled).toBe(true)
    expect(codex.title).toContain('不能出图')
  })

  it('网页版：标签锁住并写明需要桌面版；桌面版不锁', () => {
    const web = buildSourceMenu(input({ cli: { desktop: false, tools: [] } })).find((t) => t.source === 'cli')!
    expect(web.locked).toContain('桌面版')
    expect(buildSourceMenu(input()).find((t) => t.source === 'cli')!.locked).toBeUndefined()
  })

  it('状态文案 / 能力文案 / 协议反查', () => {
    expect(cliStatusText('ok')).toBe('可用')
    expect(cliStatusText('missing')).toBe('未检测到')
    expect(cliCapabilityText(defaultCliTools().find((tool) => tool.id === 'codex')!)).toBe('对话')
    expect(cliProtocolOf('jimeng')).toBe('jimeng-cli')
  })
})
