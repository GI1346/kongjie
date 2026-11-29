import type { StoragePort } from '../ports'

const FLOW_REF_PRESET_ID = 'web-flow-card-refs-v1'
const FLOW_REF_PRESET_NAME = 'Google Flow 站内引用映射'
const MAX_PERSISTED_REFS = 300

const memoryRefs = new Map<string, string>()

function isPersistableUrl(url: string): boolean {
  return /^https?:\/\//i.test(url)
}

async function readPersistedMap(storage?: StoragePort): Promise<Record<string, string>> {
  if (!storage) return {}
  try {
    const rows = await storage.query('presets', { id: FLOW_REF_PRESET_ID })
    const raw = (rows[0] as { payload?: unknown } | undefined)?.payload
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof k === 'string' && typeof v === 'string' && v.trim()) out[k] = v.trim()
    }
    return out
  } catch {
    return {}
  }
}

export async function rememberFlowCardRef(
  storage: StoragePort | undefined,
  assetHash: string,
  cardUrl: string | undefined,
): Promise<void> {
  const trimmed = cardUrl?.trim()
  if (!assetHash || !trimmed) return
  memoryRefs.set(assetHash, trimmed)
  if (!storage || !isPersistableUrl(trimmed)) return
  try {
    const map = await readPersistedMap(storage)
    delete map[assetHash]
    map[assetHash] = trimmed
    const entries = Object.entries(map)
    const bounded = entries.length > MAX_PERSISTED_REFS
      ? Object.fromEntries(entries.slice(-MAX_PERSISTED_REFS))
      : map
    await storage.put('presets', {
      id: FLOW_REF_PRESET_ID,
      name: FLOW_REF_PRESET_NAME,
      payload: bounded,
      updatedAt: Date.now(),
    } as never)
  } catch {
    // 持久化映射为加速项，失败不影响主流程
  }
}

export async function lookupFlowCardRef(
  storage: StoragePort | undefined,
  assetHash: string,
): Promise<string | undefined> {
  if (!assetHash) return undefined
  const cached = memoryRefs.get(assetHash)
  if (cached) return cached
  const persisted = await readPersistedMap(storage)
  const hit = persisted[assetHash]
  if (hit) memoryRefs.set(assetHash, hit)
  return hit
}

export function clearMemoryFlowCardRefsForTest(): void {
  memoryRefs.clear()
}
