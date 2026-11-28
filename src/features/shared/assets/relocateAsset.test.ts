import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearFreshAssets, freshAssetOf } from '../../../platform/freshAssets'
import type { PlatformKit } from '../../../platform/ports'
import {
  acceptForAssetMime,
  relocateMissingAsset,
  subscribeAssetRelocated,
} from './relocateAsset'

function makePlatform(overrides: Partial<PlatformKit> = {}): PlatformKit {
  const put = vi.fn(async () => {})
  const write = vi.fn(async () => {})
  return {
    storage: {
      put,
      query: vi.fn(async () => []),
      delete: vi.fn(async () => {}),
    } as unknown as PlatformKit['storage'],
    files: {
      pickFile: vi.fn(async () => null),
      saveFile: vi.fn(async () => {}),
      saveFromUrl: vi.fn(async () => 'saved' as const),
    },
    assetFolder: {
      supported: () => true,
      current: () => ({ name: 'MyAssets' }),
      pick: vi.fn(async () => null),
      has: vi.fn(async () => false),
      read: vi.fn(async () => null),
      write,
      list: vi.fn(async () => []),
    },
    logger: { log: vi.fn() },
    ...overrides,
  } as PlatformKit
}

afterEach(() => {
  clearFreshAssets()
})

describe('relocateMissingAsset (#196 / #211)', () => {
  it('picks an appropriate accept filter from the asset mime hint', () => {
    expect(acceptForAssetMime('image/png')).toBe('image/*')
    expect(acceptForAssetMime('video/mp4')).toBe('video/*')
    expect(acceptForAssetMime('audio/mpeg')).toBe('audio/*')
    expect(acceptForAssetMime(null)).toBe('image/*,video/*,audio/*')
  })

  it('returns cancelled without touching storage when user closes file dialog', async () => {
    const platform = makePlatform()
    const result = await relocateMissingAsset(platform, {
      hash: 'hash-missing-1',
      mimeHint: 'image/png',
    })
    expect(result).toEqual({ status: 'cancelled' })
    expect(platform.storage.put).not.toHaveBeenCalled()
  })

  it('writes bytes back to assets, mirrors to folder, caches fresh blob, and notifies subscribers', async () => {
    const blob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })
    const platform = makePlatform({
      files: {
        pickFile: vi.fn(async () => ({
          name: 'restored.png',
          size: blob.size,
          mime: 'image/png',
          blob,
        })),
        saveFile: vi.fn(async () => {}),
        saveFromUrl: vi.fn(async () => 'saved' as const),
      },
    })
    const notified = vi.fn()
    const unsubscribe = subscribeAssetRelocated('hash-missing-2', notified)

    const result = await relocateMissingAsset(platform, {
      hash: 'hash-missing-2',
      mimeHint: 'image/png',
    })
    unsubscribe()

    expect(result).toEqual({
      status: 'relocated',
      fileName: 'restored.png',
      mime: 'image/png',
    })
    expect(platform.storage.put).toHaveBeenCalledWith(
      'assets',
      expect.objectContaining({
        id: 'hash-missing-2',
        mime: 'image/png',
      }),
    )
    expect(platform.assetFolder?.write).toHaveBeenCalledWith('hash-missing-2.png', blob)
    expect(freshAssetOf('hash-missing-2')).toBe(blob)
    expect(notified).toHaveBeenCalledTimes(1)
  })

  it('rejects empty files instead of writing corrupt zero-byte rows', async () => {
    const emptyBlob = new Blob([], { type: 'image/png' })
    const platform = makePlatform({
      files: {
        pickFile: vi.fn(async () => ({
          name: 'empty.png',
          size: 0,
          mime: 'image/png',
          blob: emptyBlob,
        })),
        saveFile: vi.fn(async () => {}),
        saveFromUrl: vi.fn(async () => 'saved' as const),
      },
    })
    const result = await relocateMissingAsset(platform, { hash: 'hash-empty' })
    expect(result).toEqual({ status: 'failed', reason: '所选文件为空' })
    expect(platform.storage.put).not.toHaveBeenCalled()
  })
})
