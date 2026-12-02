import {
  accountStatusOfRun,
  selectDefaultAccount,
  selectRotationCandidate,
  webAccountViewId,
  type WebChannelAccount,
} from '../../domain/shared/webChannelAccounts'
import type { WebChannelId } from '../../domain/shared/webChannels'
import { createWebChannelAccountStore } from '../../state/project/webChannelAccountStore'
import type { StoragePort } from '../ports'
import { ChannelError } from './types'

/**
 * 网页渠道账号选路（2026-11-30）：给适配器的小钩子。
 * - 选该站默认账号（启用中）→ 对应的项目浏览器视图 id；
 * - 同一账号同一时间只跑一个任务（队列按视图 id，也就是按账号）；
 * - 跑完按结果标记账号状态；开了「自动换号」且结果是未登录 / 需验证 / 额度用完时，
 *   换下一个启用且「已登录」的账号**重试一次**。
 */

const viewQueues = new Map<string, Promise<unknown>>()

export function enqueueWebChannelRun<T>(key: string, run: () => Promise<T>): Promise<T> {
  const prev = viewQueues.get(key) ?? Promise.resolve()
  const next = prev.catch(() => undefined).then(run)
  viewQueues.set(key, next)
  return next.finally(() => {
    if (viewQueues.get(key) === next) viewQueues.delete(key)
  })
}

export interface WebAccountRunTarget {
  viewId: string
  account: WebChannelAccount | null
}

export interface WebAccountRunOutcome<T> extends WebAccountRunTarget {
  result: T
  /** 实际换过号（第一次结果被替换） */
  rotated: boolean
}

/** 解析某站当前该用的账号；没有存储（网页预览 / 测试）时退回老的单账号视图 */
export async function resolveWebAccountTarget(
  storage: StoragePort | undefined,
  siteId: WebChannelId,
  legacyViewId: string,
): Promise<WebAccountRunTarget> {
  if (!storage) return { viewId: legacyViewId, account: null }
  const pool = await createWebChannelAccountStore(storage).load()
  const account = selectDefaultAccount(pool, siteId)
  if (!account) throw new ChannelError({ kind: 'validation', field: '网页渠道', reason: '这个网页渠道没有可用的已登录账号，请到 设置 → 网页渠道 登录并启用账号' })
  return { viewId: webAccountViewId(account), account }
}

export async function runWithWebAccount<T extends { status: string; message?: string }>(opts: {
  storage: StoragePort | undefined
  siteId: WebChannelId
  legacyViewId: string
  run: (target: WebAccountRunTarget) => Promise<T>
}): Promise<WebAccountRunOutcome<T>> {
  const first = await resolveWebAccountTarget(opts.storage, opts.siteId, opts.legacyViewId)
  const runOn = (target: WebAccountRunTarget) => enqueueWebChannelRun(target.viewId, () => opts.run(target))
  const result = await runOn(first)
  if (!opts.storage || !first.account) return { ...first, result, rotated: false }

  const store = createWebChannelAccountStore(opts.storage)
  const failure = accountStatusOfRun(result.status, result.message)
  if (!failure) {
    if (result.status === 'ok') await store.markStatus(first.account.id, 'logged-in', { used: true }).catch(() => undefined)
    return { ...first, result, rotated: false }
  }
  const pool = await store.markStatus(first.account.id, failure, { used: true })
  if (!pool.autoRotate[opts.siteId]) return { ...first, result, rotated: false }
  const next = selectRotationCandidate(pool, opts.siteId, first.account.id)
  if (!next) return { ...first, result, rotated: false }

  const second: WebAccountRunTarget = { viewId: webAccountViewId(next), account: next }
  const retry = await runOn(second)
  const retryFailure = accountStatusOfRun(retry.status, retry.message)
  await store
    .markStatus(next.id, retryFailure ?? (retry.status === 'ok' ? 'logged-in' : next.status), { used: true })
    .catch(() => undefined)
  return { ...second, result: retry, rotated: true }
}
