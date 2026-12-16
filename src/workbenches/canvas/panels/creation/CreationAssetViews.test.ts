import { createElement } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { describe, expect, it, vi } from 'vitest'
import { PlatformProvider } from '../../../../app/providers/PlatformProvider'
import * as views from './CreationAssetViews'

const reactActEnvironment = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean
}
reactActEnvironment.IS_REACT_ACT_ENVIRONMENT = true

describe('CreationPanel 素材局部视图', () => {
  it('四个组件都从旧入口的同一职责迁出', () => {
    expect(Object.keys(views).sort()).toEqual([
      'CollectionCard',
      'MentionThumb',
      'MentionThumbProbe',
      'Thumb',
    ])
    for (const component of Object.values(views)) expect(component).toBeTypeOf('function')
  })

  it('上游图片缩略图与提示词胶囊均单击不跳转、双击触发 onFocus，且保留拖拽排序', () => {
    const onFocusImage = vi.fn()
    const onDragStart = vi.fn()
    const onDrop = vi.fn()
    let imageTree!: TestRenderer.ReactTestRenderer
    act(() => {
      imageTree = TestRenderer.create(
        createElement(
          PlatformProvider,
          { runtime: 'memory' as const },
          createElement(views.Thumb, {
            thumb: {
              id: 'img-up-1',
              owner: 'upstream',
              kind: 'media',
              title: '参考图A',
              assetHash: 'h1',
              visible: true,
              removable: true,
            },
            index: 0,
            imageIndex: 1,
            dragging: false,
            onDragStart,
            onDrop,
            onToggle: vi.fn(),
            onRemove: vi.fn(),
            onFocus: onFocusImage,
          }),
        ),
      )
    })

    const thumbDiv = imageTree.root.find((el) => el.props['data-panel-thumb'] === 'img-up-1')
    expect(thumbDiv.props.draggable).toBe(true)
    expect(thumbDiv.props.onClick).toBeUndefined()
    expect(thumbDiv.props.title).toBe('图1 · 参考图A')
    act(() => {
      thumbDiv.props.onDragStart()
      thumbDiv.props.onDrop()
    })
    expect(onDragStart).toHaveBeenCalledTimes(1)
    expect(onDrop).toHaveBeenCalledTimes(1)
    expect(onFocusImage).not.toHaveBeenCalled()

    act(() => {
      thumbDiv.props.onDoubleClick({ stopPropagation: vi.fn() })
    })
    expect(onFocusImage).toHaveBeenCalledTimes(1)

    const onFocusPrompt = vi.fn()
    let promptTree!: TestRenderer.ReactTestRenderer
    act(() => {
      promptTree = TestRenderer.create(
        createElement(
          PlatformProvider,
          { runtime: 'memory' as const },
          createElement(views.Thumb, {
            thumb: {
              id: 'prompt-up-1',
              owner: 'upstream',
              kind: 'prompt',
              text: '赛博朋克风格',
              visible: true,
              removable: true,
            },
            index: 1,
            dragging: false,
            onDragStart: vi.fn(),
            onDrop: vi.fn(),
            onToggle: vi.fn(),
            onRemove: vi.fn(),
            onFocus: onFocusPrompt,
          }),
        ),
      )
    })

    const promptBtn = promptTree.root.find(
      (el) => el.props['data-panel-prompt-thumb'] === 'prompt-up-1',
    )
    expect(promptBtn.props.onClick).toBeUndefined()
    expect(promptBtn.props.title).toBe('赛博朋克风格')
    act(() => {
      promptBtn.props.onDoubleClick({ stopPropagation: vi.fn() })
    })
    expect(onFocusPrompt).toHaveBeenCalledTimes(1)
  })
})
