import { MemoryRouter } from 'react-router-dom'
import { PlatformProvider } from '../../../app/providers/PlatformProvider'
import { createMemoryPlatform } from '../../../platform/memory'
import { createElement } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  openAgentBridge,
  resetAgentBridgeStateForTests,
  setAgentBridgeProjectMeta,
  getMcpAllowWriteAndGenerate,
} from '../../../state/ui/agentBridgeState'
import {
  BRIDGE_CLIENTS,
  buildContinueProjectPrompt,
  dshYamlConfigText,
  renderClientConfigPreview,
} from './bridgeClientCatalog'
import { AgentBridgeModal } from './AgentBridgeModal'
import * as connection from './useConnectClient'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const reactActEnvironment = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean
}
reactActEnvironment.IS_REACT_ACT_ENVIRONMENT = true

beforeEach(() => {
  resetAgentBridgeStateForTests()
})

describe('AgentBridgeModal · 外部 Agent 桥接中心', () => {
  it('支持切换客户端、展示 DeepSeek Harness YAML 预览（无 \\\\?\\）与权限分段切换', () => {
    setAgentBridgeProjectMeta({ projectId: 'p1', projectName: '春季主视觉', nodeCount: 8 })
    openAgentBridge()

    let tree!: TestRenderer.ReactTestRenderer
    act(() => {
      tree = TestRenderer.create(createElement(MemoryRouter, null,
        createElement(PlatformProvider, { create: () => createMemoryPlatform() }, createElement(AgentBridgeModal))))
    })

    // 新增客户端沿用目录顺序，通用导出始终在最后。
    const cards = tree.root.findAll((el) => typeof el.props['data-bridge-client'] === 'string')
    const builtIn = BRIDGE_CLIENTS.filter(client => client.id !== 'more')
    expect(cards.map(card => card.props['data-bridge-client'])).toEqual([
      ...builtIn.map(client => client.id), 'more',
    ])
    const icons = tree.root.findAll((el) => typeof el.props['data-bridge-client-icon'] === 'string')
    expect(icons).toHaveLength(BRIDGE_CLIENTS.length)

    // 默认处于只读观察，写/生成能力卡锁定
    expect(getMcpAllowWriteAndGenerate()).toBe(false)
    const toggleToolsBtn = tree.root.findByProps({ 'data-bridge-toggle-tools': true })
    expect(toggleToolsBtn.props['aria-expanded']).toBe(false)
    expect(tree.root.findAllByProps({ 'data-bridge-capabilities': true })).toHaveLength(0)
    expect(toggleToolsBtn.children.join('')).toContain('8 项只读能力')
    act(() => toggleToolsBtn.props.onClick())
    const paramsCapBefore = tree.root.find((el) => el.props['data-bridge-cap'] === 'params')
    expect(paramsCapBefore.props['data-bridge-cap-state']).toBe('locked')

    // 切换为「全能力操控」
    const fullBtn = tree.root.find((el) => el.props['data-bridge-mode'] === 'full')
    act(() => {
      fullBtn.props.onClick()
    })
    expect(getMcpAllowWriteAndGenerate()).toBe(true)
    expect(toggleToolsBtn.children.join('')).toContain('23 项能力')
    const paramsCapAfter = tree.root.find((el) => el.props['data-bridge-cap'] === 'params')
    expect(paramsCapAfter.props['data-bridge-cap-state']).toBe('unlocked')

    // 切换选中 DeepSeek Harness → 展示专属提示 & 展开配置抽屉查看 YAML
    const dshCard = tree.root.find((el) => el.props['data-bridge-client'] === 'deepseek-harness')
    act(() => {
      dshCard.props.onClick()
    })
    const dshNotice = tree.root.find((el) => el.props['data-bridge-dsh-notice'] === true)
    expect(dshNotice).toBeDefined()

    const toggleConfigBtn = tree.root.find((el) => el.props['data-bridge-toggle-config'] === true)
    act(() => {
      toggleConfigBtn.props.onClick()
    })
    const preview = tree.root.find((el) => el.props['data-bridge-config-preview'] === true)
    const yamlText = String(preview.children.join(''))
    expect(yamlText).toContain('@deepseek-ai/dsh-mcp-client')
    expect(yamlText).toContain('id: mcp-kongjie-canvas')
    expect(yamlText).toContain('serverName: kongjie_canvas')
    expect(yamlText).not.toContain('\\\\?\\')

    const collectText = (node: TestRenderer.ReactTestInstance | string): string => {
      if (typeof node === 'string') return node
      return node.children.map((c) => collectText(c as TestRenderer.ReactTestInstance | string)).join('')
    }

    // 切换查看全部工具抽屉，确认文案展示「共 23 项（只读 8 / 操控 15，仅当前画布）」
    act(() => toggleToolsBtn.props.onClick())
    const capPanel = tree.root.find((el) => el.props['data-bridge-capabilities'] === true)
    const capText = collectText(capPanel)
    expect(capText).toContain('23')
    expect(capText).toContain('8')
    expect(capText).toContain('15')
    expect(capText).toContain('仅当前画布')

    const toolsList = tree.root.find((el) => el.props['data-bridge-tools-list'] === true)
    expect(toolsList).toBeDefined()
    const toolsText = collectText(toolsList)
    expect(toolsText).toContain('仅当前画布')
    expect(toolsText).toContain('deleteItems')
    expect(toolsText).toContain('importLocalAsset')
    expect(toolsText).not.toContain('deleteNodes')
    expect(toolsText).not.toContain('deleteEdges')
    expect(toolsText).not.toContain('manageGroups')
    expect(toolsText).not.toContain('runGroup')
    act(() => tree.unmount())
  })

  it('卡片选择不启动，直启仅连接点击的客户端，通用复制不沿用上一张卡的格式', async () => {
    const connect = vi.fn().mockResolvedValue('就绪')
    vi.spyOn(connection, 'useConnectClient').mockReturnValue({ current: true, connect })
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    openAgentBridge()
    let tree!: TestRenderer.ReactTestRenderer
    await act(async () => {
      tree = TestRenderer.create(createElement(AgentBridgeModal))
    })
    const find = (key: string, value: string | boolean = true) =>
      tree.root.findByProps({ ['data-bridge-' + key]: value })
    const stopPropagation = vi.fn()
    const action = async (id: string) => {
      await act(async () => find('action', id).props.onClick({ stopPropagation }))
      expect(find('client', id).props['aria-pressed']).toBe(true)
    }
    act(() => find('client', 'codex').props.onClick())
    expect(connect).not.toHaveBeenCalled()
    await action('workbuddy')
    expect(connect).toHaveBeenCalledWith('workbuddy')
    expect(find('selected-path').findByType('code').props.title).toContain('.workbuddy')
    act(() => find('prefill').props.onChange({ currentTarget: { checked: false } }))
    await action('cursor')
    expect(find('prefill').props.checked).toBe(true)
    act(() => find('client', 'workbuddy').props.onClick())
    expect(find('prefill').props.checked).toBe(false)
    await action('deepseek-harness')
    expect(find('dsh-notice')).toBeDefined()
    await action('more')
    expect(JSON.parse(writeText.mock.calls[0]![0]).mcpServers['kongjie-canvas']).toBeDefined()
    expect(stopPropagation).toHaveBeenCalledTimes(4)
    expect(connect).toHaveBeenCalledTimes(2)
    act(() => tree.unmount())
  })

  it('continue-project 提示词与 YAML 渲染自动剥离 \\\\?\\ 并区分 DeepSeek Harness 命名空间', () => {
    const raw = {
      mcpServers: {
        'kongjie-canvas': {
          command: 'powershell.exe',
          args: ['-NoProfile', '-File', '\\\\?\\D:\\空界\\canvas-mcp.ps1'],
        },
      },
    }
    const yaml = dshYamlConfigText(raw)
    expect(yaml).toContain('D:\\\\空界\\\\canvas-mcp.ps1')
    expect(yaml).not.toContain('\\\\?\\')
    expect(renderClientConfigPreview('codex', raw)).toContain('[mcp_servers.kongjie-canvas]')

    const dshPrompt = buildContinueProjectPrompt(
      'deepseek-harness',
      { projectId: 'p1', projectName: '星环海报', nodeCount: 12 },
      true,
    )
    expect(dshPrompt).toContain('星环海报')
    expect(dshPrompt).toContain('12 个节点')
    expect(dshPrompt).toContain('共 23 项')
    expect(dshPrompt).toContain('仅当前画布')
    expect(dshPrompt).toContain('mcp__kongjie_canvas__pingGateway')
    expect(dshPrompt).toContain('mcp__kongjie_canvas__readGraph')
    expect(dshPrompt).toContain('mcp__kongjie_canvas__readImage')
    expect(dshPrompt).not.toContain('get_workspace_overview')
  })
})
