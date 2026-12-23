import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

export type ChannelDockSite = 'gemini' | 'flow' | 'doubao' | 'jimeng' | 'muse' | 'chatgpt'

export interface ChannelDockSiteMeta {
  id: ChannelDockSite
  label: string
  url: string
}

export const CHANNEL_DOCK_SITES: readonly ChannelDockSiteMeta[] = [
  { id: 'gemini', label: 'Gemini', url: 'https://gemini.google.com' },
  { id: 'flow', label: 'Flow', url: 'https://flow.google.com' },
  { id: 'doubao', label: '豆包', url: 'https://www.doubao.com' },
  { id: 'jimeng', label: '即梦', url: 'https://jimeng.jianying.com' },
  { id: 'muse', label: 'Muse', url: 'https://muse.ai' },
  { id: 'chatgpt', label: 'ChatGPT', url: 'https://chatgpt.com' },
] as const

export const CHANNEL_DOWNLOAD_STARTED_EVENT = 'channel-webview://download-started'
export const CHANNEL_DOWNLOAD_COMPLETED_EVENT = 'channel-webview://download-completed'

export interface ChannelWebviewBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface ChannelUploadImage {
  fileName: string
  mimeType: string
  base64: string
}

export interface ChannelUploadResult {
  ok: boolean
  method?: string
  fallbackClipboard: boolean
  reason?: string
}

export interface DownloadedMediaFile {
  fileName: string
  mimeType: string
  path: string
  size: number
  base64?: string
}

export interface ChannelDownloadStartedEvent {
  site: ChannelDockSite
  profileId: string
  fileName: string
}

export interface ChannelDownloadCompletedEvent {
  site: ChannelDockSite
  profileId: string
  batchId: string
  batchIndex: number
  fromZip: boolean
  files: DownloadedMediaFile[]
}

export function isTauriDesktopRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

function normalizeBounds(bounds: ChannelWebviewBounds): ChannelWebviewBounds {
  const x = Math.max(0, Math.round(bounds.x))
  const y = Math.max(0, Math.round(bounds.y))
  return {
    x,
    y,
    width: Math.max(1, Math.round(bounds.x + bounds.width) - x),
    height: Math.max(1, Math.round(bounds.y + bounds.height) - y),
  }
}

export async function openChannelWebviewSite(params: {
  site: ChannelDockSite
  profileId?: string
  bounds: ChannelWebviewBounds
  visible?: boolean
}): Promise<void> {
  if (!isTauriDesktopRuntime()) return
  await invoke<void>('channel_webview_open_site', {
    site: params.site,
    profileId: params.profileId ?? null,
    bounds: normalizeBounds(params.bounds),
    visible: params.visible ?? true,
  })
}

export async function setChannelWebviewLayout(params: {
  site: ChannelDockSite
  profileId?: string
  bounds: ChannelWebviewBounds
}): Promise<void> {
  if (!isTauriDesktopRuntime()) return
  await invoke<void>('channel_webview_set_layout', {
    site: params.site,
    profileId: params.profileId ?? null,
    bounds: normalizeBounds(params.bounds),
  })
}

export async function setChannelWebviewVisible(params: {
  site?: ChannelDockSite
  profileId?: string
  visible: boolean
}): Promise<void> {
  if (!isTauriDesktopRuntime()) return
  await invoke<void>('channel_webview_set_visible', {
    site: params.site ?? null,
    profileId: params.profileId ?? null,
    visible: params.visible,
  })
}

export async function reloadChannelWebview(params: {
  site: ChannelDockSite
  profileId?: string
}): Promise<void> {
  if (!isTauriDesktopRuntime()) return
  await invoke<void>('channel_webview_reload', {
    site: params.site,
    profileId: params.profileId ?? null,
  })
}

export async function setChannelWebviewZoom(params: {
  site: ChannelDockSite
  profileId?: string
  zoomFactor: number
}): Promise<void> {
  if (!isTauriDesktopRuntime()) return
  const clamped = Number.isFinite(params.zoomFactor)
    ? Math.max(0.5, Math.min(2.0, params.zoomFactor))
    : 1.0
  await invoke<void>('channel_webview_set_zoom', {
    site: params.site,
    profileId: params.profileId ?? null,
    zoomFactor: clamped,
  })
}

export async function uploadImagesToChannelWebview(params: {
  site: ChannelDockSite
  profileId?: string
  images: readonly ChannelUploadImage[]
}): Promise<ChannelUploadResult> {
  if (!isTauriDesktopRuntime()) {
    return {
      ok: false,
      fallbackClipboard: true,
      reason: '非桌面端环境不支持直接注入网页渠道，已回退剪贴板模式',
    }
  }
  return invoke<ChannelUploadResult>('channel_webview_upload_images', {
    site: params.site,
    profileId: params.profileId ?? null,
    images: params.images,
  })
}

export function onChannelWebviewDownloadStarted(
  listener: (payload: ChannelDownloadStartedEvent) => void,
): () => void {
  if (!isTauriDesktopRuntime()) return () => {}
  let disposed = false
  let unlisten: UnlistenFn | null = null
  void listen<ChannelDownloadStartedEvent>(CHANNEL_DOWNLOAD_STARTED_EVENT, (event) => {
    if (!disposed) listener(event.payload)
  }).then((fn) => {
    if (disposed) fn()
    else unlisten = fn
  })
  return () => {
    disposed = true
    unlisten?.()
  }
}

export function onChannelWebviewDownloadCompleted(
  listener: (payload: ChannelDownloadCompletedEvent) => void,
): () => void {
  if (!isTauriDesktopRuntime()) return () => {}
  let disposed = false
  let unlisten: UnlistenFn | null = null
  void listen<ChannelDownloadCompletedEvent>(CHANNEL_DOWNLOAD_COMPLETED_EVENT, (event) => {
    if (!disposed) listener(event.payload)
  }).then((fn) => {
    if (disposed) fn()
    else unlisten = fn
  })
  return () => {
    disposed = true
    unlisten?.()
  }
}

export type NetworkMode = 'proxy' | 'system' | 'direct'
export const channelWebviewBridge = {
  onPause: (handler: (label: string) => void) =>
    listen<string>('channel-network-paused', e => handler(e.payload)),
  network: (site: ChannelDockSite, mode?: NetworkMode) => invoke<NetworkMode>('channel_network', { site, mode }),
  closePanels: () => invoke<void>('close_channel_panels'),
  isSupported: isTauriDesktopRuntime,
  openSite: openChannelWebviewSite,
  setLayout: setChannelWebviewLayout,
  setVisible: setChannelWebviewVisible,
  reload: reloadChannelWebview,
  setZoom: setChannelWebviewZoom,
  uploadImages: uploadImagesToChannelWebview,
  onDownloadStarted: onChannelWebviewDownloadStarted,
  onDownloadCompleted: onChannelWebviewDownloadCompleted,
}
