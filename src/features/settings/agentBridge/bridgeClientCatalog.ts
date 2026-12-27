import {
  codexMcpConfigText,
  normalizeCanvasMcpConfig,
  stripWindowsVerbatimPrefix,
  type CanvasMcpConfigShape,
} from '../canvasMcpConfig'
import type { AgentBridgeProjectMeta } from '../../../state/ui/agentBridgeState'

export type BridgeClientId =
  | 'antigravity'
  | 'deepseek-harness'
  | 'codex'
  | 'claude-code'
  | 'cursor'
  | 'trae'
  | 'workbuddy'
  | 'doubao-work'
  | 'more'

export interface BridgeClientMeta {
  id: BridgeClientId
  name: string
  format: 'JSON' | 'YAML' | 'TOML' | '通用' | 'STDIO'
  defaultPathHint: string
  autoInstallable: boolean
}

export const BRIDGE_CLIENTS: readonly BridgeClientMeta[] = [
  { id: 'antigravity', name: 'Antigravity', format: 'JSON', defaultPathHint: '%USERPROFILE%\\.gemini\\config\\mcp_config.json', autoInstallable: true },
  { id: 'deepseek-harness', name: 'DeepSeek Harness', format: 'YAML', defaultPathHint: '%USERPROFILE%\\.dsh\\profiles\\web\\cordis.patch.yml', autoInstallable: true },
  { id: 'codex', name: 'Codex', format: 'TOML', defaultPathHint: '%USERPROFILE%\\.codex\\config.toml', autoInstallable: true },
  { id: 'claude-code', name: 'Claude Code', format: 'JSON', defaultPathHint: '%USERPROFILE%\\.claude.json', autoInstallable: true },
  { id: 'cursor', name: 'Cursor', format: 'JSON', defaultPathHint: '%USERPROFILE%\\.cursor\\mcp.json', autoInstallable: true },
  { id: 'trae', name: 'TRAE', format: 'JSON', defaultPathHint: '%USERPROFILE%\\.trae\\mcp.json', autoInstallable: true },
  { id: 'workbuddy', name: 'WorkBuddy', format: 'JSON', defaultPathHint: '%USERPROFILE%\\.workbuddy\\mcp.json', autoInstallable: true },
  { id: 'doubao-work', name: '豆包工作', format: 'STDIO', defaultPathHint: '插件 · 技能 · 连接器 → 添加 → 新建自定义连接器', autoInstallable: false },
  { id: 'more', name: '更多客户端', format: '通用', defaultPathHint: '手动复制 JSON / Codex TOML / DSH YAML 配置', autoInstallable: false },
]

export interface DetectedClientStatus {
  id: string
  name: string
  format: string
  configPath: string
  installed: boolean
  fileExists: boolean
}

function extractArgsFromConfig(config: unknown): string[] {
  const normalized = normalizeCanvasMcpConfig(config) as CanvasMcpConfigShape | null
  const entry = normalized?.mcpServers
    ? Object.values(normalized.mcpServers).find((s) => Array.isArray(s?.args))
    : undefined
  if (!entry || !Array.isArray(entry.args)) {
    return ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', '<path-to-canvas-mcp.ps1>']
  }
  return entry.args
    .filter((v): v is string => typeof v === 'string')
    .map(stripWindowsVerbatimPrefix)
}

export function dshYamlConfigText(config: unknown): string {
  const args = extractArgsFromConfig(config)
  return [
    'insert:',
    '  - name: "@deepseek-ai/dsh-mcp-client"',
    '    id: mcp-kongjie-canvas',
    '    config:',
    '      serverName: kongjie_canvas',
    '      transport: stdio',
    '      command: powershell.exe',
    '      args:',
    ...args.map((arg) => `        - ${JSON.stringify(arg)}`),
  ].join('\n')
}

export function renderClientConfigPreview(
  clientId: BridgeClientId,
  config: unknown,
  exportFormat: 'json' | 'toml' | 'yaml' = 'json',
): string {
  const normalized = normalizeCanvasMcpConfig(config)
  if (clientId === 'codex' || (clientId === 'more' && exportFormat === 'toml')) {
    return codexMcpConfigText(normalized)
  }
  if (clientId === 'deepseek-harness' || (clientId === 'more' && exportFormat === 'yaml')) {
    return dshYamlConfigText(normalized)
  }
  return JSON.stringify(normalized, null, 2) ?? '{}'
}

export function buildContinueProjectPrompt(
  clientId: BridgeClientId,
  meta: AgentBridgeProjectMeta | null,
  allowWrite: boolean,
): string {
  const projectLabel = meta?.projectName.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ').replaceAll('「', '〈').replaceAll('」', '〉').trim() || '当前空界画布项目'
  const countText = meta ? `（当前画布共 ${meta.nodeCount} 个节点）` : ''
  const isDsh = clientId === 'deepseek-harness'
  const prefix = isDsh ? 'mcp__kongjie_canvas__' : ''
  const modeHint = allowWrite
    ? '当前已开启「全能力操控」，可直接编排节点、连线，多张用独立节点一次并发，沿用锁定参数。'
    : '当前处于「只读观察」模式，请先读取画布与资产状态并给出方案建议。'
  return [
    `请通过已连接的空界 Canvas MCP（共 23 项：只读 8 / 操控 15，仅当前画布）继续协助我推进项目「${projectLabel}」${countText}。`,
    modeHint,
    `请先调用 ${prefix}pingGateway 与 ${prefix}readGraph 读取当前画布精简结构，按需查 ${prefix}listModels / ${prefix}listPresets / ${prefix}listSkills；轮询用 ${prefix}readGraph 核对 hasOutput 与 naturalWidth×naturalHeight，批量成图仅用 ${prefix}readImage 抽检 2–3 张。`,
  ].join('\n')
}
