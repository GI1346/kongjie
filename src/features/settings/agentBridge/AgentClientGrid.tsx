import { BRIDGE_CLIENTS, type BridgeClientId, type BridgeClientMeta, type DetectedClientStatus } from './bridgeClientCatalog'
import { canLaunch } from './connectClient'
import { AgentClientIcon } from './AgentClientIcons'
import styles from './AgentClientGrid.module.css'

const formats = { JSON: 'MCP JSON', TOML: 'TOML', YAML: 'Cordis YAML', 通用: '通用导出' }
const wallClients = [...BRIDGE_CLIENTS].sort((a, b) => Number(a.id === 'more') - Number(b.id === 'more'))

export function AgentClientGrid({
  selectedId, detected, busy, onSelect, onAction,
}: {
  selectedId: BridgeClientId
  detected: ReadonlyMap<string, DetectedClientStatus>
  busy: boolean
  onSelect: (id: BridgeClientId) => void
  onAction: (client: BridgeClientMeta) => void
}) {
  return (
    <div className={styles.grid} role="group" aria-label="选择外部 Agent 客户端" data-bridge-client-grid>
      {wallClients.map((client) => {
        const status = detected.get(client.id)
        const selected = selectedId === client.id
        const launches = canLaunch(client.id)
        const action = launches ? '连接并启动' : client.autoInstallable ? '写入配置' : '复制配置'
        return (
          <div key={client.id} className={styles.card} data-selected={selected}>
            <button type="button" className={styles.select} aria-pressed={selected}
              data-bridge-client={client.id} onClick={() => onSelect(client.id)}>
              <span className={styles.topRow}>
                <AgentClientIcon id={client.id} size={24} />
                <span className={styles.status} data-bridge-installed={status?.installed ? client.id : undefined}
                  title={status?.installed ? '已写入' : status?.fileExists ? '可合并' : undefined}>
                  {!client.autoInstallable ? '手动导出' : status?.installed ? '已配' : '未配'}
                </span>
              </span>
              <span className={styles.name}>{client.name}</span>
              <span className={styles.format}>{formats[client.format]}</span>
            </button>
            <button type="button" className={styles.action} disabled={busy}
              data-bridge-action={client.id} data-bridge-launch={launches ? client.id : undefined}
              aria-label={action + ' ' + client.name}
              title={launches ? '自动备份并写入配置，然后启动 ' + client.name : action}
              onClick={event => {
                event.stopPropagation()
                onSelect(client.id)
                onAction(client)
              }}>
              {action}{launches && <span aria-hidden="true"> ↗</span>}
            </button>
          </div>
        )
      })}
    </div>
  )
}
