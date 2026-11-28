import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { AgentWelcome } from './AgentWelcome'

describe('AgentWelcome', () => {
  it('shows the canvas-agent capabilities and functional starter actions', () => {
    const html = renderToStaticMarkup(
      createElement(AgentWelcome, {
        skillCount: 15,
        onUseSuggestion: vi.fn(),
      }),
    )

    expect(html).toContain('今天想画点什么')
    expect(html).toContain('data-agent-welcome-deck')
    expect(html).toContain('data-agent-welcome-suggestion="image"')
    expect(html).toContain('data-agent-welcome-suggestion="workflow"')
    expect(html).toContain('data-agent-welcome-suggestion="skill"')
    expect(html).toContain('data-agent-welcome-suggestion="research"')
    expect(html).toContain('Skill 15')
    expect(html).toContain('参考素材')
    expect(html).toContain('自动执行')
  })
})
