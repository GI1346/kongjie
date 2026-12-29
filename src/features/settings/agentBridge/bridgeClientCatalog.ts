import { MCP_ALL_TOOLS, MCP_READ_TOOLS, MCP_WRITE_TOOLS } from '../../../workbenches/canvas/agent/mcpToolCatalog'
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
  | 'more'

export interface BridgeClientMeta {
  id: BridgeClientId
  name: string
  format: 'JSON' | 'YAML' | 'TOML' | '通用'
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
  const start = `请通过已连接的空界 Canvas MCP`
  const project = `继续协助我推进项目「${projectLabel}」${countText}。`
  const read = `请先调用 ${prefix}pingGateway 与 ${prefix}readGraph 读取当前画布精简结构`
  if (!allowWrite) return [
    `${start}（仅当前画布）${project}`,
    '当前处于「只读观察」模式，仅允许读取画布、节点及素材信息，不执行生成、修改或删除操作。',
    `${read}，根据我的需求提供分析和建议，按需读取图片内容。`,
  ].join('\n')
  return [
    `${start}（共 ${MCP_ALL_TOOLS.length} 项：只读 ${MCP_READ_TOOLS.length} / 操控 ${MCP_WRITE_TOOLS.length}，仅当前画布）${project}`,
    '当前已开启「全能力操控」，可直接编排节点、连线。多张生成使用独立节点一次并发提交，沿用当前锁定的中转站、模型、画质、分辨率及比例，仅覆盖我明确指定的参数。',
    `${read}，按需查询 ${prefix}listModels、${prefix}listPresets、${prefix}listSkills。生成任务使用 ${prefix}getRunStatus 等待完成，使用 ${prefix}readGraph 核对全部产物及实际分辨率。批量成图默认使用 ${prefix}readImage 抽检 2–3 张，用户要求时逐张检查，禁止重复提交生成任务。`,
  ].join('\n')
}
