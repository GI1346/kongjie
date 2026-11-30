import { useEffect, useMemo, useState } from 'react'
import { usePlatformOptional } from '../../../../app/providers/PlatformProvider'
import { defaultWebChannels, type WebChannelSite } from '../../../../domain/shared/webChannels'
import { createWebChannelStore, subscribeWebChannels } from '../../../../state/project/webChannelStore'
import type { WebChannelPanelSources } from './sourceMenuModel'

export function useWebChannelPanelSources(enabled: boolean): WebChannelPanelSources | null {
  const platform = usePlatformOptional()
  const store = useMemo(() => platform && createWebChannelStore(platform.storage), [platform])
  const [sites, setSites] = useState<WebChannelSite[]>(() => defaultWebChannels())
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!enabled) return
    return subscribeWebChannels(() => setTick((v) => v + 1))
  }, [enabled])

  useEffect(() => {
    if (!enabled || !store) return
    let alive = true
    void store.load().then((loaded) => {
      if (alive) setSites(loaded)
    })
    return () => {
      alive = false
    }
  }, [enabled, store, tick])

  if (!enabled || !platform) return null
  return { desktop: Boolean(platform.browserView || platform.agentBrowser), sites }
}
