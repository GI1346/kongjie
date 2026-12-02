import { describe, expect, it, vi } from 'vitest'
import { createMemoryPlatform } from '../memory'
import { createWebChannelAccountStore } from '../../state/project/webChannelAccountStore'
import { enqueueWebChannelRun, resolveWebAccountTarget, runWithWebAccount, type WebAccountRunTarget } from './webChannelAccountRouter'

type Out = { status: string; message?: string }

async function setup(autoRotate: boolean) {
  const storage = createMemoryPlatform().storage
  const store = createWebChannelAccountStore(storage, { now: () => 100 })
  const { account: second } = await store.createAccount('flow')
  await store.markStatus(second.id, 'logged-in')
  await store.setAutoRotate('flow', autoRotate)
  return { storage, store, second }
}

describe('webChannelAccountRouter', () => {
  it('没有存储时退回老的单账号视图', async () => {
    expect(await resolveWebAccountTarget(undefined, 'flow', 'web-flow')).toEqual({ viewId: 'web-flow', account: null })
  })

  it('默认账号 1 → 视图 web-flow；成功后标记已登录 + 上次使用时间', async () => {
    const { storage, store } = await setup(false)
    const run = vi.fn(async (_t: WebAccountRunTarget): Promise<Out> => ({ status: 'ok' }))
    const out = await runWithWebAccount({ storage, siteId: 'flow', legacyViewId: 'web-flow', run })
    expect(out.viewId).toBe('web-flow')
    expect(out.rotated).toBe(false)
    const acc = (await store.load()).accounts.find((a) => a.id === 'flow-default')!
    expect(acc.status).toBe('logged-in')
    expect(acc.lastUsedAt).toBeGreaterThan(0)
  })

  it('自动换号关闭：额度用完只标记状态，不重试', async () => {
    const { storage, store } = await setup(false)
    const run = vi.fn(async (): Promise<Out> => ({ status: 'error', message: '额度已用完' }))
    const out = await runWithWebAccount({ storage, siteId: 'flow', legacyViewId: 'web-flow', run })
    expect(run).toHaveBeenCalledTimes(1)
    expect(out.result.status).toBe('error')
    expect((await store.load()).accounts.find((a) => a.id === 'flow-default')?.status).toBe('quota')
  })

  it('自动换号开启：需验证 → 换到下一个已登录账号重试一次', async () => {
    const { storage, store, second } = await setup(true)
    const run = vi.fn(async (t: WebAccountRunTarget): Promise<Out> => (
      t.viewId === 'web-flow' ? { status: 'needs-verify' } : { status: 'ok' }
    ))
    const out = await runWithWebAccount({ storage, siteId: 'flow', legacyViewId: 'web-flow', run })
    expect(run).toHaveBeenCalledTimes(2)
    expect(out).toMatchObject({ rotated: true, viewId: `wa-${second.profileKey}`, result: { status: 'ok' } })
    const pool = await store.load()
    expect(pool.accounts.find((a) => a.id === 'flow-default')?.status).toBe('needs-verify')
    expect(pool.accounts.find((a) => a.id === second.id)?.status).toBe('logged-in')
  })

  it('自动换号开启但第二个账号也失败：最多重试一次，两个账号都被标记', async () => {
    const { storage, store, second } = await setup(true)
    const run = vi.fn(async (): Promise<Out> => ({ status: 'needs-auth' }))
    const out = await runWithWebAccount({ storage, siteId: 'flow', legacyViewId: 'web-flow', run })
    expect(run).toHaveBeenCalledTimes(2)
    expect(out.result.status).toBe('needs-auth')
    const pool = await store.load()
    expect(pool.accounts.find((a) => a.id === second.id)?.status).toBe('logged-out')
  })

  it('没有可换的已登录账号时不重试；普通失败（超时等）不换号', async () => {
    const { storage, store, second } = await setup(true)
    await store.markStatus(second.id, 'unknown')
    const quota = vi.fn(async (): Promise<Out> => ({ status: 'error', message: 'quota exceeded' }))
    await runWithWebAccount({ storage, siteId: 'flow', legacyViewId: 'web-flow', run: quota })
    expect(quota).toHaveBeenCalledTimes(1)
    await store.markStatus(second.id, 'logged-in')
    const plain = vi.fn(async (): Promise<Out> => ({ status: 'error', message: '页面结构变化' }))
    await runWithWebAccount({ storage, siteId: 'flow', legacyViewId: 'web-flow', run: plain })
    expect(plain).toHaveBeenCalledTimes(1)
  })

  it('全部账号停用时给出可操作的提示', async () => {
    const { storage, store, second } = await setup(false)
    await store.setEnabled('flow-default', false)
    await store.setEnabled(second.id, false)
    await expect(runWithWebAccount({ storage, siteId: 'flow', legacyViewId: 'web-flow', run: async () => ({ status: 'ok' }) }))
      .rejects.toThrow()
  })

  it('同一账号串行、不同账号可并行', async () => {
    const order: string[] = []
    let releaseA!: () => void
    const a1 = enqueueWebChannelRun('web-flow', () => new Promise<void>((r) => { releaseA = () => { order.push('a1'); r() } }))
    const a2 = enqueueWebChannelRun('web-flow', async () => { order.push('a2') })
    const b1 = enqueueWebChannelRun('wa-flow-a1b2c3d4', async () => { order.push('b1') })
    await b1
    expect(order).toEqual(['b1'])
    releaseA()
    await Promise.all([a1, a2])
    expect(order).toEqual(['b1', 'a1', 'a2'])
  })
})
