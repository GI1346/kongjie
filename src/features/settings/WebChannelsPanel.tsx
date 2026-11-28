import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePlatform } from '../../app/providers/PlatformProvider'
import {
  defaultWebChannels,
  webCapabilityLabel,
  webChannelVendor,
  webChannelViewId,
  type WebChannelSite,
} from '../../domain/shared/webChannels'
import {
  parseWebChannelProbe,
  webChannelProbeScript,
  webChannelWindowId,
} from '../../platform/channels/webChannelScripts'
import { createWebChannelStore } from '../../state/project/webChannelStore'
import { openProjectBrowser } from '../../state/ui/projectBrowser'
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
  const desktop = Boolean(platform.browserView || platform.agentBrowser)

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

  const openInProjectBrowser = useCallback((site: WebChannelSite) => {
    openProjectBrowser({
      tabId: webChannelViewId(site.id),
      url: site.url,
      title: site.name,
      webChannelId: site.id,
    })
    setProbes((prev) => ({
      ...prev,
      [site.id]: { state: 'idle', message: '已在项目浏览器打开对应标签页；完成登录并进入创作界面后可随时点「检测登录态」。' },
    }))
  }, [])

  const probeSite = useCallback(async (site: WebChannelSite) => {
    const viewPort = platform.browserView
    const agentPort = platform.agentBrowser
    if (!viewPort?.extract && !agentPort) return
    setBusyId(`probe:${site.id}`)
    setProbes((prev) => ({ ...prev, [site.id]: { state: 'checking', message: '正在检测登录状态…' } }))
    const script = webChannelProbeScript(site.id)
    try {
      let raw: string
      if (viewPort?.extract) {
        const viewId = webChannelViewId(site.id)
        try {
          raw = await viewPort.extract(viewId, script)
        } catch {
          await viewPort.open(viewId, {
            url: site.url,
            bounds: { x: 0, y: 0, width: 1280, height: 800 },
            visible: false,
            preserveIfExists: true,
          })
          await new Promise((r) => setTimeout(r, 900))
          raw = await viewPort.extract(viewId, script)
        }
      } else {
        const windowId = webChannelWindowId(site.id)
        try {
          raw = await agentPort!.snapshot(windowId, script)
        } catch {
          raw = await agentPort!.load(windowId, site.url, script, {
            timeoutMs: 25_000,
            settleMs: 900,
            scrollSteps: 0,
          })
        }
      }
      const result = parseWebChannelProbe(raw)
      const discovered = result.discoveredModels?.length
        ? `（页内识别模型：${result.discoveredModels.join(' / ')}）`
        : ''
      setProbes((prev) => ({
        ...prev,
        [site.id]: result.loggedIn
          ? { state: 'ok', message: `已登录 ${site.name}，可在画布双栏菜单直接使用。${discovered}` }
          : { state: 'unauth', message: result.reason ?? '尚未登录或未进入创作界面，请先点「在项目浏览器中打开」。' },
      }))
    } catch (error) {
      setProbes((prev) => ({
        ...prev,
        [site.id]: { state: 'error', message: `检测失败：${error instanceof Error ? error.message : String(error)}` },
      }))
    } finally {
      setBusyId('')
    }
  }, [platform.agentBrowser, platform.browserView])

  const readySites = sites.filter((s) => s.ready)
  const plannedSites: WebChannelSite[] = sites.filter((s) => !s.ready)

  return (
    <div className={styles.panel} data-web-channels-panel>
      <p className={styles.intro}>
        与项目浏览器共用统一多标签页和持久化登录态（无需 API Key），在项目浏览器里登录 Google Flow、豆包等网页端后，即可直接在画布生成节点与提示词节点中使用。
      </p>
      {!desktop ? (
        <p className={styles.notice}>当前为网页预览模式，可打开项目浏览器标签查看网址，但仅桌面应用支持读取共享登录态并自动执行网页渠道。</p>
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
                  disabled={busyId !== ''}
                  data-web-channel-login={site.id}
                  onClick={() => openInProjectBrowser(site)}
                >
                  在项目浏览器中打开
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
