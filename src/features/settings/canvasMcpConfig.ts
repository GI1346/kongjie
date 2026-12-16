export interface CanvasMcpConfigShape {
  mcpServers?: Record<string, { command?: unknown; args?: unknown }>
}
export function stripWindowsVerbatimPrefix(value: string): string {
  if (/^\\\\\?\\UNC\\/i.test(value)) return `\\\\${value.slice(8)}`
  return value.startsWith('\\\\?\\') ? value.slice(4) : value
}
export function normalizeCanvasMcpConfig(config: unknown): unknown {
  const shape = config as CanvasMcpConfigShape | null
  if (!shape || typeof shape !== 'object' || !shape.mcpServers || typeof shape.mcpServers !== 'object') return config
  const mcpServers = Object.fromEntries(
    Object.entries(shape.mcpServers).map(([name, s]) => [
      name,
      s && typeof s === 'object'
        ? { ...s, ...(typeof s.command === 'string' ? { command: stripWindowsVerbatimPrefix(s.command) } : {}), ...(Array.isArray(s.args) ? { args: s.args.map((v) => (typeof v === 'string' ? stripWindowsVerbatimPrefix(v) : v)) } : {}) }
        : s,
    ]),
  )
  return { ...shape, mcpServers }
}
export function codexMcpConfigText(config: unknown): string {
  const shape = normalizeCanvasMcpConfig(config) as CanvasMcpConfigShape | null
  const entry = shape?.mcpServers ? Object.entries(shape.mcpServers).find(([, s]) => typeof s.command === 'string') : undefined
  if (!entry) return ''
  const [name, s] = entry
  const args = Array.isArray(s.args) ? s.args.filter((v): v is string => typeof v === 'string') : []
  return [`[mcp_servers.${name}]`, `command = ${JSON.stringify(String(s.command))}`, `args = [${args.map((v) => JSON.stringify(v)).join(', ')}]`].join('\n')
}
