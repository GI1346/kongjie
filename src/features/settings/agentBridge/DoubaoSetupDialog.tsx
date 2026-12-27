import { useEffect, useRef, useState } from 'react'
import { closeDoubaoSetup } from '../../../state/ui/agentBridgeState'
import { ArrowUpRight, Check, Copy, Icon, X } from '../../../ui/icon'
import { AgentClientIcon } from './AgentClientIcons'
import { launchDesktop } from './connectClient'
import { useConnectClient } from './useConnectClient'
import shared from './AgentBridgeModal.module.css'
import styles from './DoubaoSetupDialog.module.css'

export function DoubaoSetupDialog({ command }: { command: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { confirmDoubao } = useConnectClient()
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState('')
  const [message, setMessage] = useState('')
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  const copy = async (label: string, value: string) => {
    setMessage('')
    try {
      await navigator.clipboard.writeText(value)
      setCopied(label)
    } catch {
      setCopied('')
      setMessage('无法使用剪贴板，请选中内容手动复制。')
    }
  }
  const start = async (saved: boolean) => {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      if (saved) await confirmDoubao(command)
      else await launchDesktop('doubao-work', true)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally { setBusy(false) }
  }
  const fields = [
    { label: '服务器名称', value: 'kongjie-canvas' },
    { label: '传输类型', value: 'STDIO', hint: '请选择 STDIO，不要选 HTTP' },
    { label: '命令', value: command, hint: '「参数」和「环境变量」留空，可删除空白参数行' },
  ]
  return (
    <dialog ref={dialog} className={styles.dialog} data-doubao-setup aria-labelledby="doubao-title"
      aria-describedby="doubao-steps" onKeyDown={e => e.stopPropagation()}
      onCancel={e => { e.preventDefault(); if (!busy) closeDoubaoSetup() }}>
      <header className={styles.header}>
        <span className={styles.logo}><AgentClientIcon id="doubao-work" size={22} /></span>
        <div>
          <h2 id="doubao-title">首次连接豆包工作（仅需保存 1 次）</h2>
          <p id="doubao-steps">豆包工作 → 插件 · 技能 · 连接器 → 添加 → 新建自定义连接器<br />填入下方 3 项并保存，返回空界确认。下次点击豆包工作即可直接启动。</p>
        </div>
        <button type="button" className={shared.closeBtn} aria-label="关闭连接引导"
          disabled={busy} onClick={closeDoubaoSetup}><Icon icon={X} px={16} /></button>
      </header>
      {fields.map(({ label, value, hint }) => (
        <div key={label} className={styles.field}>
          <div><strong>{label}</strong>{hint && <span>{hint}</span>}</div>
          <div>
            <code>{value}</code>
            <button type="button" className={shared.secondaryBtn} aria-label={'复制' + label}
              onClick={() => void copy(label, value)}>
              <Icon icon={copied === label ? Check : Copy} px={14} />
              {copied === label ? '已复制' : '复制'}
            </button>
          </div>
        </div>
      ))}
      {message && <div role="alert" className={styles.error}>{message}</div>}
      <footer className={styles.footer}>
        <button type="button" className={shared.secondaryBtn} disabled={busy}
          data-doubao-open onClick={() => void start(false)}>先打开豆包工作 <Icon icon={ArrowUpRight} px={14} /></button>
        <button type="button" className={shared.primaryBtn} disabled={busy}
          data-doubao-confirm onClick={() => void start(true)}>我已保存，立即连接并启动</button>
      </footer>
    </dialog>
  )
}
