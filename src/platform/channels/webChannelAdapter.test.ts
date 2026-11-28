import { describe, expect, it, vi } from 'vitest'
import { createMemoryPlatform } from '../memory'
import { createWebChannelAdapter } from './webChannelAdapter'
import type { AgentBrowserPort } from '../agentBrowser'
import type { ResolvedChannelConfig } from './registry'

function configFor(siteId: 'flow' | 'doubao'): ResolvedChannelConfig {
  return {
    id: `web:${siteId}`,
    protocol: `web-channel:${siteId}`,
    baseUrl: siteId === 'flow' ? 'https://labs.google/fx/tools/flow' : 'https://www.doubao.com/chat/',
    credentialRef: null,
    modelCache: [],
    apiKey: null,
  }
}

function browserMock(reply: unknown): AgentBrowserPort {
  return {
    load: vi.fn().mockResolvedValue(JSON.stringify({ loggedIn: true })),
    snapshot: vi.fn(),
    runAsync: vi.fn().mockResolvedValue(JSON.stringify(reply)),
    show: vi.fn().mockResolvedValue(undefined),
    hide: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    subscribe: () => () => undefined,
  }
}

describe('webChannelAdapter', () => {
  it('generateImage 从网页回传 dataUrl 落成 GeneratedAsset', async () => {
    const mem = createMemoryPlatform()
    const adapter = createWebChannelAdapter(configFor('flow'), {
      network: mem.network,
      assets: mem.assets,
      agentBrowser: browserMock({
        status: 'ok',
        assets: [{ dataUrl: 'data:image/png;base64,iVBORw0KGgo=', width: 1024, height: 1024 }],
      }),
    })
    const out = await adapter.generateImage(
      { kind: 'image', channelId: 'web:flow', model: 'imagen4', prompt: '画只橘猫', inputs: [], params: {} },
      new AbortController().signal,
    )
    expect(out).toHaveLength(1)
    expect(out[0]?.mime).toBe('image/png')
    expect(out[0]?.bytes.byteLength).toBeGreaterThan(0)
  })

  it('遇到 needs-auth 时亮出窗口并提示用户登录', async () => {
    const mem = createMemoryPlatform()
    const browser = browserMock({ status: 'needs-auth', message: '尚未登录 Google Flow' })
    const adapter = createWebChannelAdapter(configFor('flow'), {
      network: mem.network,
      assets: mem.assets,
      agentBrowser: browser,
    })
    await expect(
      adapter.generateImage(
        { kind: 'image', channelId: 'web:flow', model: 'imagen4', prompt: 'cat', inputs: [], params: {} },
        new AbortController().signal,
      ),
    ).rejects.toThrow()
    expect(browser.show).toHaveBeenCalledTimes(1)
  })

  it('completeText 返回豆包对话结果', async () => {
    const mem = createMemoryPlatform()
    const adapter = createWebChannelAdapter(configFor('doubao'), {
      network: mem.network,
      assets: mem.assets,
      agentBrowser: browserMock({ status: 'ok', text: '优化后的中文提示词' }),
    })
    const res = await adapter.completeText(
      { kind: 'text', channelId: 'web:doubao', model: 'chat', prompt: '润色一下', inputs: [], params: {} },
      new AbortController().signal,
    )
    expect(res.text).toBe('优化后的中文提示词')
  })
})
