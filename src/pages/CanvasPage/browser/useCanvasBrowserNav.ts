import { useCallback, useEffect, useReducer, useRef } from 'react'
import {
  browserNavReducer,
  currentBrowserUrl,
  INITIAL_BROWSER_NAV,
  type BrowserNavAction,
  type BrowserNavState,
} from '../../../domain/canvas/browserNavigation'

/** 加载超过这么久仍没结束，就进入错误态（给出重试 / 系统浏览器打开） */
export const BROWSER_LOAD_TIMEOUT_MS = 20_000

export interface CanvasBrowserNav {
  state: BrowserNavState
  url: string
  dispatch: (action: BrowserNavAction) => void
}

/** 按 tabId 持久化多标签导航历史与加载态，关闭浏览器再打开可直接恢复，不重刷页面（#1245）。 */
const tabNavCache: Record<string, BrowserNavState> = {}

export function clearTabNavCache(tabId: string): void {
  delete tabNavCache[tabId]
}

function initTabState(url: string): BrowserNavState {
  return url ? browserNavReducer(INITIAL_BROWSER_NAV, { type: 'go', url }) : INITIAL_BROWSER_NAV
}

/**
 * 导航状态 + 加载超时（2026-11-13），按 `tabId` 持久化每个标签页的历史栈与标题。
 */
export function useCanvasBrowserNav(tabId: string, initialUrl: string): CanvasBrowserNav {
  const [, forceUpdate] = useReducer((x: number) => x + 1, 0)
  if (!tabNavCache[tabId]) {
    tabNavCache[tabId] = initTabState(initialUrl)
  }
  const activeTabRef = useRef(tabId)
  activeTabRef.current = tabId
  const state = tabNavCache[tabId] ?? initTabState(initialUrl)

  const applyAction = useCallback((targetTabId: string, action: BrowserNavAction) => {
    const prev = tabNavCache[targetTabId] ?? INITIAL_BROWSER_NAV
    const next = browserNavReducer(prev, action)
    if (next === prev) return
    tabNavCache[targetTabId] = next
    forceUpdate()
  }, [])

  const dispatch = useCallback(
    (action: BrowserNavAction) => applyAction(activeTabRef.current, action),
    [applyAction],
  )

  useEffect(() => {
    const existing = tabNavCache[tabId]
    if (!existing) {
      tabNavCache[tabId] = initTabState(initialUrl)
      forceUpdate()
    } else if (initialUrl && !currentBrowserUrl(existing)) {
      applyAction(tabId, { type: 'go', url: initialUrl })
    }
  }, [applyAction, initialUrl, tabId])

  useEffect(() => {
    if (state.phase !== 'loading') return
    const loadingTabId = tabId
    const timer = window.setTimeout(() => {
      applyAction(loadingTabId, {
        type: 'failed',
        message: '网页长时间没有响应。可能是网络问题，或者这个站点不允许在画布里打开。',
      })
    }, BROWSER_LOAD_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [applyAction, state.phase, state.revision, tabId])

  return { state, url: currentBrowserUrl(state), dispatch }
}
