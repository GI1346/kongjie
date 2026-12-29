import { useEffect, useState, useSyncExternalStore } from 'react'
import { Copy, Icon, RefreshCw, X } from '../../../ui/icon'
import { projectPrompt, watchDraft } from './messageDraft'
import { AgentClientIcon } from './AgentClientIcons'
import { BRIDGE_CLIENTS } from './bridgeClientCatalog'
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
  useEffect(() => {
    if (notice?.status === 'pending' && notice.project === projectId) return watchDraft(notice)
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
        const prompt = projectPrompt(notice)
        if (!prompt) throw new Error('正在读取当前画布，请稍后再试')
        await navigator.clipboard.writeText(prompt)
      }
      if (notice === getLaunchNotice()) setFeedback(wake ? '已重新唤起' : '已复制项目提示词')
    } catch (error) {
      if (notice === getLaunchNotice()) setFeedback(String(error))
    } finally { setBusy(false) }
  }
  const status = {
    pending: '正在等待聊天输入框…',
    filled: '已填写项目提示词，等待你发送。',
    occupied: '已有未发送内容，已跳过填写。',
    failed: '未能确认填写，请检查输入框或手动复制。',
    manual: '画布已就绪。',
  }[notice.status]
  return (
    <div className={styles.notice} data-mcp-launch-notice role="status">
      <AgentClientIcon id={id} size={18} />
      <div className={styles.message}>
        {client.name} · {status}
        {notice.running && <div>客户端已在运行，若工具未更新请刷新 MCP。</div>}
        {feedback && <div>{feedback}</div>}
      </div>
      <button type="button" disabled={busy} data-mcp-copy onClick={() => void perform(false)}>
        <Icon icon={Copy} px={14} />复制项目提示词
      </button>
      {notice.status === 'failed' && <button type="button" disabled={busy} data-mcp-retry
        onClick={() => showLaunchNotice({ ...notice, status: 'pending', retry: true, verifyOnly: false })}>
        <Icon icon={RefreshCw} px={14} />重新填写
      </button>}
      {notice.status === 'manual' && <button type="button" disabled={busy} data-mcp-wake onClick={() => void perform(true)}>
        <Icon icon={RefreshCw} px={14} />重新唤起
      </button>}
      <button type="button" aria-label="关闭连接提示" onClick={() => showLaunchNotice(null)}>
        <Icon icon={X} px={14} />
      </button>
    </div>
  )
}
