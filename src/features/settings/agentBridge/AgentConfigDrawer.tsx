import { Copy, Icon } from '../../../ui/icon'
import {
  MCP_ALL_TOOLS,
  MCP_READ_TOOLS,
  MCP_WRITE_TOOLS,
} from '../../../workbenches/canvas/agent/mcpToolCatalog'
import type { BridgeClientId } from './bridgeClientCatalog'
import styles from './AgentConfigDrawer.module.css'

export type BridgeDrawerTab = 'config' | 'tools' | null

export function AgentConfigDrawer({
  tab,
  clientId,
  exportFormat,
  onExportFormatChange,
  previewText,
  allowWrite,
  onCopy,
}: {
  tab: BridgeDrawerTab
  clientId: BridgeClientId
  exportFormat: 'json' | 'toml' | 'yaml'
  onExportFormatChange: (fmt: 'json' | 'toml' | 'yaml') => void
  previewText: string
  allowWrite: boolean
  onCopy: (text: string) => void
}) {
  if (!tab) return null

  return (
    <div className={styles.drawer} data-bridge-drawer={tab}>
      {tab === 'config' ? (
        <>
          <div className={styles.drawerHead}>
            <div className={styles.headLeft}>
              <span className={styles.drawerTitle}>写入配置预览（自动剥离 \\?\）</span>
              {clientId === 'more' ? (
                <div className={styles.formatGroup} role="group" aria-label="通用导出格式">
                  {(['json', 'toml', 'yaml'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      className={`${styles.fmtBtn} ${exportFormat === fmt ? styles.fmtOn : ''}`}
                      onClick={() => onExportFormatChange(fmt)}
                    >
                      {fmt.toUpperCase()}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <button
              type="button"
              className={styles.copyBtn}
              data-bridge-copy-config
              onClick={() => onCopy(previewText)}
            >
              <Icon icon={Copy} px={12} />
              <span>复制配置</span>
            </button>
          </div>
          <pre className={styles.code} data-bridge-config-preview>
            {previewText}
          </pre>
        </>
      ) : (
        <details data-bridge-tools-list onToggle={event => {
          if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: 'nearest' })
        }}>
          <summary className={styles.summary}>查看工具明细（{MCP_ALL_TOOLS.length} 项）</summary>
          <div className={styles.toolsWrap}>
            <div className={styles.toolGroup}>
              <div className={styles.groupTitle}>
                共 {MCP_ALL_TOOLS.length} 项（只读 {MCP_READ_TOOLS.length} / 操控 {MCP_WRITE_TOOLS.length}，仅当前画布）· 只读工具（{MCP_READ_TOOLS.length} 项 · 始终开放）
              </div>
              <div className={styles.toolGrid}>
                {MCP_READ_TOOLS.map((tool) => (
                  <div key={tool.name} className={styles.toolItem}>
                    <code className={styles.toolName}>{tool.name}</code>
                    <span className={styles.toolDesc}>{tool.description}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className={styles.toolGroup}>
              <div className={styles.groupTitle}>
                当前画布操控工具（{MCP_WRITE_TOOLS.length} 项 · {allowWrite ? '全能力操控' : '需切换为全能力操控'}）
              </div>
              <div className={styles.toolGrid}>
                {MCP_WRITE_TOOLS.map((tool) => (
                  <div
                    key={tool.name}
                    className={`${styles.toolItem} ${allowWrite ? '' : styles.toolLocked}`}
                  >
                    <code className={styles.toolName}>{tool.name}</code>
                    <span className={styles.toolDesc}>{tool.description}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </details>
      )}
    </div>
  )
}
