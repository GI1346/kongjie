import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePlatform } from '../../app/providers/PlatformProvider'
import {
  defaultWebChannels,
  webCapabilityLabel,
  webChannelVendor,
  type WebChannelSite,
} from '../../domain/shared/webChannels'
import {
  parseWebChannelProbe,
  webChannelProbeScript,
  webChannelWindowId,
} from '../../platform/channels/webChannelScripts'
import { createWebChannelStore } from '../../state/project/webChannelStore'
import { ModelIcon } from '../shared/modelIcon/ModelIcon'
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
      // 已打开过窗口时直接前置显示，不强制导航重载，保住用户已进入的 Flow 项目或豆包会话。
      const shown = await browser.show(windowId, `${site.name} · 网页渠道登录`).then(() => true, () => false)
      if (!shown) {
        await browser.load(windowId, site.url, 'JSON.stringify({ ok: true })', { timeoutMs: 25_000, settleMs: 600, scrollSteps: 0 }).catch(() => undefined)
        await browser.show(windowId, `${site.name} · 网页渠道登录`)
      }
      setProbes((prev) => ({
        ...prev,
        [site.id]: { state: 'idle', message: '请在浏览器窗口完成登录并进入创作界面（切勿留停在首页），再点击「检测登录态」。' },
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
    const windowId = webChannelWindowId(site.id)
    const script = webChannelProbeScript(site.id)
    try {
      let raw: string
      try {
        // 窗口仍在运行中时直接快照当前页，不重导航冲掉用户已新建的 Flow 项目。
        raw = await browser.snapshot(windowId, script)
      } catch {
        raw = await browser.load(windowId, site.url, script, {
          timeoutMs: 25_000,
          settleMs: 900,
          scrollSteps: 0,
        })
      }
      const result = parseWebChannelProbe(raw)
      const discovered = result.discoveredModels?.length
        ? `（页内识别模型：${result.discoveredModels.join(' / ')}）`
        : ''
      setProbes((prev) => ({
        ...prev,
        [site.id]: result.loggedIn
          ? { state: 'ok', message: `已登录 ${site.name}，可在画布双栏菜单直接使用。${discovered}` }
          : { state: 'unauth', message: result.reason ?? '尚未登录或未进入创作界面，请先点「打开登录窗口」。' },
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
          const vendor = webChannelVendor(site.id)
          return (
            <section key={site.id} className={styles.card} data-web-channel-card={site.id}>
              <div className={styles.cardHead}>
                <div className={styles.cardTitleWrap}>
                  <div className={styles.cardBrandRow}>
                    <ModelIcon vendor={vendor} size={18} />
                    <strong>{site.name}</strong>
                  </div>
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
                      {webCapabilityLabel(cap)} · {items.length} 个（{items.map((m) => m.name).join(' / ')}）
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
              <div className={styles.cardBrandRow}>
                <ModelIcon vendor={webChannelVendor(site.id)} size={16} />
                <strong>{site.name}</strong>
              </div>
              <span className={styles.plannedBadge}>待接入</span>
            </div>
            <p className={styles.desc}>{site.description}</p>
          </div>
        ))}
      </div>
    </div>
  )
}
