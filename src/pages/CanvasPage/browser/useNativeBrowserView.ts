import { useEffect, useRef, useState, type RefObject } from 'react'
import type { BrowserNavAction, BrowserNavState } from '../../../domain/canvas/browserNavigation'
import {
  roundBrowserViewBounds,
  sameBrowserViewBounds,
  type BrowserViewBounds,
  type BrowserViewPort,
} from '../../../platform/browserView'
import { domBrowserOccluder } from './browserOcclusion'

/**
 * 把项目浏览器的当前激活标签内容区交给原生子 WebView（支持多标签页保活）。
 *
 * - **跟随**：内容区 DOM 矩形同步到当前激活标签的 `viewId`；
 * - **切换保活**：切换标签或关闭浏览器浮层时只调用 `hide(viewId)`（绝不 `close`），
 *   保住后台运行的 Google Flow 项目 / 豆包会话 / Pinterest 状态；仅关闭标签时由 `CanvasBrowserLayer` 显式 `close`。
 */
export function useNativeBrowserView({
  port,
  viewId,
  state,
  url,
  zoom,
  dispatch,
  contentRef,
  rootRef,
}: {
  port: BrowserViewPort | undefined
  viewId: string
  state: BrowserNavState
  url: string
  zoom: number
  dispatch: (action: BrowserNavAction) => void
  contentRef: RefObject<HTMLElement | null>
  rootRef: RefObject<HTMLElement | null>
}) {
  const openedIdsRef = useRef(new Set<string>())
  const loadedUrlRef = useRef(new Map<string, string>())
  const boundsRef = useRef<BrowserViewBounds | null>(null)
  const shownRef = useRef<boolean | null>(null)
  const revisionRef = useRef(-1)
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const [covered, setCovered] = useState(false)
  const wantsVisible = state.phase === 'loading' || state.phase === 'loaded'

  useEffect(() => {
    if (!port) return
    return port.subscribe(viewId, (event) => {
      if (event.kind === 'title') dispatch({ type: 'title', title: event.title })
      else if (event.kind === 'loadFinished') {
        dispatch({ type: 'loaded', url: event.url })
        if (port.setZoom) void port.setZoom(viewId, zoomRef.current).catch(() => undefined)
      } else dispatch({ type: 'committed', url: event.url })
      if (event.kind !== 'title') loadedUrlRef.current.set(viewId, event.url)
    })
  }, [dispatch, port, viewId])

  // 切换标签或关闭浮层时仅隐藏视图，不销毁页面状态
  useEffect(() => {
    boundsRef.current = null
    shownRef.current = null
    revisionRef.current = -1
    if (!port) return
    return () => {
      void port.hide(viewId).catch(() => undefined)
    }
  }, [port, viewId])

  const lastActionRef = useRef<'go' | 'back' | 'forward' | 'reload'>('go')
  useEffect(() => {
    if (!port || !url || state.phase !== 'loading' || revisionRef.current === state.revision) return
    revisionRef.current = state.revision
    const content = contentRef.current
    if (!content) return
    const bounds = measure(content)
    const action = lastActionRef.current
    lastActionRef.current = 'go'
    if (!openedIdsRef.current.has(viewId)) {
      openedIdsRef.current.add(viewId)
      boundsRef.current = bounds
      shownRef.current = true
      void port.open(viewId, { url, bounds, zoom: zoomRef.current, preserveIfExists: true }).catch((error: unknown) => {
        openedIdsRef.current.delete(viewId)
        dispatch({ type: 'failed', message: `打开网页失败：${messageOf(error)}` })
      })
      return
    }
    const run = action === 'back'
      ? port.back(viewId)
      : action === 'forward'
        ? port.forward(viewId)
        : action === 'reload' && loadedUrlRef.current.get(viewId) === url
          ? port.reload(viewId)
          : port.navigate(viewId, url)
    void run.catch((error: unknown) => dispatch({ type: 'failed', message: messageOf(error) }))
  }, [contentRef, dispatch, port, state.phase, state.revision, url, viewId])

  useEffect(() => {
    if (!port) return
    let frame = 0
    const sync = () => {
      frame = 0
      const content = contentRef.current
      if (!content || !openedIdsRef.current.has(viewId)) return
      const occluder = domBrowserOccluder(content, rootRef.current)
      const next = measure(content)
      const visible = wantsVisible && !occluder && next.width > 0 && next.height > 0
      setCovered(wantsVisible && Boolean(occluder))
      if (visible && !sameBrowserViewBounds(boundsRef.current, next)) {
        boundsRef.current = next
        void port.setBounds(viewId, next).catch(() => undefined)
      }
      if (shownRef.current !== visible) {
        shownRef.current = visible
        void (visible ? port.show(viewId) : port.hide(viewId)).catch(() => undefined)
      }
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(sync)
    }
    schedule()
    const resize = new ResizeObserver(schedule)
    if (contentRef.current) resize.observe(contentRef.current)
    const mutations = new MutationObserver(schedule)
    mutations.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden', 'open', 'role'],
    })
    window.addEventListener('resize', schedule)
    const poll = window.setInterval(schedule, 400)
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      resize.disconnect()
      mutations.disconnect()
      window.removeEventListener('resize', schedule)
      window.clearInterval(poll)
    }
  }, [contentRef, port, rootRef, viewId, wantsVisible])

  useEffect(() => {
    if (!port?.setZoom || !openedIdsRef.current.has(viewId) || !wantsVisible) return
    void port.setZoom(viewId, zoom).catch(() => undefined)
  }, [port, viewId, wantsVisible, zoom])

  return {
    native: Boolean(port),
    covered,
    markAction(action: 'back' | 'forward' | 'reload') {
      lastActionRef.current = action
    },
    stop() {
      if (port && openedIdsRef.current.has(viewId)) void port.stop(viewId).catch(() => undefined)
    },
    forget(closedId: string) {
      openedIdsRef.current.delete(closedId)
      loadedUrlRef.current.delete(closedId)
    },
  }
}

function measure(element: HTMLElement): BrowserViewBounds {
  const rect = element.getBoundingClientRect()
  return roundBrowserViewBounds({ x: rect.left, y: rect.top, width: rect.width, height: rect.height })
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
