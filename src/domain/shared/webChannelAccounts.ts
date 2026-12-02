import { webChannelViewId, type WebChannelId } from './webChannels'

/**
 * 网页渠道账号池（2026-11-30）：每个站点可以有多个账号，每个账号一份独立浏览器数据。
 *
 * - 账号 1（`profileKey = 'default'`）沿用老的共享浏览器数据和视图 id `web-<site>`，
 *   老用户升级后不用重新登录；
 * - 新账号 `profileKey = '<site>-<8 位>'`，视图 id `wa-<profileKey>`，Rust 侧按视图 id
 *   推导出独立数据目录（`browser_profiles.rs`），两边规则必须一致。
 *
 * 本文件只放纯数据与纯函数（迁移、选号、失败归类），持久化在 `state/project/webChannelAccountStore.ts`。
 */

export type WebAccountStatus = 'logged-in' | 'logged-out' | 'needs-verify' | 'quota' | 'unknown'

export const WEB_ACCOUNT_STATUS_LABEL: Record<WebAccountStatus, string> = {
  'logged-in': '已登录',
  'logged-out': '未登录',
  'needs-verify': '需验证',
  quota: '额度用完',
  unknown: '未知',
}

export const DEFAULT_PROFILE_KEY = 'default'
export const ACCOUNT_VIEW_PREFIX = 'wa-'

export interface WebChannelAccount {
  id: string
  siteId: WebChannelId
  /** 显示名，用户可改；`nameSource = 'auto'` 时检查状态可用页面读到的账号名覆盖 */
  name: string
  nameSource: 'auto' | 'user'
  /** 页面读到的账号标识（邮箱 / 昵称），只做展示 */
  identity?: string
  profileKey: string
  status: WebAccountStatus
  enabled: boolean
  createdAt: number
  lastCheckedAt?: number
  lastUsedAt?: number
}

export interface WebChannelAccountPool {
  version: 1
  accounts: WebChannelAccount[]
  /** 每站默认账号 id */
  defaults: Partial<Record<WebChannelId, string>>
  /** 每站「额度用完或需验证时自动换下一个账号」，默认关 */
  autoRotate: Partial<Record<WebChannelId, boolean>>
  /** 已经种过「账号 1」的站点：用户删掉账号 1 后不会被迁移逻辑再加回来 */
  seeded: WebChannelId[]
}

const STATUSES: readonly WebAccountStatus[] = ['logged-in', 'logged-out', 'needs-verify', 'quota', 'unknown']
const PROFILE_KEY = /^[a-z]{2,16}-[a-z0-9]{8}$/

export function emptyAccountPool(): WebChannelAccountPool {
  return { version: 1, accounts: [], defaults: {}, autoRotate: {}, seeded: [] }
}

export function isAccountProfileKey(key: string): boolean {
  return key === DEFAULT_PROFILE_KEY || PROFILE_KEY.test(key)
}

/** 老用户的那份共享登录 → 账号 1 */
export function legacyAccountFor(siteId: WebChannelId, now = 0): WebChannelAccount {
  return {
    id: `${siteId}-default`,
    siteId,
    name: '账号 1',
    nameSource: 'auto',
    profileKey: DEFAULT_PROFILE_KEY,
    status: 'unknown',
    enabled: true,
    createdAt: now,
  }
}

/** 账号对应的项目浏览器标签 / 原生视图 id（与 Rust `browser_profiles::profile_key_of_view_id` 对应） */
export function webAccountViewId(account: Pick<WebChannelAccount, 'siteId' | 'profileKey'>): string {
  return account.profileKey === DEFAULT_PROFILE_KEY
    ? webChannelViewId(account.siteId)
    : `${ACCOUNT_VIEW_PREFIX}${account.profileKey}`
}

export function usesSharedProfile(account: Pick<WebChannelAccount, 'profileKey'>): boolean {
  return account.profileKey === DEFAULT_PROFILE_KEY
}

const KEY_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789'

export function newProfileKey(siteId: WebChannelId, random: () => number = Math.random): string {
  let suffix = ''
  for (let i = 0; i < 8; i += 1) suffix += KEY_CHARS[Math.floor(random() * KEY_CHARS.length) % KEY_CHARS.length]
  return `${siteId}-${suffix}`
}

