import { concurrentSpec } from '../../domain/canvas/nodeSpecs/concurrent'
import { generationSpec } from '../../domain/canvas/nodeSpecs/generation'
import type { GenerationData } from '../../domain/canvas/model/node'
import type { ConcurrentData } from '../../domain/canvas/table/concurrentModel'
import type { Channel } from '../../domain/project/channel'
import { defaultWebChannels, findWebChannelModel, parseWebModelId } from '../../domain/shared/webChannels'

export const CONCURRENT_MEMORY_STORAGE_KEY = 'kongjie:concurrentMemory:v1'

export type ConcurrentMemoryMode = ConcurrentData['mode']

export interface ConcurrentModeMemory {
  source?: GenerationData['source']
  channelId?: string
  model?: string
  ratio?: string
  resolution?: string
  quality?: GenerationData['quality']
  background?: string
  thinkingLevel?: GenerationData['thinkingLevel']
  includeThoughts?: boolean
  outputMode?: GenerationData['outputMode']
  size?: string
  durationSec?: number
  videoMode?: GenerationData['videoMode']
  generateAudio?: boolean
  count?: number
  webSearch?: boolean
  webThinking?: boolean
  webDeepThink?: boolean
}

export interface ConcurrentMemoryState {
  lastMode?: ConcurrentMemoryMode
  concurrency?: number
  byMode: Partial<Record<ConcurrentMemoryMode, ConcurrentModeMemory>>
}

const VALID_MODES: readonly ConcurrentMemoryMode[] = ['image', 'video', 'text']
const MEMORY_KEYS = [
  'source', 'channelId', 'model', 'ratio', 'resolution', 'quality', 'background',
  'thinkingLevel', 'includeThoughts', 'outputMode', 'size', 'durationSec',
  'videoMode', 'generateAudio', 'count', 'webSearch', 'webThinking', 'webDeepThink',
] as const

function storageOf(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function pickMemoryFields(generation: Partial<GenerationData>): ConcurrentModeMemory {
  const rec = generation as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const key of MEMORY_KEYS) {
    if (rec[key] !== undefined) out[key] = rec[key]
  }
  return out as ConcurrentModeMemory
}

export function readConcurrentMemory(): ConcurrentMemoryState {
  const storage = storageOf()
  if (!storage) return { byMode: {} }
  try {
    const raw = storage.getItem(CONCURRENT_MEMORY_STORAGE_KEY)
    if (!raw) return { byMode: {} }
    const parsed = JSON.parse(raw) as Partial<ConcurrentMemoryState> | null
    if (!parsed || typeof parsed !== 'object') return { byMode: {} }
    const lastMode = VALID_MODES.includes(parsed.lastMode as ConcurrentMemoryMode) ? parsed.lastMode : undefined
    const concurrency = typeof parsed.concurrency === 'number' && Number.isFinite(parsed.concurrency) && parsed.concurrency >= 0
      ? Math.floor(parsed.concurrency) : undefined
    const byMode: Partial<Record<ConcurrentMemoryMode, ConcurrentModeMemory>> = {}
    if (parsed.byMode && typeof parsed.byMode === 'object') {
      for (const mode of VALID_MODES) {
        const entry = parsed.byMode[mode]
        if (entry && typeof entry === 'object') byMode[mode] = pickMemoryFields(entry)
      }
    }
    return { ...(lastMode ? { lastMode } : {}), ...(concurrency !== undefined ? { concurrency } : {}), byMode }
  } catch {
    return { byMode: {} }
  }
}

function writeConcurrentMemory(state: ConcurrentMemoryState): void {
  const storage = storageOf()
  if (!storage) return
  try {
    storage.setItem(CONCURRENT_MEMORY_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Best-effort local persistence; ignore quota or restricted storage errors.
  }
}

export function rememberConcurrentGeneration(mode: ConcurrentMemoryMode, generation: Partial<GenerationData>): void {
  const fields = pickMemoryFields(generation)
  if (!Object.keys(fields).length) return
  const current = readConcurrentMemory()
  writeConcurrentMemory({
    ...current,
    lastMode: mode,
    byMode: {
      ...current.byMode,
      [mode]: { ...(current.byMode[mode] ?? {}), ...fields },
    },
  })
}

export function rememberConcurrentMode(mode: ConcurrentMemoryMode): void {
  const current = readConcurrentMemory()
  writeConcurrentMemory({ ...current, lastMode: mode })
}

export function rememberConcurrentConcurrency(concurrency: number): void {
  if (!Number.isFinite(concurrency) || concurrency < 0) return
  const current = readConcurrentMemory()
  writeConcurrentMemory({ ...current, concurrency: Math.floor(concurrency) })
}

export function clearConcurrentMemoryForTests(): void {
  const storage = storageOf()
  if (!storage) return
  try { storage.removeItem(CONCURRENT_MEMORY_STORAGE_KEY) } catch { /* ignore */ }
}

function isMemorizedModelValid(
  mode: ConcurrentMemoryMode,
  mem: ConcurrentModeMemory,
  enabledChannels?: readonly Channel[],
): boolean {
  const channelId = typeof mem.channelId === 'string' ? mem.channelId.trim() : ''
  const model = typeof mem.model === 'string' ? mem.model.trim() : ''
  if (!channelId && !model) return true
  if (mem.source === 'web' || channelId.startsWith('web:') || model.startsWith('web:')) {
    const parsed = parseWebModelId(model)
    if (!parsed) return false
    const site = defaultWebChannels().find((s) => s.id === parsed.siteId)
    return Boolean(site && findWebChannelModel(site, parsed.modelId))
  }
  if (!enabledChannels) return true
  if (!channelId || !model) return false
  const wantedCategory = mode === 'text' ? 'chat' : mode
  const ch = enabledChannels.find((c) => c.enabled && c.id === channelId)
  if (!ch) return false
  return ch.models.some((m) => m.id === model && m.category === wantedCategory)
}

export function resolveConcurrentGenerationForMode(
  mode: ConcurrentMemoryMode,
  enabledChannels?: readonly Channel[],
): GenerationData {
  const base: GenerationData = {
    ...generationSpec.createDefaultData(),
    mode: mode === 'video' ? 'video' : 'image',
  }
  const mem = readConcurrentMemory().byMode[mode]
  if (!mem) return base
  if (!isMemorizedModelValid(mode, mem, enabledChannels)) return base
  return { ...base, ...mem, mode: mode === 'video' ? 'video' : 'image' }
}

export function initialConcurrentData(
  enabledChannels?: readonly Channel[],
  overrides?: Partial<ConcurrentData>,
): ConcurrentData {
  const base = concurrentSpec.createDefaultData()
  const state = readConcurrentMemory()
  const mode: ConcurrentMemoryMode = overrides?.mode ?? state.lastMode ?? base.mode
  const concurrency = overrides?.concurrency ?? state.concurrency ?? base.concurrency
  const generation = overrides?.generation ?? resolveConcurrentGenerationForMode(mode, enabledChannels)
  return { ...base, ...overrides, mode, concurrency, generation }
}
