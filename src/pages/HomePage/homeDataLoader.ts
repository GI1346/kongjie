import type { ProjectListItem } from '../../domain/project/project'
import type { StoragePort } from '../../platform/ports'
import type { ChannelStore } from '../../state/channel/channelStore'
import { createProjectRepository } from '../../state/project/repository'
import { createWebChannelAccountStore } from '../../state/project/webChannelAccountStore'

export const HOME_QUERY_TIMEOUT_MS = 3000
export const HOME_MAX_RETRIES = 2

export type HomeLoadStatus = 'loading' | 'ready' | 'error'

export interface HomeDashboardData {
  recent: ProjectListItem[]
  projectsStatus: 'ready' | 'error'
  accounts: number | null
  accountsStatus: 'ready' | 'error'
  used: number | null
  usedStatus: 'ready' | 'error'
  channelsStatus: 'ready' | 'error'
  storageDeadlocked: boolean
}

export class HomeQueryTimeoutError extends Error {
  readonly label: string
  readonly timeoutMs: number

  constructor(label: string, timeoutMs: number) {
    super(`[home] 查询超时（${timeoutMs}ms）：${label}`)
    this.name = 'HomeQueryTimeoutError'
    this.label = label
    this.timeoutMs = timeoutMs
  }
}

export function withQueryTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new HomeQueryTimeoutError(label, timeoutMs))
    }, timeoutMs)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/**
 * 带超时保护与自动重连的首页查询执行器：
 * 单次超时（默认 3000ms）或抛错后，优先触发 `storage.reconnect()`（或重新 `storage.open()`）
 * 自动重连，最多重试 2 次；仍失败则向调用方抛出，由首页展示死锁恢复提示条。
 */
export async function runHomeQueryWithReconnect<T>(
  storage: StoragePort,
  label: string,
  run: () => Promise<T>,
  opts: { timeoutMs?: number; maxRetries?: number } = {},
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? HOME_QUERY_TIMEOUT_MS
  const maxRetries = opts.maxRetries ?? HOME_MAX_RETRIES
  let lastError: unknown = null
  const totalAttempts = maxRetries + 1
  for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
    try {
      return await withQueryTimeout(run(), timeoutMs, label)
    } catch (error) {
      lastError = error
      if (attempt < totalAttempts) {
        try {
          const reconnect = storage.reconnect
            ? () => storage.reconnect!()
            : () => storage.open()
          await withQueryTimeout(reconnect(), timeoutMs, `${label}:reconnect`)
        } catch {
          /* 重连本身失败时继续进入下一次尝试或最终失败分支 */
        }
      }
    }
  }
  throw lastError
}

export async function loadHomeDashboardData(input: {
  storage: StoragePort
  channels: Pick<ChannelStore, 'getState' | 'load'>
  timeoutMs?: number
  maxRetries?: number
}): Promise<HomeDashboardData> {
  const { storage, channels, timeoutMs = HOME_QUERY_TIMEOUT_MS, maxRetries = HOME_MAX_RETRIES } = input
  const retryOpts = { timeoutMs, maxRetries }

  // 1. 先校验底层存储打开（带超时 + 最多 2 次自动重连）
  try {
    await runHomeQueryWithReconnect(storage, 'storage.open', () => storage.open(), retryOpts)
  } catch {
    return {
      recent: [],
      projectsStatus: 'error',
      accounts: null,
      accountsStatus: 'error',
      used: null,
      usedStatus: 'error',
      channelsStatus: channels.getState().loaded ? 'ready' : 'error',
      storageDeadlocked: true,
    }
  }

  const repo = createProjectRepository(storage)
  const accountStore = createWebChannelAccountStore(storage)

  const [projectsRes, accountsRes, usageRes, channelsRes] = await Promise.allSettled([
    runHomeQueryWithReconnect(storage, 'projects.list', () => repo.list(), retryOpts),
    runHomeQueryWithReconnect(storage, 'webAccounts.load', () => accountStore.load(), retryOpts),
    runHomeQueryWithReconnect(storage, 'storage.estimateUsage', () => storage.estimateUsage(), retryOpts),
    channels.getState().loaded
      ? Promise.resolve()
      : runHomeQueryWithReconnect(storage, 'channels.load', () => channels.load(), retryOpts),
  ])

  const projectsOk = projectsRes.status === 'fulfilled'
  const accountsOk = accountsRes.status === 'fulfilled'
  const usageOk = usageRes.status === 'fulfilled'
  const channelsOk = channelsRes.status === 'fulfilled' || channels.getState().loaded

  const recent = projectsOk
    ? [...projectsRes.value].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 8)
    : []
  const accounts = accountsOk ? accountsRes.value.accounts.length : null
  const used = usageOk ? usageRes.value.used : null

  return {
    recent,
    projectsStatus: projectsOk ? 'ready' : 'error',
    accounts,
    accountsStatus: accountsOk ? 'ready' : 'error',
    used,
    usedStatus: usageOk ? 'ready' : 'error',
    channelsStatus: channelsOk ? 'ready' : 'error',
    storageDeadlocked: !projectsOk || !accountsOk || !usageOk || !channelsOk,
  }
}
