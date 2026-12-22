import { describe, expect, it, vi } from 'vitest'
import { createMemoryPlatform } from '../../platform/memory'
import { createWebChannelAccountStore, subscribeWebChannelAccounts } from './webChannelAccountStore'

describe('webChannelAccountStore', () => {
  it('下线站点不出现在账号池，修改其他站点不清除旧账号', async () => {
    const storage = createMemoryPlatform().storage
    const id = 'web-channel-accounts-v1'
    const old = { id: 'libtv-default', siteId: 'libtv', name: '原账号' }
    await storage.put('presets', { id, name: id, updatedAt: 1, payload: {
      version: 1, accounts: [old], defaults: { libtv: old.id }, seeded: ['libtv'],
    } } as never)
    const store = createWebChannelAccountStore(storage)
    expect((await store.load()).accounts.map(a => a.id)).not.toContain(old.id)
    await store.rename('flow-default', '新名称')
    const [row] = await storage.query('presets', { id })
    expect(row).toMatchObject({ payload: {
      accounts: expect.arrayContaining([old]), defaults: { libtv: old.id },
    } })
  })

  it('首次读取即带上每站的账号 1（老登录），新增账号持久化并广播', async () => {
    const storage = createMemoryPlatform().storage
    const store = createWebChannelAccountStore(storage, { now: () => 1000, random: () => 0.1 })
    const initial = await store.load()
    expect(initial.accounts.find((a) => a.siteId === 'flow')?.profileKey).toBe('default')

    const hit = vi.fn()
    const off = subscribeWebChannelAccounts(hit)
    const { account, pool } = await store.createAccount('flow')
    expect(account.profileKey).toMatch(/^flow-[a-z0-9]{8}$/)
    expect(account.name).toBe('账号 2')
    expect(pool.defaults.flow).toBe('flow-default')
    expect(hit).toHaveBeenCalledTimes(1)
    off()

    const reloaded = await createWebChannelAccountStore(storage).load()
    expect(reloaded.accounts.filter((a) => a.siteId === 'flow').map((a) => a.name)).toEqual(['账号 1', '账号 2'])
  })

  it('profileKey 冲突时重新生成', async () => {
    const seq = [...Array(16).fill(0.3), ...Array(8).fill(0.9)]
    const store = createWebChannelAccountStore(createMemoryPlatform().storage, { random: () => seq.shift() ?? 0.5 })
    const a = await store.createAccount('doubao')
    const b = await store.createAccount('doubao')
    expect(a.account.profileKey).toBe('doubao-kkkkkkkk')
    expect(b.account.profileKey).toBe('doubao-66666666')
  })

  it('并发写（改名 + 标记状态）串行执行，互不覆盖', async () => {
    const store = createWebChannelAccountStore(createMemoryPlatform().storage, { now: () => 42 })
    await Promise.all([
      store.rename('flow-default', '工作号'),
      store.markStatus('flow-default', 'quota', { used: true }),
      store.setAutoRotate('flow', true),
    ])
    const pool = await store.load()
    const acc = pool.accounts.find((a) => a.id === 'flow-default')!
    expect(acc).toMatchObject({ name: '工作号', nameSource: 'user', status: 'quota', lastUsedAt: 42 })
    expect(pool.autoRotate.flow).toBe(true)
  })

  it('检查状态读到账号名：自动名会被替换，用户改过的名字保留', async () => {
    const store = createWebChannelAccountStore(createMemoryPlatform().storage, { now: () => 7 })
    let pool = await store.markStatus('flow-default', 'logged-in', { checked: true, identity: 'me@example.com' })
    expect(pool.accounts.find((a) => a.id === 'flow-default')).toMatchObject({ name: 'me@example.com', lastCheckedAt: 7 })
    await store.rename('doubao-default', '我的豆包')
    pool = await store.markStatus('doubao-default', 'logged-in', { identity: '小明' })
    expect(pool.accounts.find((a) => a.id === 'doubao-default')).toMatchObject({ name: '我的豆包', identity: '小明' })
  })

  it('停用 / 设默认 / 删除', async () => {
    const store = createWebChannelAccountStore(createMemoryPlatform().storage)
    const { account } = await store.createAccount('flow')
    await store.setDefault(account.id)
    expect((await store.load()).defaults.flow).toBe(account.id)
    await store.setEnabled(account.id, false)
    expect((await store.load()).accounts.find((a) => a.id === account.id)?.enabled).toBe(false)
    const pool = await store.remove(account.id)
    expect(pool.accounts.some((a) => a.id === account.id)).toBe(false)
    expect(pool.defaults.flow).toBe('flow-default')
  })
})
