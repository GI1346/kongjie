const STORAGE_KEY = 'kongjie:mcpAllowWriteAndGenerate'

export interface AgentBridgeProjectMeta {
  projectId: string
  projectName: string
  nodeCount: number
}

export interface AgentBridgeState {
  prefill?: Readonly<Record<string, boolean>>
  selectedClientId?: string
  open: boolean
  mcpAllowWriteAndGenerate: boolean
  gatewayUrl: string
  gatewayConnected: boolean
  projectMeta: AgentBridgeProjectMeta | null
}

function readPersistedAllowWrite(): boolean {
  try { return window.localStorage.getItem(STORAGE_KEY) === 'true' }
  catch { return false }
}

function writePersistedAllowWrite(allowed: boolean): void {
  try { window.localStorage.setItem(STORAGE_KEY, String(allowed)) }
  catch { /* Keep in memory when storage is unavailable. */ }
}

function lastClient() {
  try { return window.localStorage.getItem('kongjie:mcpClient') ?? undefined } catch { return undefined }
}

let state: AgentBridgeState = {
  selectedClientId: lastClient(),
  open: false,
  mcpAllowWriteAndGenerate: readPersistedAllowWrite(),
  gatewayUrl: 'http://127.0.0.1:28766',
  gatewayConnected: false,
  projectMeta: null,
}

const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function getAgentBridgeState(): AgentBridgeState {
  return state
}

export function subscribeAgentBridge(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function chooseBridgeClient(id: string): void {
  if (state.selectedClientId === id) return
  state = { ...state, selectedClientId: id }
  try { window.localStorage.setItem('kongjie:mcpClient', id) } catch { /* temporary session */ }
  emit()
}

const PREFILL_PREFIX = 'kongjie:mcpPrefill:'
export function shouldPrefill(id: string): boolean {
  const current = state.prefill?.[id]
  if (typeof current === 'boolean') return current
  try { return window.localStorage.getItem(PREFILL_PREFIX + id) !== 'false' }
  catch { return true }
}

export function setPrefill(id: string, enabled: boolean): void {
  state = { ...state, prefill: { ...state.prefill, [id]: enabled } }
  try { window.localStorage.setItem(PREFILL_PREFIX + id, String(enabled)) }
  catch { /* Session only when storage is unavailable. */ }
  emit()
}

export function openAgentBridge(): void {
  if (state.open) return
  state = { ...state, open: true }
  emit()
}

export function closeAgentBridge(): void {
  if (!state.open) return
  state = { ...state, open: false }
  emit()
}

export function toggleAgentBridge(): void {
  state = { ...state, open: !state.open }
  emit()
}

export function getMcpAllowWriteAndGenerate(): boolean {
  return state.mcpAllowWriteAndGenerate
}

export function setMcpAllowWriteAndGenerate(allowed: boolean): void {
  if (state.mcpAllowWriteAndGenerate === allowed) return
  writePersistedAllowWrite(allowed)
  state = { ...state, mcpAllowWriteAndGenerate: allowed }
  emit()
}

export function setAgentBridgeProjectMeta(meta: AgentBridgeProjectMeta | null): void {
  const prev = state.projectMeta
  if (
    prev?.projectId === meta?.projectId &&
    prev?.projectName === meta?.projectName &&
    prev?.nodeCount === meta?.nodeCount
  ) {
    return
  }
  state = { ...state, projectMeta: meta }
  emit()
}

export function setAgentBridgeGatewayStatus(connected: boolean, url?: string): void {
  const nextUrl = url ?? state.gatewayUrl
  if (state.gatewayConnected === connected && state.gatewayUrl === nextUrl) return
  state = { ...state, gatewayConnected: connected, gatewayUrl: nextUrl }
  emit()
}

export function resetAgentBridgeStateForTests(): void {
  state = {
    open: false,
    mcpAllowWriteAndGenerate: false,
    gatewayUrl: 'http://127.0.0.1:28766',
    gatewayConnected: false,
    projectMeta: null,
  }
  emit()
}