export function nextAccountName(accounts: readonly WebChannelAccount[], siteId: WebChannelId): string {
  const used = new Set(accounts.filter((a) => a.siteId === siteId).map((a) => a.name))
  let n = accounts.filter((a) => a.siteId === siteId).length + 1
  while (used.has(`账号 ${n}`)) n += 1
  return `账号 ${n}`
}

function normalizeAccount(raw: unknown, siteIds: ReadonlySet<string>): WebChannelAccount | null {
  if (!raw || typeof raw !== 'object') return null
  const rec = raw as Record<string, unknown>
  if (typeof rec.id !== 'string' || !rec.id) return null
  if (typeof rec.siteId !== 'string' || !siteIds.has(rec.siteId)) return null
  if (typeof rec.profileKey !== 'string' || !isAccountProfileKey(rec.profileKey)) return null
  const status = STATUSES.includes(rec.status as WebAccountStatus) ? (rec.status as WebAccountStatus) : 'unknown'
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
  const lastCheckedAt = num(rec.lastCheckedAt)
  const lastUsedAt = num(rec.lastUsedAt)
  return {
    id: rec.id,
    siteId: rec.siteId as WebChannelId,
    name: typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : '未命名账号',
    nameSource: rec.nameSource === 'user' ? 'user' : 'auto',
    ...(typeof rec.identity === 'string' && rec.identity ? { identity: rec.identity } : {}),
    profileKey: rec.profileKey,
    status,
    enabled: rec.enabled !== false,
    createdAt: num(rec.createdAt) ?? 0,
    ...(lastCheckedAt !== undefined ? { lastCheckedAt } : {}),
    ...(lastUsedAt !== undefined ? { lastUsedAt } : {}),
  }
}

/**
 * 读盘后统一整理 + 迁移：坏记录丢掉、重复 id / 重复 profileKey 只留第一条；
 * 没种过账号 1 的站点补一个（老登录不丢）；默认账号失效时回退到该站第一个账号。
 */
export function normalizeAccountPool(
  raw: unknown,
  siteIds: readonly WebChannelId[],
  now = 0,
): WebChannelAccountPool {
  const known = new Set<string>(siteIds)
  const rec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const accounts: WebChannelAccount[] = []
  const ids = new Set<string>()
  const keys = new Set<string>()
  for (const item of Array.isArray(rec.accounts) ? rec.accounts : []) {
    const acc = normalizeAccount(item, known)
    const keyId = `${acc?.siteId}:${acc?.profileKey}`
    if (!acc || ids.has(acc.id) || keys.has(keyId)) continue
    ids.add(acc.id)
    keys.add(keyId)
    accounts.push(acc)
  }
  const seeded = new Set<WebChannelId>(
    (Array.isArray(rec.seeded) ? rec.seeded : []).filter((s): s is WebChannelId => typeof s === 'string' && known.has(s)),
  )
  for (const siteId of siteIds) {
    if (seeded.has(siteId)) continue
    seeded.add(siteId)
    if (!accounts.some((a) => a.siteId === siteId && a.profileKey === DEFAULT_PROFILE_KEY)) {
      accounts.push(legacyAccountFor(siteId, now))
    }
  }
  const pickMap = <T>(value: unknown, ok: (v: unknown) => v is T): Partial<Record<WebChannelId, T>> => {
    const out: Partial<Record<WebChannelId, T>> = {}
    if (!value || typeof value !== 'object') return out
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (known.has(k) && ok(v)) out[k as WebChannelId] = v
    }
    return out
  }
  const defaults = pickMap(rec.defaults, (v): v is string => typeof v === 'string')
  for (const siteId of siteIds) {
    const current = defaults[siteId]
    if (current && accounts.some((a) => a.id === current && a.siteId === siteId)) continue
    const first = accounts.find((a) => a.siteId === siteId)
    if (first) defaults[siteId] = first.id
    else delete defaults[siteId]
  }
  return {
    version: 1,
    accounts,
    defaults,
    autoRotate: pickMap(rec.autoRotate, (v): v is boolean => typeof v === 'boolean'),
    seeded: siteIds.filter((s) => seeded.has(s)),
  }
}

