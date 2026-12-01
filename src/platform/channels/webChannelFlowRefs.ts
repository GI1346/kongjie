import type { StoragePort } from '../ports'

export interface FlowCardRef {
  cardUrl: string
  projectUrl?: string
  fromEndIndex?: number
  prompt?: string
}

const FLOW_REF_PRESET_ID = 'web-flow-card-refs-v1'
const FLOW_REF_PRESET_NAME = 'Google Flow 站内引用映射'
const MAX_PERSISTED_REFS = 300

const memoryRefs = new Map<string, FlowCardRef>()
let pendingWrite = Promise.resolve()

function isPersistableUrl(url: string): boolean {
  return /^https?:\/\//i.test(url)
}

function normalizeRef(raw: unknown): FlowCardRef | null {
  if (typeof raw === 'string' && raw.trim()) return { cardUrl: raw.trim() }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  const cardUrl = typeof o.cardUrl === 'string' ? o.cardUrl.trim() : ''
  const fromEndIndex = typeof o.fromEndIndex === 'number' && Number.isInteger(o.fromEndIndex) && o.fromEndIndex >= 0
    ? o.fromEndIndex
    : undefined
  if (!cardUrl && fromEndIndex === undefined) return null
  return {
    cardUrl,
    ...(typeof o.projectUrl === 'string' && isPersistableUrl(o.projectUrl.trim()) ? { projectUrl: o.projectUrl.trim() } : {}),
    ...(fromEndIndex !== undefined ? { fromEndIndex } : {}),
    ...(typeof o.prompt === 'string' && o.prompt.trim() ? { prompt: o.prompt.trim().slice(0, 120) } : {}),
  }
}

async function readPersistedMap(storage?: StoragePort): Promise<Record<string, FlowCardRef>> {
  if (!storage) return {}
  try {
    const rows = await storage.query('presets', { id: FLOW_REF_PRESET_ID })
    const raw = (rows[0] as { payload?: unknown } | undefined)?.payload
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out: Record<string, FlowCardRef> = {}
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const ref = normalizeRef(v)
      if (k && ref) out[k] = ref
    }
    return out
  } catch {
    return {}
  }
}

export async function rememberFlowProjectUrl(
  storage: StoragePort | undefined,
  projectId: string,
  projectUrl: string,
): Promise<void> {
  if (!projectId || !isPersistableUrl(projectUrl)) return
  await rememberFlowCardRef(storage, `project:${projectId}`, { cardUrl: '', projectUrl })
}

export async function lookupLastFlowProjectUrl(
  storage: StoragePort | undefined,
): Promise<string | undefined> {
  try {
    const rows = await storage?.query('presets', { id: FLOW_REF_PRESET_ID }) ?? []
    const payload = (rows[0] as { payload?: unknown } | undefined)?.payload
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined
    const refs = Object.values(payload as Record<string, unknown>)
      .map(normalizeRef)
      .filter((ref): ref is FlowCardRef => Boolean(ref?.projectUrl))
    return refs.at(-1)?.projectUrl
  } catch {
    return undefined
  }
}

export async function rememberFlowCardRef(
  storage: StoragePort | undefined,
  assetHash: string,
  ref: FlowCardRef | undefined,
  profile?: string,
): Promise<void> {
  const norm = normalizeRef(ref)
  if (!assetHash || !norm) return
  if (profile) assetHash = profile + ':' + assetHash
  memoryRefs.set(assetHash, norm)
  if (!storage) return
  const persistable: FlowCardRef = {
    cardUrl: isPersistableUrl(norm.cardUrl) ? norm.cardUrl : '',
    ...(norm.projectUrl ? { projectUrl: norm.projectUrl } : {}),
    ...(norm.fromEndIndex !== undefined ? { fromEndIndex: norm.fromEndIndex } : {}),
    ...(norm.prompt ? { prompt: norm.prompt } : {}),
  }
  if (!persistable.cardUrl && persistable.fromEndIndex === undefined) return
  pendingWrite = pendingWrite.then(async () => {
    const map = await readPersistedMap(storage)
    delete map[assetHash]
    map[assetHash] = persistable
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
  }).catch(() => undefined)
  await pendingWrite
}

export async function lookupFlowCardRef(
  storage: StoragePort | undefined,
  assetHash: string,
  profile?: string,
): Promise<FlowCardRef | undefined> {
  if (!assetHash) return undefined
  if (profile) assetHash = profile + ':' + assetHash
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
