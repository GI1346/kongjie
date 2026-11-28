import { useEffect, useMemo, useState } from 'react'
import { usePlatform } from '../../../../app/providers/PlatformProvider'
import { defaultWebChannels, type WebChannelSite } from '../../../../domain/shared/webChannels'
import { createWebChannelStore, subscribeWebChannels } from '../../../../state/project/webChannelStore'
import type { WebChannelPanelSources } from './sourceMenuModel'

export function useWebChannelPanelSources(enabled: boolean): WebChannelPanelSources | null {
  const platform = usePlatform()
  const store = useMemo(() => createWebChannelStore(platform.storage), [platform.storage])
  const [sites, setSites] = useState<WebChannelSite[]>(() => defaultWebChannels())
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!enabled) return
    return subscribeWebChannels(() => setTick((v) => v + 1))
  }, [enabled])

  useEffect(() => {
    if (!enabled) return
    let alive = true
    void store.load().then((loaded) => {
      if (alive) setSites(loaded)
    })
    return () => {
      alive = false
    }
  }, [enabled, store, tick])

  if (!enabled) return null
  return { desktop: Boolean(platform.agentBrowser), sites }
}
