import { useEffect, useMemo, useState } from 'react'
import { usePlatformOptional } from '../../../../app/providers/PlatformProvider'
import { selectDefaultAccount } from '../../../../domain/shared/webChannelAccounts'
import { createWebChannelAccountStore, subscribeWebChannelAccounts } from '../../../../state/project/webChannelAccountStore'
import { createWebChannelStore, subscribeWebChannels } from '../../../../state/project/webChannelStore'
import type { WebChannelPanelSources } from './sourceMenuModel'

export function useWebChannelPanelSources(enabled: boolean): WebChannelPanelSources | null {
  const platform = usePlatformOptional()
  const store = useMemo(() => platform && createWebChannelStore(platform.storage), [platform])
  const [sources, setSources] = useState<WebChannelPanelSources | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!enabled) return
    const refresh = () => setTick((v) => v + 1)
    const offSites = subscribeWebChannels(refresh)
    const offAccounts = subscribeWebChannelAccounts(refresh)
    return () => { offSites(); offAccounts() }
  }, [enabled])

  useEffect(() => {
    if (!enabled || !store || !platform) return
    let alive = true
    void Promise.all([store.load(), createWebChannelAccountStore(platform.storage).load()]).then(([sites, accounts]) => {
      if (alive) setSources({
        desktop: Boolean(platform.browserView || platform.agentBrowser),
        sites,
        unavailable: new Set(sites.filter((site) => !selectDefaultAccount(accounts, site.id)).map((site) => site.id)),
      })
    })
    return () => {
      alive = false
    }
  }, [enabled, store, tick, platform])

  if (!enabled || !platform) return null
  return sources
}
