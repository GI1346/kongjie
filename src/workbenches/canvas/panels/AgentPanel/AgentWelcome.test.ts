import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { WELCOME_SCENES } from './agentWelcomeScenes'
import { AgentWelcome } from './AgentWelcome'

describe('AgentWelcome', () => {
  it('展示手绘矢量「今天想画点什么」标题、场景分类切换与 1:1 提示词卡片', () => {
    const html = renderToStaticMarkup(
      createElement(AgentWelcome, {
        skillCount: 15,
        onUseSuggestion: vi.fn(),
      }),
    )

    expect(html).toContain('aria-label="今天想画点什么？"')
    expect(html).toContain('data-agent-welcome-wordmark')
    expect(html).toContain('data-agent-welcome-scenes')
    for (const scene of WELCOME_SCENES) {
      expect(html).toContain(`data-agent-welcome-scene="${scene.id}"`)
    }
    expect(html).toContain('data-agent-welcome-deck')
    for (const card of WELCOME_SCENES[0]!.cards) {
      expect(html).toContain(`data-agent-welcome-suggestion="${card.id}"`)
      expect(html).toContain(card.text)
    }
    expect(html).not.toContain('data-agent-welcome-hint')
  })
})
