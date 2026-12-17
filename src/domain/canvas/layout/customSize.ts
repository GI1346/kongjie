/**
 * 「自定义像素尺寸」的**唯一一份**规则与实现（gpt-image 官方硬约束）。
 *
 * ## 为什么抽到 domain
 *
 * 这份规则有**两个消费者**：
 * ① 传输层（`platform/channels/openaiImages` 决定发不发 `size`）；
 * ② 面板（用户 2026-10-15 第 9 轮「自定义要加上」那一格）。
 *
 * 原先只有 ①，于是面板这一侧是**静默**的：用户填 `1024x1000`（不是 16 的倍数），
 * 传输层默默回落到「比例 × 档位」，界面上一个字都不说 —— 用户只会觉得"我填了没用"。
 * 两处各写一遍必然漂移（面板放行、传输层拒收，或反过来），所以规则只留这一份：
 * 面板拿 `customSizeIssue()` 给一句人话，传输层拿 `customImageSize()` 决定发不发。
 */

/** 官方要求长宽都是 16 的倍数 */
export const CUSTOM_SIZE_SNAP = 16
/** 最长边上限 */
export const CUSTOM_SIZE_MAX_EDGE = 3840
/** 总像素下限（655360 = 1024×640）与上限 */
export const CUSTOM_SIZE_MIN_PIXELS = 655360
export const CUSTOM_SIZE_MAX_PIXELS = 8294400
/** 长短边比上限（文档明确拒绝更扁的尺寸） */
export const CUSTOM_SIZE_MAX_ASPECT = 3

/**
 * 过不了的原因（面板据此说人话）：
 * - `format`：压根不是 `宽x高`（含空串、只写了一半）
 * - `snap`：不是 16 的倍数
 * - `edge`：最长边超 3840
 * - `pixels`：总像素不在 655360–8294400
 * - `aspect`：长短边比超 3:1
 */
export type CustomSizeIssue = 'format' | 'snap' | 'edge' | 'pixels' | 'aspect'

export interface CustomSize {
  w: number
  h: number
}

/**
 * 解析 `宽x高`：`x`（**大小写都认**）/ `×` / `*` 都行，允许两侧空格；**只认正整数**。
 * 这里**不判约束**（约束在 `customSizeIssue` 里）—— 因为面板要把"格式不对"与
 * "格式对但越界"分开说，两种情况的提示语完全不同。
 *
 * ⚠️ 大写 `X` 原先**不认**（老实现的字符集只有小写 x）：手机键盘上敲 `1024X1536` 很常见，
 * 那种输入以前会被静默当成"不是自定义尺寸"、回落到"比例 × 档位"——用户只会觉得填了没用。
 */
export function parseCustomSize(value: unknown): CustomSize | null {
  if (typeof value !== 'string') return null
  const m = /^(\d+)\s*[xX×*]\s*(\d+)$/.exec(value.trim())
  if (!m) return null
  const w = Number(m[1])
  const h = Number(m[2])
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) return null
  return { w, h }
}

type Checked = { ok: true; text: string } | { ok: false; issue: CustomSizeIssue }

/** 解析 + 逐条判约束，**只算一次**（两个出口共用它） */
function check(value: unknown): Checked {
  const size = parseCustomSize(value)
  if (!size) return { ok: false, issue: 'format' }
  const { w, h } = size
  if (w % CUSTOM_SIZE_SNAP !== 0 || h % CUSTOM_SIZE_SNAP !== 0) return { ok: false, issue: 'snap' }
  if (Math.max(w, h) > CUSTOM_SIZE_MAX_EDGE) return { ok: false, issue: 'edge' }
  if (w * h < CUSTOM_SIZE_MIN_PIXELS || w * h > CUSTOM_SIZE_MAX_PIXELS) {
    return { ok: false, issue: 'pixels' }
  }
  if (Math.max(w / h, h / w) > CUSTOM_SIZE_MAX_ASPECT) return { ok: false, issue: 'aspect' }
  return { ok: true, text: `${w}x${h}` }
}

/** 这个值**为什么**过不了（`null` = 合法）。面板用它决定要不要提示、提示哪一句 */
export function customSizeIssue(value: unknown): CustomSizeIssue | null {
  const r = check(value)
  return r.ok ? null : r.issue
}

/**
 * 合法就归一成 `宽x高`（小写 x、去空格、`×`/`*` 统一成 `x`），否则 `null`。
 * **传输层用的就是它**：`null` = 不下发 `size`（回落到"比例 × 档位"那条老路）。
 */
export function customImageSize(value: unknown): string | null {
  const r = check(value)
  return r.ok ? r.text : null
}

/** 比例归约（最大公约数约分）：不再硬编码 4:1 上限拦截，任意正整数比例均按最简比例返回。 */
export function normalizeCustomRatio(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const m = /^(\d+)\s*:\s*(\d+)$/.exec(value.trim())
  if (!m) return null
  const w = Number(m[1])
  const h = Number(m[2])
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w <= 0 || h <= 0) return null
  let a = w
  let b = h
  while (b) [a, b] = [b, a % b]
  return `${w / a}:${h / a}`
}

export type CustomDimensionTier = 'original' | '1k' | '1.5k' | '2k' | '3k' | '4k' | '8k'

export interface SnappedCustomSize extends CustomSize {
  changed: boolean
}

