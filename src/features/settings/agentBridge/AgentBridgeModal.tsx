import { chooseBridgeClient } from '../../../state/ui/agentBridgeState'
import { canLaunch } from './connectClient'
import { useConnectClient } from './useConnectClient'
import { DoubaoSetupDialog } from './DoubaoSetupDialog'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { detectRuntime } from '../../../platform'
import { Check, Copy, Icon, Link, RefreshCw, X } from '../../../ui/icon'
import {
  closeAgentBridge,
  getAgentBridgeState,
  setAgentBridgeGatewayStatus,
  setMcpAllowWriteAndGenerate,
  subscribeAgentBridge,
} from '../../../state/ui/agentBridgeState'
import {
  BRIDGE_CLIENTS,
  buildContinueProjectPrompt,
  renderClientConfigPreview,
  type DetectedClientStatus,
} from './bridgeClientCatalog'
import { AgentClientGrid } from './AgentClientGrid'
import { AgentCapabilityPanel } from './AgentCapabilityPanel'
import { AgentConfigDrawer, type BridgeDrawerTab } from './AgentConfigDrawer'
import {
  MCP_ALL_TOOLS,
  MCP_READ_TOOLS,
  MCP_WRITE_TOOLS,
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
  '保留原配置 + .bak',
  'API Key 不出本机',
  '全变更支持 Ctrl+Z',
] as const

export function AgentBridgeModal() {
  const bridge = useSyncExternalStore(subscribeAgentBridge, getAgentBridgeState, getAgentBridgeState)
  const { connect, current } = useConnectClient()
  const selectedId = BRIDGE_CLIENTS.find(c => c.id === bridge.selectedClientId)?.id ?? 'codex'
  const [exportFormat, setExportFormat] = useState<'json' | 'toml' | 'yaml'>('json')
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
    if (!bridge.open || bridge.doubaoSetup) return
    setNotice('')
    void refresh()
  }, [bridge.open, bridge.doubaoSetup, refresh])

  useEffect(() => {
    if (!bridge.open || bridge.doubaoSetup || typeof window === 'undefined') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        closeAgentBridge()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [bridge.open, bridge.doubaoSetup])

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

  const handleInstall = async () => {
    if (!selectedClient.autoInstallable) {
      await copyText(previewText, '通用 MCP 配置')
      return
    }
    if (!desktop) {
      setNotice('浏览器开发版无法写入本机文件，请点击「查看写入配置」手动复制')
      return
    }
    setBusy(true)
    setNotice('')
    try {
      const result = await invoke<InstallResult>('install_mcp_client', { clientId: selectedClient.id })
      await refresh()
      const bakHint = result.backupPath ? `（已自动备份 .bak）` : ''
      const restartHint = selectedClient.id === 'deepseek-harness' ? '，请重启 DeepSeek Harness 生效' : ''
      setNotice(`已${result.updated ? '更新' : '写入'} ${selectedClient.name} 配置${bakHint}${restartHint}`)
    } catch (err) {
      setNotice(`写入失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const launch = async (configure = false) => {
    if (busy) return
    setBusy(true)
    setNotice('正在连接客户端…')
    try {
      await connect(selectedId, configure)
      setNotice('')
    } catch (error) {
      setNotice(String(error instanceof Error ? error.message : error))
    } finally {
      setBusy(false)
    }
  }
  if (!bridge.open) return null
  if (bridge.doubaoSetup) return <DoubaoSetupDialog command={bridge.doubaoSetup.command} />
  const doubao = selectedId === 'doubao-work'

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
            onSelect={(id) => {
              chooseBridgeClient(id)
              setDrawerTab(null)
              setNotice('')
            }}
          />

          <div className={styles.columns}>
            <div className={styles.leftCol}>
              <div className={styles.sectionTitle}>{doubao ? '豆包工作内的设置入口' : '目标配置路径'}</div>
              <div className={styles.pathBox} data-bridge-selected-path>
                <code>{selectedStatus?.configPath ?? selectedClient.defaultPathHint}</code>
              </div>

              {canLaunch(selectedId) && <p className={styles.notice}>
                {doubao ? '首次连接请在豆包工作中保存 STDIO 连接器。' : '启动前会写入空界配置，修改前自动备份。'}
                {current ? '使用当前画布。' : '启动成功后新建画布。'}保留当前权限。
              </p>}
              {!doubao && <div className={styles.safetyGrid}>
                {SAFETY_PILLS.map((label) => (
                  <span key={label} className={styles.safetyPill}>
                    <Icon icon={Check} px={12} />
                    <span>{label}</span>
                  </span>
                ))}
              </div>}

              {selectedId === 'deepseek-harness' ? (
                <div className={styles.dshNotice} data-bridge-dsh-notice>
                  <strong>DeepSeek Harness 专属说明：</strong>
                  写入 <code>@deepseek-ai/dsh-mcp-client</code> 插件项并保留你原有全部插件；工具命名空间为{' '}
                  <code>mcp__kongjie_canvas__*</code>，首次写入或更新后请重启 DSH 生效。
                </div>
              ) : null}

              {notice ? (
                <p className={styles.notice} role="status" data-bridge-notice>
                  {notice}
                </p>
              ) : null}
            </div>

            <AgentCapabilityPanel allowWrite={bridge.mcpAllowWriteAndGenerate} />
          </div>

          <AgentConfigDrawer
            tab={drawerTab}
            clientId={selectedId}
            exportFormat={exportFormat}
            onExportFormatChange={setExportFormat}
            previewText={previewText}
            allowWrite={bridge.mcpAllowWriteAndGenerate}
            onCopy={(text) => void copyText(text, '配置')}
          />
        </div>

        <footer className={styles.footer}>
          <div className={styles.footerLeft}>
            <button
              type="button"
              className={`${styles.linkBtn} ${drawerTab === 'config' ? styles.linkBtnOn : ''}`}
              data-bridge-toggle-config
              onClick={() => doubao ? void launch(true) : setDrawerTab((cur) => (cur === 'config' ? null : 'config'))}
            >
              {doubao ? '查看连接器配置' : '查看写入配置'}
            </button>
            <button
              type="button"
              className={`${styles.linkBtn} ${drawerTab === 'tools' ? styles.linkBtnOn : ''}`}
              data-bridge-toggle-tools
              onClick={() => setDrawerTab((cur) => (cur === 'tools' ? null : 'tools'))}
            >
              仅当前画布 · {MCP_ALL_TOOLS.length} 工具（读 {MCP_READ_TOOLS.length} / 写 {MCP_WRITE_TOOLS.length}）
            </button>
          </div>
          <div className={styles.footerRight}>
            <button
              type="button"
              className={styles.secondaryBtn}
              data-bridge-copy-prompt
              onClick={() =>
                void copyText(
                  buildContinueProjectPrompt(
                    selectedId,
                    current ? bridge.projectMeta : null,
                    bridge.mcpAllowWriteAndGenerate,
                  ),
                  '继续项目提示词',
                )
              }
            >
              <Icon icon={Copy} px={13} />
              <span>复制提示词</span>
            </button>
            {!doubao && <button
              type="button"
              className={styles.secondaryBtn}
              data-bridge-install
              disabled={busy}
              onClick={() => void handleInstall()}
            >
              {selectedClient.autoInstallable ? '仅写入配置' : '复制通用配置'}
            </button>}
            {canLaunch(selectedId) && (
              <button type="button" className={styles.primaryBtn} data-bridge-launch disabled={busy}
                onClick={() => void launch()}>
                一键连接并启动 {selectedClient.name} ↗
              </button>
            )}
          </div>
        </footer>
      </section>
    </div>
  )
}
