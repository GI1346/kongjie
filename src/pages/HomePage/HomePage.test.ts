import { createElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import TestRenderer, { act, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlatformProvider } from '../../app/providers/PlatformProvider'
import { ChannelStoreProvider } from '../../app/providers/ChannelStoreProvider'
import { createMemoryPlatform } from '../../platform/memory/index'
import type { PlatformKit, StoragePort } from '../../platform/ports'
import { notifyProjectsChanged } from '../../state/project/projectEvents'
import { createProjectRepository } from '../../state/project/repository'
import { HomePage } from './HomePage'
import { loadHomeDashboardData } from './homeDataLoader'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function collectText(renderer: ReactTestRenderer): string {
  const parts: string[] = []
  const visit = (node: unknown) => {
    if (typeof node === 'string' || typeof node === 'number') {
      parts.push(String(node))
      return
    }
    if (!node || typeof node !== 'object') return
    const children = (node as { children?: unknown[] }).children
    if (Array.isArray(children)) {
      for (const child of children) visit(child)
    }
  }
  visit(renderer.toJSON())
  return parts.join(' ')
}

function mountHome(platform: PlatformKit) {
  let renderer!: ReactTestRenderer
  act(() => {
    renderer = TestRenderer.create(
      createElement(
        PlatformProvider,
        { create: () => platform },
        createElement(
          ChannelStoreProvider,
          null,
          createElement(MemoryRouter, { initialEntries: ['/'] }, createElement(HomePage)),
        ),
      ),
    )
  })
  return renderer
}

describe('HomePage 加载态与数据库死锁恢复', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('loading 态显示「加载项目中…」，严禁误报「还没有最近项目」', () => {
    vi.useFakeTimers()
    const base = createMemoryPlatform()
    const hangingStorage: StoragePort = {
      ...base.storage,
      open: () => new Promise(() => {}),
      query: () => new Promise(() => {}),
      estimateUsage: () => new Promise(() => {}),
    }
    const platform: PlatformKit = { ...base, storage: hangingStorage }
    const renderer = mountHome(platform)

    const text = collectText(renderer)
    expect(text).toContain('加载项目中…')
    expect(text).not.toContain('还没有最近项目')

    act(() => renderer.unmount())
  })

  it('数据库死锁超时后展示恢复提示条与一键重启按钮，状态徽章不再卡在「…」，且不误报「还没有最近项目」', async () => {
    vi.useFakeTimers()
    const restartApp = vi.fn(async () => {})
    const base = createMemoryPlatform()
    const deadlockedStorage: StoragePort = {
      ...base.storage,
      open: () => new Promise(() => {}),
      reconnect: () => new Promise(() => {}),
      query: () => new Promise(() => {}),
      estimateUsage: () => new Promise(() => {}),
    }
    const platform: PlatformKit = {
      ...base,
      storage: deadlockedStorage,
      storageAdmin: {
        dataDir: async () => '/mock',
        openDir: async () => {},
        cacheUsage: async () => 0,
        clearCache: async () => 0,
        restartApp,
      },
    }
    const renderer = mountHome(platform)

    // 推进超过 3 次 open + 2 次 reconnect 的超时窗口（每步 3000ms）
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16_000)
    })

    const text = collectText(renderer)
    expect(text).toContain('部分本地数据暂时无法读取，可重试或重启空界。')
    expect(text).toContain('立即重启空界')
    expect(text).toContain('异常')
    expect(text).not.toContain('还没有最近项目')
    expect(text).not.toContain('API 渠道 …')
    expect(text).not.toContain('网页账号 …')
    expect(text).not.toContain('存储 …')

    const restartBtn = renderer.root.find(
      (node) => node.type === 'button' && node.props['data-home-restart'] !== undefined,
    )
    await act(async () => {
      await restartBtn.props.onClick()
    })
    expect(restartApp).toHaveBeenCalledTimes(1)

    act(() => renderer.unmount())
  })

  it('刷新中断保留已有卡片，恢复后自动撤下提示', async () => {
    vi.useFakeTimers()
    const platform = createMemoryPlatform()
    await platform.storage.open()
    await createProjectRepository(platform.storage).create({ workbench: 'canvas', name: '保留的项目' })
    const renderer = mountHome(platform)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(collectText(renderer)).toContain('保留的项目')
    const opened = vi.spyOn(platform.storage, 'open').mockRejectedValue(new Error('暂时离线'))
    await act(async () => { notifyProjectsChanged() })
    expect(collectText(renderer)).toContain('部分本地数据暂时无法读取')
    expect(collectText(renderer)).toContain('保留的项目')
    opened.mockRestore()
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
    expect(collectText(renderer)).not.toContain('部分本地数据暂时无法读取')
    expect(collectText(renderer)).toContain('保留的项目')
    act(() => renderer.unmount())
  })

  it('加载完成且项目为空时，才显示「还没有最近项目」', async () => {
    const platform = createMemoryPlatform()
    const renderer = mountHome(platform)

    await vi.waitFor(() => {
      expect(collectText(renderer)).toContain('还没有最近项目')
    })
    expect(collectText(renderer)).not.toContain('加载项目中…')
    expect(collectText(renderer)).not.toContain('部分本地数据暂时无法读取')

    act(() => renderer.unmount())
  })

  it('loadHomeDashboardData 在单次查询超时后触发 reconnect 自动重连并恢复', async () => {
    vi.useFakeTimers()
    const base = createMemoryPlatform()
    let openAttempts = 0
    let reconnectCalls = 0
    const storage: StoragePort = {
      ...base.storage,
      open: async () => {
        openAttempts += 1
        if (openAttempts === 1) return new Promise(() => {})
      },
      reconnect: async () => {
        reconnectCalls += 1
      },
    }

    const resultPromise = loadHomeDashboardData({
      storage,
      channels: {
        getState: () => ({ loaded: true } as ReturnType<Parameters<typeof loadHomeDashboardData>[0]['channels']['getState']>),
        load: async () => {},
      },
      timeoutMs: 3000,
      maxRetries: 2,
    })

    await vi.advanceTimersByTimeAsync(3050)
    const result = await resultPromise
    expect(reconnectCalls).toBe(1)
    expect(result.storageDeadlocked).toBe(false)
    expect(result.projectsStatus).toBe('ready')
    expect(result.accountsStatus).toBe('ready')
    expect(result.usedStatus).toBe('ready')
  })
})
