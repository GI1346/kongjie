import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { usePlatform } from '../../../app/providers/PlatformProvider'
import { watchWebAccountView } from '../../../features/settings/webAccountSession'
import {
  BROWSER_ZOOM_STEP,
  clampBrowserWindow,
  clampBrowserZoom,
  DEFAULT_BROWSER_ZOOM,
  fitBrowserWindow,
  maximizeBrowserWindow,
  moveBrowserWindow,
  resizeBrowserWindow,
  resizeBrowserWindowEdge,
  type BrowserWindowRect,
  type BrowserWindowStage,
} from '../../../domain/canvas/browserWindow'
import { canGoBack, canGoForward } from '../../../domain/canvas/browserNavigation'
import { webChannelViewId } from '../../../domain/shared/webChannels'
import { createClipperCollectionRepository } from '../../../state/shared/clipperCollectionRepository'
import { captureClipperPage } from '../clipper/clipperCapture'
import {
  createProjectBrowserTab,
  getProjectBrowserState,
  openProjectBrowser,
  removeProjectBrowserTab,
  selectProjectBrowserTab,
  subscribeProjectBrowser,
  updateProjectBrowserTab,
} from '../../../state/ui/projectBrowser'
import { sendWebPageToAgent } from '../../../features/canvas/agentHandoff'
import { CanvasBrowserTabBar } from './CanvasBrowserTabBar'
import { CanvasBrowserAgentButton, CanvasBrowserToolbar } from './CanvasBrowserToolbar'
import { browserAgentStatus, readBrowserPageForAgent } from './browserAgentHandoff'
import { CanvasBrowserCovered, CanvasBrowserError, CanvasBrowserStartPage } from './CanvasBrowserStates'
import {
  clearTabNavCache,
  useCanvasBrowserNav,
} from './useCanvasBrowserNav'
import { useNativeBrowserView } from './useNativeBrowserView'
import styles from './CanvasBrowserLayer.module.css'

type GestureMode = 'move' | 'resize-se' | 'resize-e' | 'resize-s'

interface Gesture {
  mode: GestureMode
  startX: number
  startY: number
  start: BrowserWindowRect
}

/**
 * 统一多标签页项目浏览器浮层（#1244 合并画布浏览器与网页渠道登录窗口）：
 * 顶部标签栏（网页渠道 + 自由标签，切标签或关闭浮层仅 hidden 保活）· 单行工具条 · 起始页 / 错误态 / 网页视图。
 */
