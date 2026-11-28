import { ExternalLink, Icon, RotateCw, TriangleAlert } from '../../../ui/icon'
import { defaultWebChannels, webChannelVendor, type WebChannelSite } from '../../../domain/shared/webChannels'
import { ModelIcon } from '../../../features/shared/modelIcon/ModelIcon'
import { BROWSER_QUICK_SITES } from './browserQuickSites'
import styles from './CanvasBrowserStates.module.css'

/** 起始页：统一展示网页渠道登录入口与设计参考站快捷入口 */
export function CanvasBrowserStartPage({
  onOpen,
  onOpenChannel,
  zoom = 1,
}: {
  onOpen: (url: string) => void
  onOpenChannel?: (site: WebChannelSite) => void
  zoom?: number
}) {
  const readyChannels = defaultWebChannels().filter((site) => site.ready)
  return (
    <div className={styles.start} data-canvas-browser-start>
      <div className={styles.startInner} style={zoom !== 1 ? { zoom } : undefined}>
        <h2 className={styles.title}>项目浏览器</h2>
        <p className={styles.hint}>登录网页渠道或逛设计参考站，标签页后台自动保活。</p>
        <div className={styles.sectionHeading}>网页渠道</div>
        <ul className={styles.channelGrid}>
          {readyChannels.map((site) => (
            <li key={site.id}>
              <button
                type="button"
                className={styles.quick}
                data-canvas-browser-channel={site.id}
                onClick={() => (onOpenChannel ? onOpenChannel(site) : onOpen(site.url))}
              >
                <span className={styles.mark} aria-hidden="true">
                  <ModelIcon vendor={webChannelVendor(site.id)} size={28} />
                </span>
                <span className={styles.quickText}>
                  <span className={styles.quickLabel}>{site.name}</span>
                  <span className={styles.quickDomain}>{new URL(site.url).hostname}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className={styles.sectionHeading}>设计参考站</div>
        <ul className={styles.quickGrid}>
          {BROWSER_QUICK_SITES.map((site) => (
            <li key={site.domain}>
              <button
                type="button"
                className={styles.quick}
                data-canvas-browser-quick={site.domain}
                onClick={() => onOpen(site.url)}
              >
                <span className={styles.mark} aria-hidden="true">{site.mark}</span>
                <span className={styles.quickText}>
                  <span className={styles.quickLabel}>{site.label}</span>
                  <span className={styles.quickDomain}>{site.domain}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/** 错误态：网页打不开 / 不允许嵌入 / 超时 */
export function CanvasBrowserError({
  message,
  onRetry,
  onOpenExternal,
}: {
  message: string
  onRetry: () => void
  onOpenExternal: () => void
}) {
  return (
    <div className={styles.error} role="alert" data-canvas-browser-error>
      <span className={styles.errorIcon}>
        <Icon icon={TriangleAlert} size="lg" />
      </span>
      <h2 className={styles.title}>这个网页没能打开</h2>
      <p className={styles.hint}>{message}</p>
      <div className={styles.errorActions}>
        <button type="button" className={styles.primary} onClick={onRetry}>
          <Icon icon={RotateCw} size="sm" />
          重试
        </button>
        <button type="button" className={styles.secondary} onClick={onOpenExternal}>
          <Icon icon={ExternalLink} size="sm" />
          在系统浏览器打开
        </button>
      </div>
    </div>
  )
}
/** 原生视图被 DOM 浮层盖住时的占位（原生层永远画在 DOM 之上，只能先藏起来） */
export function CanvasBrowserCovered({ title }: { title: string }) {
  return (
    <div className={styles.covered} data-canvas-browser-covered>
      <p className={styles.hint}>{title ? `「${title}」` : '网页'}已暂时隐藏，关闭上层菜单后恢复。</p>
    </div>
  )
}
