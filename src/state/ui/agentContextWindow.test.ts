import { createElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import TestRenderer, { act } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChannelStoreContext } from '../../app/providers/ChannelStoreProvider'
import { PlatformProvider } from '../../app/providers/PlatformProvider'
import { createMemoryPlatform } from '../../platform/memory'
import { createChannelStore } from '../channel/channelStore'
import { AgentSettingsPanel } from '../../features/settings/AgentSettingsPanel'
import {
  __resetAgentContextWindowForTest,
  AGENT_CONTEXT_WINDOW_OPTIONS,
  DEFAULT_AGENT_CONTEXT_WINDOW,
  getAgentContextWindow,
  setAgentContextWindow,
  subscribeAgentContextWindow,
} from './agentContextWindow'

describe('agentContextWindow & 全局默认上下文记忆设置 (#1330)', () => {
  const installedStorage = { done: false }

  beforeEach(() => {
    if (typeof globalThis.window === 'undefined') {
      const bag = new Map<string, string>()
      ;(globalThis as { window?: unknown }).window = {
        localStorage: {
          getItem: (k: string) => bag.get(k) ?? null,
          setItem: (k: string, v: string) => void bag.set(k, String(v)),
          removeItem: (k: string) => void bag.delete(k),
        },
        requestAnimationFrame: (fn: FrameRequestCallback) => {
          fn(0)
          return 0
        },
      }
      installedStorage.done = true
    }
    __resetAgentContextWindowForTest()
  })

  afterEach(() => {
    __resetAgentContextWindowForTest()
    if (installedStorage.done) {
      delete (globalThis as { window?: unknown }).window
      installedStorage.done = false
    }
  })

  it('默认 20 条，仅接受 10/20/50/100 并持久化到 localStorage 与通知订阅者', () => {
    expect(DEFAULT_AGENT_CONTEXT_WINDOW).toBe(20)
    expect(AGENT_CONTEXT_WINDOW_OPTIONS).toEqual([10, 20, 50, 100])
    expect(getAgentContextWindow()).toBe(20)

    const listener = vi.fn()
    const unsub = subscribeAgentContextWindow(listener)

    setAgentContextWindow(20)
    expect(listener).not.toHaveBeenCalled()

    setAgentContextWindow(50)
    expect(getAgentContextWindow()).toBe(50)
    expect(window.localStorage.getItem('kongjie.agent.contextWindow.v1')).toBe('50')
    expect(listener).toHaveBeenCalledTimes(1)

    setAgentContextWindow('100')
    expect(getAgentContextWindow()).toBe(100)
    expect(listener).toHaveBeenCalledTimes(2)

    setAgentContextWindow(999)
    expect(getAgentContextWindow()).toBe(20)

    unsub()
    setAgentContextWindow(10)
    expect(listener).toHaveBeenCalledTimes(3) // 2 before unsub + wait: invalid reset fired #3, so after unsub still 3!
  })

  it('AgentSettingsPanel 基础页渲染默认上下文记忆卡片，点击档位同步持久化', async () => {
    const platform = createMemoryPlatform()
    const channels = createChannelStore(platform, { seedBuiltins: false })
    let tree!: TestRenderer.ReactTestRenderer

    await act(async () => {
      tree = TestRenderer.create(
        createElement(
          PlatformProvider,
          { create: () => platform },
          createElement(
            ChannelStoreContext.Provider,
            { value: channels },
            createElement(
              MemoryRouter,
              null,
              createElement(AgentSettingsPanel, { tab: 'basic', onTabChange: vi.fn() }),
            ),
          ),
        ),
      )
    })

    const section = tree.root.findByProps({ 'data-agent-context-window-setting': true })
    expect(section.props['data-agent-context-window-value']).toBe('20')

    const btn50 = tree.root.findByProps({ 'data-agent-context-window-option': '50' })
    expect(btn50.props['aria-pressed']).toBe(false)

    await act(async () => {
      btn50.props.onClick()
    })

    expect(getAgentContextWindow()).toBe(50)
    expect(tree.root.findByProps({ 'data-agent-context-window-option': '50' }).props['aria-pressed']).toBe(true)

    await act(async () => {
      tree.unmount()
    })
  })
})