export function CanvasBrowserLayer({
  projectId,
  onClose,
}: {
  /** 「交给 Agent」交给哪个项目的对话窗（#1089） */
  projectId?: string
  onClose: () => void
}) {
  const platform = usePlatform()
  const browserState = useSyncExternalStore(subscribeProjectBrowser, getProjectBrowserState)
  const activeTab = browserState.tabs.find((t) => t.id === browserState.activeTabId) ?? browserState.tabs[0]!
  const accountWatch = useRef<{ id: string; finish: () => Promise<void> } | null>(null)
  useEffect(() => {
    if (!activeTab.webChannelId) return
    const watch = watchWebAccountView(platform, activeTab.id, activeTab.webChannelId)
    accountWatch.current = { id: activeTab.id, finish: watch.finish }
    return () => { accountWatch.current = null; void watch.finish() }
  }, [platform, activeTab.id, activeTab.webChannelId])
  const collection = useMemo(
    () => createClipperCollectionRepository(platform.storage),
    [platform.storage],
  )
  const rootRef = useRef<HTMLDivElement | null>(null)
  const gestureRef = useRef<Gesture | null>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const [stage, setStage] = useState<BrowserWindowStage>({ width: 0, height: 0 })
  const [rect, setRect] = useState<BrowserWindowRect | null>(null)
  const [zoom, setZoom] = useState(DEFAULT_BROWSER_ZOOM)
  const [maximized, setMaximized] = useState(false)
  const restoreRectRef = useRef<BrowserWindowRect | null>(null)
  const nav = useCanvasBrowserNav(activeTab.id, activeTab.url)
  const currentUrl = nav.url
  const contentRef = useRef<HTMLDivElement | null>(null)
  /** 桌面壳：按当前激活标签 id 绑定系统 WebView 子视图；浏览器开发版退回 iframe */
  const native = useNativeBrowserView({
    port: platform.browserView,
    viewId: activeTab.id,
    ready: Boolean(rect),
    state: nav.state,
    url: currentUrl,
    zoom,
    dispatch: nav.dispatch,
    contentRef,
    rootRef,
  })
  const [busy, setBusy] = useState(false)
  const [handing, setHanding] = useState(false)
  const [status, setStatus] = useState('')

  useEffect(() => {
    updateProjectBrowserTab(activeTab.id, {
      ...(currentUrl ? { url: currentUrl } : {}),
      ...(nav.state.title ? { title: nav.state.title } : {}),
    })
  }, [activeTab.id, currentUrl, nav.state.title])

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const measure = () => {
      const bounds = root.getBoundingClientRect()
      setStage({ width: bounds.width, height: bounds.height })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (stage.width <= 0 || stage.height <= 0) return
    setRect((prev) => {
      if (!prev) return fitBrowserWindow(stage)
      return maximized ? maximizeBrowserWindow(stage) : clampBrowserWindow(prev, stage)
    })
  }, [maximized, stage])

  useEffect(() => {
    if (!status) return
    const timer = window.setTimeout(() => setStatus(''), 4000)
    return () => window.clearTimeout(timer)
  }, [status])

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const gesture = gestureRef.current
      if (!gesture) return
      const dx = event.clientX - gesture.startX
      const dy = event.clientY - gesture.startY
      setRect(
        gesture.mode === 'move'
          ? moveBrowserWindow(gesture.start, dx, dy, stage)
          : resizeBrowserWindowEdge(
              gesture.start,
              dx,
              dy,
              gesture.mode === 'resize-e' ? 'e' : gesture.mode === 'resize-s' ? 's' : 'se',
              stage,
            ),
      )
    }
    const end = () => {
      gestureRef.current = null
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
    }
  }, [stage])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => () => controllerRef.current?.abort(), [])

  const beginGesture = (
    event: React.PointerEvent,
    mode: GestureMode,
  ) => {
    if (!rect || event.button !== 0) return
    if (
      mode === 'move'
      && (event.target as HTMLElement).closest('button, input, form')
    ) {
      return
    }
    event.preventDefault()
    if (maximized) setMaximized(false)
    gestureRef.current = {
      mode,
      startX: event.clientX,
      startY: event.clientY,
      start: rect,
    }
  }

  const moveWithKeyboard = (event: React.KeyboardEvent) => {
    if (!rect) return
    const step = event.shiftKey ? 48 : 16
    const delta = keyboardDelta(event.key, step)
    if (!delta) return
    event.preventDefault()
    setRect(moveBrowserWindow(rect, delta.x, delta.y, stage))
  }

  const resizeWithKeyboard = (event: React.KeyboardEvent) => {
    if (!rect) return
    const step = event.shiftKey ? 48 : 16
    const delta = keyboardDelta(event.key, step)
    if (!delta) return
    event.preventDefault()
    setRect(resizeBrowserWindow(rect, delta.x, delta.y, stage))
  }

  const go = (target: string) => {
    nav.dispatch({ type: 'go', url: target })
    setStatus('')
  }
  const toggleMaximize = () => {
    if (stage.width <= 0 || stage.height <= 0) return
    if (maximized) {
      setMaximized(false)
      setRect(clampBrowserWindow(restoreRectRef.current ?? fitBrowserWindow(stage), stage))
      return
    }
    if (rect) restoreRectRef.current = rect
    setMaximized(true)
    setRect(maximizeBrowserWindow(stage))
  }
  const openExternal = () => {
    if (currentUrl) void openUrl(currentUrl)
  }

  const savePage = async () => {
    if (busy || !currentUrl) return
    setBusy(true)
    setStatus('正在读取当前网页…')
    const controller = new AbortController()
    controllerRef.current?.abort()
    controllerRef.current = controller
    try {
      const result = await captureClipperPage({
        url: currentUrl,
        network: platform.network,
        collection,
        signal: controller.signal,
      })
      setStatus(
        result.items.length > 0
          ? `已收藏 ${result.items.length} 张网页图片。`
          : result.warnings[0] ?? '这个页面没有可收藏的图片。',
      )
    } catch (error) {
      setStatus(
        `网页收藏失败：${error instanceof Error ? error.message : String(error)}`,
      )
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
        setBusy(false)
      }
    }
  }

  /**
   * 「交给 Agent」（#1089）：原生视图在当前页执行提取脚本带上页面图片；
   * iframe 退回 / 脚本没回来时只交地址与标题。对话窗由交接订阅方打开。
   */
  const handToAgent = async () => {
    if (handing || !currentUrl || !projectId) return
    setHanding(true)
    try {
      const result = await readBrowserPageForAgent({
        url: currentUrl,
        title: nav.state.title,
        viewId: activeTab.id,
        view: native.native ? platform.browserView ?? null : null,
      })
      const sent = sendWebPageToAgent(projectId, result.page)
      setStatus(browserAgentStatus(result.extracted, sent))
    } finally {
      setHanding(false)
    }
  }

  const closeTab = async (tabId: string) => {
    if (accountWatch.current?.id === tabId) await accountWatch.current.finish()
    native.forget(tabId)
    clearTabNavCache(tabId)
    if (platform.browserView) void platform.browserView.close(tabId).catch(() => undefined)
    removeProjectBrowserTab(tabId)
  }

  return (
    <div
      ref={rootRef}
      className={styles.layer}
      onPointerDown={(event) => {
        if (event.button === 0 && event.target === event.currentTarget && !gestureRef.current) {
          event.preventDefault()
          onClose()
          document.querySelector<HTMLButtonElement>('[data-canvas-browser-open]')?.focus()
        }
      }}
      data-canvas-browser-layer
    >
      {rect ? (
        <section
          className={styles.window}
          style={{
            left: rect.x,
            top: rect.y,
            width: rect.width,
            height: rect.height,
          }}
          data-canvas-browser
          data-state={nav.state.phase}
          aria-label="项目浏览器"
        >
          <CanvasBrowserTabBar
            tabs={browserState.tabs}
            activeTabId={activeTab.id}
            onSelect={selectProjectBrowserTab}
            onCloseTab={closeTab}
            onNewTab={() => { createProjectBrowserTab() }}
            onDragStart={(event) => beginGesture(event, 'move')}
          />
          <CanvasBrowserToolbar
            url={currentUrl}
            loading={nav.state.phase === 'loading'}
            canBack={canGoBack(nav.state)}
            canForward={canGoForward(nav.state)}
            saving={busy}
            zoom={zoom}
            maximized={maximized}
            onNavigate={go}
            onBack={() => { native.markAction('back'); nav.dispatch({ type: 'back' }) }}
            onForward={() => { native.markAction('forward'); nav.dispatch({ type: 'forward' }) }}
            onReloadOrStop={() => {
              if (nav.state.phase === 'loading') { native.stop(); nav.dispatch({ type: 'stop' }); return }
              native.markAction('reload'); nav.dispatch({ type: 'reload' })
            }}
            onSave={() => void savePage()}
            onZoomOut={() => setZoom((z) => clampBrowserZoom(z - BROWSER_ZOOM_STEP))}
            onZoomIn={() => setZoom((z) => clampBrowserZoom(z + BROWSER_ZOOM_STEP))}
            onZoomReset={() => setZoom(DEFAULT_BROWSER_ZOOM)}
            onToggleMaximize={toggleMaximize}
            agentAction={projectId && <CanvasBrowserAgentButton disabled={!currentUrl || nav.state.phase === 'blank'} busy={handing} onClick={() => void handToAgent()} />}
            onOpenExternal={openExternal}
            onResetWindow={() => { setMaximized(false); setRect(fitBrowserWindow(stage)) }}
            onClose={onClose}
            onAddressError={setStatus}
            onDragStart={(event) => beginGesture(event, 'move')}
            onDragKey={moveWithKeyboard}
          />
          <div ref={contentRef} className={styles.viewport} data-canvas-browser-content data-backend={native.native ? 'native' : 'iframe'}>
            {nav.state.phase === 'blank' ? (
              <CanvasBrowserStartPage
                onOpen={go}
                onOpenChannel={(site) => openProjectBrowser({ tabId: webChannelViewId(site.id), url: site.url, title: site.name, webChannelId: site.id })}
                zoom={zoom}
              />
            ) : nav.state.phase === 'error' ? (
              <CanvasBrowserError
                message={nav.state.error}
                onRetry={() => { native.markAction('reload'); nav.dispatch({ type: 'reload' }) }}
                onOpenExternal={openExternal}
              />
            ) : native.native ? (
              native.covered ? <CanvasBrowserCovered title={nav.state.title} /> : null
            ) : (
              <iframe
                key={nav.state.revision}
                src={currentUrl}
                title={nav.state.title || '空界画布浏览器'}
                referrerPolicy="no-referrer"
                sandbox="allow-forms allow-popups allow-scripts"
                style={zoom !== 1 ? { zoom } : undefined}
                onLoad={() => nav.dispatch({ type: 'loaded' })}
              />
            )}
          </div>
          <div className={styles.resizeEdgeE} onPointerDown={(event) => beginGesture(event, 'resize-e')} />
          <div className={styles.resizeEdgeS} onPointerDown={(event) => beginGesture(event, 'resize-s')} />
          <button
            type="button"
            className={styles.resizeHandle}
            data-canvas-browser-resize
            aria-label="调整浏览器窗口大小，可用方向键缩放"
            title="拖动调整窗口大小"
            onPointerDown={(event) => beginGesture(event, 'resize-se')}
            onKeyDown={resizeWithKeyboard}
          />
        </section>
      ) : null}
      {status && rect ? (
        <p className={styles.status} role="status" aria-live="polite" style={statusPosition(rect, stage)}>
          {status}
        </p>
      ) : null}
    </div>
  )
}

function statusPosition(rect: BrowserWindowRect, stage: BrowserWindowStage) {
  const left = rect.x + rect.width / 2
  if (rect.y >= 48) return { left, top: rect.y - 40 }
  const below = rect.y + rect.height + 8
  return below + 32 <= stage.height ? { left, top: below } : { left, top: rect.y + 52 }
}

function keyboardDelta(key: string, step: number) {
  if (key === 'ArrowLeft') return { x: -step, y: 0 }
  if (key === 'ArrowRight') return { x: step, y: 0 }
  if (key === 'ArrowUp') return { x: 0, y: -step }
  if (key === 'ArrowDown') return { x: 0, y: step }
  return null
}
