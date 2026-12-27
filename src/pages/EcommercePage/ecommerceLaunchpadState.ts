import { defaultEcommerceModeOptions } from '../../domain/ecommerce/modeOptions'
import { shouldExpandShots } from '../../domain/ecommerce/chatShots'
import type { EcommerceFormDraft, EcommerceModeFormState } from '../../domain/ecommerce/draft'
import { ecommerceRatioLabel, type EcommerceModeOptions, type EcommerceRequest } from '../../domain/ecommerce/types'
import {
  DEFAULT_MODE_FORM_STATE,
  STUDIO_CATEGORIES,
  STUDIO_MODES,
  type EcommerceUpload,
  type StudioCategory,
  type StudioMode,
} from '../../workbenches/ecommerce/studio/studioContracts'
import {
  ecommerceModeCount,
  modeOptionString,
} from '../../domain/ecommerce/modeOptions'
import {
  studioFieldVisibility,
  studioFormDraft,
  type StudioFieldVisibility,
} from '../../workbenches/ecommerce/studio/controller/studioFormProjection'
import {
  buildStudioRequest,
  validateStudioStart,
} from '../../workbenches/ecommerce/studio/controller/studioRequestCoordinator'

export const ECOMMERCE_LAUNCH_MAX_PRODUCTS = 3
export const ECOMMERCE_LAUNCH_MAX_REFERENCES = 1

export interface EcommerceLaunchHandoff {
  projectId: string
  autoGenerate: true
  request: EcommerceRequest
  intentModel?: string
}

export interface EcommerceCategorySummary {
  id: StudioCategory
  label: string
  count: number
}

export function ecommerceLaunchCategories(): readonly EcommerceCategorySummary[] {
  return STUDIO_CATEGORIES.map((category) => ({
    ...category,
    count: STUDIO_MODES.filter((mode) => mode.category === category.id).length,
  }))
}

export function ecommerceLaunchModesForCategory(category: StudioCategory): readonly StudioMode[] {
  return STUDIO_MODES.filter((mode) => mode.category === category)
}

export function resolveLaunchMode(modeId: string): StudioMode {
  return STUDIO_MODES.find((item) => item.id === modeId) ?? STUDIO_MODES[0]!
}

export function ecommerceLaunchpadVisibility(mode: StudioMode): StudioFieldVisibility {
  return studioFieldVisibility(mode, [])
}

export function ecommerceLaunchPreviewCount(
  mode: StudioMode,
  modeOptions: EcommerceModeOptions,
): number {
  if (mode.mediaKind === 'video') return 1
  return ecommerceModeCount(mode.id, mode.count, modeOptions)
}

export function ecommerceLaunchSummaryText(
  mode: StudioMode,
  form: EcommerceModeFormState,
  modeOptions: EcommerceModeOptions,
): string {
  const count = ecommerceLaunchPreviewCount(mode, modeOptions)
  const unit = mode.mediaKind === 'video' ? '条视频' : '张'
  const ratio = ecommerceRatioLabel(form.ratio)
  return `将新建「${mode.label}」项目，生成 ${count} ${unit}（${ratio}）`
}

export function buildLaunchProjectName(mode: StudioMode, note: string): string {
  const trimmed = note.trim()
  if (!trimmed) return mode.label
  const snippet = trimmed
    .split(/[\n，。；、,.;]/)[0]
    ?.trim()
    .slice(0, 14)
  if (!snippet) return mode.label
  return `${mode.label} · ${snippet}`
}

export function buildLaunchRequestAndDraft(input: {
  mode: StudioMode
  modeFormState: EcommerceModeFormState
  modeOptions: EcommerceModeOptions
  modeStates: Record<string, EcommerceModeFormState>
  model: string
  products: readonly EcommerceUpload[]
  references: readonly EcommerceUpload[]
}): { request: EcommerceRequest; draft: EcommerceFormDraft; effectiveCount: number } {
  const effectiveCount = ecommerceLaunchPreviewCount(input.mode, input.modeOptions)
  const request = buildStudioRequest({
    mode: input.mode,
    modeOptions: input.modeOptions,
    usage: input.mode.usage,
    form: input.modeFormState,
    effectiveCount,
    videoDuration: 5,
    products: input.products,
    references: input.references,
    model: input.model,
  })
  const draft = studioFormDraft({
    mode: input.mode,
    videoDuration: 5,
    usage: input.mode.usage,
    modeFormState: input.modeFormState,
    effectiveCount,
    model: input.model,
    modeOptions: input.modeOptions,
    modeStates: input.modeStates,
    products: input.products,
    references: input.references,
  })
  return { request, draft, effectiveCount }
}

