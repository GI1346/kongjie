import { describe, expect, it } from 'vitest'
import {
  classifyDataDirSwitchTarget,
  formatBytes,
  rootKindLabel,
  storageUsagePercent,
} from './StoragePanel'

describe('StoragePanel helpers', () => {
  it('formats storage sizes without inventing precision', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1024)).toBe('1 KB')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(10 * 1024 * 1024)).toBe('10 MB')
  })

  it('returns a bounded percentage only when quota is real', () => {
    expect(storageUsagePercent(null)).toBeNull()
    expect(storageUsagePercent({ used: 10, quota: 0 })).toBeNull()
    expect(storageUsagePercent({ used: 25, quota: 100 })).toBe(25)
    expect(storageUsagePercent({ used: 120, quota: 100 })).toBe(100)
    expect(storageUsagePercent({ used: 1, quota: 3 })).toBe(33.3)
  })

  it('labels every resource-root state without pretending partial data is usable', () => {
    expect(
      rootKindLabel({ path: 'D:/data', kind: 'v2', ready: true }),
    ).toBe('V2')
    expect(
      rootKindLabel({ path: 'D:/data', kind: 'partial', ready: false }),
    ).toBe('迁移未完成')
    expect(
      rootKindLabel({ path: 'D:/data', kind: 'unknown', ready: false }),
    ).toBe('不可用')
  })

  it('classifies directory switch targets: existing ready V2 switches without copying, empty moves, invalid rejects (#516)', () => {
    expect(
      classifyDataDirSwitchTarget(
        { path: 'D:/data-a', kind: 'v2', ready: true },
        'D:/data-a',
        'D:/data-a',
      ),
    ).toEqual({ ok: false, reason: '当前已经使用这个资源目录' })

    expect(
      classifyDataDirSwitchTarget(
        { path: 'D:/data-b', kind: 'v2', ready: true },
        'D:/data-b',
        'D:/data-a',
      ),
    ).toEqual({ ok: true, mode: 'switch' })

    expect(
      classifyDataDirSwitchTarget(
        { path: 'D:/data-empty', kind: 'empty', ready: false },
        'D:/data-empty',
        'D:/data-a',
      ),
    ).toEqual({ ok: true, mode: 'move' })

    expect(
      classifyDataDirSwitchTarget(
        { path: 'D:/data-bad', kind: 'partial', ready: false, reason: '目录缺少清单文件' },
        'D:/data-bad',
        'D:/data-a',
      ),
    ).toEqual({ ok: false, reason: '目录缺少清单文件' })
  })
})
