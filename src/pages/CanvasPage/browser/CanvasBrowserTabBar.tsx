import { Globe, Icon, Plus, X } from '../../../ui/icon'
import { webChannelVendor } from '../../../domain/shared/webChannels'
import type { ProjectBrowserTab } from '../../../state/ui/projectBrowser'
import { ModelIcon } from '../../../features/shared/modelIcon/ModelIcon'
import styles from './CanvasBrowserTabBar.module.css'

export interface CanvasBrowserTabBarProps {
  tabs: readonly ProjectBrowserTab[]
  activeTabId: string
  onSelect: (tabId: string) => void
  onCloseTab: (tabId: string) => void
  onNewTab: () => void
  onDragStart: (event: React.PointerEvent) => void
}

/** 统一项目浏览器的顶部多标签栏：支持网页渠道固定标签与自由参考页之间切换保活。 */
export function CanvasBrowserTabBar({
  tabs,
  activeTabId,
  onSelect,
  onCloseTab,
  onNewTab,
  onDragStart,
}: CanvasBrowserTabBarProps) {
  return (
    <div
      className={styles.tabBar}
      role="tablist"
      aria-label="项目浏览器标签页"
      data-canvas-browser-tabs
      onPointerDown={(event) => {
        if ((event.target as HTMLElement).closest('button')) return
        onDragStart(event)
      }}
    >
      <div className={styles.tabScroll}>
        {tabs.map((tab) => {
          const active = tab.id === activeTabId
          return (
            <div
              key={tab.id}
              className={active ? `${styles.tab} ${styles.tabActive}` : styles.tab}
              data-browser-tab={tab.id}
              data-active={active ? 'true' : 'false'}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                className={styles.tabSelect}
                title={tab.url || tab.title}
                onClick={() => onSelect(tab.id)}
              >
                <span className={styles.tabIcon} aria-hidden="true">
                  {tab.webChannelId ? (
                    <ModelIcon vendor={webChannelVendor(tab.webChannelId)} size={14} />
                  ) : (
                    <Icon icon={Globe} size="sm" />
                  )}
                </span>
                <span className={styles.tabTitle}>{tab.title || '新标签页'}</span>
              </button>
              <button
                type="button"
                className={styles.tabClose}
                aria-label={`关闭标签 ${tab.title || '新标签页'}`}
                data-browser-tab-close={tab.id}
                onClick={(event) => {
                  event.stopPropagation()
                  onCloseTab(tab.id)
                }}
              >
                <Icon icon={X} size="sm" />
              </button>
            </div>
          )
        })}
      </div>
      <button
        type="button"
        className={styles.newTab}
        aria-label="新建标签页"
        title="新建标签页"
        data-browser-tab-new
        onClick={onNewTab}
      >
        <Icon icon={Plus} size="sm" />
      </button>
    </div>
  )
}
