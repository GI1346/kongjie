import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryStorage } from '../../../platform/memory'
import {
  FLOW_EDGE_OPTIONS,
  FLOW_EDGE_TYPES,
  FLOW_NODE_TYPES,
  sameFlowViewport,
  shouldSyncStoreViewport,
} from './flowSurfaceViewport'
import {
  createDebouncedViewportSaver,
  parseSavedViewport,
  readLocalSavedViewport,
  readProjectSavedViewport,
  viewportStorageKey,
  writeLocalSavedViewport,
  writeProjectSavedViewport,
} from './flowViewportPersistence'

describe('FlowSurface 视口同步', () => {
  it('小于 0.01 的抖动不触发双向同步', () => {
    const base = { x: 12, y: -8, zoom: 1.25 }
    expect(sameFlowViewport(base, { x: 12.004, y: -8.002, zoom: 1.251 })).toBe(true)
    expect(shouldSyncStoreViewport(base, { x: 12.004, y: -8.002, zoom: 1.251 })).toBe(false)
  })

  it('平移和缩放超过阈值都需要回写 store', () => {
    const base = { x: 12, y: -8, zoom: 1.25 }
    expect(shouldSyncStoreViewport(base, { ...base, x: 12.02 })).toBe(true)
    expect(shouldSyncStoreViewport(base, { ...base, zoom: 1.27 })).toBe(true)
  })

  it('节点 / 连线类型与默认边配置保持装配常量', () => {
    expect(FLOW_NODE_TYPES).toEqual({ qh: 'qh' })
    expect(FLOW_EDGE_TYPES).toEqual({ qh: 'qh' })
    expect(FLOW_EDGE_OPTIONS).toEqual({ type: 'default' })
  })
})

describe('FlowSurface 视口持久化与恢复', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) },
      removeItem: (k: string) => { store.delete(k) },
      clear: () => { store.clear() },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('校验已保存视口：仅接受有限数字且 zoom > 0', () => {
    expect(parseSavedViewport({ x: -120, y: 45.5, zoom: 0.75 })).toEqual({ x: -120, y: 45.5, zoom: 0.75 })
    expect(parseSavedViewport({ x: 0, y: 0, zoom: 0 })).toBeNull()
    expect(parseSavedViewport({ x: Number.NaN, y: 0, zoom: 1 })).toBeNull()
    expect(parseSavedViewport({ x: 0, y: Number.POSITIVE_INFINITY, zoom: 1 })).toBeNull()
    expect(parseSavedViewport(null)).toBeNull()
  })

  it('按 projectId 写入/读取 localStorage 与项目记录，且绝不改写 updatedAt', async () => {
    const storage = createMemoryStorage()
    await storage.open()
    const createdAt = 1_700_000_000_000
    const updatedAt = 1_700_000_123_456
    await storage.put('projects', {
      id: 'proj-vp-1',
      workbench: 'canvas',
      name: '视口测试项目',
      createdAt,
      updatedAt,
      extra: { source: 'recent' },
    } as never)

    const saved = { x: -340, y: 180, zoom: 0.85 }
    await writeProjectSavedViewport(storage, 'proj-vp-1', saved)

    expect(viewportStorageKey('proj-vp-1')).toBe('kongjie:viewport:proj-vp-1')
    expect(viewportStorageKey('demo')).toBeNull()
    expect(readLocalSavedViewport('proj-vp-1')).toEqual(saved)
    expect(await readProjectSavedViewport(storage, 'proj-vp-1')).toEqual(saved)

    const rows = (await storage.query('projects', { id: 'proj-vp-1' } as never)) as unknown as Array<{ updatedAt: number; extra?: Record<string, unknown> }>
    expect(rows[0]?.updatedAt).toBe(updatedAt)
    expect(rows[0]?.extra).toMatchObject({ source: 'recent', viewport: saved })

    // 即使清空 localStorage，也能从项目记录回读
    if (typeof localStorage !== 'undefined') localStorage.clear()
    expect(await readProjectSavedViewport(storage, 'proj-vp-1')).toEqual(saved)
    // demo 项目不写入
    expect(writeLocalSavedViewport('demo', saved)).toBe(false)
  })

  it('onMoveEnd 轻防抖合并高频平移，切页/卸载 flush 立即同步刷盘', () => {
    vi.useFakeTimers()
    const saved: Array<{ x: number; y: number; zoom: number }> = []
    const saver = createDebouncedViewportSaver((vp) => saved.push(vp), 150)

    saver.schedule({ x: 10, y: 20, zoom: 1 })
    saver.schedule({ x: 30, y: 40, zoom: 1.2 })
    expect(saved).toHaveLength(0)

    vi.advanceTimersByTime(150)
    expect(saved).toEqual([{ x: 30, y: 40, zoom: 1.2 }])

    saver.schedule({ x: 50, y: 60, zoom: 1.5 })
    saver.flush()
    expect(saved).toEqual([
      { x: 30, y: 40, zoom: 1.2 },
      { x: 50, y: 60, zoom: 1.5 },
    ])
  })
})
