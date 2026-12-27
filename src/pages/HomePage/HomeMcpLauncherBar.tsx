import { useState } from 'react'
import { openAgentBridge, chooseBridgeClient } from '../../state/ui/agentBridgeState'
import { BRIDGE_CLIENTS } from '../../features/settings/agentBridge/bridgeClientCatalog'
import { QUICK_CLIENTS } from '../../features/settings/agentBridge/connectClient'
import { useConnectClient } from '../../features/settings/agentBridge/useConnectClient'
import { AgentClientIcon } from '../../features/settings/agentBridge/AgentClientIcons'
import { Icon, Link, SlidersHorizontal } from '../../ui/icon'
import styles from './HomeMcpLauncherBar.module.css'

export function HomeMcpLauncherBar() {
  const { connect } = useConnectClient()
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const start = async (id: typeof QUICK_CLIENTS[number]) => {
    chooseBridgeClient(id)
    if (id === 'doubao-work') {
      openAgentBridge()
      return
    }
    setPending(id)
    setError('')
    try { await connect(id) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setPending('') }
  }
  return (
    <section aria-label="外部 Agent" className={styles.bar} data-home-mcp>
      <strong><Icon icon={Link} px={16} /> 外部 Agent</strong>
      <span className={styles.caption}>MCP 一键连画布</span>
      {QUICK_CLIENTS.map(id => {
        const client = BRIDGE_CLIENTS.find(item => item.id === id)!
        return <button type="button" key={id} disabled={!!pending} data-home-client={id}
          title={id === 'doubao-work' ? '配置豆包工作连接器' : '写入空界 MCP 配置、启动客户端并新建画布'}
          onClick={() => void start(id)}>
          <AgentClientIcon id={id} size={17} />
          {pending === id ? '连接中…' : client.name}<span aria-hidden>↗</span>
        </button>
      })}
      <button type="button" className={styles.config} data-home-mcp-config onClick={openAgentBridge}>
        <Icon icon={SlidersHorizontal} px={15} /> 配置
      </button>
      {error && <div role="alert">{error}</div>}
    </section>
  )
}
