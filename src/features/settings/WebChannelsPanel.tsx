import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePlatform } from '../../app/providers/PlatformProvider'
import {
  defaultWebChannels,
  webChannelCapabilityLabels,
  webChannelVendor,
  type WebChannelSite,
} from '../../domain/shared/webChannels'
import { createWebChannelStore, subscribeWebChannels } from '../../state/project/webChannelStore'
import { Clapperboard, Icon } from '../../ui/icon'
import { ModelIcon } from '../shared/modelIcon/ModelIcon'
import { WebChannelAccountList } from './WebChannelAccountList'
import styles from './WebChannelsPanel.module.css'

/** 设置 → 网页渠道：统一 4 站（Gemini / Google Flow / 豆包 / LibTV），与右侧 ChannelWebviewDock 双向同步 */
export function WebChannelsPanel() {
  const platform = usePlatform()
  const store = useMemo(() => createWebChannelStore(platform.storage), [platform.storage])
  const [sites, setSites] = useState<WebChannelSite[]>(() => defaultWebChannels())
  const desktop = Boolean(platform.browserView || platform.agentBrowser)

  useEffect(() => {
    let alive = true
    const reload = () => {
      void store.load().then((loaded) => {
        if (alive) setSites(loaded)
      })
    }
    reload()
    const off = subscribeWebChannels(reload)
    return () => {
      alive = false
      off()
    }
  }, [store])

  const toggle = useCallback(
    async (site: WebChannelSite) => {
      if (!site.ready) return
      const next = await store.toggleSite(site.id, !site.enabled)
      setSites(next)
    },
    [store],
  )

  const readySites = sites.filter((s) => s.ready)

  return (
    <div className={styles.panel} data-web-channels-panel>
      {!desktop ? <p className={styles.notice}>网页预览不能登录或运行，请用桌面版。</p> : null}

      <div className={styles.list}>
        {readySites.map((site) => {
          const capLabels = webChannelCapabilityLabels(site)
          return (
            <section
              key={site.id}
              className={site.enabled ? styles.card : `${styles.card} ${styles.cardOff}`}
              data-web-channel-card={site.id}
            >
              <div className={styles.cardHead}>
                <div className={styles.brand} title={site.description}>
                  {site.id === 'libtv' ? (
                    <Icon icon={Clapperboard} px={18} />
                  ) : (
                    <ModelIcon vendor={webChannelVendor(site.id)} size={18} />
                  )}
                  <strong className={styles.name}>{site.name}</strong>
                  <span className={styles.caps}>
                    {capLabels.map((label) => (
                      <span key={label} className={styles.cap}>
                        {label}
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
    </div>
  )
}
