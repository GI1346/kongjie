import { describe, expect, it, vi } from 'vitest'
import { createMemoryPlatform } from '../memory'
import { createWebChannelAccountStore } from '../../state/project/webChannelAccountStore'
import { createWebChannelAdapter } from './webChannelAdapter'
import { enqueueWebChannelRun } from './webChannelAccountRouter'
import type { BrowserViewPort } from '../browserView'

function viewMock(replies: unknown[]): BrowserViewPort {
  const runAsync = vi.fn()
  for (const r of replies) runAsync.mockResolvedValueOnce(JSON.stringify(r))
  return {
    open: vi.fn().mockResolvedValue(undefined),
    navigate: vi.fn(), back: vi.fn(), forward: vi.fn(), reload: vi.fn(), stop: vi.fn(),
    setBounds: vi.fn(), show: vi.fn(), hide: vi.fn(), close: vi.fn(),
    extract: vi.fn().mockResolvedValue(JSON.stringify({ loggedIn: true })),
    runAsync,
    subscribe: () => () => undefined,
  }
}

const config = {
  id: 'web:doubao',
  protocol: 'web-channel:doubao',
  baseUrl: 'https://www.doubao.com/chat/',
  credentialRef: null,
  modelCache: [],
  apiKey: null,
}

const request = { kind: 'text' as const, channelId: 'web:doubao', model: 'chat-fast', prompt: '你好', inputs: [], params: {} }

describe('webChannelAdapter · 账号池钩子', () => {
  it('同一账号视图串行执行，不同账号视图可以并行开始', async () => {
    const events: string[] = []
    let releaseFirst!: () => void
    const gate = new Promise<void>((resolve) => { releaseFirst = resolve })
    const first = enqueueWebChannelRun('wa-gemini-a', async () => {
      events.push('a:start')
      await gate
      events.push('a:end')
    })
    const second = enqueueWebChannelRun('wa-gemini-a', async () => {
      events.push('a2:start')
      events.push('a2:end')
    })
    const other = enqueueWebChannelRun('wa-doubao-b', async () => {
      events.push('b:start')
      events.push('b:end')
    })
    await other
    expect(events).toContain('b:end')
    expect(events).not.toContain('a2:start')
    releaseFirst()
    await Promise.all([first, second])
    expect(events.filter((event) => event.startsWith('a:'))).toEqual(['a:start', 'a:end'])
    expect(events.indexOf('a2:start')).toBeGreaterThan(events.indexOf('a:end'))
  })

  it('默认账号换成账号 2 时，在它自己的 wa-<profileKey> 标签页里执行', async () => {
    const mem = createMemoryPlatform()
    const store = createWebChannelAccountStore(mem.storage)
    const { account } = await store.createAccount('doubao')
    await store.markStatus(account.id, 'logged-in')
    await store.setDefault(account.id)
    const view = viewMock([{ status: 'ok', text: '在的' }])
    const adapter = createWebChannelAdapter(config, { network: mem.network, assets: mem.assets, storage: mem.storage, browserView: view })
    const out = await adapter.completeText(request, new AbortController().signal)
    expect(out.text).toBe('在的')
    expect(view.runAsync).toHaveBeenCalledWith(`wa-${account.profileKey}`, 'https://www.doubao.com/chat/', expect.any(String), expect.any(Number), { navigate: true })
  })

  it('开启自动换号：账号 1 额度用完 → 账号 2 重试成功', async () => {
    const mem = createMemoryPlatform()
    const store = createWebChannelAccountStore(mem.storage)
    const { account } = await store.createAccount('doubao')
    await store.markStatus(account.id, 'logged-in')
    await store.setAutoRotate('doubao', true)
    const view = viewMock([{ status: 'error', message: '今日额度已用完' }, { status: 'ok', text: '换号成功' }])
    const adapter = createWebChannelAdapter(config, { network: mem.network, assets: mem.assets, storage: mem.storage, browserView: view })
    const out = await adapter.completeText(request, new AbortController().signal)
    expect(out.text).toBe('换号成功')
    const calls = (view.runAsync as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0])
    expect(calls).toEqual(['web-doubao', `wa-${account.profileKey}`])
    expect((await store.load()).accounts.find((a) => a.id === 'doubao-default')?.status).toBe('quota')
  })
})
