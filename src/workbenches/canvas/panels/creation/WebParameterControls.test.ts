import { createElement } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { describe, expect, it } from 'vitest'
import { defaultWebChannels, findWebChannelModel } from '../../../../domain/shared/webChannels'
import { buildWebImageSections, WebParameterControls } from './WebParameterControls'

const noop = () => undefined

describe('WebParameterControls / buildWebImageSections', () => {
  const sites = defaultWebChannels()
  const flow = sites.find((s) => s.id === 'flow')!
  const doubao = sites.find((s) => s.id === 'doubao')!

  it('Nano Banana 2.1 显示思考等级（低/中/高）与 1K/2K/4K 清晰度', () => {
    const nb21 = findWebChannelModel(flow, 'nano-banana-2.1')!
    const { label, sections } = buildWebImageSections(
      nb21,
      { ratio: '16:9', resolution: '2K', count: 2, quality: 'high' },
      { onSelectRatio: noop, onSelectResolution: noop, onSelectQuality: noop, onSelectCount: noop, onSelectBackground: noop },
    )
    expect(label).toBe('16:9 · 2K · 2 张 · 高思考')
    expect(sections.map((s) => s.name)).toEqual(['ratio', 'resolution', 'count', 'custom-count', 'thinkingLevel'])
    const ratioSection = sections.find((s) => s.name === 'ratio')!
    expect(ratioSection.options).toHaveLength(14)
    expect(ratioSection.options[0]).toEqual({ value: '8:1', label: '8:1', hint: '宽横幅' })
    expect(ratioSection.options[7]).toEqual({ value: '1:8', label: '1:8', hint: '摩天大楼' })
    expect(ratioSection.options[13]).toEqual({ value: '1:1', label: '1:1', hint: '头像' })
    const thinking = sections.find((s) => s.name === 'thinkingLevel')!
    expect(thinking.options.map((o) => o.label)).toEqual(['低', '中', '高'])
  })

  it('Nano Banana 2 Lite 不显示思考等级，Nano Banana 3 显示原生 1K/2K 与思考等级及 1–4 张', () => {
    const lite = findWebChannelModel(flow, 'nano-banana-2-lite')!
    const liteRes = buildWebImageSections(
      lite,
      { ratio: '1:1', resolution: '2K', count: 1 },
      { onSelectRatio: noop, onSelectResolution: noop, onSelectQuality: noop, onSelectCount: noop, onSelectBackground: noop },
    )
    expect(liteRes.label).toBe('1:1 · 2K · 1 张')
    expect(liteRes.sections.map((s) => s.name)).toEqual(['ratio', 'resolution', 'count', 'custom-count'])
    expect(liteRes.sections.find((s) => s.name === 'resolution')?.options.map((o) => o.value)).toEqual(['1K', '2K', '4K'])

    const nb3 = findWebChannelModel(flow, 'nano-banana-3')!
    const nb3Res = buildWebImageSections(
      nb3,
      { ratio: '8:1', resolution: '2K', count: 4, quality: 'high' },
      { onSelectRatio: noop, onSelectResolution: noop, onSelectQuality: noop, onSelectCount: noop, onSelectBackground: noop },
    )
    expect(nb3Res.label).toBe('8:1 · 2K · 4 张 · 高思考')
    expect(nb3Res.sections.map((s) => s.name)).toEqual(['ratio', 'resolution', 'count', 'custom-count', 'thinkingLevel'])
    expect(nb3Res.sections.find((s) => s.name === 'resolution')?.options.map((o) => o.value)).toEqual(['1K', '2K'])
    expect(nb3Res.sections.find((s) => s.name === 'count')?.options.map((o) => o.value)).toEqual(['1', '2', '3', '4'])
    expect(nb3Res.sections.find((s) => s.name === 'thinkingLevel')?.label).toBe('思考等级')
  })

  it('豆包 Seedream 5.5 展示真实 8 档比例与 1–4 张数量参数（无虚设分辨率后缀）', () => {
    const sd55 = findWebChannelModel(doubao, 'seedream-5.5')!
    const { label, sections } = buildWebImageSections(
      sd55,
      { ratio: '9:16', count: 3 },
      { onSelectRatio: noop, onSelectResolution: noop, onSelectQuality: noop, onSelectCount: noop, onSelectBackground: noop },
    )
    expect(label).toBe('9:16 · 默认 · 3 张 · 保留背景')
    expect(sections.map((s) => s.name)).toEqual(['ratio', 'resolution', 'count', 'custom-count', 'background'])
    expect(sections[0]!.options.map((o) => o.value)).toEqual(['自动', '9:16', '2:3', '3:4', '1:1', '4:3', '3:2', '16:9'])
    expect(sections[2]!.options.map((o) => o.value)).toEqual(['1', '2', '3', '4'])
  })

  it('DeepSeek 对话双开关可从节点面板切换', () => {
    const deepseek = sites.find((s) => s.id === 'deepseek')!
    const model = findWebChannelModel(deepseek, 'chat')!
    const events: unknown[] = []
    let renderer: TestRenderer.ReactTestRenderer
    act(() => {
      renderer = TestRenderer.create(createElement(WebParameterControls, {
        model,
        data: { model: 'web:deepseek:chat', deepThinking: false, smartSearch: false },
        promptMode: true,
        videoMode: false,
        blockedReason: null,
        openPicker: null,
        onTogglePicker: noop,
        onClosePicker: noop,
        onEvent: (event) => events.push(event),
      }))
    })
    const switches = renderer!.root.findAll((node) =>
      node.props.role === 'switch' && node.props['data-web-new-session'] === undefined)
    expect(switches.map((node) => node.props['aria-checked'])).toEqual([false, false])
    expect(JSON.stringify(renderer!.toJSON())).toContain('智能搜索')
    act(() => switches[1]!.props.onClick())
    expect(events).toEqual([{ type: 'setWebChatParams', params: { smartSearch: true } }])
  })

  it('元宝生图直接投影 3:4 比例选项、1.5K/2K 与默认 4 张', () => {
    const yuanbao = sites.find((s) => s.id === 'yuanbao')!
    const model = findWebChannelModel(yuanbao, 'hy-image-3.5-preview')!
    const { label, sections } = buildWebImageSections(
      model,
      { ratio: '3:4', resolution: '2K' },
      { onSelectRatio: noop, onSelectResolution: noop, onSelectQuality: noop, onSelectCount: noop, onSelectBackground: noop },
    )
    expect(label).toBe('3:4 · 2K · 4 张')
    expect(sections.find((section) => section.name === 'resolution')?.options.map((option) => option.value))
      .toEqual(['1.5K', '2K'])
    expect(sections.find((section) => section.name === 'count')?.options.map((option) => option.value))
      .toEqual(['1', '2', '4'])
  })

  it('生图节点可强制开启当天的下一个新对话', () => {
    const grok = sites.find((s) => s.id === 'grok')!
    const model = findWebChannelModel(grok, 'image')!
    const events: unknown[] = []
    let renderer: TestRenderer.ReactTestRenderer
    act(() => {
      renderer = TestRenderer.create(createElement(WebParameterControls, {
        model,
        data: { model: 'web:grok:image', ratio: 'Auto', count: 0, forceNewWebSession: false },
        promptMode: false,
        videoMode: false,
        blockedReason: null,
        openPicker: null,
        onTogglePicker: noop,
        onClosePicker: noop,
        onEvent: (event) => events.push(event),
      }))
    })
    const control = renderer!.root.find((node) => node.type === 'button' && node.props['data-web-new-session'] !== undefined)
    expect(control.props['aria-checked']).toBe(false)
    act(() => control.props.onClick())
    expect(events).toEqual([{
      type: 'setWebChatParams',
      params: { forceNewWebSession: true },
    }])
  })

  it('Google Flow 不渲染「新对话」开关，避免无效占位与行尾截断', () => {
    const model = findWebChannelModel(flow, 'nano-banana-2.1')!
    let renderer: TestRenderer.ReactTestRenderer
    act(() => {
      renderer = TestRenderer.create(createElement(WebParameterControls, {
        siteId: 'flow',
        model,
        data: { model: 'web:flow:nano-banana-2.1', ratio: '16:9', resolution: '1K', count: 1, quality: 'high', forceNewWebSession: false },
        promptMode: false,
        videoMode: false,
        blockedReason: null,
        openPicker: null,
        onTogglePicker: noop,
        onClosePicker: noop,
        onEvent: noop,
      }))
    })
    expect(renderer!.root.findAll((node) => node.type === 'button' && node.props['data-web-new-session'] !== undefined)).toHaveLength(0)
  })
})
