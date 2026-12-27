import { useEffect, useState, useSyncExternalStore } from 'react'
import { Copy, Icon, RefreshCw, X } from '../../../ui/icon'
import { getAgentBridgeState } from '../../../state/ui/agentBridgeState'
import { AgentClientIcon } from './AgentClientIcons'
import { BRIDGE_CLIENTS, buildContinueProjectPrompt } from './bridgeClientCatalog'
import { launchDesktop } from './connectClient'
import { getLaunchNotice, showLaunchNotice, subscribeLaunchNotice } from './launchNotice'
import styles from './CanvasConnect.module.css'

export function CanvasLaunchNotice({ projectId }: { projectId: string }) {
  const notice = useSyncExternalStore(subscribeLaunchNotice, getLaunchNotice)
  const [feedback, setFeedback] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setFeedback('')
  }, [notice, projectId])
  if (!notice || notice.project !== projectId) return null
  const id = notice.client
  const client = BRIDGE_CLIENTS.find(c => c.id === id)!
  const perform = async (wake: boolean) => {
    setBusy(true)
    try {
      if (wake) {
        await launchDesktop(id, true)
      } else {
        const state = getAgentBridgeState()
        const meta = state.projectMeta?.projectId === projectId ? state.projectMeta : null
        await navigator.clipboard.writeText(buildContinueProjectPrompt(id, meta, state.mcpAllowWriteAndGenerate))
      }
      if (notice === getLaunchNotice()) setFeedback(wake ? '已重新唤起' : '已复制指令')
    } catch (error) {
      if (notice === getLaunchNotice()) setFeedback(String(error))
    } finally { setBusy(false) }
  }
  return (
    <div className={styles.notice} data-mcp-launch-notice role="status">
      <AgentClientIcon id={id} size={18} />
      <div className={styles.message}>
        {id === 'doubao-work'
          ? '豆包工作已在运行。若未看到空界工具，请在豆包工作中刷新连接器或重启客户端。'
          : `已更新 ${client.name} 配置，画布已就绪。${client.name} 已在运行，请在其中刷新 MCP 或重启一次。`}
        {feedback && <div>{feedback}</div>}
      </div>
      <button type="button" disabled={busy} data-mcp-copy onClick={() => void perform(false)}>
        <Icon icon={Copy} px={14} />复制指令
      </button>
      <button type="button" disabled={busy} data-mcp-wake onClick={() => void perform(true)}>
        <Icon icon={RefreshCw} px={14} />重新唤起
      </button>
      <button type="button" aria-label="关闭连接提示" onClick={() => showLaunchNotice(null)}>
        <Icon icon={X} px={14} />
      </button>
    </div>
  )
}
