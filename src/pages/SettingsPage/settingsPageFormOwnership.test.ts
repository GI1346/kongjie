import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChannelStoreContext } from '../../app/providers/ChannelStoreProvider'
import { PlatformProvider } from '../../app/providers/PlatformProvider'
import { createMemoryPlatform } from '../../platform/memory'
import { createChannelStore } from '../../state/channel/channelStore'
import { SettingsPage } from './SettingsPage'

const chatId = 'ch_builtin_65536_chat'
const taskId = 'ch_builtin_65536_task'
const taskUrl = 'https://task.65536.space'

afterEach(() => vi.unstubAllGlobals())

describe('设置页渠道表单归属', () => {
  it('旧地址失焦后点击任务渠道：只保存旧渠道，延迟回执也不会改写任务表单', async () => {
    vi.stubGlobal('window', { location: { search: `?channel=${chatId}` }, innerWidth: 1440, innerHeight: 900, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const platform = createMemoryPlatform()
    const store = createChannelStore(platform)
    await store.load()
    const save = store.update
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const update = vi.spyOn(store, 'update').mockImplementation(async (id, patch) => {
      await gate
      return save(id, patch)
    })
    let renderer!: TestRenderer.ReactTestRenderer
    try {
      await act(async () => { renderer = TestRenderer.create(h(PlatformProvider, { runtime: 'memory', create: () => platform },
        h(ChannelStoreContext.Provider, { value: store }, h(SettingsPage)))) })
      const address = () => renderer.root.findByProps({ 'data-settings-baseurl': true })
      const taskButton = renderer.root.findByProps({ 'data-channel-id': taskId })
        .findAllByType('button').find((button) => button.props.children !== undefined && typeof button.props.onClick === 'function')!
      act(() => { address().props.onChange({ target: { value: 'https://api-cn-1.65536.space' } }) })
      act(() => { taskButton.props.onPointerDown?.({ button: 0 }) })
      act(() => { address().props.onBlur() })
      act(() => { taskButton.props.onClick() })
      expect(address().props.value).toBe(taskUrl)
      await act(async () => { release(); await Promise.resolve() })
      expect(update).toHaveBeenCalledTimes(1)
      expect(update).toHaveBeenCalledWith(chatId, expect.objectContaining({ baseUrl: 'https://api-cn-1.65536.space' }))
      expect(address().props.value).toBe(taskUrl)
      expect(store.getState().channels.find((channel) => channel.id === taskId)).toMatchObject({ name: '65536 · 任务', baseUrl: taskUrl })
    } finally { if (renderer) act(() => renderer.unmount()) }
  })
})
