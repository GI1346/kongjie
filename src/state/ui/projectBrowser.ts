import type { WebChannelId } from '../../domain/shared/webChannels'
import { CANVAS_BROWSER_VIEW_ID, isBrowserViewId } from '../../platform/browserView'
import { closeGlobalSettings } from './globalSettings'

export interface ProjectBrowserTab {
  /** 与原生 WebView viewId 一致（`canvas` / `web-flow` / `web-doubao` / 账号池 `wa-<profileKey>` / `tab-N`） */
  id: string
  title: string
  url: string
  webChannelId?: WebChannelId
}

export interface ProjectBrowserState {
  open: boolean
  activeTabId: string
  tabs: ProjectBrowserTab[]
}

export interface OpenProjectBrowserTarget {
  tabId?: string
  url?: string
  title?: string
  webChannelId?: WebChannelId
}

export interface ProjectBrowserOpenEventDetail extends OpenProjectBrowserTarget {
  /** false 时仅在后台标签列表登记该标签，不抢占弹出浮层 */
  show?: boolean
}

/** 供 `platform/` 等下层通过 DOM CustomEvent 唤醒项目浏览器，避免跨层依赖 `state/ui/`。 */
export const PROJECT_BROWSER_OPEN_EVENT = 'qinghua:open-project-browser'

const DEFAULT_BLANK_TAB: ProjectBrowserTab = {
  id: CANVAS_BROWSER_VIEW_ID,
  title: '新标签页',
  url: '',
}

let tabSeq = 1
let state: ProjectBrowserState = {
  open: false,
  activeTabId: DEFAULT_BLANK_TAB.id,
  tabs: [{ ...DEFAULT_BLANK_TAB }],
}
const listeners = new Set<() => void>()

function notify(): void {
  for (const fn of listeners) fn()
}

function nextTabId(): string {
  while (true) {
    const candidate = `tab-${tabSeq}`
    tabSeq += 1
    if (isBrowserViewId(candidate) && !state.tabs.some((t) => t.id === candidate)) {
      return candidate
    }
  }
}

function defaultTitleOf(url: string, fallback = '新标签页'): string {
  if (!url) return fallback
  try {
    return new URL(url).hostname.replace(/^www\./, '') || fallback
  } catch {
    return fallback
  }
}

function upsertTab(target: OpenProjectBrowserTarget, makeActive: boolean): ProjectBrowserTab {
  const safeId = target.tabId && isBrowserViewId(target.tabId) ? target.tabId : undefined
  const byId = safeId ? state.tabs.find((t) => t.id === safeId) : undefined
  // 指定了标签 id 时只按 id 找：同一站点的多个账号各有自己的标签页，不能按站点合并
  const byChannel = !byId && !safeId && target.webChannelId
    ? state.tabs.find((t) => t.webChannelId === target.webChannelId)
    : undefined
  const existing = byId ?? byChannel
  if (existing) {
    // 已有该标签页时保留当前停留网址（不刷新覆盖用户已打开的 Flow 项目或豆包会话）
    const nextUrl = existing.url || target.url || ''
    const nextTitle = existing.title !== '新标签页' && existing.title ? existing.title : (target.title || defaultTitleOf(nextUrl))
    const nextTab: ProjectBrowserTab = {
      ...existing,
      url: nextUrl,
      title: nextTitle,
      ...(target.webChannelId ? { webChannelId: target.webChannelId } : {}),
    }
    state = {
      ...state,
      ...(makeActive ? { activeTabId: nextTab.id } : {}),
      tabs: state.tabs.map((t) => (t.id === existing.id ? nextTab : t)),
    }
    return nextTab
  }

  const singleBlank = state.tabs.length === 1 && !state.tabs[0]!.url && !state.tabs[0]!.webChannelId
  const id = safeId ?? (singleBlank && !target.webChannelId ? state.tabs[0]!.id : nextTabId())
  const url = target.url ?? ''
  const title = target.title?.trim() || defaultTitleOf(url)
  const created: ProjectBrowserTab = {
    id,
    title,
    url,
    ...(target.webChannelId ? { webChannelId: target.webChannelId } : {}),
  }
  const nextTabs = singleBlank && id === state.tabs[0]!.id
    ? [created]
    : [...state.tabs, created]
  state = {
    ...state,
    ...(makeActive ? { activeTabId: created.id } : {}),
    tabs: nextTabs,
  }
  return created
}

