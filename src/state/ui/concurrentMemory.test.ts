import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAllSpecs } from '../../domain/canvas/nodeSpecs'
import type { ConcurrentData } from '../../domain/canvas/table/concurrentModel'
import { emptyTable } from '../../domain/canvas/table/tableModel'
import type { Channel } from '../../domain/project/channel'
import { resolveDefaults } from '../../features/canvas/createNodeWithDefaults'
import { connectConcurrentCommands } from '../../features/canvas/execution/tableGraphCommands'
import { createMemoryPlatform } from '../../platform/memory'
import type { ChannelStore } from '../channel/channelStore'
import { createCanvasStore } from '../workbenches/canvas/store'
import {
  clearConcurrentMemoryForTests,
  initialConcurrentData,
  rememberConcurrentConcurrency,
  rememberConcurrentGeneration,
  rememberConcurrentMode,
  resolveConcurrentGenerationForMode,
} from './concurrentMemory'

registerAllSpecs()

function fakeStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() { return map.size },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => { map.delete(key) },
    setItem: (key: string, value: string) => { map.set(key, value) },
  }
}

const makeChannel = (over: Partial<Channel> & { id: string }): Channel => ({
  name: over.id,
  protocol: '65536-task',
  baseUrl: 'https://task.65536.space',
  credentialRef: 'ref',
  enabled: true,
  priority: 1,
  weight: 1,
  models: [
    { id: 'gemini-nano-banana-3', category: 'image', inputTypes: ['text', 'image'] },
    { id: 'veo-3', category: 'video', inputTypes: ['text', 'image'] },
    { id: 'gemini-2.5-pro', category: 'chat', inputTypes: ['text'] },
  ],
  credentialGroups: [],
  ...over,
} as unknown as Channel)

