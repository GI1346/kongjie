/** 按 projectId 持久化与恢复画布视口：localStorage 同步兜底 + 项目记录持久化，不修改 updatedAt。 */
import type { StoragePort } from '../../../platform/ports'
import { sameFlowViewport } from './flowSurfaceViewport'
import type { FlowViewport } from './viewportBridge'

export const VIEWPORT_STORAGE_PREFIX = 'kongjie:viewport:'
export const VIEWPORT_SAVE_DEBOUNCE_MS = 160

export function viewportStorageKey(projectId: string): string | null {
  const id = String(projectId ?? '').trim()
  return id && id !== 'demo' ? `${VIEWPORT_STORAGE_PREFIX}${id}` : null
}

export function parseSavedViewport(raw: unknown): FlowViewport | null {
  if (!raw || typeof raw !== 'object') return null
  const { x, y, zoom } = raw as Record<string, unknown>
  if (typeof x !== 'number' || typeof y !== 'number' || typeof zoom !== 'number') return null
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(zoom) || zoom <= 0) return null
  return { x, y, zoom }
}

export function readLocalSavedViewport(projectId: string): FlowViewport | null {
  const key = viewportStorageKey(projectId)
  if (!key || typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(key)
    return raw ? parseSavedViewport(JSON.parse(raw)) : null
  } catch {
    return null
  }
}

export function writeLocalSavedViewport(projectId: string, vp: FlowViewport): boolean {
  const key = viewportStorageKey(projectId)
  const valid = parseSavedViewport(vp)
  if (!key || !valid || typeof localStorage === 'undefined') return false
  try {
    localStorage.setItem(key, JSON.stringify(valid))
    return true
  } catch {
    return false
  }
}

export async function readProjectSavedViewport(
  storage: Pick<StoragePort, 'query'>,
  projectId: string,
): Promise<FlowViewport | null> {
  const local = readLocalSavedViewport(projectId)
  if (local) return local
  if (!viewportStorageKey(projectId)) return null
  try {
    const rows = (await storage.query('projects', { id: projectId } as never)) as Array<{
      extra?: Record<string, unknown>
    }>
    return parseSavedViewport(rows[0]?.extra?.viewport)
  } catch {
    return null
  }
}

export async function writeProjectSavedViewport(
  storage: Pick<StoragePort, 'query' | 'put'>,
  projectId: string,
  vp: FlowViewport,
): Promise<void> {
  const valid = parseSavedViewport(vp)
  if (!valid || !viewportStorageKey(projectId)) return
  writeLocalSavedViewport(projectId, valid)
  try {
    const rows = (await storage.query('projects', { id: projectId } as never)) as Array<
      { id: string; updatedAt?: number; extra?: Record<string, unknown> } & Record<string, unknown>
    >
    const existing = rows[0]
    if (!existing) return
    const prev = parseSavedViewport(existing.extra?.viewport)
    if (prev && sameFlowViewport(prev, valid)) return
    // 保留原有 updatedAt，视口保存不改写「最近编辑时间」
    await storage.put('projects', {
      ...existing,
      extra: { ...(existing.extra ?? {}), viewport: valid },
    } as never)
  } catch {
    // 已有 localStorage 兜底，不中断交互
  }
}

export function createDebouncedViewportSaver(
  save: (vp: FlowViewport) => void,
  delayMs = VIEWPORT_SAVE_DEBOUNCE_MS,
) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending: FlowViewport | null = null
  return {
    schedule(vp: FlowViewport) {
      const valid = parseSavedViewport(vp)
      if (!valid) return
      pending = valid
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        const target = pending
        pending = null
        if (target) save(target)
      }, delayMs)
    },
    flush(fallback?: FlowViewport | null) {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      const target = pending ?? (fallback ? parseSavedViewport(fallback) : null)
      pending = null
      if (target) save(target)
    },
    cancel() {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      pending = null
    },
  }
}
