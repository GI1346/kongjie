import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePlatform } from '../../app/providers/PlatformProvider'
import {
  accountsOfSite,
  usesSharedProfile,
  webAccountViewId,
  WEB_ACCOUNT_STATUS_LABEL,
  type WebAccountStatus,
  type WebChannelAccount,
  type WebChannelAccountPool,
} from '../../domain/shared/webChannelAccounts'
import type { WebChannelSite } from '../../domain/shared/webChannels'
import { parseWebAccountIdentity, WEB_ACCOUNT_IDENTITY_SCRIPT } from '../../platform/channels/webChannelAccountProbe'
import { parseWebChannelProbe, webChannelProbeScript } from '../../platform/channels/webChannelScripts'
import { createWebChannelAccountStore, subscribeWebChannelAccounts } from '../../state/project/webChannelAccountStore'
import { getProjectBrowserState, openProjectBrowser, removeProjectBrowserTab } from '../../state/ui/projectBrowser'
import styles from './WebChannelAccountList.module.css'

const STATUS_CLASS: Record<WebAccountStatus, string> = {
  'logged-in': styles.statusOk ?? '',
  'logged-out': styles.statusWarn ?? '',
  'needs-verify': styles.statusWarn ?? '',
  quota: styles.statusWarn ?? '',
  unknown: '',
}

