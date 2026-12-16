import { createElement } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { beforeEach, describe, expect, it } from 'vitest'
import {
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
  it('支持切换客户端、展示 DeepSeek Harness YAML 预览（无 \\\\?\\）与权限分段切换', () => {
    setAgentBridgeProjectMeta({ projectId: 'p1', projectName: '春季主视觉', nodeCount: 8 })
    openAgentBridge()

    let tree!: TestRenderer.ReactTestRenderer
    act(() => {
      tree = TestRenderer.create(createElement(AgentBridgeModal))
    })

    // 4x2 = 8 张客户端卡片且每张均渲染品牌 SVG 图标
    const cards = tree.root.findAll((el) => typeof el.props['data-bridge-client'] === 'string')
    expect(cards).toHaveLength(8)
    const icons = tree.root.findAll((el) => typeof el.props['data-bridge-client-icon'] === 'string')
    expect(icons).toHaveLength(8)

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

    // 切换查看全部工具抽屉
    const toggleToolsBtn = tree.root.find((el) => el.props['data-bridge-toggle-tools'] === true)
    act(() => {
      toggleToolsBtn.props.onClick()
    })
    const toolsList = tree.root.find((el) => el.props['data-bridge-tools-list'] === true)
    expect(toolsList).toBeDefined()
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
    expect(dshPrompt).toContain('mcp__kongjie_canvas__get_workspace_overview')
    expect(dshPrompt).toContain('按需调用')
    expect(dshPrompt).toContain('避免首轮全量拉取')
    expect(dshPrompt).not.toContain('mcp__kongjie_canvas__list_models')
  })
})
