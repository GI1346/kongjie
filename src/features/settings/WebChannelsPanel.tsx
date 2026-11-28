import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePlatform } from '../../app/providers/PlatformProvider'
import {
  defaultWebChannels,
  webCapabilityLabel,
  type WebChannelSite,
} from '../../domain/shared/webChannels'
import {
  parseWebChannelProbe,
  webChannelProbeScript,
  webChannelWindowId,
} from '../../platform/channels/webChannelScripts'
import { createWebChannelStore } from '../../state/project/webChannelStore'
import styles from './WebChannelsPanel.module.css'

interface ProbeStatus {
  state: 'idle' | 'checking' | 'ok' | 'unauth' | 'error'
  message: string
}

export function WebChannelsPanel() {
  const platform = usePlatform()
  const store = useMemo(() => createWebChannelStore(platform.storage), [platform.storage])
  const [sites, setSites] = useState<WebChannelSite[]>(() => defaultWebChannels())
  const [probes, setProbes] = useState<Record<string, ProbeStatus>>({})
  const [busyId, setBusyId] = useState<string>('')
  const desktop = Boolean(platform.agentBrowser)

  useEffect(() => {
    let alive = true
    void store.load().then((loaded) => {
      if (alive) setSites(loaded)
    })
    return () => {
      alive = false
    }
  }, [store])

  const toggle = useCallback(async (site: WebChannelSite) => {
    if (!site.ready) return
    const next = await store.toggleSite(site.id, !site.enabled)
    setSites(next)
  }, [store])

  const openLoginWindow = useCallback(async (site: WebChannelSite) => {
    const browser = platform.agentBrowser
    if (!browser) return
    setBusyId(`open:${site.id}`)
    const windowId = webChannelWindowId(site.id)
    try {
      await browser.load(windowId, site.url, 'JSON.stringify({ ok: true })', { timeoutMs: 25_000, settleMs: 600, scrollSteps: 0 }).catch(() => undefined)
      await browser.show(windowId, `${site.name} · 网页渠道登录`)
      setProbes((prev) => ({
        ...prev,
        [site.id]: { state: 'idle', message: '请在弹出的浏览器窗口完成登录，然后关闭窗口并点「检测登录态」。' },
      }))
    } finally {
      setBusyId('')
    }
  }, [platform.agentBrowser])

  const probeSite = useCallback(async (site: WebChannelSite) => {
    const browser = platform.agentBrowser
    if (!browser) return
    setBusyId(`probe:${site.id}`)
    setProbes((prev) => ({ ...prev, [site.id]: { state: 'checking', message: '正在检测登录状态…' } }))
    try {
      const raw = await browser.load(webChannelWindowId(site.id), site.url, webChannelProbeScript(site.id), {
        timeoutMs: 25_000,
        settleMs: 900,
        scrollSteps: 0,
      })
      const result = parseWebChannelProbe(raw)
      setProbes((prev) => ({
        ...prev,
        [site.id]: result.loggedIn
          ? { state: 'ok', message: `已登录 ${site.name}，可在画布双栏菜单直接使用。` }
          : { state: 'unauth', message: result.reason ?? '尚未登录，请先点「打开登录窗口」。' },
      }))
    } catch (error) {
      setProbes((prev) => ({
        ...prev,
        [site.id]: { state: 'error', message: `检测失败：${error instanceof Error ? error.message : String(error)}` },
      }))
    } finally {
      setBusyId('')
    }
  }, [platform.agentBrowser])

  const readySites = sites.filter((s) => s.ready)
  const plannedSites: WebChannelSite[] = sites.filter((s) => !s.ready)

  return (
    <div className={styles.panel} data-web-channels-panel>
      <p className={styles.intro}>
        复用项目浏览器的共享登录态（无需 API Key），登录 Google Flow、豆包等网页端后即可直接在画布生成节点与提示词节点中选择使用。
      </p>
      {!desktop ? (
        <p className={styles.notice}>当前为网页预览模式，仅桌面应用支持拉起共享浏览器执行网页渠道。</p>
      ) : null}

      <div className={styles.sectionTitle}>已接入网页渠道</div>
      <div className={styles.list}>
        {readySites.map((site) => {
          const probe = probes[site.id]
          return (
            <section key={site.id} className={styles.card} data-web-channel-card={site.id}>
              <div className={styles.cardHead}>
                <div className={styles.cardTitleWrap}>
                  <strong>{site.name}</strong>
                  <span className={styles.url}>{site.url}</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={site.enabled}
                  className={site.enabled ? `${styles.switchBtn} ${styles.switchBtnOn}` : styles.switchBtn}
                  data-web-channel-toggle={site.id}
                  onClick={() => void toggle(site)}
                >
                  {site.enabled ? '已启用' : '已停用'}
                </button>
              </div>
              <p className={styles.desc}>{site.description}</p>
              <div className={styles.caps}>
                {(['image', 'video', 'chat'] as const).map((cap) => {
                  const items = site.models.filter((m) => m.category === cap)
                  if (items.length === 0) return null
                  return (
                    <span key={cap} className={styles.cap} title={items.map((m) => m.name).join(' / ')}>
                      {webCapabilityLabel(cap)} · {items.length} 个（{items.map((m) => m.name.replace(/^豆包 · /, '')).join(' / ')}）
                    </span>
                  )
                })}
              </div>
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.primary}
                  disabled={!desktop || busyId !== ''}
                  data-web-channel-login={site.id}
                  onClick={() => void openLoginWindow(site)}
                >
                  {busyId === `open:${site.id}` ? '正在打开…' : '打开登录窗口'}
                </button>
                <button
                  type="button"
                  className={styles.secondary}
                  disabled={!desktop || busyId !== ''}
                  data-web-channel-probe={site.id}
                  onClick={() => void probeSite(site)}
                >
                  {busyId === `probe:${site.id}` ? '检测中…' : '检测登录态'}
                </button>
              </div>
              {probe ? (
                <p className={probe.state === 'error' || probe.state === 'unauth' ? `${styles.probe} ${styles.probeWarn}` : styles.probe}>
                  {probe.message}
                </p>
              ) : null}
            </section>
          )
        })}
      </div>

      <div className={styles.sectionTitle}>后续扩展站点</div>
      <div className={styles.plannedGrid}>
        {plannedSites.map((site) => (
          <div key={site.id} className={styles.plannedCard}>
            <div className={styles.plannedHead}>
              <strong>{site.name}</strong>
              <span className={styles.plannedBadge}>待接入</span>
            </div>
            <p className={styles.desc}>{site.description}</p>
          </div>
        ))}
      </div>
    </div>
  )
}
