import { useEffect } from 'react'
import type { Point } from '../../../domain/canvas/geometry/rect'
import { clipboardMediaFiles } from '../../../features/canvas/dropImport'
import {
  hasClipboard,
  isInternalClipboardText,
  pasteClipboard,
  pastePoint,
  pasteTextAsPromptNode,
} from '../../../features/canvas/useClipboard'
import { isTextEntryElement, type TextEntryLike } from '../../../features/shared/textTarget'
import type { ChannelStore } from '../../../state/channel/channelStore'
import { getGlobalSettings } from '../../../state/ui/globalSettings'
import type { CanvasStore } from '../../../state/workbenches/canvas/store'

/** FlowSurface 拖入 / 粘贴导入的收口规则。 */
export interface FlowImportPorts {
  importFiles(files: readonly File[], world: { x: number; y: number }): Promise<void>
  notify(message: string, tone: 'error'): void
}

export type CanvasPasteAction = 'ignore' | 'internal' | 'media' | 'text'

export function shouldAcceptDraggedFiles(types: readonly string[]): boolean {
  return types.includes('Files')
}

export function shouldPasteMediaFiles(input: {
  files: readonly File[]
  editableTarget: boolean
}): boolean {
  return input.files.length > 0 && !input.editableTarget
}

type PasteNodeLike = TextEntryLike & {
  closest?: (selector: string) => unknown
}

const SCOPED_PASTE_CONTAINERS = '[contenteditable="true"], [data-channel-dock], [role="dialog"]'

/** 判定当前粘贴事件目标或焦点是否位于输入框、富文本、模态弹窗或右侧网页渠道内。 */
export function isEditableOrScopedPasteTarget(
  target: PasteNodeLike | null | undefined,
  activeElement?: PasteNodeLike | null,
): boolean {
  for (const el of [target, activeElement]) {
    if (!el) continue
    if (isTextEntryElement(el)) return true
    if (typeof el.closest === 'function' && el.closest(SCOPED_PASTE_CONTAINERS)) return true
  }
  return false
}

/** 画布粘贴三级优先级裁决：安全边界 → 内部节点 → 外部图片/媒体 → 纯文本提示词节点。 */
export function resolveCanvasPasteAction(input: {
  editableTarget: boolean
  modalOpen: boolean
  hasInternalClipboard: boolean
  isInternalClipboardMarker: boolean
  files: readonly File[]
  plainText: string
}): CanvasPasteAction {
  if (input.editableTarget || input.modalOpen) return 'ignore'
  if (
    input.hasInternalClipboard &&
    (input.isInternalClipboardMarker || (input.files.length === 0 && input.plainText.trim() === ''))
  ) {
    return 'internal'
  }
  if (input.files.length > 0) return 'media'
  if (input.plainText.trim().length > 0) return 'text'
  return 'ignore'
}

/** 画布全局 paste 监听（三级优先级：内部节点 → 外部图片/截图 → 纯文本提示词节点）。 */
export function useCanvasGlobalPaste(opts: {
  store: CanvasStore
  channels: ChannelStore
  projectId: string
  importFiles: (files: readonly File[], world: Point) => Promise<void>
}): void {
  const { store, channels, projectId, importFiles } = opts
  useEffect(() => {
    const onPaste = (e: ClipboardEvent): void => {
      const files = clipboardMediaFiles(e.clipboardData)
      const plainText = e.clipboardData?.getData('text/plain') ?? ''
      const action = resolveCanvasPasteAction({
        editableTarget: isEditableOrScopedPasteTarget(
          e.target as HTMLElement | null,
          document.activeElement as HTMLElement | null,
        ),
        modalOpen: getGlobalSettings().open || store.getLightbox() !== null || store.getTextEditor() !== null,
        hasInternalClipboard: hasClipboard(),
        isInternalClipboardMarker: isInternalClipboardText(plainText),
        files,
        plainText,
      })
      if (action === 'ignore') return
      if (action === 'internal') { e.preventDefault(); pasteClipboard(store); return }
      const at = pastePoint(store)
      if (!at) return
      e.preventDefault()
      if (action === 'media') void importFiles(files, at)
      else void pasteTextAsPromptNode({ store, channels, projectId, text: plainText, at })
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [store, channels, projectId, importFiles])
}

export function importFeedback(count: number, rejected: number): string | null {
  if (rejected > 0) return `跳过 ${rejected} 个文件：只支持图片 / 视频素材`
  if (count > 0) return `已导入 ${count} 个素材`
  return null
}
