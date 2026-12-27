import { useEffect, useRef, useState, type ReactNode } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { detectRuntime } from '../../../platform'
import { openAgentBridge } from '../../../state/ui/agentBridgeState'
import { ArrowUpRight, Icon, SlidersHorizontal } from '../../../ui/icon'
import { MCP_ALL_TOOLS } from '../../../workbenches/canvas/agent/mcpToolCatalog'
import { AgentClientIcon } from './AgentClientIcons'
import { BRIDGE_CLIENTS, type DetectedClientStatus } from './bridgeClientCatalog'
import { QUICK_CLIENTS } from './connectClient'
import { confirmedDoubaoCommand } from './doubaoConnector'
import { useConnectClient } from './useConnectClient'
import styles from './CanvasConnect.module.css'

export function CanvasConnectMenu({ className, children }: { className: string; children: ReactNode }) {
  const { connect } = useConnectClient()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [configured, setConfigured] = useState<string[]>([])
  useEffect(() => {
    if (!open) return
    let active = true
    if (detectRuntime() === 'desktop') {
      void invoke<DetectedClientStatus[]>('detect_mcp_clients').then(items => {
        if (active) setConfigured(items.filter(item => item.installed).map(item => item.id))
      }).catch(() => { if (active) setConfigured([]) })
    }
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape, true)
    return () => {
      active = false
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open])

  const start = async (id: typeof QUICK_CLIENTS[number]) => {
    setBusy(id)
    setError('')
    try {
      await connect(id)
      setOpen(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally { setBusy('') }
  }

  return (
    <div className={styles.anchor} ref={root}>
      <button ref={trigger} type="button" className={className} data-canvas-agent-bridge
        aria-expanded={open} aria-label="连接外部 Agent"
        onClick={() => { setOpen(!open); setError('') }}>
        {children}
      </button>
      {open && (
        <div className={styles.menu} data-mcp-quick-menu role="group" aria-label="一键连接当前画布">
          <div className={styles.heading}>
            <strong>一键连接当前画布</strong><span>{MCP_ALL_TOOLS.length} 工具</span>
          </div>
          {QUICK_CLIENTS.map(id => (
            <button key={id} type="button" data-mcp-quick={id} disabled={!!busy} onClick={() => void start(id)}>
              <AgentClientIcon id={id} size={18} />
              {BRIDGE_CLIENTS.find(client => client.id === id)?.name}
              <span className={configured.includes(id) ? styles.ready : undefined}>
                {busy === id ? '连接中…' : configured.includes(id) ? '已配' :
                  id === 'doubao-work' ? (confirmedDoubaoCommand() ? '已确认' : '首次填表') : '自动配并启'}
              </span>
              <Icon icon={ArrowUpRight} px={14} />
            </button>
          ))}
          {error && <div className={styles.error} role="alert">{error}</div>}
          <div className={styles.manage}>
            <button type="button" data-mcp-manage disabled={!!busy} onClick={() => {
              setOpen(false)
              openAgentBridge()
            }}>
              <Icon icon={SlidersHorizontal} px={15} />配置与权限管理…
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
