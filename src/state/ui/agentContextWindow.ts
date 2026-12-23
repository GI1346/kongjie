export const AGENT_CONTEXT_WINDOW_OPTIONS = [10, 20, 50, 100] as const

export type AgentContextWindowOption = (typeof AGENT_CONTEXT_WINDOW_OPTIONS)[number]

export const DEFAULT_AGENT_CONTEXT_WINDOW: AgentContextWindowOption = 20

const STORAGE_KEY = 'kongjie.agent.contextWindow.v1'

export function isAgentContextWindowOption(value: unknown): value is AgentContextWindowOption {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    (AGENT_CONTEXT_WINDOW_OPTIONS as readonly number[]).includes(value)
  )
}

function readStoredContextWindow(): AgentContextWindowOption {
  if (typeof window === 'undefined') return DEFAULT_AGENT_CONTEXT_WINDOW
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_AGENT_CONTEXT_WINDOW
    const parsed = Number(raw)
    return isAgentContextWindowOption(parsed) ? parsed : DEFAULT_AGENT_CONTEXT_WINDOW
  } catch {
    return DEFAULT_AGENT_CONTEXT_WINDOW
  }
}

let current: AgentContextWindowOption = readStoredContextWindow()
const listeners = new Set<() => void>()

export function getAgentContextWindow(): AgentContextWindowOption {
  return current
}

export function setAgentContextWindow(value: unknown): void {
  const numeric = typeof value === 'string' && value.trim() ? Number(value) : value
  const next = isAgentContextWindowOption(numeric) ? numeric : DEFAULT_AGENT_CONTEXT_WINDOW
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, String(next))
    } catch {
      // ignore storage quota / private mode error
    }
  }
  if (next === current) return
  current = next
  for (const listener of listeners) listener()
}

export function subscribeAgentContextWindow(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function __resetAgentContextWindowForTest(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(STORAGE_KEY)
    } catch {
      // ignore
    }
  }
  current = DEFAULT_AGENT_CONTEXT_WINDOW
  for (const listener of listeners) listener()
}