function clampSnapEdge(value: number, minEdge: number, maxEdge: number): number {
  const minSnapped = Math.max(CUSTOM_SIZE_SNAP, Math.ceil(minEdge / CUSTOM_SIZE_SNAP) * CUSTOM_SIZE_SNAP)
  const maxSnapped = Math.max(minSnapped, Math.floor(maxEdge / CUSTOM_SIZE_SNAP) * CUSTOM_SIZE_SNAP)
  const snapped = Math.round(value / CUSTOM_SIZE_SNAP) * CUSTOM_SIZE_SNAP
  return Math.min(maxSnapped, Math.max(minSnapped, snapped))
}

/**
 * 计算最接近的合法 16 倍数建议值，并夹紧在允许的最小/最大边长范围内。
 */
export function suggestSnappedSize(
  w: number,
  h: number,
  opts: { minEdge?: number; maxEdge?: number } = {},
): SnappedCustomSize | null {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null
  const minEdge = opts.minEdge ?? CUSTOM_SIZE_SNAP
  const maxEdge = opts.maxEdge ?? 4096
  const snappedW = clampSnapEdge(w, minEdge, maxEdge)
  const snappedH = clampSnapEdge(h, minEdge, maxEdge)
  return {
    w: snappedW,
    h: snappedH,
    changed: snappedW !== w || snappedH !== h,
  }
}

const TIER_LONG_EDGE: Record<Exclude<CustomDimensionTier, 'original'>, number> = {
  '1k': 1024,
  '1.5k': 1536,
  '2k': 2048,
  '3k': 3072,
  '4k': 4096,
  '8k': 8192,
}

/**
 * 按输出清晰度档位（原尺寸 / 1K / 1.5K / 2K / 3K / 4K / 8K）保持长宽比等比缩放并对齐到 16 的倍数，
 * 同时不超出当前模型最大边长限制。
 */
export function scaleDimensionsToTier(
  w: number,
  h: number,
  tier: CustomDimensionTier,
  opts: { minEdge?: number; maxEdge?: number } = {},
): CustomSize | null {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null
  const minEdge = opts.minEdge ?? CUSTOM_SIZE_SNAP
  const maxEdge = opts.maxEdge ?? (tier === '8k' ? 8192 : 4096)
  if (tier === 'original') {
    const snapped = suggestSnappedSize(w, h, { minEdge, maxEdge })
    return snapped ? { w: snapped.w, h: snapped.h } : null
  }
  const targetLong = Math.min(TIER_LONG_EDGE[tier], maxEdge)
  const longEdge = clampSnapEdge(targetLong, minEdge, maxEdge)
  if (w >= h) {
    const scaledH = clampSnapEdge(longEdge * (h / w), minEdge, longEdge)
    return { w: longEdge, h: scaledH }
  }
  const scaledW = clampSnapEdge(longEdge * (w / h), minEdge, longEdge)
  return { w: scaledW, h: longEdge }
}

/** 将超出建议比例上限的宽高按方向贴近到 `maxAspect:1` 或 `1:maxAspect`。 */
export function clampRatioToMaxAspect(
  w: number,
  h: number,
  maxAspect: number,
): CustomSize | null {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0 || maxAspect <= 0) return null
  return w >= h ? { w: maxAspect, h: 1 } : { w: 1, h: maxAspect }
}

export function ratioOfPixels(value: unknown): string | null {
  const size=parseCustomSize(value)
  return size ? normalizeCustomRatio(size.w+':'+size.h) : null
}
export function pixelResolutionTier(value: unknown, supported?: readonly string[]): string {
  const size=parseCustomSize(value)
  const edge=size ? Math.max(size.w,size.h) : 1024
  const tiers = [{name:'512',edge:512},{name:'1k',edge:1024},{name:'1.5k',edge:1536},{name:'2k',edge:2048},{name:'3k',edge:3072},{name:'4k',edge:4096},{name:'8k',edge:8192}]
  const allowed = tiers.filter(t => supported?.some(s=>s.toLowerCase()===t.name))
  const candidates = allowed.length ? allowed : [{name:'1k',edge:1024},{name:'2k',edge:2048},{name:'4k',edge:4096}]
  return (candidates.find(t=>t.edge>=edge) ?? candidates.at(-1)!).name
}
/** A valid selection is an integer number of independent image tasks, not the per-request API n. */
export const MAX_IMAGE_TASK_COUNT = 20
export function imageTaskCount(value: unknown): number {
  return typeof value==='number' && Number.isFinite(value) ? Math.max(1,Math.min(MAX_IMAGE_TASK_COUNT,Math.floor(value))) : 1
}

export function customDimensionsPatch(mode: 'pixels' | 'ratio', w: string, h: string, resolution?: string): {ratio:string;resolution:string} | null {
  if (mode === 'pixels') {
    const size=customImageSize(w+'x'+h)
    const ratio=ratioOfPixels(size)
    return size && ratio ? {ratio,resolution:size} : null
  }
  const ratio=normalizeCustomRatio(w+':'+h)
  return ratio ? {ratio,resolution:parseCustomSize(resolution)?pixelResolutionTier(resolution):resolution || '1k'} : null
}

/** Preserve a provider's canonical spelling when a reduced custom ratio matches a declared option. */
export function declaredRatio(value: unknown, supported: readonly string[]): string | null {
  if (typeof value === 'string' && supported.includes(value)) return value
  const normalized = normalizeCustomRatio(value)
  return normalized ? supported.find(option => normalizeCustomRatio(option) === normalized) ?? normalized : null
}
