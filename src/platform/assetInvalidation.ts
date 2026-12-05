import { forgetFreshAsset, clearFreshAssets } from './freshAssets'

const listeners = new Map<string, Set<() => void>>()
export function subscribeAssetInvalidation(hash: string, listener: () => void): () => void {
  const group = listeners.get(hash) ?? new Set<() => void>()
  group.add(listener); listeners.set(hash, group)
  return () => { group.delete(listener); if (!group.size) listeners.delete(hash) }
}
export function invalidateAssets(hashes?: readonly string[]): void {
  if (!hashes) clearFreshAssets()
  for (const hash of hashes ?? [...listeners.keys()]) {
    forgetFreshAsset(hash)
    for (const listener of [...(listeners.get(hash) ?? [])]) listener()
  }
}
