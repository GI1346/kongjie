import { chooseBridgeClient } from '../../../state/ui/agentBridgeState'
import { canLaunch } from './connectClient'
import { useConnectClient } from './useConnectClient'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { detectRuntime } from '../../../platform'
import { Check, Copy, Icon, Link, RefreshCw, X } from '../../../ui/icon'
import {
  closeAgentBridge,
  getAgentBridgeState,
  setAgentBridgeGatewayStatus,
  setMcpAllowWriteAndGenerate,
  shouldPrefill,
  setPrefill,
  subscribeAgentBridge,
} from '../../../state/ui/agentBridgeState'
import {
  BRIDGE_CLIENTS,
  buildContinueProjectPrompt,
  renderClientConfigPreview,
  type DetectedClientStatus,
  type BridgeClientMeta,
} from './bridgeClientCatalog'
import { AgentClientGrid } from './AgentClientGrid'
import { AgentCapabilityPanel } from './AgentCapabilityPanel'
import { AgentConfigDrawer, type BridgeDrawerTab } from './AgentConfigDrawer'
import {
  MCP_ALL_TOOLS,
  MCP_READ_TOOLS,
} from '../../../workbenches/canvas/agent/mcpToolCatalog'
import styles from './AgentBridgeModal.module.css'

interface GatewayInfo {
  url: string
  token: string
  mcpCommand: string
  mcpConfig: unknown
}

interface InstallResult {
  id: string
  configPath: string
  backupPath?: string | null
  scriptPath: string
  updated: boolean
}

const SAFETY_PILLS = [
  '自动剥离 \\\\?\\',
  '保留原配置 + .bak 备份',
  'API Key 不出本机',
  '全变更支持 Ctrl+Z',
] as const

