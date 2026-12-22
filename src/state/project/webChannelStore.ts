import {
  defaultWebChannels,
  mergeWebChannels,
  type WebChannelId,
  type WebChannelSite,
} from '../../domain/shared/webChannels'
import type { StoragePort } from '../../platform/ports'

const PRESET_ID = 'web-channels-v1'
const PRESET_NAME = '网页渠道配置'

const listeners = new Set<() => void>()

export function subscribeWebChannels(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function notifyWebChannelsChanged(): void {
  for (const listener of listeners) listener()
}

export interface WebChannelStore {
  load(): Promise<WebChannelSite[]>
  save(sites: readonly WebChannelSite[]): Promise<WebChannelSite[]>
  toggleSite(id: WebChannelId, enabled: boolean): Promise<WebChannelSite[]>
  updateSiteUrl(id: WebChannelId, url: string): Promise<WebChannelSite[]>
}

export function createWebChannelStore(storage: StoragePort): WebChannelStore {
  const load = async (): Promise<WebChannelSite[]> => {
    try {
      const rows = await storage.query('presets', { id: PRESET_ID })
      const row = rows[0] as { payload?: unknown } | undefined
      return row?.payload ? mergeWebChannels(row.payload) : defaultWebChannels()
    } catch {
      return defaultWebChannels()
    }
  }

  const save = async (sites: readonly WebChannelSite[]): Promise<WebChannelSite[]> => {
    const next = mergeWebChannels(sites.map((site) => ({ id: site.id, enabled: site.enabled, url: site.url })))
    const [row] = await storage.query('presets', { id: PRESET_ID })
    const raw = (row as { payload?: unknown } | undefined)?.payload
    const archived = Array.isArray(raw) ? raw.filter(site => site?.id === 'libtv') : []
    await storage.put('presets', {
      id: PRESET_ID,
      name: PRESET_NAME,
      payload: [...next.map((site) => ({ id: site.id, enabled: site.enabled, url: site.url })), ...archived],
      updatedAt: Date.now(),
    } as never)
    notifyWebChannelsChanged()
    return next
  }

  return {
    load,
    save,
    async toggleSite(id, enabled) {
      const current = await load()
      return save(current.map((site) => (site.id === id && site.ready ? { ...site, enabled } : site)))
    },
    async updateSiteUrl(id, url) {
      const trimmed = url.trim()
      const current = await load()
      if (!trimmed) return current
      return save(current.map((site) => (site.id === id ? { ...site, url: trimmed } : site)))
    },
  }
}
