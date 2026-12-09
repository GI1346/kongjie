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
import { refreshWebAccount } from './webAccountSession'
import { createWebChannelAccountStore, subscribeWebChannelAccounts } from '../../state/project/webChannelAccountStore'
import { isChannelDockSite, openChannelDock } from '../../state/ui/channelDock'
import { closeGlobalSettings } from '../../state/ui/globalSettings'
import { getProjectBrowserState, openProjectBrowser, removeProjectBrowserTab } from '../../state/ui/projectBrowser'
import { Ellipsis, Icon } from '../../ui/icon'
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
    ? `删除「${account.name}」？\n\n它和画布浏览器共用登录数据，只删记录。要彻底退出，请在网页里退出登录。`
    : `删除「${account.name}」？\n\n会同时清除它在本机的登录数据。`
}

/** 设置 → 网页渠道：某个站点的账号池。主按钮登录 / 打开，其余（检查、默认、停用、删除）收进「⋯」菜单 */
export function WebChannelAccountList({ site }: { site: WebChannelSite }) {
  const platform = usePlatform()
  const store = useMemo(() => createWebChannelAccountStore(platform.storage), [platform.storage])
  const [pool, setPool] = useState<WebChannelAccountPool | null>(null)
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState<{ text: string; warn: boolean } | null>(null)
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const [menuId, setMenuId] = useState('')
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

  useEffect(() => {
    if (!menuId) return
    const close = () => setMenuId('')
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menuId])

  useEffect(() => {
    if (!note || note.warn) return
    const timer = setTimeout(() => setNote(null), 4000)
    return () => clearTimeout(timer)
  }, [note])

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
    if (isChannelDockSite(site.id)) {
      closeGlobalSettings()
      openChannelDock(site.id, account.profileKey)
      return
    }
    openProjectBrowser({ tabId: webAccountViewId(account), url: site.url, title: `${site.name} · ${account.name}`, webChannelId: site.id })
  }, [site])

  const addAccount = () => run('add', async () => {
    const { account } = await store.createAccount(site.id)
    openAccount(account)
    setNote({ text: `已打开「${account.name}」的登录页`, warn: false })
  })

  const checkAccount = (account: WebChannelAccount) => run(`check:${account.id}`, async () => {
    if (!viewPort?.extract) return
    const { status, identity } = await refreshWebAccount(platform, site, account, true)
    setNote(status === 'logged-in'
      ? { text: `「${account.name}」已登录${identity ? `（${identity}）` : ''}`, warn: false }
      : { text: `「${account.name}」${WEB_ACCOUNT_STATUS_LABEL[status]}`, warn: true })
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
    setNote({ text: `已删除「${account.name}」`, warn: false })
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
  const locked = busy !== ''

  return (
    <div className={styles.pool} data-web-account-pool={site.id}>
      <ul className={styles.list}>
        {accounts.map((account) => {
          const isDefault = account.id === defaultId
          const isEditing = editing?.id === account.id
          const checking = busy === `check:${account.id}`
          const sub = account.identity && account.identity !== account.name
            ? account.identity
            : account.lastUsedAt ? `上次使用 ${formatTime(account.lastUsedAt)}` : ''
          return (
            <li key={account.id} className={account.enabled ? styles.row : `${styles.row} ${styles.rowOff}`} data-web-account={account.id}>
              <span
                className={`${styles.dot} ${STATUS_CLASS[account.status]}`}
                title={`${WEB_ACCOUNT_STATUS_LABEL[account.status]} · 上次检查 ${formatTime(account.lastCheckedAt)}`}
                data-web-account-status={account.status}
              />
              <div className={styles.info}>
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
                {account.status !== 'logged-in' && account.status !== 'unknown'
                  ? <span className={`${styles.statusText} ${STATUS_CLASS[account.status]}`}>{WEB_ACCOUNT_STATUS_LABEL[account.status]}</span>
                  : null}
                {sub ? <span className={styles.meta}>{sub}</span> : null}
              </div>
              <div className={styles.actions}>
                <button type="button" className={styles.btn} disabled={locked} onClick={() => openAccount(account)}>
                  {account.status === 'logged-in' ? '打开' : '登录'}
                </button>
                <div className={styles.menuWrap}>
                  <button
                    type="button"
                    className={styles.more}
                    aria-label="更多操作"
                    aria-expanded={menuId === account.id}
                    disabled={locked}
                    data-web-account-more={account.id}
                    onClick={() => setMenuId(menuId === account.id ? '' : account.id)}
                  >
                    {checking ? '…' : <Icon icon={Ellipsis} size="sm" />}
                  </button>
                  {menuId === account.id ? (
                    <div className={styles.menu} role="menu" onMouseDown={(e) => e.stopPropagation()}>
                      <button type="button" role="menuitem" disabled={!canProbe} onClick={() => { setMenuId(''); void checkAccount(account) }}>检查状态</button>
                      <button type="button" role="menuitem" disabled={isDefault} onClick={() => { setMenuId(''); void run(`default:${account.id}`, async () => { await store.setDefault(account.id) }) }}>设为默认</button>
                      <button type="button" role="menuitem" onClick={() => { setMenuId(''); void run(`enable:${account.id}`, async () => { await store.setEnabled(account.id, !account.enabled) }) }}>
                        {account.enabled ? '停用' : '启用'}
                      </button>
                      <button type="button" role="menuitem" className={styles.danger} data-web-account-delete={account.id} onClick={() => { setMenuId(''); void deleteAccount(account) }}>删除</button>
                    </div>
                  ) : null}
                </div>
              </div>
            </li>
          )
        })}
      </ul>
      <div className={styles.foot}>
        <button type="button" className={styles.add} disabled={locked} data-web-account-add={site.id} onClick={() => void addAccount()}>
          ＋ 添加账号
        </button>
        {accounts.length > 1 ? (
          <label className={styles.rotate} title="当前账号额度用完或需要验证时，换一个已登录的账号重试一次">
            <input
              type="checkbox"
              checked={autoRotate}
              disabled={locked}
              data-web-account-rotate={site.id}
              onChange={(e) => void run('rotate', async () => { await store.setAutoRotate(site.id, e.target.checked) })}
            />
            自动换号
          </label>
        ) : null}
      </div>
      {note ? <p className={note.warn ? `${styles.note} ${styles.noteWarn}` : styles.note}>{note.text}</p> : null}
    </div>
  )
}
