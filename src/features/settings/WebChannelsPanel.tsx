import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePlatform } from '../../app/providers/PlatformProvider'
import {
  defaultWebChannels,
  webCapabilityLabel,
  webChannelVendor,
  type WebChannelSite,
} from '../../domain/shared/webChannels'
import { createWebChannelStore } from '../../state/project/webChannelStore'
import { ModelIcon } from '../shared/modelIcon/ModelIcon'
import { WebChannelAccountList } from './WebChannelAccountList'
import styles from './WebChannelsPanel.module.css'

export function WebChannelsPanel() {
  const platform = usePlatform()
  const store = useMemo(() => createWebChannelStore(platform.storage), [platform.storage])
  const [sites, setSites] = useState<WebChannelSite[]>(() => defaultWebChannels())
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

  const readySites = sites.filter((s) => s.ready)
  const plannedSites: WebChannelSite[] = sites.filter((s) => !s.ready)

  return (
    <div className={styles.panel} data-web-channels-panel>
      <p className={styles.intro}>
        与项目浏览器共用统一多标签页和持久化登录态（无需 API Key），在项目浏览器里登录 Google Flow、豆包等网页端后，即可直接在画布生成节点与提示词节点中使用。每个站点可以添加多个账号，每个账号的登录信息单独保存、重启后仍在；画布默认用标「默认」的账号。
      </p>
      {!desktop ? (
        <p className={styles.notice}>当前为网页预览模式，可打开项目浏览器标签查看网址，但仅桌面应用支持读取共享登录态并自动执行网页渠道。</p>
      ) : null}

      <div className={styles.sectionTitle}>已接入网页渠道</div>
      <div className={styles.list}>
        {readySites.map((site) => {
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
              <WebChannelAccountList site={site} />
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