function formatTime(ts: number | undefined): string {
  if (!ts) return '从未'
  return new Date(ts).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function deleteConfirmText(account: WebChannelAccount): string {
  return usesSharedProfile(account)
    ? `删除「${account.name}」的记录？\n\n这个账号用的是和画布浏览器共用的那份浏览器数据，为了不把画布浏览器里其他网站的登录一起清掉，这里只删记录、不清数据。要彻底退出，请先点「重新登录」打开它的标签页，在网页里退出登录。`
    : `删除「${account.name}」？\n\n会关掉它的标签页，并清除这个账号在本机保存的登录信息（cookie、网页存储、缓存）。以后要用需要重新登录。`
}

/** 设置 → 网页渠道：某个站点的账号池（添加 / 重新登录 / 检查状态 / 设为默认 / 停用 / 删除 / 自动换号） */
export function WebChannelAccountList({ site }: { site: WebChannelSite }) {
  const platform = usePlatform()
  const store = useMemo(() => createWebChannelAccountStore(platform.storage), [platform.storage])
  const [pool, setPool] = useState<WebChannelAccountPool | null>(null)
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState<{ text: string; warn: boolean } | null>(null)
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const viewPort = platform.browserView
  const canProbe = Boolean(viewPort?.extract)

  useEffect(() => {
    let alive = true
    const reload = () => void store.load().then((next) => { if (alive) setPool(next) })
    reload()
    const off = subscribeWebChannelAccounts(reload)
    return () => {
      alive = false
      off()
    }
  }, [store])

  const run = useCallback(async (key: string, task: () => Promise<void>) => {
    setBusy(key)
    try {
      await task()
    } catch (error) {
      setNote({ text: error instanceof Error ? error.message : String(error), warn: true })
    } finally {
      setBusy('')
    }
  }, [])

  const openAccount = useCallback((account: WebChannelAccount) => {
    openProjectBrowser({ tabId: webAccountViewId(account), url: site.url, title: `${site.name} · ${account.name}`, webChannelId: site.id })
  }, [site])

  const addAccount = () => run('add', async () => {
    const { account } = await store.createAccount(site.id)
    openAccount(account)
    setNote({ text: `已为「${account.name}」打开一个独立的新标签页（和其他账号互不影响），在里面登录后回来点「检查状态」。`, warn: false })
  })

  const checkAccount = (account: WebChannelAccount) => run(`check:${account.id}`, async () => {
    if (!viewPort?.extract) return
    const viewId = webAccountViewId(account)
    let raw: string
    try {
      raw = await viewPort.extract(viewId, webChannelProbeScript(site.id))
    } catch {
      await viewPort.open(viewId, { url: site.url, bounds: { x: 0, y: 0, width: 1280, height: 800 }, visible: false, preserveIfExists: true })
      await new Promise((r) => setTimeout(r, 900))
      raw = await viewPort.extract(viewId, webChannelProbeScript(site.id))
    }
    const probe = parseWebChannelProbe(raw)
    const status: WebAccountStatus = probe.loggedIn ? 'logged-in' : /验证|captcha|verify/i.test(probe.reason ?? '') ? 'needs-verify' : 'logged-out'
    const identity = probe.loggedIn
      ? await viewPort.extract(viewId, WEB_ACCOUNT_IDENTITY_SCRIPT).then(parseWebAccountIdentity).catch(() => undefined)
      : undefined
    await store.markStatus(account.id, status, { checked: true, ...(identity ? { identity } : {}) })
    setNote(probe.loggedIn
      ? { text: `「${account.name}」已登录${identity ? `（${identity}）` : ''}。`, warn: false }
      : { text: `「${account.name}」${WEB_ACCOUNT_STATUS_LABEL[status]}：${probe.reason ?? '请点「重新登录」完成登录'}`, warn: true })
  })

  const deleteAccount = (account: WebChannelAccount) => run(`delete:${account.id}`, async () => {
    if (typeof window !== 'undefined' && !window.confirm(deleteConfirmText(account))) return
    const viewId = webAccountViewId(account)
    if (!usesSharedProfile(account)) {
      await viewPort?.close(viewId).catch(() => undefined)
      if (getProjectBrowserState().tabs.some((t) => t.id === viewId)) removeProjectBrowserTab(viewId)
      if (viewPort?.deleteProfile) await viewPort.deleteProfile(account.profileKey)
    }
    await store.remove(account.id)
    setNote({ text: `已删除「${account.name}」。`, warn: false })
  })

  const saveName = () => {
    if (!editing) return
    const { id, name } = editing
    setEditing(null)
    void run(`rename:${id}`, async () => { await store.rename(id, name) })
  }

  if (!pool) return null
  const accounts = accountsOfSite(pool, site.id)
  const defaultId = pool.defaults[site.id]
  const autoRotate = pool.autoRotate[site.id] === true

  return (
    <div className={styles.pool} data-web-account-pool={site.id}>
      <div className={styles.head}>
        <span className={styles.title}>账号（{accounts.length}）</span>
        <button type="button" className={styles.btn} disabled={busy !== ''} data-web-account-add={site.id} onClick={() => void addAccount()}>
          添加账号
        </button>
      </div>
      {accounts.length === 0 ? <p className={styles.empty}>还没有账号，点「添加账号」在独立标签页里登录。</p> : null}
      <ul className={styles.list}>
        {accounts.map((account) => {
          const isDefault = account.id === defaultId
          const isEditing = editing?.id === account.id
          return (
            <li key={account.id} className={account.enabled ? styles.row : `${styles.row} ${styles.rowOff}`} data-web-account={account.id}>
              <div className={styles.info}>
                <div className={styles.nameRow}>
                  {isEditing ? (
                    <input
                      className={styles.nameInput}
                      value={editing.name}
                      maxLength={40}
                      autoFocus
                      onChange={(e) => setEditing({ id: account.id, name: e.target.value })}
                      onBlur={saveName}
                      onKeyDown={(e) => { if (e.key === 'Enter') saveName(); if (e.key === 'Escape') setEditing(null) }}
                    />
                  ) : (
                    <button type="button" className={styles.name} title="点击改名" onClick={() => setEditing({ id: account.id, name: account.name })}>
                      {account.name}
                    </button>
                  )}
                  {isDefault ? <span className={styles.badge}>默认</span> : null}
                  {!account.enabled ? <span className={styles.badge}>已停用</span> : null}
                  <span className={`${styles.status} ${STATUS_CLASS[account.status]}`}>{WEB_ACCOUNT_STATUS_LABEL[account.status]}</span>
                </div>
                <span className={styles.meta}>
                  {account.identity && account.identity !== account.name ? `${account.identity} · ` : ''}
                  上次检查 {formatTime(account.lastCheckedAt)} · 上次使用 {formatTime(account.lastUsedAt)}
                </span>
              </div>
              <div className={styles.actions}>
                <button type="button" className={styles.btn} disabled={busy !== ''} onClick={() => openAccount(account)}>重新登录</button>
                <button type="button" className={styles.btn} disabled={!canProbe || busy !== ''} onClick={() => void checkAccount(account)}>
                  {busy === `check:${account.id}` ? '检查中…' : '检查状态'}
                </button>
                <button type="button" className={styles.btn} disabled={isDefault || busy !== ''} onClick={() => void run(`default:${account.id}`, async () => { await store.setDefault(account.id) })}>设为默认</button>
                <button type="button" className={styles.btn} disabled={busy !== ''} onClick={() => void run(`enable:${account.id}`, async () => { await store.setEnabled(account.id, !account.enabled) })}>
                  {account.enabled ? '停用' : '启用'}
                </button>
                <button type="button" className={`${styles.btn} ${styles.danger}`} disabled={busy !== ''} data-web-account-delete={account.id} onClick={() => void deleteAccount(account)}>删除</button>
              </div>
            </li>
          )
        })}
      </ul>
      <label className={styles.rotate}>
        <input
          type="checkbox"
          checked={autoRotate}
          disabled={busy !== ''}
          data-web-account-rotate={site.id}
          onChange={(e) => void run('rotate', async () => { await store.setAutoRotate(site.id, e.target.checked) })}
        />
        额度用完或需验证时自动换下一个账号（只换到状态为「已登录」的启用账号，每次任务最多换一次）
      </label>
      {!canProbe ? <p className={styles.empty}>检查状态仅桌面版可用。</p> : null}
      {note ? <p className={note.warn ? `${styles.note} ${styles.noteWarn}` : styles.note}>{note.text}</p> : null}
    </div>
  )
}
