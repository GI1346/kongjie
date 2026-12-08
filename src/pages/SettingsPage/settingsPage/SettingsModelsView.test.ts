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

  it('选择模型面板按供应商分组并支持关键词搜索（如 gpt-2.5）与供应商筛选', () => {
    const store = createChannelStore(createMemoryPlatform(), { seedBuiltins: false })
    const draftList = [
      { id: 'gpt-2.5-preview', category: 'chat' as const, inputTypes: ['text' as const] },
      { id: 'gpt-4o', category: 'chat' as const, inputTypes: ['text' as const] },
      { id: 'gemini-2.5-pro', category: 'chat' as const, inputTypes: ['text' as const] },
      { id: 'claude-sonnet-4', category: 'chat' as const, inputTypes: ['text' as const] },
    ]
    let renderer!: TestRenderer.ReactTestRenderer
    act(() => { renderer = TestRenderer.create(h(ChannelStoreContext.Provider, { value: store }, h(SettingsModelsView, {
      busy: false, activeGroup: null, activeModelCache: draftList,
      selectedGroups: [],
      panelOpen: true, draftCategory: 'all', draftChecked: new Set<string>(['gpt-2.5-preview']), draftList,
      onRefresh: noop, onOpenPanel: noop, onClosePanel: noop, onDraftCategoryChange: noop,
      onToggleDraft: noop, onModelCategoryChange: noop, onDropSelectedModel: noop,
      onApplyDraft: noop, onSaveModelDisplayName: store.setModelDisplayName,
    }))) })
    try {
      const groups = () => renderer.root.findAll((node) => Boolean(node.props['data-model-vendor-group'])).map((node) => node.props['data-model-vendor-group'])
      expect(groups()).toEqual(['openai', 'google', 'anthropic'])

      const search = renderer.root.findByProps({ 'data-model-search': true })
      act(() => search.props.onChange({ target: { value: 'gpt-2.5' } }))
      const matched = renderer.root.findAll((node) => Boolean(node.props['data-model-option'])).map((node) => node.props['data-model-option'])
      expect(matched).toEqual(['gpt-2.5-preview'])

      act(() => search.props.onChange({ target: { value: '' } }))
      const googlePill = renderer.root.findByProps({ 'data-model-vendor-pill': 'google' })
      act(() => googlePill.props.onClick())
      expect(groups()).toEqual(['google'])
    } finally { act(() => renderer.unmount()) }
  })
})
