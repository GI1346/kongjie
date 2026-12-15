import { createElement } from 'react'
import TestRenderer, { act, type ReactTestRenderer } from 'react-test-renderer'
import { describe, expect, it, vi } from 'vitest'
import { PickerCustomControl, type PickerControl } from './PickerCustomControl'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function collectText(renderer: ReactTestRenderer): string {
  const parts: string[] = []
  const visit = (node: unknown) => {
    if (typeof node === 'string' || typeof node === 'number') {
      parts.push(String(node))
      return
    }
    if (!node || typeof node !== 'object') return
    const children = (node as { children?: unknown[] }).children
    if (Array.isArray(children)) {
      for (const child of children) visit(child)
    }
  }
  visit(renderer.toJSON())
  return parts.join(' ')
}

function mountDimensions(
  overrides: Partial<Extract<PickerControl, { kind: 'dimensions' }>> = {},
) {
  const onApply = vi.fn()
  const focusSpies: Array<{ focus: ReturnType<typeof vi.fn>; select: ReturnType<typeof vi.fn> }> = []
  const control: PickerControl = {
    kind: 'dimensions',
    ratio: '1:1',
    resolution: '1024x1024',
    tier: false,
    openAiPixels: true,
    allowedRatios: ['1:1', '16:9'],
    onApply,
    ...overrides,
  }
  let renderer!: ReactTestRenderer
  act(() => {
    renderer = TestRenderer.create(createElement(PickerCustomControl, { control }), {
      createNodeMock: (element) => {
        if (element.type === 'input') {
          const mock = { focus: vi.fn(), select: vi.fn() }
          focusSpies.push(mock)
          return mock
        }
        return null
      },
    })
  })
  const inputs = () => renderer.root.findAllByType('input')
  const buttonByText = (text: string) =>
    renderer.root.find((node) => node.type === 'button' && node.children.join('') === text)
  const byAttr = (attr: string, value?: string) =>
    renderer.root.find((node) =>
      value === undefined
        ? node.props[attr] !== undefined
        : node.props[attr] === value,
    )
  return { renderer, onApply, inputs, buttonByText, byAttr, focusSpies }
}

