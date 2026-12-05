import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { describe, expect, it, vi } from 'vitest'
import { ChannelStoreContext } from '../../../app/providers/ChannelStoreProvider'
import { createMemoryPlatform } from '../../../platform/memory'
import { createChannelStore } from '../../../state/channel/channelStore'
import { SettingsModelsView } from './SettingsModelsView'

const id = 'gpt-image-2.6-sunburst-native'
const noop = () => {}

describe('已勾选模型的显示名', () => {
  it('Enter、失焦、Esc 按预期操作，模型芯片始终保留原始 ID', async () => {
    const store = createChannelStore(createMemoryPlatform(), { seedBuiltins: false })
    const save = vi.spyOn(store, 'setModelDisplayName')
    let renderer!: TestRenderer.ReactTestRenderer
    act(() => { renderer = TestRenderer.create(h(ChannelStoreContext.Provider, { value: store }, h(SettingsModelsView, {
      busy: false, activeGroup: null, activeModelCache: [],
      selectedGroups: [{ category: 'image', label: '生图', models: [{ id }] }],
      panelOpen: false, draftCategory: 'all', draftChecked: new Set<string>(), draftList: [],
      onRefresh: noop, onOpenPanel: noop, onClosePanel: noop, onDraftCategoryChange: noop,
      onToggleDraft: noop, onModelCategoryChange: noop, onDropSelectedModel: noop,
      onApplyDraft: noop, onSaveModelDisplayName: store.setModelDisplayName,
    }))) })
    try {
      const button = () => renderer.root.findByProps({ 'data-model-display-edit': id })
      const input = () => renderer.root.findByProps({ 'data-model-display-input': id })
      const chip = () => renderer.root.findByProps({ 'data-model-id': id })
      const keyEvent = (key: string, value: string) => ({ key, currentTarget: { value }, nativeEvent: {}, preventDefault: noop, stopPropagation: noop })
      act(() => button().props.onClick())
      const firstEditor = input()
      await act(async () => {
        firstEditor.props.onKeyDown(keyEvent('Enter', ' 插画 '))
        firstEditor.props.onBlur({ currentTarget: { value: ' 插画 ' } })
      })
      expect(save).toHaveBeenCalledTimes(1)
      expect(save).toHaveBeenLastCalledWith(id, ' 插画 ')
      expect(chip().props.title).toBe(id)
      expect(chip().findAllByType('span').some((node) => node.props.children === '插画')).toBe(true)
      act(() => button().props.onClick())
      const cancelled = input()
      act(() => { cancelled.props.onKeyDown(keyEvent('Escape', '不应保存')); cancelled.props.onBlur({ currentTarget: { value: '不应保存' } }) })
      expect(save).toHaveBeenCalledTimes(1)
      act(() => button().props.onClick())
      await act(async () => input().props.onBlur({ currentTarget: { value: '' } }))
      expect(chip().findAllByType('span').some((node) => node.props.children === id)).toBe(true)
    } finally { act(() => renderer.unmount()) }
  })
})
