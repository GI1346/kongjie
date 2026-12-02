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

const CAPS = ['image', 'video', 'chat'] as const

/** 设置 → 网页渠道：每个站点一张卡片（开关 + 账号），说明文字尽量收进 title 提示里 */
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
  const plannedSites = sites.filter((s) => !s.ready)

  return (
    <div className={styles.panel} data-web-channels-panel>
      {!desktop ? <p className={styles.notice}>网页预览不能登录或运行，请用桌面版。</p> : null}

      <div className={styles.list}>
        {readySites.map((site) => {
          const caps = CAPS.filter((cap) => site.models.some((m) => m.category === cap))
          return (
            <section
              key={site.id}
              className={site.enabled ? styles.card : `${styles.card} ${styles.cardOff}`}
              data-web-channel-card={site.id}
            >
              <div className={styles.cardHead}>
                <div className={styles.brand} title={site.description}>
                  <ModelIcon vendor={webChannelVendor(site.id)} size={18} />
                  <strong className={styles.name}>{site.name}</strong>
                  <span className={styles.caps}>
                    {caps.map((cap) => (
                      <span
                        key={cap}
                        className={styles.cap}
                        title={site.models.filter((m) => m.category === cap).map((m) => m.name).join(' / ')}
                      >
                        {webCapabilityLabel(cap)}
                      </span>
                    ))}
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label={`启用 ${site.name}`}
                  aria-checked={site.enabled}
                  className={site.enabled ? `${styles.toggle} ${styles.toggleOn}` : styles.toggle}
                  data-web-channel-toggle={site.id}
                  onClick={() => void toggle(site)}
                >
                  <span className={styles.knob} />
                </button>
              </div>
              {site.enabled ? <WebChannelAccountList site={site} /> : null}
            </section>
          )
        })}
      </div>

      {plannedSites.length > 0 ? (
        <p className={styles.planned}>
          即将支持：
          {plannedSites.map((site) => (
            <span key={site.id} className={styles.plannedItem} title={site.description}>
              <ModelIcon vendor={webChannelVendor(site.id)} size={14} />
              {site.name}
            </span>
          ))}
        </p>
      ) : null}
    </div>
  )
}
