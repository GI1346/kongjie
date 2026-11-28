import { describe, expect, it, vi } from 'vitest'
import { createMemoryPlatform } from '../../platform/memory'
import { createWebChannelStore, subscribeWebChannels } from './webChannelStore'

describe('webChannelStore', () => {
  it('读取默认目录、切换启用状态并广播更新', async () => {
    const store = createWebChannelStore(createMemoryPlatform().storage)
    const initial = await store.load()
    expect(initial.find((s) => s.id === 'flow')?.enabled).toBe(true)

    const hit = vi.fn()
    const off = subscribeWebChannels(hit)
    const updated = await store.toggleSite('flow', false)
    expect(updated.find((s) => s.id === 'flow')?.enabled).toBe(false)
    expect((await store.load()).find((s) => s.id === 'flow')?.enabled).toBe(false)
    expect(hit).toHaveBeenCalledTimes(1)
    off()
  })
})