describe('PickerCustomControl 自定义像素与比例面板', () => {
  it('像素模式：非 16 倍数给出建议值与一键填入，并支持 4K 等比放大预览与自动对齐生效', () => {
    const { renderer, onApply, inputs, buttonByText, byAttr } = mountDimensions({
      resolution: '1024x1024',
    })

    act(() => {
      inputs()[0]!.props.onChange({ target: { value: '950' } })
      inputs()[1]!.props.onChange({ target: { value: '317' } })
    })

    expect(collectText(renderer)).toContain('长宽需为 16 的倍数，建议 944 × 320')

    // 点击「一键填入」将输入对齐到 944 × 320
    act(() => {
      byAttr('data-custom-snap-fill').props.onClick()
    })
    expect(inputs()[0]!.props.value).toBe('944')
    expect(inputs()[1]!.props.value).toBe('320')

    // 切换 4K 档位：严格保持比例并对齐到 16 倍数，实时预览 4096 × 1392
    act(() => {
      byAttr('data-custom-tier', '4k').props.onClick()
    })
    expect(collectText(renderer)).toContain('实际下发：4096 × 1392')

    act(() => {
      buttonByText('应用').props.onClick()
    })
    expect(onApply).toHaveBeenCalledWith({
      ratio: '256:87',
      resolution: '4096x1392',
    })

    act(() => renderer.unmount())
  })

  it('像素模式：未点一键填入直接按 Enter 时自动按 16 倍数建议值对齐并提交', () => {
    const { renderer, onApply, inputs } = mountDimensions({ resolution: '1024x1024' })

    act(() => {
      inputs()[0]!.props.onChange({ target: { value: '950' } })
      inputs()[1]!.props.onChange({ target: { value: '317' } })
    })

    const preventDefault = vi.fn()
    const stopPropagation = vi.fn()
    act(() => {
      inputs()[1]!.props.onKeyDown({
        key: 'Enter',
        preventDefault,
        stopPropagation,
      })
    })

    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(stopPropagation).toHaveBeenCalledTimes(1)
    expect(inputs()[0]!.props.value).toBe('944')
    expect(inputs()[1]!.props.value).toBe('320')
    expect(onApply).toHaveBeenCalledWith({
      ratio: '59:20',
      resolution: '944x320',
    })

    act(() => renderer.unmount())
  })

  it('比例模式：12:3 约分为 4:1，超 3:1 上限仅展示单一黄色软提醒且不禁用应用，支持强行提交与一键贴近', () => {
    const { renderer, onApply, inputs, buttonByText, byAttr } = mountDimensions({
      openAiPixels: true,
      ratio: '1:1',
      resolution: '1k',
    })

    act(() => {
      buttonByText('比例 W:H').props.onClick()
    })
    act(() => {
      inputs()[0]!.props.onChange({ target: { value: '12' } })
      inputs()[1]!.props.onChange({ target: { value: '3' } })
    })

    const text = collectText(renderer)
    expect(text).toContain('最简比例 4:1')
    expect(text).toContain('超出当前模型建议上限 3:1（已放开，仍可强行提交）')
    expect(text).not.toContain('不超过 4:1')
    expect(text).not.toContain('此像素接口只接受 3:1 以内的比例')

    // 仅有一条软提醒且应用按钮不禁用
    expect(renderer.root.findAll((node) => node.props['data-custom-ratio-warn'] !== undefined)).toHaveLength(1)
    expect(buttonByText('应用').props.disabled).toBe(false)

    // 切换 2K 档位并强行提交
    act(() => {
      byAttr('data-custom-tier', '2k').props.onClick()
    })
    expect(collectText(renderer)).toContain('实际下发：2048 × 512')

    act(() => {
      buttonByText('应用').props.onClick()
    })
    expect(onApply).toHaveBeenCalledWith({
      ratio: '4:1',
      resolution: '2k',
    })

    // 点击「按 3:1 贴近」后更新输入为 3:1 并消除软提醒
    act(() => {
      byAttr('data-custom-ratio-clamp').props.onClick()
    })
    expect(inputs()[0]!.props.value).toBe('3')
    expect(inputs()[1]!.props.value).toBe('1')
    expect(renderer.root.findAll((node) => node.props['data-custom-ratio-warn'] !== undefined)).toHaveLength(0)

    act(() => renderer.unmount())
  })

  it('键盘交互：Tab / Shift+Tab 仅在 W ↔ H 两格内循环并自动全选', () => {
    const { renderer, inputs, focusSpies } = mountDimensions({ resolution: '1024x1024' })
    const [wSpy, hSpy] = focusSpies

    const prevent1 = vi.fn()
    const stop1 = vi.fn()
    act(() => {
      inputs()[0]!.props.onKeyDown({
        key: 'Tab',
        shiftKey: false,
        preventDefault: prevent1,
        stopPropagation: stop1,
      })
    })
    expect(prevent1).toHaveBeenCalledTimes(1)
    expect(stop1).toHaveBeenCalledTimes(1)
    expect(hSpy!.focus).toHaveBeenCalledTimes(1)
    expect(hSpy!.select).toHaveBeenCalledTimes(1)

    const prevent2 = vi.fn()
    const stop2 = vi.fn()
    act(() => {
      inputs()[1]!.props.onKeyDown({
        key: 'Tab',
        shiftKey: true,
        preventDefault: prevent2,
        stopPropagation: stop2,
      })
    })
    expect(prevent2).toHaveBeenCalledTimes(1)
    expect(stop2).toHaveBeenCalledTimes(1)
    expect(wSpy!.focus).toHaveBeenCalledTimes(1)
    expect(wSpy!.select).toHaveBeenCalledTimes(1)

    act(() => renderer.unmount())
  })
})
