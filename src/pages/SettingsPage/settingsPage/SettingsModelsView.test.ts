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

  it('全部折叠/全部展开真实生效，且单供应商 25 模型全部渲染不截断', () => {
    const store = createChannelStore(createMemoryPlatform(), { seedBuiltins: false })
    const openai25 = Array.from({ length: 25 }, (_, i) => ({
      id: `gpt-image-${i + 1}`,
      category: 'image' as const,
      inputTypes: ['text' as const],
    }))
    const google3 = Array.from({ length: 3 }, (_, i) => ({
      id: `gemini-2.5-image-${i + 1}`,
      category: 'image' as const,
      inputTypes: ['text' as const],
    }))
    const draftList = [...openai25, ...google3]
    const toggled: Array<[string, boolean]> = []
    let renderer!: TestRenderer.ReactTestRenderer
    act(() => { renderer = TestRenderer.create(h(ChannelStoreContext.Provider, { value: store }, h(SettingsModelsView, {
      busy: false, activeGroup: null, activeModelCache: draftList,
      selectedGroups: [],
      panelOpen: true, draftCategory: 'image', draftChecked: new Set<string>(['gpt-image-1']), draftList,
      onRefresh: noop, onOpenPanel: noop, onClosePanel: noop, onDraftCategoryChange: noop,
      onToggleDraft: (modelId, checked) => toggled.push([modelId, checked]),
      onModelCategoryChange: noop, onDropSelectedModel: noop,
      onApplyDraft: noop, onSaveModelDisplayName: store.setModelDisplayName,
    }))) })
    try {
      const options = () => renderer.root.findAll((n) => Boolean(n.props['data-model-option']))
      expect(options()).toHaveLength(28)

      // 全部折叠必须真正收起所有分组
      const collapseAll = renderer.root.findByProps({ 'data-model-collapse-all': true })
      act(() => collapseAll.props.onClick())
      expect(options()).toHaveLength(0)

      // 全部展开必须恢复所有模型
      const expandAll = renderer.root.findByProps({ 'data-model-expand-all': true })
      act(() => expandAll.props.onClick())
      expect(options()).toHaveLength(28)

      // 搜索后仍允许用户手动折叠单个分组（无 forceExpand 锁死）
      const search = renderer.root.findByProps({ 'data-model-search': true })
      act(() => search.props.onChange({ target: { value: 'image' } }))
      const toggleOpenAI = renderer.root.findByProps({ 'data-vendor-toggle': 'openai' })
      act(() => toggleOpenAI.props.onClick())
      expect(options()).toHaveLength(3)

      // 切换到 OpenAI 单供应商平铺视图，25 个模型全部可见且支持全选当前
      act(() => search.props.onChange({ target: { value: '' } }))
      const openaiRail = renderer.root.findByProps({ 'data-model-vendor-pill': 'openai' })
      act(() => openaiRail.props.onClick())
      expect(options()).toHaveLength(25)
      const selectAll = renderer.root.findByProps({ 'data-vendor-select-all': 'openai' })
      act(() => selectAll.props.onClick())
      expect(toggled).toHaveLength(24)
    } finally { act(() => renderer.unmount()) }
  })

  it('超大中转站(>120)默认折叠未勾选分组且大分组支持渐进展开', () => {
    const store = createChannelStore(createMemoryPlatform(), { seedBuiltins: false })
    const openai100 = Array.from({ length: 100 }, (_, i) => ({
      id: `gpt-model-${i + 1}`,
      category: 'chat' as const,
      inputTypes: ['text' as const],
    }))
    const google30 = Array.from({ length: 30 }, (_, i) => ({
      id: `gemini-model-${i + 1}`,
      category: 'chat' as const,
      inputTypes: ['text' as const],
    }))
    const draftList = [...openai100, ...google30]
    let renderer!: TestRenderer.ReactTestRenderer
    act(() => { renderer = TestRenderer.create(h(ChannelStoreContext.Provider, { value: store }, h(SettingsModelsView, {
      busy: false, activeGroup: null, activeModelCache: draftList,
      selectedGroups: [],
      panelOpen: true, draftCategory: 'all', draftChecked: new Set<string>(), draftList,
      onRefresh: noop, onOpenPanel: noop, onClosePanel: noop, onDraftCategoryChange: noop,
      onToggleDraft: noop, onModelCategoryChange: noop, onDropSelectedModel: noop,
      onApplyDraft: noop, onSaveModelDisplayName: store.setModelDisplayName,
    }))) })
    try {
      const options = () => renderer.root.findAll((n) => Boolean(n.props['data-model-option']))
      // 超过 120 个模型：仅首组 OpenAI 展开，且首组默认渐进显示 80 条（Google 默认折叠）
      expect(options()).toHaveLength(80)
      const showAll = renderer.root.findByProps({ 'data-vendor-show-all': 'openai' })
      act(() => showAll.props.onClick())
      expect(options()).toHaveLength(100)
    } finally { act(() => renderer.unmount()) }
  })
})
