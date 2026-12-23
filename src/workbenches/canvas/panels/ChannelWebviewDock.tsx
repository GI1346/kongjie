import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { usePlatform } from '../../../app/providers/PlatformProvider'
import { accountsOfSite } from '../../../domain/shared/webChannelAccounts'
import { importChannelDownloadToCanvas } from '../../../features/canvas/channelWebviewActions'
import { useChannelNetwork } from './useChannelNetwork'
import {
  CHANNEL_DOCK_SITES,
  channelWebviewBridge,
  type ChannelDockSite,
  type ChannelWebviewBounds,
} from '../../../platform/channelWebviewBridge'
import { createWebChannelAccountStore, subscribeWebChannelAccounts } from '../../../state/project/webChannelAccountStore'
import { createWebChannelStore, subscribeWebChannels } from '../../../state/project/webChannelStore'
import {
  CHANNEL_DOCK_WIDTH_MIN,
  clampChannelDockWidth,
  closeChannelDock,
  getChannelDockState,
  isChannelDockSite,
  resetChannelDockWidth,
  setChannelDockProfile,
  setChannelDockSite,
  setChannelDockWidth,
  subscribeChannelDock,
  syncChannelDockConfig,
  type ChannelDockAccountSlot,
} from '../../../state/ui/channelDock'
import { getGlobalSettings, subscribeGlobalSettings } from '../../../state/ui/globalSettings'
import { Icon, RotateCw, X } from '../../../ui/icon'
import { useCanvasStore } from '../storeContext'
import { useViewportDomOcclusion } from './useChannelDockOcclusion'
import styles from './ChannelWebviewDock.module.css'

interface ResizeDrag {
  pointerId: number
  startX: number
  startWidth: number
  currentWidth: number
}

function measureViewportBounds(el: HTMLElement | null): ChannelWebviewBounds | null {
  if (!el) return null
  const rect = el.getBoundingClientRect()
  if (rect.width < 2 || rect.height < 2) return null
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
}

