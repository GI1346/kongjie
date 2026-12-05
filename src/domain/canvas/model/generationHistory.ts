import { assetNodeSize } from '../layout/assetNodeSize'
import type { GenerationData, GenerationHistoryItem } from './node'

export const MAX_GENERATION_HISTORY = 10

/** Keep the current asset when an older node receives its first recorded result. */
export function recordGenerationVersion(data: Partial<GenerationData>, version: GenerationHistoryItem) {
  const history = Array.isArray(data.generationHistory) ? data.generationHistory : []
  const previous = !history.length && data.assetHash && data.assetOrigin !== 'upload' ? [{
    id: `initial:${data.assetHash}`, assetHash: data.assetHash, assetMime: data.assetMime,
    naturalSize: data.naturalSize, prompt: data.lastRunPrompt || data.prompt, model: data.model,
    createdAt: 0,
  }] : []
  const generationHistory = [...previous, ...history, version].slice(-MAX_GENERATION_HISTORY)
  return { generationHistory, activeHistoryIndex: generationHistory.length - 1 }
}

/** Select media without changing the editable prompt, model or request parameters. */
export function selectGenerationVersion(data: GenerationData, index: number) {
  const version = Number.isInteger(index) && Array.isArray(data.generationHistory) ? data.generationHistory[index] : undefined
  if (!version?.assetHash) return null
  return {
    patch: {
      assetHash: version.assetHash, assetMime: version.assetMime, naturalSize: version.naturalSize,
      thumbOrder: [version.assetHash], assetOrigin: 'generated' as const, activeHistoryIndex: index,
    },
    size: assetNodeSize(version.naturalSize),
  }
}
