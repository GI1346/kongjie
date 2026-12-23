import { useEffect, useState } from 'react'
import { channelWebviewBridge, type ChannelDockSite, type NetworkMode } from '../../../platform/channelWebviewBridge'
import styles from './ChannelWebviewDock.module.css'

function defaultNetwork(site: ChannelDockSite): NetworkMode {
  return site === 'doubao' || site === 'jimeng' ? 'direct' : 'proxy'
}

export function useChannelNetwork(activeSite: ChannelDockSite, activeProfile: string, open: boolean, label: string) {
  const nativeSupported = channelWebviewBridge.isSupported()
  const [network, setNetwork] = useState<Partial<Record<ChannelDockSite, NetworkMode>>>({})
  const [changing, setChanging] = useState(false)
  const [problem, setProblem] = useState('')
  const mode = network[activeSite] ?? defaultNetwork(activeSite)
  useEffect(() => {
    setProblem('')
    if (!nativeSupported || !open) return
    let live = true
    void channelWebviewBridge.network(activeSite).then(value => {
      if (live) setNetwork(prev => ({ ...prev, [activeSite]: value }))
    }).catch(error => { if (live) setProblem(String(error)) })
    const off = channelWebviewBridge.onPause(key => {
      if (live && key === 'channel-dock-' + activeSite + '-' + activeProfile) {
        setProblem('网络配置已变化，请确认代理后重试')
      }
    })
    return () => { live = false; void off.then(dispose => dispose()) }
  }, [activeSite, nativeSupported, open, activeProfile])
  const changeNetwork = async (value: NetworkMode) => {
    setChanging(true)
    try {
      if (nativeSupported) await channelWebviewBridge.network(activeSite, value)
      setNetwork(prev => ({ ...prev, [activeSite]: value }))
      setProblem('')
    } catch (error) {
      setProblem(String(error))
    } finally {
      setChanging(false)
    }
  }

  const networkControl = (
    <select className={styles.profileSelect} aria-label={label + ' 网络模式'}
      title="切换网络模式将重新加载该站网页" data-channel-network
      value={mode} disabled={changing}
      onChange={event => {
        const next = event.target.value
        void changeNetwork(next === 'reset' ? defaultNetwork(activeSite) : next as NetworkMode)
      }}>
      <option value="proxy">仅代理</option>
      <option value="system">跟随系统</option>
      <option value="direct">强制直连</option>
      <option value="reset">恢复默认</option>
    </select>
  )
  return { changing, problem, setProblem, networkControl }
}
