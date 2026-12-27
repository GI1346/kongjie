import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  mentionKindForMime,
  removeMentionTarget,
  type AssetNodeMentionKind,
} from '../../shared/mentionTokens'
import type { HomeAttachedFileItem } from './HomeAgentAssetsStrip'

export type HomeMediaKind = 'image' | 'video' | 'audio'

const VIDEO_EXT_RE = /\.(mp4|webm|mov|mkv|avi)$/i
const AUDIO_EXT_RE = /\.(mp3|wav|flac|ogg|m4a|m4b|aac|opus)$/i
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif)$/i

export function mediaKindForFile(file: File): HomeMediaKind {
  if (file.type.startsWith('video/') || (!file.type && VIDEO_EXT_RE.test(file.name))) {
    return 'video'
  }
  if (file.type.startsWith('audio/') || (!file.type && AUDIO_EXT_RE.test(file.name))) {
    return 'audio'
  }
  if (VIDEO_EXT_RE.test(file.name)) return 'video'
  if (AUDIO_EXT_RE.test(file.name)) return 'audio'
  return 'image'
}

export function isHomeMediaFile(file: File): boolean {
  return (
    file.type.startsWith('image/') ||
    file.type.startsWith('video/') ||
    file.type.startsWith('audio/') ||
    IMAGE_EXT_RE.test(file.name) ||
    VIDEO_EXT_RE.test(file.name) ||
    AUDIO_EXT_RE.test(file.name)
  )
}

export function extractHomeMediaFiles(files: FileList | null | undefined): File[] {
  return files && files.length > 0 ? Array.from(files).filter(isHomeMediaFile) : []
}

export function mentionKindForHomeMedia(mediaKind: HomeMediaKind): AssetNodeMentionKind {
  if (mediaKind === 'video') return mentionKindForMime('video/mp4')
  if (mediaKind === 'audio') return mentionKindForMime('audio/mpeg')
  return mentionKindForMime('image/png')
}

function labelForFile(name: string): string {
  const base = name.replace(/\.[^/.]+$/, '').trim()
  return base || name || '参考素材'
}

/** 首页参考媒体缩略条状态 Hook：支持图片 / 视频 / 音频上传、objectURL 释放、显隐联动清理 `@` 芯片与删除。 */
export function useHomeAgentAttachments(
  onStripMention: (id: string) => void,
) {
  const [attachments, setAttachments] = useState<HomeAttachedFileItem[]>([])
  const urlsRef = useRef<string[]>([])
  const seqRef = useRef(0)

  useEffect(() => {
    return () => {
      for (const url of urlsRef.current) URL.revokeObjectURL(url)
      urlsRef.current = []
    }
  }, [])

  const visibleAttachments = useMemo(
    () => attachments.filter((item) => item.visible),
    [attachments],
  )

  const attachmentUrlMap = useMemo(
    () =>
      new Map(
        attachments.map((item) => [
          item.id,
          item.mediaKind === 'audio' ? null : item.url,
        ]),
      ),
    [attachments],
  )

  const thumbOf = useCallback(
    (nodeId: string) => attachmentUrlMap.get(nodeId) ?? null,
    [attachmentUrlMap],
  )

  const addFileArray = useCallback((files: readonly File[]) => {
    const next: HomeAttachedFileItem[] = []
    for (const file of files) {
      if (!isHomeMediaFile(file)) continue
      const url = URL.createObjectURL(file)
      urlsRef.current.push(url)
      seqRef.current += 1
      next.push({
        id: `home-att-${Date.now()}-${seqRef.current}`,
        file,
        url,
        label: labelForFile(file.name),
        mediaKind: mediaKindForFile(file),
        visible: true,
      })
    }
    if (next.length > 0) setAttachments((prev) => [...prev, ...next])
  }, [])

  const handleAddFiles = useCallback(
    (files: FileList | null) => {
      if (!files || files.length === 0) return
      addFileArray(Array.from(files))
    },
    [addFileArray],
  )

  const handleToggleVisible = useCallback(
    (id: string) => {
      setAttachments((prev) => {
        const target = prev.find((item) => item.id === id)
        if (target?.visible) onStripMention(id)
        return prev.map((item) =>
          item.id === id ? { ...item, visible: !item.visible } : item,
        )
      })
    },
    [onStripMention],
  )

  const handleRemoveAttachment = useCallback(
    (id: string) => {
      onStripMention(id)
      setAttachments((prev) => {
        const target = prev.find((item) => item.id === id)
        if (target) {
          URL.revokeObjectURL(target.url)
          urlsRef.current = urlsRef.current.filter((u) => u !== target.url)
        }
        return prev.filter((item) => item.id !== id)
      })
    },
    [onStripMention],
  )

  return {
    attachments,
    visibleAttachments,
    thumbVersion: seqRef.current,
    thumbOf,
    addFileArray,
    handleAddFiles,
    handleToggleVisible,
    handleRemoveAttachment,
    removeFromText: (cur: string, id: string) => removeMentionTarget(cur, id),
  }
}