export function accountsOfSite(pool: WebChannelAccountPool, siteId: WebChannelId): WebChannelAccount[] {
  return pool.accounts.filter((a) => a.siteId === siteId)
}

/** 共享账号 1 在首次探测前沿用旧登录。已知不可用的账号和新建待登录的隔离账号不参与选路。 */
export function selectDefaultAccount(pool: WebChannelAccountPool, siteId: WebChannelId): WebChannelAccount | null {
  const list = accountsOfSite(pool, siteId).filter((a) => a.enabled &&
    (a.status === 'logged-in' || (a.status === 'unknown' && usesSharedProfile(a))))
  return list.find((a) => a.id === pool.defaults[siteId]) ?? list[0] ?? null
}

/**
 * 自动换号的下一个候选：同站、启用、状态「已登录」、不在排除列表里；
 * 从当前账号之后按列表顺序轮一圈，保证多个账号能轮流用到。
 */
export function selectRotationCandidate(
  pool: WebChannelAccountPool,
  siteId: WebChannelId,
  currentId: string,
  exclude: readonly string[] = [],
): WebChannelAccount | null {
  const list = accountsOfSite(pool, siteId)
  const start = Math.max(0, list.findIndex((a) => a.id === currentId))
  for (let step = 1; step <= list.length; step += 1) {
    const cand = list[(start + step) % list.length]!
    if (cand.id === currentId || exclude.includes(cand.id)) continue
    if (cand.enabled && cand.status === 'logged-in') return cand
  }
  return null
}

const QUOTA_PATTERN = /额度|配额|次数(?:已)?(?:用完|用尽|耗尽)|积分不足|点数不足|credits?\s*(?:exhausted|used up|left:?\s*0)|out of credits|quota|usage limit|limit reached/i

/**
 * 把一次运行结果归类成账号状态：返回 null 表示与账号无关（正常成功或普通失败）。
 * `needs-auth` → 未登录，`needs-verify` → 需验证，错误文案里像“额度/配额用完” → 额度用完。
 */
export function accountStatusOfRun(status: string, message?: string): Exclude<WebAccountStatus, 'unknown' | 'logged-in'> | null {
  if (status === 'needs-auth') return 'logged-out'
  if (status === 'needs-verify') return 'needs-verify'
  if (status === 'error' && message && QUOTA_PATTERN.test(message)) return 'quota'
  return null
}

export function updateAccount(
  pool: WebChannelAccountPool,
  id: string,
  patch: Partial<Omit<WebChannelAccount, 'id' | 'siteId' | 'profileKey'>>,
): WebChannelAccountPool {
  return { ...pool, accounts: pool.accounts.map((a) => (a.id === id ? { ...a, ...patch } : a)) }
}

export function addAccount(pool: WebChannelAccountPool, account: WebChannelAccount): WebChannelAccountPool {
  const defaults = pool.defaults[account.siteId] ? pool.defaults : { ...pool.defaults, [account.siteId]: account.id }
  return { ...pool, accounts: [...pool.accounts, account], defaults }
}

export function removeAccount(pool: WebChannelAccountPool, id: string): WebChannelAccountPool {
  const target = pool.accounts.find((a) => a.id === id)
  if (!target) return pool
  const accounts = pool.accounts.filter((a) => a.id !== id)
  const defaults = { ...pool.defaults }
  if (defaults[target.siteId] === id) {
    const next = accounts.find((a) => a.siteId === target.siteId && a.enabled) ?? accounts.find((a) => a.siteId === target.siteId)
    if (next) defaults[target.siteId] = next.id
    else delete defaults[target.siteId]
  }
  return { ...pool, accounts, defaults }
}

export function setDefaultAccount(pool: WebChannelAccountPool, id: string): WebChannelAccountPool {
  const target = pool.accounts.find((a) => a.id === id)
  return target ? { ...pool, defaults: { ...pool.defaults, [target.siteId]: id } } : pool
}

export function setAutoRotate(pool: WebChannelAccountPool, siteId: WebChannelId, on: boolean): WebChannelAccountPool {
  return { ...pool, autoRotate: { ...pool.autoRotate, [siteId]: on } }
}
