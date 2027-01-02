import type { LightboxEditorMode } from './lightboxKeyboard'
import { galleryViewOf, availableEditorModes, naturalHintOf, ownerNodeOf, type LightboxStateLike } from './lightboxGallery'
import { EDITOR_MODES } from './lightboxCatalog'

type LightboxNodeLike = Parameters<typeof ownerNodeOf>[0][number]

export interface LightboxEditorProjectionInput {
  nodes: readonly LightboxNodeLike[]
  assetHash?: string
  isVideo: boolean
  mode: LightboxEditorMode
  lightbox: LightboxStateLike | null
  compareAvailable: boolean
}

export function lightboxEditorProjectionOf(input: LightboxEditorProjectionInput) {
  const cropFor = input.lightbox?.cropFor
  const faceFor = input.lightbox?.faceFor
  const cropPlainRequested = input.lightbox?.cropPlain === true
  // Alt 副本共用素材。定位派生图时优先使用当前画廊项或打开灯箱的节点。
  const sourceId = galleryViewOf(input.lightbox).galleryItem?.nodeId ?? input.lightbox?.sourceNodeId
  const ownerNode = ownerNodeOf(input.nodes, input.assetHash, sourceId)
  const naturalHint = naturalHintOf(ownerNode)
  const ownerNodeId = ownerNode?.id ?? ''
  const cropNodeId = cropFor ?? faceFor ?? ownerNodeId
  const rotateNodeId = input.lightbox?.rotateFor ?? ownerNodeId
  const annotateNodeId = input.lightbox?.annotateFor ?? ownerNodeId
  const canCrop = !input.isVideo && !!cropNodeId
  const canAnnotate = !input.isVideo && !!annotateNodeId
  const canRotate = !input.isVideo && !!rotateNodeId
  const cropping =
    (input.mode === 'extract' || input.mode === 'crop' || input.mode === 'face') &&
    canCrop
  const plainCrop = input.mode === 'crop'
  const rotating = input.mode === 'rotate' && canRotate
  const annotating = input.mode === 'annotate' && canAnnotate
  const availableModeIds = new Set(availableEditorModes({
    canCrop,
    canAnnotate,
    canRotate,
    compareAvailable: input.compareAvailable,
    faceFor,
  }))
  const availableModes = EDITOR_MODES.filter((mode) => availableModeIds.has(mode.id))

  return {
    cropFor,
    faceFor,
    cropPlainRequested,
    ownerNode,
    naturalHint,
    ownerNodeId,
    cropNodeId,
    rotateNodeId,
    annotateNodeId,
    canCrop,
    canAnnotate,
    canRotate,
    cropping,
    plainCrop,
    rotating,
    annotating,
    availableModes,
  }
}