export function AgentBridgeModal() {
  const bridge = useSyncExternalStore(subscribeAgentBridge, getAgentBridgeState, getAgentBridgeState)
  const { connect, current } = useConnectClient()
  const selectedId = BRIDGE_CLIENTS.find(c => c.id === bridge.selectedClientId)?.id ?? 'codex'
  const [exportFormat, setExportFormat] = useState<'json' | 'toml' | 'yaml'>('json')
  const detailsRef = useRef<HTMLElement>(null)
  const [drawerTab, setDrawerTab] = useState<BridgeDrawerTab>(null)
  const [info, setInfo] = useState<GatewayInfo | null>(null)
  const [detectedList, setDetectedList] = useState<DetectedClientStatus[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const desktop = detectRuntime() === 'desktop'

  const refresh = useCallback(async () => {
    if (!desktop) return
    setBusy(true)
    try {
      const [gw, clients] = await Promise.all([
        invoke<GatewayInfo>('canvas_gateway_info').catch(() => null),
        invoke<DetectedClientStatus[]>('detect_mcp_clients').catch(() => []),
      ])
      if (gw) {
        setInfo(gw)
        setAgentBridgeGatewayStatus(true, gw.url)
      } else {
        setAgentBridgeGatewayStatus(false)
      }
      setDetectedList(clients)
    } finally {
      setBusy(false)
    }
  }, [desktop])

  useEffect(() => {
    if (!bridge.open) return
    setNotice('')
    setDrawerTab(null)
    void refresh()
  }, [bridge.open, refresh])

  useEffect(() => {
    if (!bridge.open || typeof window === 'undefined') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        closeAgentBridge()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [bridge.open])

  useEffect(() => {
    if (!bridge.open || (!drawerTab && !notice)) return
    const details = detailsRef.current
    const target = notice ? details?.querySelector('[data-bridge-notice]') : details
    target?.scrollIntoView({ block: 'nearest' })
  }, [bridge.open, drawerTab, notice])

  const detectedMap = useMemo(
    () => new Map(detectedList.map((item) => [item.id, item] as const)),
    [detectedList],
  )
  const selectedClient = useMemo(
    () => BRIDGE_CLIENTS.find((c) => c.id === selectedId) ?? BRIDGE_CLIENTS[0]!,
    [selectedId],
  )
  const selectedStatus = detectedMap.get(selectedId)

  const fallbackConfig = useMemo(
    () => ({
      mcpServers: {
        'kongjie-canvas': {
          command: 'powershell.exe',
          args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', '<path-to-canvas-mcp.ps1>'],
        },
      },
    }),
    [],
  )
  const previewText = useMemo(
    () => renderClientConfigPreview(selectedId, info?.mcpConfig ?? fallbackConfig, exportFormat),
    [exportFormat, fallbackConfig, info?.mcpConfig, selectedId],
  )

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setNotice(`已复制${label}`)
    } catch {
      setNotice('复制失败，请手动展开预览并复制')
    }
  }

  const verifyGateway = async () => {
    if (!desktop) {
      setNotice('请在桌面版中使用本机 Canvas MCP 网关')
      return
    }
    setBusy(true)
    setNotice('')
    try {
      const gw = info ?? (await invoke<GatewayInfo>('canvas_gateway_info'))
      setInfo(gw)
      const res = await fetch(`${gw.url}/health`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      setAgentBridgeGatewayStatus(true, gw.url)
      setNotice(`本机网关连通正常：${gw.url}`)
    } catch (err) {
      setAgentBridgeGatewayStatus(false)
      setNotice(`验证失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const handleInstall = async (client: BridgeClientMeta) => {
    if (!client.autoInstallable) {
      await copyText(renderClientConfigPreview(client.id, info?.mcpConfig ?? fallbackConfig, exportFormat), '通用 MCP 配置')
      return
    }
    if (!desktop) {
      setNotice('浏览器开发版无法写入本机文件，请点击「查看写入配置」手动复制')
      return
    }
    setBusy(true)
    setNotice('')
    try {
      const result = await invoke<InstallResult>('install_mcp_client', { clientId: client.id })
      await refresh()
      const bakHint = result.backupPath ? `（已自动备份 .bak）` : ''
      const restartHint = client.id === 'deepseek-harness' ? '，请重启 DeepSeek Harness 生效' : ''
      setNotice(`已${result.updated ? '更新' : '写入'} ${client.name} 配置${bakHint}${restartHint}`)
    } catch (err) {
      setNotice(`写入失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const launch = async (client: BridgeClientMeta) => {
    if (busy) return
    setBusy(true)
    setNotice('正在连接客户端…')
    try {
      await connect(client.id)
      setNotice('')
    } catch (error) {
      setNotice(String(error instanceof Error ? error.message : error))
    } finally {
      setBusy(false)
    }
  }
  if (!bridge.open) return null
  const path = selectedStatus?.configPath ?? selectedClient.defaultPathHint
  const allowWrite = bridge.mcpAllowWriteAndGenerate
  const toggle = (tab: BridgeDrawerTab) => setDrawerTab(cur => cur === tab ? null : tab)
  const showTools = drawerTab === 'tools'
  const showConfig = drawerTab === 'config'

  return (
    <div
      className={styles.backdrop}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeAgentBridge()
      }}
    >
      <section
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-label="外部 Agent 桥接中心"
        data-agent-bridge-modal
      >
        <header className={styles.header}>
          <div className={styles.headerLeft}>
            <span className={styles.brandIcon} aria-hidden="true">
              <Icon icon={Link} px={16} />
            </span>
            <h2 className={styles.title}>外部 Agent 桥接中心</h2>
            <button
              type="button"
              className={styles.gatewayBadge}
              data-bridge-verify
              disabled={busy}
              onClick={() => void verifyGateway()}
              title="点击验证本机 Canvas MCP 网关连接"
            >
              <span
                className={`${styles.dot} ${bridge.gatewayConnected ? styles.dotOn : ''}`}
                aria-hidden="true"
              />
              <code>{info?.url ?? bridge.gatewayUrl}</code>
              <Icon icon={RefreshCw} px={12} />
            </button>
          </div>
          <div className={styles.headerRight}>
            <div className={styles.segmented} role="group" aria-label="外部 Agent 权限模式">
              <button
                type="button"
                className={`${styles.segBtn} ${!bridge.mcpAllowWriteAndGenerate ? styles.segOn : ''}`}
                data-bridge-mode="readonly"
                aria-pressed={!bridge.mcpAllowWriteAndGenerate}
                onClick={() => setMcpAllowWriteAndGenerate(false)}
              >
                只读观察
              </button>
              <button
                type="button"
                className={`${styles.segBtn} ${bridge.mcpAllowWriteAndGenerate ? styles.segOn : ''}`}
                data-bridge-mode="full"
                aria-pressed={bridge.mcpAllowWriteAndGenerate}
                onClick={() => setMcpAllowWriteAndGenerate(true)}
              >
                全能力操控
              </button>
            </div>
            <button
              type="button"
              className={styles.closeBtn}
              aria-label="关闭"
              onClick={closeAgentBridge}
            >
              <Icon icon={X} px={16} />
            </button>
          </div>
        </header>

        <div className={styles.body}>
          <AgentClientGrid
            selectedId={selectedId}
            detected={detectedMap}
            busy={busy}
            onAction={client => void (canLaunch(client.id) ? launch(client) : handleInstall(client))}
            onSelect={(id) => {
              chooseBridgeClient(id)
              setNotice('')
            }}
          />

          <section ref={detailsRef} className={styles.details} aria-label="当前客户端详情">
            <div className={styles.detailHead}>
              <h3 className={styles.selectedTitle}>当前选中：{selectedClient.name}</h3>
              <div className={styles.actions}>
                <button type="button" data-bridge-copy-prompt
                  onClick={() => void copyText(buildContinueProjectPrompt(
                    selectedId, current ? bridge.projectMeta : null, allowWrite,
                  ), '继续项目提示词')}>
                  <Icon icon={Copy} px={13} />复制提示词
                </button>
                <button type="button" data-bridge-install disabled={busy}
                  onClick={() => void handleInstall(selectedClient)}>
                  {selectedClient.autoInstallable ? '仅写入配置' : '复制通用配置'}
                </button>
                <button type="button" data-bridge-toggle-config aria-expanded={showConfig}
                  onClick={() => toggle('config')}>
                  查看写入配置
                </button>
                <button type="button" data-bridge-toggle-tools aria-expanded={showTools}
                  onClick={() => toggle('tools')}>
                  {allowWrite ? MCP_ALL_TOOLS.length : MCP_READ_TOOLS.length} 项{allowWrite ? '' : '只读'}能力
                  <span aria-hidden="true">{showTools ? '▴' : '▾'}</span>
                </button>
              </div>
            </div>
            <div className={styles.pathBox} data-bridge-selected-path>
              <span>目标配置路径</span><code title={path}>{path}</code>
            </div>
            <div className={styles.options}>
              {canLaunch(selectedId) && <p className={styles.notice}>
                启动前会写入空界配置，修改前自动备份。
                {current ? '使用当前画布。' : '启动成功后新建画布。'}保留当前权限。
              </p>}
              {canLaunch(selectedId) && (
                <label className={styles.prefill}>
                  <input type="checkbox" data-bridge-prefill checked={shouldPrefill(selectedId)}
                    disabled={busy} onChange={e => setPrefill(selectedId, e.currentTarget.checked)} />
                  <span>启动时自动填写项目提示词<small>仅对 {selectedClient.name} 生效，填写后由你发送</small></span>
                </label>
              )}
            </div>
            {selectedId === 'deepseek-harness' ? (
              <div className={styles.dshNotice} data-bridge-dsh-notice>
                <strong>DeepSeek Harness 专属说明：</strong>
                写入 <code>@deepseek-ai/dsh-mcp-client</code> 插件项并保留你原有全部插件；工具命名空间为{' '}
                <code>mcp__kongjie_canvas__*</code>，首次写入或更新后请重启 DSH 生效。
              </div>
            ) : null}

            {notice && <p className={styles.notice} role="status" data-bridge-notice>{notice}</p>}
            {showTools && <AgentCapabilityPanel allowWrite={allowWrite} />}
            <AgentConfigDrawer
              tab={drawerTab}
              clientId={selectedId}
              exportFormat={exportFormat}
              onExportFormatChange={setExportFormat}
              previewText={previewText}
              allowWrite={allowWrite}
              onCopy={(text) => void copyText(text, '配置')}
            />
          </section>
        </div>

        <footer className={styles.footer}>
          <div className={styles.safety}>
            {SAFETY_PILLS.map(label => <span key={label}><Icon icon={Check} px={12} />{label}</span>)}
          </div>
          <span>点击「连接并启动」自动备份并写入配置</span>
        </footer>
      </section>
    </div>
  )
}
