import { describe, expect, it } from 'vitest'
import { registerAllSpecs } from '../../../domain/canvas/nodeSpecs'
import { createMemoryPlatform } from '../../../platform/memory'
import { createChannelStore } from '../../../state/channel/channelStore'
import { createCanvasStore } from '../../../state/workbenches/canvas/store'
import { pasteTextAsPromptNode } from '../../../features/canvas/useClipboard'
import {
  importFeedback,
  isEditableOrScopedPasteTarget,
  resolveCanvasPasteAction,
  shouldAcceptDraggedFiles,
  shouldPasteMediaFiles,
} from './flowSurfaceImport'

describe('FlowSurface 导入规则', () => {
  it('dragover 只认 Files 类型，不能要求此刻给出文件列表', () => {
    expect(shouldAcceptDraggedFiles(['Files'])).toBe(true)
    expect(shouldAcceptDraggedFiles(['text/plain'])).toBe(false)
    expect(shouldAcceptDraggedFiles([])).toBe(false)
  })

  it('系统剪贴板无媒体或焦点在编辑器时放行，不抢文字粘贴', () => {
    expect(shouldPasteMediaFiles({ files: [new File(['x'], 'a.png')], editableTarget: false })).toBe(true)
    expect(shouldPasteMediaFiles({ files: [], editableTarget: false })).toBe(false)
    expect(shouldPasteMediaFiles({ files: [new File(['x'], 'a.png')], editableTarget: true })).toBe(false)
  })

  it('导入反馈区分拒绝数与成功数', () => {
    expect(importFeedback(2, 1)).toBe('跳过 1 个文件：只支持图片 / 视频素材')
    expect(importFeedback(2, 0)).toBe('已导入 2 个素材')
    expect(importFeedback(0, 0)).toBeNull()
  })

  it('安全边界：输入框、富文本、模态弹窗或右侧网页渠道内粘贴一律放行不拦截', () => {
    expect(isEditableOrScopedPasteTarget({ tagName: 'INPUT', type: 'text' }, null)).toBe(true)
    expect(isEditableOrScopedPasteTarget({ tagName: 'DIV' }, { tagName: 'TEXTAREA' })).toBe(true)
    expect(isEditableOrScopedPasteTarget({ tagName: 'SPAN', closest: (sel) => sel.includes('contenteditable') }, null)).toBe(true)
    expect(isEditableOrScopedPasteTarget({ tagName: 'DIV', closest: (sel) => sel.includes('data-channel-dock') }, null)).toBe(true)
    expect(isEditableOrScopedPasteTarget({ tagName: 'DIV', closest: () => null }, { tagName: 'BODY', closest: () => null })).toBe(false)

    expect(resolveCanvasPasteAction({
      editableTarget: true, modalOpen: false, hasInternalClipboard: true, isInternalClipboardMarker: true,
      files: [new File(['x'], 'a.png', { type: 'image/png' })], plainText: 'hello',
    })).toBe('ignore')
    expect(resolveCanvasPasteAction({
      editableTarget: false, modalOpen: true, hasInternalClipboard: false, isInternalClipboardMarker: false,
      files: [new File(['x'], 'a.png', { type: 'image/png' })], plainText: 'hello',
    })).toBe('ignore')
  })

  it('三级优先级：内部节点标记优先 → 外部截图/图片 → 纯文本提示词节点', () => {
    const shot = new File(['img'], 'shot.png', { type: 'image/png' })
    // 优先级 1：内部节点标记命中时走内部粘贴
    expect(resolveCanvasPasteAction({
      editableTarget: false, modalOpen: false, hasInternalClipboard: true, isInternalClipboardMarker: true,
      files: [], plainText: 'kongjie-node-clipboard:clip_1',
    })).toBe('internal')
    // 复制外部截图后系统剪贴板不含内部标记，即使内存留有旧内部节点也必须走外部图片（优先级 2）
    expect(resolveCanvasPasteAction({
      editableTarget: false, modalOpen: false, hasInternalClipboard: true, isInternalClipboardMarker: false,
      files: [shot], plainText: '',
    })).toBe('media')
    // 复制外部纯文本后系统剪贴板不含内部标记且无图片，走纯文本创建提示词节点（优先级 3）
    expect(resolveCanvasPasteAction({
      editableTarget: false, modalOpen: false, hasInternalClipboard: true, isInternalClipboardMarker: false,
      files: [], plainText: '  赛博朋克雨夜霓虹街景  ',
    })).toBe('text')
    // 空白字符串不创建节点
    expect(resolveCanvasPasteAction({
      editableTarget: false, modalOpen: false, hasInternalClipboard: false, isInternalClipboardMarker: false,
      files: [], plainText: '   \n\t  ',
    })).toBe('ignore')
  })

  it('纯文本粘贴创建提示词节点、完整写入正文、自动选中并支持一步撤销', async () => {
    registerAllSpecs()
    const platform = createMemoryPlatform()
    const store = createCanvasStore({ platform, projectId: 'p1', debounceMs: 0 })
    const channels = createChannelStore(platform, { seedBuiltins: false })
    const id = await pasteTextAsPromptNode({
      store,
      channels,
      projectId: 'p1',
      text: '第一行提示词\n第二行细节',
      at: { x: 400, y: 300 },
    })
    expect(id).toBeTruthy()
    const node = store.getSnapshot().nodes.find((n) => n.id === id)
    expect(node?.type).toBe('prompt')
    expect((node?.data as { text?: string })?.text).toBe('第一行提示词\n第二行细节')
    expect(store.getSelection()).toEqual([id])
    // 支持一步 Ctrl+Z 撤销
    store.undo()
    expect(store.getSnapshot().nodes.find((n) => n.id === id)).toBeUndefined()
  })
})
