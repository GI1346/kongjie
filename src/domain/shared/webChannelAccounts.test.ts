import { describe, expect, it } from 'vitest'
import {
  accountStatusOfRun,
  addAccount,
  isAccountProfileKey,
  legacyAccountFor,
  newProfileKey,
  nextAccountName,
  normalizeAccountPool,
  removeAccount,
  selectDefaultAccount,
  selectRotationCandidate,
  updateAccount,
  webAccountViewId,
  type WebChannelAccount,
} from './webChannelAccounts'
import type { WebChannelId } from './webChannels'

const SITES: WebChannelId[] = ['flow', 'doubao']

function acc(id: string, siteId: WebChannelId, patch: Partial<WebChannelAccount> = {}): WebChannelAccount {
  return { ...legacyAccountFor(siteId), id, profileKey: `${siteId}-${id.padEnd(8, '0').slice(0, 8)}`, ...patch }
}

describe('webChannelAccounts · 迁移', () => {
  it('空数据：每个站点补一个使用共享默认数据的「账号 1」，并设为默认', () => {
    const pool = normalizeAccountPool(undefined, SITES, 5)
    expect(pool.accounts.map((a) => [a.id, a.name, a.profileKey])).toEqual([
      ['flow-default', '账号 1', 'default'],
      ['doubao-default', '账号 1', 'default'],
    ])
    expect(pool.defaults).toEqual({ flow: 'flow-default', doubao: 'doubao-default' })
    expect(pool.seeded).toEqual(SITES)
    expect(pool.autoRotate).toEqual({})
  })

  it('账号 1 沿用老视图 id（web-<site>），老登录不丢；新账号用 wa-<profileKey>', () => {
    expect(webAccountViewId(legacyAccountFor('flow'))).toBe('web-flow')
    expect(webAccountViewId({ siteId: 'flow', profileKey: 'flow-a1b2c3d4' })).toBe('wa-flow-a1b2c3d4')
    expect('wa-chatgpt-a1b2c3d4'.length).toBeLessThanOrEqual(32)
  })

  it('用户删掉账号 1 后（已 seeded），再次读取不会被加回来', () => {
    const first = normalizeAccountPool(undefined, SITES)
    const removed = removeAccount(first, 'flow-default')
    const reloaded = normalizeAccountPool(JSON.parse(JSON.stringify(removed)), SITES)
    expect(reloaded.accounts.some((a) => a.id === 'flow-default')).toBe(false)
    expect(reloaded.defaults.flow).toBeUndefined()
  })

  it('坏记录、未知站点、非法 profileKey、重复 id 都会被丢掉；默认账号失效时回退到第一个', () => {
    const pool = normalizeAccountPool({
      accounts: [
        acc('x1', 'flow'),
        { ...acc('x1', 'flow'), name: '重复' },
        { ...acc('x2', 'flow'), profileKey: '../evil' },
        { ...acc('x3', 'flow'), siteId: 'nope' },
        null,
        { ...acc('x4', 'flow'), status: 'weird', enabled: 'yes' },
      ],
      defaults: { flow: 'gone', nope: 'x1' },
      autoRotate: { flow: true, doubao: 'yes' },
      seeded: ['flow'],
    }, SITES)
    expect(pool.accounts.filter((a) => a.siteId === 'flow').map((a) => a.id)).toEqual(['x1', 'x4'])
    expect(pool.accounts.find((a) => a.id === 'x4')).toMatchObject({ status: 'unknown', enabled: true })
    expect(pool.defaults.flow).toBe('x1')
    expect(pool.autoRotate).toEqual({ flow: true })
    expect(pool.accounts.some((a) => a.id === 'doubao-default')).toBe(true)
  })

  it('profileKey 规则与 Rust 侧一致', () => {
    expect(isAccountProfileKey('default')).toBe(true)
    expect(isAccountProfileKey('flow-a1b2c3d4')).toBe(true)
    expect(isAccountProfileKey('flow-A1B2C3D4')).toBe(false)
    expect(isAccountProfileKey('f-a1b2c3d4')).toBe(false)
    const key = newProfileKey('doubao', () => 0.5)
    expect(key).toMatch(/^doubao-[a-z0-9]{8}$/)
    expect(isAccountProfileKey(key)).toBe(true)
  })

  it('新账号名自动编号且不重名', () => {
    const accounts = [legacyAccountFor('flow'), acc('a', 'flow', { name: '账号 2' })]
    expect(nextAccountName(accounts, 'flow')).toBe('账号 3')
    expect(nextAccountName(accounts, 'doubao')).toBe('账号 1')
  })
})

describe('webChannelAccounts · 选号', () => {
  const base = () => {
    let pool = normalizeAccountPool(undefined, ['flow'])
    pool = addAccount(pool, acc('b', 'flow', { status: 'logged-in' }))
    pool = addAccount(pool, acc('c', 'flow', { status: 'logged-in' }))
    return pool
  }

  it('默认账号优先；默认被停用时用第一个启用账号；全停用返回 null', () => {
    let pool = base()
    expect(selectDefaultAccount(pool, 'flow')?.id).toBe('flow-default')
    pool = updateAccount(pool, 'flow-default', { enabled: false })
    expect(selectDefaultAccount(pool, 'flow')?.id).toBe('b')
    pool = updateAccount(updateAccount(pool, 'b', { enabled: false }), 'c', { enabled: false })
    expect(selectDefaultAccount(pool, 'flow')).toBeNull()
  })

  it('换号只挑启用 + 已登录的，从当前账号之后轮一圈', () => {
    let pool = base()
    expect(selectRotationCandidate(pool, 'flow', 'flow-default')?.id).toBe('b')
    expect(selectRotationCandidate(pool, 'flow', 'b')?.id).toBe('c')
    pool = updateAccount(pool, 'flow-default', { status: 'logged-in' })
    expect(selectRotationCandidate(pool, 'flow', 'c')?.id).toBe('flow-default')
    pool = updateAccount(pool, 'b', { status: 'quota' })
    pool = updateAccount(pool, 'c', { enabled: false })
    expect(selectRotationCandidate(pool, 'flow', 'flow-default')).toBeNull()
  })

  it('明确不可用的默认账号会让位给已登录账号；新建的隔离账号不能借用共享登录', () => {
    let pool = updateAccount(base(), 'flow-default', { status: 'logged-out' })
    expect(selectDefaultAccount(pool, 'flow')?.id).toBe('b')
    pool = updateAccount(pool, 'b', { status: 'quota' })
    pool = updateAccount(pool, 'c', { status: 'unknown' })
    expect(selectDefaultAccount(pool, 'flow')).toBeNull()
  })

  it('删除默认账号后默认改到同站下一个启用账号', () => {
    const pool = removeAccount(base(), 'flow-default')
    expect(pool.defaults.flow).toBe('b')
  })

  it('运行结果归类：needs-auth / needs-verify / 额度文案', () => {
    expect(accountStatusOfRun('needs-auth')).toBe('logged-out')
    expect(accountStatusOfRun('needs-verify')).toBe('needs-verify')
    expect(accountStatusOfRun('error', '今日生成额度已用完')).toBe('quota')
    expect(accountStatusOfRun('error', 'You are out of credits')).toBe('quota')
    expect(accountStatusOfRun('error', '网页渠道响应超时')).toBeNull()
    expect(accountStatusOfRun('ok')).toBeNull()
  })
})
