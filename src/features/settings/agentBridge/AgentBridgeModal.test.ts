import { MemoryRouter } from 'react-router-dom'
import { PlatformProvider } from '../../../app/providers/PlatformProvider'
import { createMemoryPlatform } from '../../../platform/memory'
import { createElement } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  closeDoubaoSetup,
  getAgentBridgeState,
  openDoubaoSetup,
  openAgentBridge,
  resetAgentBridgeStateForTests,
  setAgentBridgeProjectMeta,
  getMcpAllowWriteAndGenerate,
} from '../../../state/ui/agentBridgeState'
import {
  buildContinueProjectPrompt,
  dshYamlConfigText,
  renderClientConfigPreview,
} from './bridgeClientCatalog'
import { AgentBridgeModal } from './AgentBridgeModal'

const reactActEnvironment = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean
}
reactActEnvironment.IS_REACT_ACT_ENVIRONMENT = true

beforeEach(() => {
  resetAgentBridgeStateForTests()
})

describe('AgentBridgeModal · 外部 Agent 桥接中心', () => {
  it('豆包快捷入口可取消，配置页重开后返回原页，保留权限与三项手填信息', () => {
    const command = 'C:\\Program Files\\空界\\resources\\canvas-mcp.cmd'
    openDoubaoSetup(command)
    closeDoubaoSetup()
    expect(getAgentBridgeState().open).toBe(false)
    openAgentBridge()
    openDoubaoSetup(command)
    let tree!: TestRenderer.ReactTestRenderer
    act(() => {
      tree = TestRenderer.create(createElement(MemoryRouter, null,
        createElement(PlatformProvider, { create: () => createMemoryPlatform() }, createElement(AgentBridgeModal))))
    })
    const dialog = tree.root.findByType('dialog')
    expect(dialog.findAllByType('code').map(field => field.children[0])).toEqual([
      'kongjie-canvas', 'STDIO', command,
    ])
    expect(dialog.findAllByType('button').filter(b => b.props['aria-label']?.startsWith('复制'))).toHaveLength(3)
    expect(JSON.stringify(tree.toJSON())).toContain('「参数」和「环境变量」留空')
    act(() => { closeDoubaoSetup() })
    expect(getAgentBridgeState()).toMatchObject({ open: true, selectedClientId: 'doubao-work', mcpAllowWriteAndGenerate: false })
    expect(tree.root.findAllByType('dialog')).toHaveLength(0)
    act(() => tree.unmount())
  })

  it('支持切换客户端、展示 DeepSeek Harness YAML 预览（无 \\\\?\\）与权限分段切换', () => {
    setAgentBridgeProjectMeta({ projectId: 'p1', projectName: '春季主视觉', nodeCount: 8 })
    openAgentBridge()

    let tree!: TestRenderer.ReactTestRenderer
    act(() => {
      tree = TestRenderer.create(createElement(MemoryRouter, null,
        createElement(PlatformProvider, { create: () => createMemoryPlatform() }, createElement(AgentBridgeModal))))
    })

    // 9 张客户端卡片且每张均渲染品牌 SVG 图标
    const cards = tree.root.findAll((el) => typeof el.props['data-bridge-client'] === 'string')
    expect(cards).toHaveLength(9)
    const icons = tree.root.findAll((el) => typeof el.props['data-bridge-client-icon'] === 'string')
    expect(icons).toHaveLength(9)

    // 默认处于只读观察，写/生成能力卡锁定
    expect(getMcpAllowWriteAndGenerate()).toBe(false)
    const paramsCapBefore = tree.root.find((el) => el.props['data-bridge-cap'] === 'params')
    expect(paramsCapBefore.props['data-bridge-cap-state']).toBe('locked')

    // 切换为「全能力操控」
    const fullBtn = tree.root.find((el) => el.props['data-bridge-mode'] === 'full')
    act(() => {
      fullBtn.props.onClick()
    })
    expect(getMcpAllowWriteAndGenerate()).toBe(true)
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
    const capPanel = tree.root.find((el) => el.props['data-bridge-capabilities'] === true)
    const capText = collectText(capPanel)
    expect(capText).toContain('23')
    expect(capText).toContain('8')
    expect(capText).toContain('15')
    expect(capText).toContain('仅当前画布')

    const toggleToolsBtn = tree.root.find((el) => el.props['data-bridge-toggle-tools'] === true)
    act(() => {
      toggleToolsBtn.props.onClick()
    })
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
