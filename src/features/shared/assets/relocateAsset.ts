import { assetFileName } from '../../../domain/shared/assetLocation'
import { rememberFreshAsset } from '../../../platform/freshAssets'
import type { PlatformKit } from '../../../platform/ports'

export type RelocateAssetResult =
  | { status: 'relocated'; fileName: string; mime: string }
  | { status: 'cancelled' }
  | { status: 'failed'; reason: string }

const listeners = new Map<string, Set<() => void>>()

/** 订阅某 hash 的素材重定位完成事件，供 `useAssetMeta` 立即重读，无需整页刷新。 */
export function subscribeAssetRelocated(hash: string, listener: () => void): () => void {
  let set = listeners.get(hash)
  if (!set) {
    set = new Set()
    listeners.set(hash, set)
  }
  set.add(listener)
  return () => {
    const current = listeners.get(hash)
    if (!current) return
    current.delete(listener)
    if (current.size === 0) listeners.delete(hash)
  }
}

export function notifyAssetRelocated(hash: string): void {
  const set = listeners.get(hash)
  if (!set) return
  for (const listener of [...set]) {
    listener()
  }
}

export function acceptForAssetMime(mime?: string | null): string {
  const lower = (mime ?? '').toLowerCase()
  if (lower.startsWith('image/')) return 'image/*'
  if (lower.startsWith('video/')) return 'video/*'
  if (lower.startsWith('audio/')) return 'audio/*'
  return 'image/*,video/*,audio/*'
}

/**
 * 一键重定位缺失素材（对账 #196 / #211）：
 * 让用户从本机重新选中对应文件，把字节写回原 `hash` 的 `assets` 行并同步镜像到已授权素材目录，
 * 随后广播重定位事件，让素材库卡片、详情灯箱与画布节点同时恢复显示。
 */
export async function relocateMissingAsset(
  platform: PlatformKit,
  input: { hash: string; mimeHint?: string | null },
): Promise<RelocateAssetResult> {
  try {
    const picked = await platform.files.pickFile(acceptForAssetMime(input.mimeHint))
    if (!picked) return { status: 'cancelled' }

    const buffer = await picked.blob.arrayBuffer()
    const bytes = new Uint8Array(buffer)
    if (bytes.length === 0) {
      return { status: 'failed', reason: '所选文件为空' }
    }

    const mime = picked.mime || input.mimeHint || 'application/octet-stream'
    await platform.storage.put('assets', {
      id: input.hash,
      mime,
      bytes,
      createdAt: Date.now(),
    })

    const folder = platform.assetFolder
    if (folder?.current()) {
      try {
        await folder.write(assetFileName(input.hash, mime), picked.blob)
      } catch (error) {
        platform.logger.log('warn', '[assetRelocate] 同步镜像到素材目录失败', {
          hash: input.hash,
          error: String(error),
        })
      }
    }

    rememberFreshAsset(input.hash, picked.blob)
    notifyAssetRelocated(input.hash)
    return { status: 'relocated', fileName: picked.name, mime }
  } catch (error) {
    return {
      status: 'failed',
      reason: error instanceof Error ? error.message : String(error),
    }
  }
}
