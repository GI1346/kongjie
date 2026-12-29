import type { BridgeClientId } from './bridgeClientCatalog'
export interface Notice {
  client: BridgeClientId
  project: string
  running: boolean
  status: 'manual' | 'pending' | 'filled' | 'failed' | 'occupied'
  verifyOnly?: boolean
  retry?: boolean
}
let notice: Notice | null = null
const listeners = new Set<() => void>()
export const getLaunchNotice = () => notice
export function subscribeLaunchNotice(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
export function showLaunchNotice(next: Notice | null) {
  notice = next
  for (const fn of listeners) fn()
}