beforeEach(() => {
  vi.stubGlobal('localStorage', fakeStorage())
  clearConcurrentMemoryForTests()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('concurrentMemory', () => {
  it('修改并发节点 image 参数后，菜单新建与多维表格连接新建均自动继承记忆', async () => {
    const ch = makeChannel({ id: 'ch_builtin_65536_task' })
    rememberConcurrentGeneration('image', {
      source: 'api',
      channelId: ch.id,
      model: 'gemini-nano-banana-3',
      ratio: '16:9',
      resolution: '8k',
      background: 'transparent',
      thinkingLevel: 'high',
      includeThoughts: true,
      outputMode: 'svg_layer',
    })
    rememberConcurrentConcurrency(4)

    // 1. 菜单新建（createNodeWithDefaults / resolveDefaults）
    const channels = { enabledChannels: () => [ch] } as unknown as ChannelStore
    const resolved = await resolveDefaults({ channels, type: 'concurrent' }) as unknown as ConcurrentData
    expect(resolved.mode).toBe('image')
    expect(resolved.concurrency).toBe(4)
    expect(resolved.generation).toMatchObject({
      channelId: ch.id,
      model: 'gemini-nano-banana-3',
      ratio: '16:9',
      resolution: '8k',
      background: 'transparent',
      thinkingLevel: 'high',
      includeThoughts: true,
      outputMode: 'svg_layer',
    })

    // 2. 多维表格「连接并发节点」自动继承
    const store = createCanvasStore({ projectId: 'p', platform: createMemoryPlatform() })
    store.dispatch({ kind: 'node.create', id: 'tbl', projectId: 'p', type: 'table', at: { x: 0, y: 0 }, data: { ...emptyTable() } })
    const tbl = store.getSnapshot().nodes[0]!
    const connected = connectConcurrentCommands(store.getSnapshot(), tbl, [ch])
    for (const cmd of connected.commands) store.dispatch(cmd)
    const created = store.getSnapshot().nodes.find((n) => n.id === connected.id)!
    expect((created.data as ConcurrentData).generation).toMatchObject({
      channelId: ch.id,
      model: 'gemini-nano-banana-3',
      ratio: '16:9',
      resolution: '8k',
      outputMode: 'svg_layer',
    })
  })

  it('image 与 video / text 模态记忆互不干扰，切模态自动带出各自记忆', () => {
    const ch = makeChannel({ id: 'ch_builtin_65536_task' })
    rememberConcurrentGeneration('image', {
      channelId: ch.id,
      model: 'gemini-nano-banana-3',
      ratio: '3:4',
      resolution: '4k',
    })
    rememberConcurrentGeneration('video', {
      channelId: ch.id,
      model: 'veo-3',
      ratio: '16:9',
      size: '1080p',
      durationSec: 8,
    })
    rememberConcurrentGeneration('text', {
      channelId: ch.id,
      model: 'gemini-2.5-pro',
    })

    const img = resolveConcurrentGenerationForMode('image', [ch])
    const vid = resolveConcurrentGenerationForMode('video', [ch])
    const txt = resolveConcurrentGenerationForMode('text', [ch])

    expect(img).toMatchObject({ channelId: ch.id, model: 'gemini-nano-banana-3', ratio: '3:4', resolution: '4k', mode: 'image' })
    expect(vid).toMatchObject({ channelId: ch.id, model: 'veo-3', ratio: '16:9', size: '1080p', durationSec: 8, mode: 'video' })
    expect(txt).toMatchObject({ channelId: ch.id, model: 'gemini-2.5-pro' })

    // 切回 image 模式后，新建并发节点默认落到 image 模态
    rememberConcurrentMode('image')
    expect(initialConcurrentData([ch]).mode).toBe('image')
    expect(initialConcurrentData([ch]).generation.model).toBe('gemini-nano-banana-3')
  })

  it('安全兜底：记忆的渠道已删除或禁用、或模型已取消勾选时自动回退系统默认值，且不覆盖已有旧并发节点', () => {
    const ch = makeChannel({ id: 'ch_deleted' })
    rememberConcurrentGeneration('image', {
      channelId: ch.id,
      model: 'gemini-nano-banana-3',
      ratio: '21:9',
      resolution: '8k',
      outputMode: 'svg_layer',
    })

    // 1. 渠道被禁用或删除 -> 回退系统默认（清空失效 model / channelId 与专属参数）
    const disabledCh = makeChannel({ id: 'ch_deleted', enabled: false })
    const fallbackDisabled = resolveConcurrentGenerationForMode('image', [disabledCh])
    expect(fallbackDisabled.channelId).toBe('')
    expect(fallbackDisabled.model).toBe('')
    expect(fallbackDisabled.outputMode).toBeUndefined()

    const fallbackMissing = resolveConcurrentGenerationForMode('image', [])
    expect(fallbackMissing.channelId).toBe('')
    expect(fallbackMissing.model).toBe('')

    // 2. 已有旧并发节点不会被新记忆覆盖
    const activeCh = makeChannel({ id: 'ch_active' })
    const store = createCanvasStore({ projectId: 'p', platform: createMemoryPlatform() })
    store.dispatch({ kind: 'node.create', id: 'tbl', projectId: 'p', type: 'table', at: { x: 0, y: 0 }, data: { ...emptyTable() } })
    store.dispatch({
      kind: 'node.create',
      id: 'old-concurrent',
      projectId: 'p',
      type: 'concurrent',
      at: { x: 400, y: 0 },
      data: {
        mode: 'image',
        concurrency: 2,
        range: 'all',
        startRow: 1,
        generation: { mode: 'image', channelId: 'legacy-ch', model: 'legacy-model', ratio: '1:1', prompt: '', thumbOrder: [], upstreamHidden: [] },
      },
    })
    store.dispatch({ kind: 'edge.connect', source: 'tbl', target: 'old-concurrent' })

    rememberConcurrentGeneration('image', { channelId: activeCh.id, model: 'gemini-nano-banana-3', ratio: '16:9' })
    const tbl = store.getSnapshot().nodes.find((n) => n.id === 'tbl')!
    const reconnect = connectConcurrentCommands(store.getSnapshot(), tbl, [activeCh])
    for (const cmd of reconnect.commands) store.dispatch(cmd)
    const oldNode = store.getSnapshot().nodes.find((n) => n.id === 'old-concurrent')!
    expect((oldNode.data as ConcurrentData).generation).toMatchObject({
      channelId: 'legacy-ch',
      model: 'legacy-model',
      ratio: '1:1',
    })
  })
})