export function validateLaunchpadSubmission(input: {
  mode: StudioMode
  modeOptions: EcommerceModeOptions
  modeFormState: EcommerceModeFormState
  modeStates: Record<string, EcommerceModeFormState>
  model: string
  productCount: number
  referenceCount: number
  chatTargetLabel: string
}): string | null {
  if (input.productCount === 0) {
    return '请先上传至少 1 张商品原图，或点击左下角直接进入空白工作台'
  }
  const placeholderUploads = (prefix: string, count: number): EcommerceUpload[] =>
    Array.from({ length: count }, (_, index) => ({
      nodeId: `${prefix}-${index}`,
      hash: `${prefix}-${index}`,
      preview: null,
    }))
  const products = placeholderUploads('launch-product', input.productCount)
  const references = placeholderUploads('launch-reference', input.referenceCount)
  const { request, effectiveCount } = buildLaunchRequestAndDraft({
    mode: input.mode,
    modeFormState: input.modeFormState,
    modeOptions: input.modeOptions,
    modeStates: input.modeStates,
    model: input.model,
    products,
    references,
  })
  const studioError = validateStudioStart({
    mode: input.mode,
    modeOptions: input.modeOptions,
    products,
    references,
    effectiveCount,
    batchWhite: false,
    chatTargetLabel: input.chatTargetLabel,
    request,
  })
  if (studioError) {
    if (shouldExpandShots(request) && !input.chatTargetLabel) {
      return '当前模式需要「对话模型」生成分镜提示词：请先配置对话模型渠道，或直接进入空白工作台'
    }
    return studioError
  }
  return null
}

export function initialLaunchpadModeStates(): Record<string, EcommerceModeFormState> {
  const out: Record<string, EcommerceModeFormState> = {}
  for (const mode of STUDIO_MODES) {
    out[mode.id] = DEFAULT_MODE_FORM_STATE(mode)
  }
  return out
}

export function initialLaunchpadModeOptions(): Record<string, EcommerceModeOptions> {
  const out: Record<string, EcommerceModeOptions> = {}
  for (const mode of STUDIO_MODES) {
    out[mode.id] = defaultEcommerceModeOptions(mode.id)
  }
  return out
}

export function referenceModeHint(mode: StudioMode): string | null {
  if (mode.id === 'product-recreate') {
    return '爆款复刻模式必填「参考图（爆款图）」：将参照构图与版式，保留您的商品主体。'
  }
  if (mode.id === 'video-recreate') {
    return '视频复刻模式必填「参考视频」：借用镜头语言与节奏，商品主体来自右侧商品图。'
  }
  if (mode.id === 'wear-tryon') {
    return '试穿换装模式必填「人物参考图」：把产品图服装自然试穿到参考人物身上。'
  }
  if (mode.id === 'wear-model' || mode.id === 'video-commerce') {
    return `当前模式支持追加「模特参考图」（选填）：上传后将自动按参考模特形象生成。`
  }
  return null
}

export function withAutoModelSourceOption(
  mode: StudioMode,
  options: EcommerceModeOptions,
  referenceCount: number,
): EcommerceModeOptions {
  if (mode.id !== 'wear-model' && mode.id !== 'video-commerce') return options
  const nextSource = referenceCount > 0 ? 'upload' : 'ai'
  if (modeOptionString(options, 'modelSource', 'ai') === nextSource) return options
  return { ...options, modelSource: nextSource }
}

export function consumeEcommerceLaunchHandoff(
  state: unknown,
  projectId: string,
): EcommerceLaunchHandoff | null {
  if (!state || typeof state !== 'object') return null
  const candidate = (state as { ecommerceLaunchHandoff?: unknown }).ecommerceLaunchHandoff
  if (!candidate || typeof candidate !== 'object') return null
  const handoff = candidate as Partial<EcommerceLaunchHandoff>
  if (handoff.projectId !== projectId || handoff.autoGenerate !== true || !handoff.request) {
    return null
  }
  return handoff as EcommerceLaunchHandoff
}

export function clearWindowLaunchHandoffState(): void {
  if (typeof window === 'undefined' || typeof window.history?.replaceState !== 'function') return
  const current = window.history.state
  if (!current || typeof current !== 'object') return
  const record = current as { usr?: Record<string, unknown> }
  if (!record.usr || !('ecommerceLaunchHandoff' in record.usr)) return
  const restUsr = { ...record.usr }
  delete restUsr.ecommerceLaunchHandoff
  window.history.replaceState({ ...record, usr: restUsr }, '')
}
