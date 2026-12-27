import { BRIDGE_CLIENTS, type BridgeClientId, type DetectedClientStatus } from './bridgeClientCatalog'
import { AgentClientIcon } from './AgentClientIcons'
import styles from './AgentClientGrid.module.css'

export function AgentClientGrid({
  selectedId,
  detected,
  onSelect,
}: {
  selectedId: BridgeClientId
  detected: ReadonlyMap<string, DetectedClientStatus>
  onSelect: (id: BridgeClientId) => void
}) {
  return (
    <div className={styles.grid} role="radiogroup" aria-label="选择外部 Agent 客户端" data-bridge-client-grid>
      {BRIDGE_CLIENTS.map((client) => {
        const status = detected.get(client.id)
        const selected = selectedId === client.id
        return (
          <button
            key={client.id}
            type="button"
            role="radio"
            aria-checked={selected}
            className={`${styles.card} ${selected ? styles.cardSelected : ''}`}
            data-bridge-client={client.id}
            onClick={() => onSelect(client.id)}
          >
            <div className={styles.topRow}>
              <span className={styles.identity}>
                <span className={styles.iconSlot} aria-hidden="true">
                  <AgentClientIcon id={client.id} size={20} />
                </span>
                <span className={styles.name}>{client.name}</span>
              </span>
              {status?.installed ? (
                <span className={styles.installedBadge} data-bridge-installed={client.id}>
                  已配
                </span>
              ) : null}
            </div>
            <div className={styles.bottomRow}>
              <span className={styles.formatTag}>{client.format}</span>
              <span className={styles.stateText}>
                {client.autoInstallable
                  ? status?.installed
                    ? '已写入'
                    : status?.fileExists
                      ? '可合并'
                      : '待配置'
                  : client.id === 'doubao-work' ? '手动填表' : '手动导出'}
              </span>
            </div>
          </button>
        )
      })}
    </div>
  )
}
