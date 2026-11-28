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

type MultiTabNavState = {
  activeTabId: string
  byTab: Record<string, BrowserNavState>
}

type InternalAction =
  | { type: 'nav'; tabId: string; action: BrowserNavAction }
  | { type: 'sync'; tabId: string; initialUrl: string }

function initTabState(url: string): BrowserNavState {
  return url ? browserNavReducer(INITIAL_BROWSER_NAV, { type: 'go', url }) : INITIAL_BROWSER_NAV
}

function multiTabReducer(store: MultiTabNavState, event: InternalAction): MultiTabNavState {
  if (event.type === 'sync') {
    const existing = store.byTab[event.tabId]
    const nextState = existing
      ? (event.initialUrl && !currentBrowserUrl(existing)
        ? browserNavReducer(existing, { type: 'go', url: event.initialUrl })
        : existing)
      : initTabState(event.initialUrl)
    if (store.activeTabId === event.tabId && existing === nextState) return store
    return {
      activeTabId: event.tabId,
      byTab: { ...store.byTab, [event.tabId]: nextState },
    }
  }
  const prev = store.byTab[event.tabId] ?? INITIAL_BROWSER_NAV
  const next = browserNavReducer(prev, event.action)
  if (next === prev) return store
  return { ...store, byTab: { ...store.byTab, [event.tabId]: next } }
}

/**
 * 导航状态 + 加载超时（2026-11-13），按 `tabId` 分别保存每个标签页的历史栈与标题。
 */
export function useCanvasBrowserNav(tabId: string, initialUrl: string): CanvasBrowserNav {
  const [store, rawDispatch] = useReducer(
    multiTabReducer,
    { tabId, initialUrl },
    ({ tabId: id, initialUrl: url }): MultiTabNavState => ({
      activeTabId: id,
      byTab: { [id]: initTabState(url) },
    }),
  )
  const activeTabRef = useRef(tabId)
  activeTabRef.current = tabId
  const state = store.byTab[tabId] ?? initTabState(initialUrl)
  const dispatch = useCallback(
    (action: BrowserNavAction) => rawDispatch({ type: 'nav', tabId: activeTabRef.current, action }),
    [],
  )

  useEffect(() => {
    rawDispatch({ type: 'sync', tabId, initialUrl })
  }, [initialUrl, tabId])

  useEffect(() => {
    if (state.phase !== 'loading') return
    const loadingTabId = tabId
    const timer = window.setTimeout(() => {
      rawDispatch({
        type: 'nav',
        tabId: loadingTabId,
        action: {
          type: 'failed',
          message: '网页长时间没有响应。可能是网络问题，或者这个站点不允许在画布里打开。',
        },
      })
    }, BROWSER_LOAD_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [state.phase, state.revision, tabId])

  return { state, url: currentBrowserUrl(state), dispatch }
}