export function ChannelWebviewDock() {
  const dock = useSyncExternalStore(subscribeChannelDock, getChannelDockState, getChannelDockState)
  const settingsOpen = useSyncExternalStore(subscribeGlobalSettings, () => getGlobalSettings().open, () => false)
  const platform = usePlatform()
  const store = useCanvasStore()
  const lightboxOpen = useSyncExternalStore(store.subscribe, () => store.getLightbox() !== null, () => false)
  const textEditorOpen = useSyncExternalStore(store.subscribe, () => store.getTextEditor() !== null, () => false)
  const webChannelStore = useMemo(() => createWebChannelStore(platform.storage), [platform.storage])
  const accountStore = useMemo(() => createWebChannelAccountStore(platform.storage), [platform.storage])
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const dockRef = useRef<HTMLElement>(null)
  const [maxWidth, setMaxWidth] = useState<number>()
  useLayoutEffect(() => {
    const panel = dockRef.current
    const parent = panel?.offsetParent
    if (!dock.open || !panel || !parent) return
    const measure = () => {
      const inset = parseFloat(getComputedStyle(panel).right) || 0
      setMaxWidth(Math.max(1, Math.floor(parent.clientWidth - inset * 2)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(parent)
    return () => observer.disconnect()
  }, [dock.open])
  const width = clampChannelDockWidth(dock.width, maxWidth)
  const limit = maxWidth ?? width
  const dragRef = useRef<ResizeDrag | null>(null)
  const [resizing, setResizing] = useState(false)
  const [receivingText, setReceivingText] = useState<string | null>(null)
  const receivingTimerRef = useRef<number | null>(null)

  // 从全局设置同步「站点启用开关」与「账号槽位池」
  useEffect(() => {
    let alive = true
    const syncFromSettings = () => {
      void Promise.all([webChannelStore.load(), accountStore.load()])
        .then(([sites, pool]) => {
          if (!alive) return
          const enabledSites: ChannelDockSite[] = sites
            .filter((s) => s.ready && s.enabled && isChannelDockSite(s.id))
            .map((s) => s.id as ChannelDockSite)
          const accountsBySite = {} as Record<ChannelDockSite, ChannelDockAccountSlot[]>
          for (const meta of CHANNEL_DOCK_SITES) {
            const defaultId = pool.defaults[meta.id]
            const list = accountsOfSite(pool, meta.id).filter((a) => a.enabled)
            accountsBySite[meta.id] =
              list.length > 0
                ? list.map((acc) => ({
                    id: acc.id,
                    profileId: acc.profileKey,
                    label: acc.name,
                    isDefault: acc.id === defaultId,
                  }))
                : [{ id: `${meta.id}-default`, profileId: 'default', label: '账号 1', isDefault: true }]
          }
          syncChannelDockConfig({ enabledSites, accountsBySite })
        })
        .catch(() => undefined)
    }
    syncFromSettings()
    const offSites = subscribeWebChannels(syncFromSettings)
    const offAccounts = subscribeWebChannelAccounts(syncFromSettings)
    return () => {
      alive = false
      offSites()
      offAccounts()
    }
  }, [accountStore, webChannelStore])

  const visibleSites = CHANNEL_DOCK_SITES.filter((s) => dock.enabledSites.includes(s.id))
  const hasEnabledSite = visibleSites.length > 0
  const activeSite = dock.activeSite
  const activeSlots = dock.accountsBySite[activeSite] ?? []
  const activeProfile = dock.profileBySite[activeSite] ?? activeSlots[0]?.profileId ?? 'default'
  const activeSiteMeta = CHANNEL_DOCK_SITES.find((s) => s.id === activeSite) ?? CHANNEL_DOCK_SITES[0]!
  const nativeSupported = channelWebviewBridge.isSupported()
  const { changing, problem, setProblem, networkControl } = useChannelNetwork(activeSite, activeProfile, dock.open, activeSiteMeta.label)
  const domOccluded = useViewportDomOcclusion(viewportRef, dock.open && hasEnabledSite)
  const isOccluded = settingsOpen || lightboxOpen || textEditorOpen || domOccluded
  const shouldShowNative = nativeSupported && !changing && !problem && dock.open && !resizing && !isOccluded && hasEnabledSite

  useEffect(() => {
    if (!nativeSupported) return
    const clearReceiving = () => {
      if (receivingTimerRef.current !== null) { window.clearTimeout(receivingTimerRef.current); receivingTimerRef.current = null }
      setReceivingText(null)
    }
    const offStarted = channelWebviewBridge.onDownloadStarted(() => {
      setReceivingText('正在接收下载图片…')
      if (receivingTimerRef.current !== null) window.clearTimeout(receivingTimerRef.current)
      receivingTimerRef.current = window.setTimeout(clearReceiving, 20_000)
    })
    const offCompleted = channelWebviewBridge.onDownloadCompleted((payload) => {
      void importChannelDownloadToCanvas({ platform, store, projectId: store.getSnapshot().projectId }, payload).finally(clearReceiving)
    })
    return () => { offStarted(); offCompleted(); clearReceiving() }
  }, [nativeSupported, platform, store])

  const syncBounds = useCallback(
    (openIfNeeded: boolean) => {
      if (!shouldShowNative) return
      const bounds = measureViewportBounds(viewportRef.current)
      if (!bounds) return
      if (openIfNeeded) {
        void channelWebviewBridge
          .openSite({ site: activeSite, profileId: activeProfile, bounds, visible: true })
          .catch((error: unknown) => {
            setProblem(error instanceof Error ? error.message : String(error))
          })
      } else {
        void channelWebviewBridge
          .setLayout({ site: activeSite, profileId: activeProfile, bounds })
          .catch(() => undefined)
      }
    },
    [activeProfile, activeSite, shouldShowNative, setProblem],
  )

  // 打开 / 切站点 / 切账号槽位 / 遮挡消失后立即恢复；关闭、拖拽或被任意顶层弹窗遮挡时立即隐藏
  useLayoutEffect(() => {
    if (!nativeSupported) return
    if (!shouldShowNative) {
      void channelWebviewBridge.setVisible({ visible: false }).catch(() => undefined)
      return
    }
    const frame = window.requestAnimationFrame(() => syncBounds(true))
    return () => window.cancelAnimationFrame(frame)
  }, [activeProfile, activeSite, nativeSupported, shouldShowNative, syncBounds])

  // 临时遮挡只隐藏，真正关闭面板时释放网页，保留账号目录。
  useEffect(() => {
    if (!nativeSupported || !dock.open) return
    return () => {
      void channelWebviewBridge.closePanels().catch(error => store.notify(String(error), 'error'))
    }
  }, [nativeSupported, dock.open, store])

  useEffect(() => {
    if (!shouldShowNative) return
    const el = viewportRef.current
    if (!el) return
    const onResize = () => syncBounds(false)
    const observer = new ResizeObserver(onResize)
    observer.observe(el)
    window.addEventListener('resize', onResize)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', onResize)
    }
  }, [shouldShowNative, syncBounds])

  const onResizePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // ignore
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: width,
      currentWidth: width,
    }
    setResizing(true)
    if (nativeSupported) {
      void channelWebviewBridge.setVisible({ visible: false }).catch(() => undefined)
    }
  }

  const onResizePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const nextWidth = clampChannelDockWidth(drag.startWidth + (drag.startX - event.clientX), limit)
    drag.currentWidth = nextWidth
    setChannelDockWidth(nextWidth, false, limit)
  }

  const finishResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // ignore
    }
    setChannelDockWidth(drag.currentWidth, true, limit)
    setResizing(false)
    if (nativeSupported && !isOccluded && hasEnabledSite) {
      window.requestAnimationFrame(() => {
        const bounds = measureViewportBounds(viewportRef.current)
        if (!bounds) return
        void channelWebviewBridge
          .setLayout({ site: activeSite, profileId: activeProfile, bounds })
          .then(() => channelWebviewBridge.setVisible({ site: activeSite, profileId: activeProfile, visible: true }))
          .catch(() => undefined)
      })
    }
  }

  const onResizeKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      setChannelDockWidth(width + 20, true, limit)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      setChannelDockWidth(width - 20, true, limit)
    } else if (event.key === 'Home') {
      event.preventDefault()
      setChannelDockWidth(CHANNEL_DOCK_WIDTH_MIN, true, limit)
    } else if (event.key === 'End') {
      event.preventDefault()
      setChannelDockWidth(limit, true, limit)
    }
  }

  const onReset = () => {
    resetChannelDockWidth(limit)
    if (!nativeSupported || !hasEnabledSite) return
    void channelWebviewBridge
      .setZoom({ site: activeSite, profileId: activeProfile, zoomFactor: 1.0 })
      .catch(() => undefined)
    window.requestAnimationFrame(() => {
      const bounds = measureViewportBounds(viewportRef.current)
      if (!bounds) return
      void channelWebviewBridge
        .setLayout({ site: activeSite, profileId: activeProfile, bounds })
        .catch(() => undefined)
    })
  }

  const onReload = () => {
    if (problem) { setProblem(''); return }
    if (!nativeSupported || !hasEnabledSite) return
    void channelWebviewBridge
      .reload({ site: activeSite, profileId: activeProfile })
      .catch((error: unknown) => {
        store.notify(`刷新失败：${error instanceof Error ? error.message : String(error)}`, 'error')
      })
  }

  if (!dock.open) return null

  return (
    <aside
      className={styles.dock}
      ref={dockRef}
      style={{ width }}
      data-channel-webview-dock
      data-channel-dock-site={activeSite}
      data-channel-dock-profile={activeProfile}
      data-channel-dock-resizing={resizing ? 'true' : undefined}
      data-channel-dock-occluded={isOccluded ? 'true' : undefined}
      aria-label="网页渠道"
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        className={styles.resizeHandle}
        data-channel-dock-resize
        role="separator"
        aria-orientation="vertical"
        aria-label="调整网页渠道面板宽度"
        aria-valuemin={Math.min(CHANNEL_DOCK_WIDTH_MIN, limit)}
        aria-valuemax={limit}
        aria-valuenow={width}
        title="拖动左边缘调整宽度"
        onPointerDown={onResizePointerDown}
        onPointerMove={onResizePointerMove}
        onPointerUp={finishResize}
        onPointerCancel={finishResize}
        onKeyDown={onResizeKeyDown}
      />

      <header className={styles.header}>
        <div className={styles.siteTabs} role="tablist" aria-label="网页渠道站点">
          {visibleSites.map((site) => {
            const active = site.id === activeSite
            return (
              <button
                key={site.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-channel-site={site.id}
                className={active ? `${styles.siteTab} ${styles.siteTabActive}` : styles.siteTab}
                onClick={() => setChannelDockSite(site.id)}
              >
                {site.label}
              </button>
            )
          })}
        </div>

        <div className={styles.controls}>
          {hasEnabledSite && networkControl}
          {hasEnabledSite ? (
            <select
              className={styles.profileSelect}
              data-channel-profile-select
              aria-label="账号槽位"
              value={activeProfile}
              onChange={(event) => setChannelDockProfile(activeSite, event.target.value)}
            >
              {activeSlots.map((slot) => (
                <option key={slot.id} value={slot.profileId}>
                  {activeSlots.length > 1 && slot.isDefault ? `${slot.label}（默认）` : slot.label}
                </option>
              ))}
            </select>
          ) : null}

          <button
            type="button"
            className={styles.resetBtn}
            data-channel-dock-reset
            aria-label="重置窗口宽度与页面缩放 (100%)"
            title="重置窗口宽度与页面缩放 (100%)"
            disabled={!hasEnabledSite}
            onClick={onReset}
          >
            重置
          </button>

          <button
            type="button"
            className={styles.iconBtn}
            data-channel-dock-reload
            aria-label="刷新当前网页"
            title="刷新"
            disabled={!hasEnabledSite}
            onClick={onReload}
          >
            <Icon icon={RotateCw} size="sm" />
          </button>

          <button
            type="button"
            className={styles.iconBtn}
            data-channel-dock-close
            aria-label="关闭网页渠道"
            title="关闭"
            onClick={closeChannelDock}
          >
            <Icon icon={X} size="sm" />
          </button>
        </div>
      </header>

      <div ref={viewportRef} className={styles.viewport} data-channel-dock-viewport>
        {!hasEnabledSite ? (
          <div className={styles.placeholder}>
            <p className={styles.placeholderTitle}>未启用网页渠道</p>
            <p className={styles.placeholderHint}>请在「全局设置 → 网页渠道」中开启需要使用的站点</p>
          </div>
        ) : resizing ? (
          <div className={styles.placeholder}>
            <p className={styles.placeholderTitle}>正在调整宽度…</p>
            <p className={styles.placeholderHint}>松开鼠标后恢复 {activeSiteMeta.label} 页面</p>
          </div>
        ) : isOccluded ? (
          <div className={styles.placeholder}>
            <p className={styles.placeholderTitle}>网页视图已暂隐</p>
            <p className={styles.placeholderHint}>关闭上层浮窗后自动恢复 {activeSiteMeta.label}</p>
          </div>
        ) : problem ? (
          <div className={styles.placeholder} role="status">
            <p className={styles.placeholderTitle}>{activeSiteMeta.label} 已暂停</p>
            <p className={styles.placeholderHint}>{problem}</p>
            <button type="button" className={styles.resetBtn} onClick={onReload}>重试</button>
          </div>
        ) : !nativeSupported ? (
          <div className={styles.placeholder}>
            <p className={styles.placeholderTitle}>{activeSiteMeta.label}</p>
            <p className={styles.placeholderHint}>内嵌网页渠道仅在桌面端运行（{activeSiteMeta.url}）</p>
          </div>
        ) : null}
      </div>
      {receivingText ? (
        <div className={styles.downloadToast} role="status" aria-live="polite" data-channel-download-toast>
          {receivingText}
        </div>
      ) : null}
    </aside>
  )
}