export function getProjectBrowserState(): ProjectBrowserState {
  return state
}

export function subscribeProjectBrowser(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 打开统一多标签页项目浏览器；传入目标时切换/新建对应标签页，并自动收起全局设置遮罩。 */
export function openProjectBrowser(target?: OpenProjectBrowserTarget): void {
  closeGlobalSettings()
  if (target && (target.tabId || target.url || target.webChannelId)) {
    upsertTab(target, true)
  }
  state = { ...state, open: true }
  notify()
}

/** 在不弹出浏览器的前提下确保后台运行中的网页渠道标签已登记到标签栏。 */
export function ensureProjectBrowserTab(target: OpenProjectBrowserTarget): void {
  if (!target.tabId && !target.url && !target.webChannelId) return
  upsertTab(target, false)
  notify()
}

/** 仅隐藏浮层，保留全部标签页及原生 WebView 登录/项目状态。 */
export function closeProjectBrowser(): void {
  if (!state.open) return
  state = { ...state, open: false }
  notify()
}

export function selectProjectBrowserTab(tabId: string): void {
  if (!state.tabs.some((t) => t.id === tabId) || state.activeTabId === tabId) return
  state = { ...state, activeTabId: tabId }
  notify()
}

export function createProjectBrowserTab(): string {
  const created = upsertTab({ tabId: nextTabId(), url: '', title: '新标签页' }, true)
  notify()
  return created.id
}

export function removeProjectBrowserTab(tabId: string): void {
  const idx = state.tabs.findIndex((t) => t.id === tabId)
  if (idx < 0) return
  const remaining = state.tabs.filter((t) => t.id !== tabId)
  if (remaining.length === 0) {
    const fallback: ProjectBrowserTab = { ...DEFAULT_BLANK_TAB, id: tabId === CANVAS_BROWSER_VIEW_ID ? nextTabId() : CANVAS_BROWSER_VIEW_ID }
    state = { ...state, tabs: [fallback], activeTabId: fallback.id }
    notify()
    return
  }
  const nextActive = state.activeTabId === tabId
    ? remaining[Math.min(idx, remaining.length - 1)]!.id
    : state.activeTabId
  state = { ...state, tabs: remaining, activeTabId: nextActive }
  notify()
}

export function updateProjectBrowserTab(
  tabId: string,
  patch: { url?: string; title?: string; webChannelId?: WebChannelId },
): void {
  const target = state.tabs.find((t) => t.id === tabId)
  if (!target) return
  const nextUrl = patch.url ?? target.url
  const nextTitle = patch.title !== undefined
    ? (patch.title.trim() || defaultTitleOf(nextUrl))
    : target.title
  const nextChannel = patch.webChannelId ?? target.webChannelId
  if (nextUrl === target.url && nextTitle === target.title && nextChannel === target.webChannelId) return
  state = {
    ...state,
    tabs: state.tabs.map((t) => (
      t.id === tabId
        ? { ...t, url: nextUrl, title: nextTitle, ...(nextChannel ? { webChannelId: nextChannel } : {}) }
        : t
    )),
  }
  notify()
}

export function resetProjectBrowserForTest(): void {
  tabSeq = 1
  state = {
    open: false,
    activeTabId: DEFAULT_BLANK_TAB.id,
    tabs: [{ ...DEFAULT_BLANK_TAB }],
  }
  notify()
}

export function handleProjectBrowserOpenEvent(detail: ProjectBrowserOpenEventDetail | undefined): void {
  if (!detail) return
  if (detail.show === false) ensureProjectBrowserTab(detail)
  else openProjectBrowser(detail)
}

export function bindProjectBrowserWindowEvents(target: EventTarget | undefined = typeof window !== 'undefined' ? window : undefined): () => void {
  if (!target || typeof target.addEventListener !== 'function') return () => undefined
  const onEvent = (event: Event) => {
    handleProjectBrowserOpenEvent((event as CustomEvent<ProjectBrowserOpenEventDetail | undefined>).detail)
  }
  target.addEventListener(PROJECT_BROWSER_OPEN_EVENT, onEvent)
  return () => target.removeEventListener(PROJECT_BROWSER_OPEN_EVENT, onEvent)
}

bindProjectBrowserWindowEvents()
