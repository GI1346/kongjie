import {
  addAccount,
  emptyAccountPool,
  legacyAccountFor,
  newProfileKey,
  nextAccountName,
  normalizeAccountPool,
  removeAccount,
  setAutoRotate,
  setDefaultAccount,
  updateAccount,
  type WebAccountStatus,
  type WebChannelAccount,
  type WebChannelAccountPool,
} from '../../domain/shared/webChannelAccounts'
import { defaultWebChannels, type WebChannelId } from '../../domain/shared/webChannels'
import type { StoragePort } from '../../platform/ports'

/**
 * 网页渠道账号池的持久化（presets 表一行，和网页渠道开关同一套存储）。
 * 所有写操作在模块级串行：设置面板改名 / 删号与适配器标记状态同时发生时不会互相覆盖。
 */
const PRESET_ID = 'web-channel-accounts-v1'
const PRESET_NAME = '网页渠道账号池'

const listeners = new Set<() => void>()
let writeChain: Promise<unknown> = Promise.resolve()

export function subscribeWebChannelAccounts(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function allSiteIds(): WebChannelId[] {
  return defaultWebChannels().map((s) => s.id)
}

export interface WebChannelAccountStore {
  load(): Promise<WebChannelAccountPool>
  /** 在串行锁里读-改-写；mutate 返回同一个对象表示没变化，不落盘也不广播 */
  mutate(mutate: (pool: WebChannelAccountPool) => WebChannelAccountPool): Promise<WebChannelAccountPool>
  createAccount(siteId: WebChannelId): Promise<{ pool: WebChannelAccountPool; account: WebChannelAccount }>
  rename(id: string, name: string): Promise<WebChannelAccountPool>
  setEnabled(id: string, enabled: boolean): Promise<WebChannelAccountPool>
  setDefault(id: string): Promise<WebChannelAccountPool>
  setAutoRotate(siteId: WebChannelId, on: boolean): Promise<WebChannelAccountPool>
  remove(id: string): Promise<WebChannelAccountPool>
  markStatus(id: string, status: WebAccountStatus, extra?: { checked?: boolean; used?: boolean; identity?: string; automatic?: boolean }): Promise<WebChannelAccountPool>
}

export function createWebChannelAccountStore(
  storage: StoragePort,
  options: { now?: () => number; random?: () => number } = {},
): WebChannelAccountStore {
  const now = options.now ?? Date.now
  const readPool = async () => {
    const [row] = await storage.query('presets', { id: PRESET_ID })
    return (row as { payload?: unknown } | undefined)?.payload
  }
  const normalize = (raw: unknown) => normalizeAccountPool(raw ?? emptyAccountPool(), allSiteIds(), now())
  const load = async () => normalize(await readPool().catch(() => undefined))

  const persist = async (pool: WebChannelAccountPool, raw: unknown): Promise<void> => {
    // 已下线站点的账号随原配置保留，不进入运行中的账号池。
    const old = raw as { accounts?: { siteId?: string }[]; defaults?: Record<string, string>
      autoRotate?: Record<string, boolean>; seeded?: string[] } | undefined
    const archived = Array.isArray(old?.accounts) ? old.accounts.filter(a => a?.siteId === 'libtv') : []
    const payload = {
      ...pool,
      accounts: [...pool.accounts, ...archived],
      defaults: old?.defaults?.libtv ? { ...pool.defaults, libtv: old.defaults.libtv } : pool.defaults,
      autoRotate: typeof old?.autoRotate?.libtv === 'boolean'
        ? { ...pool.autoRotate, libtv: old.autoRotate.libtv } : pool.autoRotate,
      seeded: Array.isArray(old?.seeded) && old.seeded.includes('libtv') ? [...pool.seeded, 'libtv'] : pool.seeded,
    }
    await storage.put('presets', { id: PRESET_ID, name: PRESET_NAME, payload, updatedAt: now() } as never)
    for (const listener of listeners) listener()
  }

  const mutate: WebChannelAccountStore['mutate'] = (fn) => {
    const run = writeChain.catch(() => undefined).then(async () => {
      const raw = await readPool()
      const current = normalize(raw)
      const next = fn(current)
      if (next !== current) await persist(next, raw)
      return next
    })
    writeChain = run
    return run
  }

  return {
    load,
    mutate,
    async createAccount(siteId) {
      let created: WebChannelAccount | null = null
      const pool = await mutate((current) => {
        const taken = new Set(current.accounts.map((a) => a.profileKey))
        let profileKey = newProfileKey(siteId, options.random)
        while (taken.has(profileKey)) profileKey = newProfileKey(siteId, options.random)
        created = {
          ...legacyAccountFor(siteId, now()),
          id: `${profileKey}`,
          name: nextAccountName(current.accounts, siteId),
          status: 'logged-out',
          profileKey,
        }
        return addAccount(current, created)
      })
      return { pool, account: created! }
    },
    rename: (id, name) => mutate((p) => {
      const trimmed = name.trim()
      return trimmed ? updateAccount(p, id, { name: trimmed.slice(0, 40), nameSource: 'user' }) : p
    }),
    setEnabled: (id, enabled) => mutate((p) => updateAccount(p, id, { enabled })),
    setDefault: (id) => mutate((p) => setDefaultAccount(p, id)),
    setAutoRotate: (siteId, on) => mutate((p) => setAutoRotate(p, siteId, on)),
    remove: (id) => mutate((p) => removeAccount(p, id)),
    markStatus: (id, status, extra = {}) => mutate((p) => {
      const target = p.accounts.find((a) => a.id === id)
      if (!target) return p
      const stamp = now()
      const identity = extra.identity?.trim()
      const sameIdentity = !identity || target.identity === identity
      if (extra.automatic && sameIdentity && ((target.lastCheckedAt !== undefined && status === target.status)
        || (target.status === 'quota' && status === 'logged-in'))) return p
      return updateAccount(p, id, {
        status,
        ...(extra.checked ? { lastCheckedAt: stamp } : {}),
        ...(extra.used ? { lastUsedAt: stamp } : {}),
        ...(identity ? { identity: identity.slice(0, 80) } : {}),
        ...(identity && target.nameSource === 'auto' ? { name: identity.slice(0, 40) } : {}),
      })
    }),
  }
}
