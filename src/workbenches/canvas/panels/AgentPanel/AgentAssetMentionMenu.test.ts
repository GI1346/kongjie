import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { AssetPlatformProvider } from '../../../../features/shared/assets/AssetPlatformContext'
import { createMemoryPlatform } from '../../../../platform/memory'
import { AgentAssetMentionMenu } from './AgentAssetMentionMenu'

const platform = createMemoryPlatform()

function renderMenu(nodes: Array<{ id: string; title?: string; type: string; data?: unknown }>) {
  return renderToStaticMarkup(
    createElement(
      AssetPlatformProvider,
      { platform },
      createElement(AgentAssetMentionMenu, {
        nodes,
        open: true,
        onToggle: vi.fn(),
        onClose: vi.fn(),
        onInsert: vi.fn(),
        onLocate: vi.fn(),
      }),
    ),
  )
}

describe('AgentAssetMentionMenu (#1234)', () => {
  it('仅过滤含素材的节点，默认展示近期 8 张并提供「显示更多」', () => {
    const nodes = [
      { id: 'prompt-1', title: '纯提示词', type: 'prompt', data: { text: 'hello' } },
      ...Array.from({ length: 10 }, (_, i) => ({
        id: `img-${i + 1}`,
        title: `图片 ${i + 1}`,
        type: 'generation',
        data: { assetHash: `hash-${i + 1}` },
      })),
    ]
    const html = renderMenu(nodes)
    expect(html).toContain('data-agent-asset-mention-menu')
    expect(html).not.toContain('data-agent-asset-mention-item="prompt-1"')
    // 近期 8 张 = img-10 .. img-3
    expect(html).toContain('data-agent-asset-mention-item="img-10"')
    expect(html).toContain('data-agent-asset-mention-item="img-3"')
    expect(html).not.toContain('data-agent-asset-mention-item="img-2"')
    expect(html).toContain('data-agent-asset-mention-more')
    expect(html).toContain('显示更多（还有 2 张）')
  })

  it('无生成素材时展示空态提示', () => {
    const html = renderMenu([{ id: 'p1', title: '提示词', type: 'prompt', data: {} }])
    expect(html).toContain('data-agent-asset-mention-empty')
    expect(html).not.toContain('data-agent-asset-mention-more')
  })
})
