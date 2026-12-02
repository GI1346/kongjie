import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryPlatform } from '../../platform/memory'
import type { BrowserViewEvent, BrowserViewPort } from '../../platform/browserView'
import { createWebChannelAccountStore, subscribeWebChannelAccounts } from '../../state/project/webChannelAccountStore'
import { refreshWebAccount, watchWebAccountView } from './webAccountSession'
import { legacyAccountFor } from '../../domain/shared/webChannelAccounts'

function setup() {
  const storage = createMemoryPlatform().storage
  const store = createWebChannelAccountStore(storage)
  const extract = vi.fn<NonNullable<BrowserViewPort['extract']>>()
  let emit: (event: BrowserViewEvent) => void = () => {}
  const off = vi.fn()
  const view = {
    extract, open: vi.fn().mockResolvedValue(undefined),
    subscribe: (_id: string, fn: typeof emit) => { emit = fn; return off },
  } as unknown as BrowserViewPort
  return { platform: { storage, browserView: view }, store, extract, emit: (event: BrowserViewEvent) => emit(event), off }
}

const result = (status: string, name = '') => JSON.stringify({ status, loggedIn: status === 'logged-in', identity: { name } })
const site = { id: 'doubao' as const, url: 'https://www.doubao.com/chat/' }
afterEach(() => { vi.useRealTimers() })

describe('网页账号会话检测', () => {
  it('前台登录立即广播，SPA 没跳页也可识别，关闭时再次核查且订阅清除', async () => {
    vi.useFakeTimers()
    const { platform, extract, store, emit, off } = setup()
    extract.mockResolvedValue(result('logged-out'))
    const watch = watchWebAccountView(platform, 'web-doubao', 'doubao')
    await vi.waitFor(async () => expect((await store.load()).accounts.find((a) => a.id === 'doubao-default')?.status).toBe('logged-out'))
    const hit = vi.fn()
    const unsub = subscribeWebChannelAccounts(hit)
    try {
      extract.mockResolvedValue(result('logged-in', '豆花'))
      await vi.advanceTimersByTimeAsync(2500)
      expect((await store.load()).accounts.find((a) => a.id === 'doubao-default')).toMatchObject({ status: 'logged-in', name: '豆花' })
      emit({ kind: 'loadFinished', url: site.url })
      await vi.advanceTimersByTimeAsync(2500)
      expect(hit).toHaveBeenCalledTimes(1)
      extract.mockResolvedValue(result('logged-out'))
      await watch.finish()
      expect((await store.load()).accounts.find((a) => a.id === 'doubao-default')?.status).toBe('logged-out')
      expect(off).toHaveBeenCalledOnce()
      const calls = extract.mock.calls.length
      await vi.advanceTimersByTimeAsync(6000)
      expect(extract).toHaveBeenCalledTimes(calls)
      expect(platform.browserView.open).not.toHaveBeenCalled()
    } finally { unsub(); await watch.finish() }
  })

  it('切换账号和普通标签页不串号，导航中间页保留上次确定状态', async () => {
    const { platform, extract, store } = setup()
    const { account } = await store.createAccount('doubao')
    extract.mockResolvedValue(result('logged-in', '第二个'))
    await watchWebAccountView(platform, 'wa-' + account.profileKey, 'doubao').finish()
    await watchWebAccountView(platform, 'canvas', 'doubao').finish()
    extract.mockResolvedValue(result('unknown'))
    await watchWebAccountView(platform, 'wa-' + account.profileKey, 'doubao').finish()
    const { accounts } = await store.load()
    expect(accounts.find((item) => item.id === 'doubao-default')?.status).toBe('unknown')
    expect(accounts.find((item) => item.id === account.id)).toMatchObject({ status: 'logged-in', name: '第二个' })
    expect(extract.mock.calls.every(([id]) => id === 'wa-' + account.profileKey)).toBe(true)
  })

  it('手动探测首次冷启动等待页面加载，自动检查不会用登录态覆盖额度耗尽', async () => {
    vi.useFakeTimers()
    const { platform, extract, store } = setup()
    extract.mockRejectedValueOnce(new Error('没有视图')).mockResolvedValueOnce(result('unknown')).mockResolvedValue(result('logged-in', '小明'))
    const account = legacyAccountFor('doubao')
    const check = refreshWebAccount(platform, site, account, true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(await check).toEqual({ status: 'logged-in', identity: '小明' })
    expect(platform.browserView.open).toHaveBeenCalledOnce()
    await store.markStatus(account.id, 'quota', { used: true })
    await refreshWebAccount(platform, site, account)
    expect((await store.load()).accounts.find((a) => a.id === account.id)?.status).toBe('quota')
  })
})
