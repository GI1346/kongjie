import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  clampRatioToMaxAspect,
  normalizeCustomRatio,
  parseCustomSize,
  pixelResolutionTier,
  scaleDimensionsToTier,
  suggestSnappedSize,
  type CustomDimensionTier,
} from '../../../domain/canvas/layout/customSize'
import styles from './PickerCustomControl.module.css'

export type PickerControl =
  | {
      kind: 'dimensions'
      ratio: string
      resolution: string
      tier: boolean
      openAiPixels?: boolean
      tiers?: readonly string[]
      allowedRatios: readonly string[]
      minEdge?: number
      maxEdge?: number
      maxAspect?: number
      onApply(value: { ratio: string; resolution: string }): void
    }
  | { kind: 'count'; value: number; max: number; allowed?: readonly number[]; onApply(value: number): void }

type ScaleTier = Exclude<CustomDimensionTier, 'original'>
const KNOWN_SCALE_TIERS: readonly ScaleTier[] = ['1k', '1.5k', '2k', '3k', '4k', '8k']
const DEFAULT_RATIO_TIERS: readonly { value: ScaleTier; label: string }[] = [
  { value: '1k', label: '1K' },
  { value: '2k', label: '2K' },
  { value: '4k', label: '4K' },
]

function ratioTiersFor(declared?: readonly string[]): readonly { value: ScaleTier; label: string }[] {
  if (!declared?.length) return DEFAULT_RATIO_TIERS
  const mapped = declared
    .map((t) => t.trim().toLowerCase())
    .filter((t): t is ScaleTier => (KNOWN_SCALE_TIERS as readonly string[]).includes(t))
  return mapped.length ? mapped.map((value) => ({ value, label: value.toUpperCase() })) : DEFAULT_RATIO_TIERS
}

function normalizeRatioTier(resolution: string, allowed: readonly { value: ScaleTier }[] = DEFAULT_RATIO_TIERS): ScaleTier {
  const lower = resolution.trim().toLowerCase()
  const direct = allowed.find((o) => o.value === lower)
  if (direct) return direct.value
  const inferred = parseCustomSize(resolution) ? pixelResolutionTier(resolution, allowed.map((o) => o.value)) : allowed[0]?.value ?? '1k'
  return allowed.find((o) => o.value === inferred)?.value ?? allowed[0]?.value ?? '1k'
}

export function PickerCustomControl({ control }: { control: PickerControl }) {
  return control.kind === 'dimensions' ? <Dimensions control={control} /> : <Count control={control} />
}

function Dimensions({ control }: { control: Extract<PickerControl, { kind: 'dimensions' }> }) {
  const pixel = parseCustomSize(control.resolution)
  const ratio = normalizeCustomRatio(control.ratio) || '1:1'
  const [mode, setMode] = useState<'pixels' | 'ratio'>(pixel || control.allowedRatios.includes(ratio) ? 'pixels' : 'ratio')
  const init = mode === 'pixels' ? [String(pixel?.w ?? 1024), String(pixel?.h ?? 1024)] : ratio.split(':')
  const [w, setW] = useState(init[0]!)
  const [h, setH] = useState(init[1]!)
  const ratioTiers = ratioTiersFor(control.tiers)
  const pixelTiers: readonly { value: CustomDimensionTier; label: string }[] = [{ value: 'original', label: '原尺寸' }, ...ratioTiers]
  const [pixelTier, setPixelTier] = useState<CustomDimensionTier>('original')
  const [ratioTier, setRatioTier] = useState<ScaleTier>(() => normalizeRatioTier(control.resolution, ratioTiers))
  const wRef = useRef<HTMLInputElement>(null)
  const hRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const values = mode === 'pixels' ? [String(pixel?.w ?? 1024), String(pixel?.h ?? 1024)] : ratio.split(':')
    setW(values[0]!)
    setH(values[1]!)
    if (mode === 'ratio') setRatioTier(normalizeRatioTier(control.resolution, ratioTiers))
  }, [mode, control.resolution, control.ratio])

  const defaultMaxEdge = ratioTiers.some((t) => t.value === '8k') ? 8192 : undefined
  const edgeOpts = { minEdge: control.minEdge, maxEdge: control.maxEdge ?? defaultMaxEdge }
  const numW = Number(w)
  const numH = Number(h)
  const positive = w.trim() !== '' && h.trim() !== '' && Number.isFinite(numW) && Number.isFinite(numH) && numW > 0 && numH > 0
  const snapped = mode === 'pixels' && positive ? suggestSnappedSize(numW, numH, edgeOpts) : null
  const pixelEffective = mode === 'pixels' && snapped ? scaleDimensionsToTier(snapped.w, snapped.h, pixelTier, edgeOpts) : null
  const reducedRatio = mode === 'ratio' ? normalizeCustomRatio(`${w}:${h}`) : null
  const ratioEffective = mode === 'ratio' && reducedRatio && positive ? scaleDimensionsToTier(numW, numH, ratioTier, edgeOpts) : null
  const suggestedMaxAspect = control.maxAspect ?? (control.openAiPixels ? 3 : null)
  const exceedsAspect = mode === 'ratio' && Boolean(reducedRatio) && suggestedMaxAspect !== null && Math.max(numW / numH, numH / numW) > suggestedMaxAspect
  const outsideDeclared =
    mode === 'ratio' && Boolean(reducedRatio) && !exceedsAspect && control.tier && control.allowedRatios.length > 0 &&
    !control.allowedRatios.some((r) => normalizeCustomRatio(r) === reducedRatio)
  const canApply = mode === 'pixels' ? Boolean(pixelEffective) : Boolean(reducedRatio)
  const effectivePreview = mode === 'pixels' ? (pixelTier !== 'original' ? pixelEffective : null) : ratioEffective

  const handleApply = () => {
    if (mode === 'pixels') {
      if (!snapped || !pixelEffective) return
      if (snapped.changed) { setW(String(snapped.w)); setH(String(snapped.h)) }
      const nextRatio = normalizeCustomRatio(`${pixelEffective.w}:${pixelEffective.h}`) ?? '1:1'
      control.onApply({ ratio: nextRatio, resolution: `${pixelEffective.w}x${pixelEffective.h}` })
      return
    }
    if (reducedRatio) control.onApply({ ratio: reducedRatio, resolution: ratioTier })
  }

  const onInputKeyDown = (field: 'w' | 'h', e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault(); e.stopPropagation()
      const target = field === 'w' ? hRef.current : wRef.current
      target?.focus(); target?.select()
    } else if (e.key === 'Enter') {
      e.preventDefault(); e.stopPropagation(); handleApply()
    }
  }

  return <div className={styles.control} data-custom-dimensions>
    <div className={styles.tabs} role="group" aria-label="自定义尺寸方式">
      <button type="button" aria-pressed={mode === 'pixels'} onClick={() => setMode('pixels')}>像素 W×H</button>
      <button type="button" aria-pressed={mode === 'ratio'} onClick={() => setMode('ratio')}>比例 W:H</button>
    </div>
    <div className={styles.row}>
      <input ref={wRef} type="number" min={1} aria-label={mode === 'pixels' ? '像素宽度' : '比例宽比'} value={w} onChange={(e) => setW(e.target.value)} onKeyDown={(e) => onInputKeyDown('w', e)} />
      <span>{mode === 'pixels' ? '×' : ':'}</span>
      <input ref={hRef} type="number" min={1} aria-label={mode === 'pixels' ? '像素高度' : '比例高比'} value={h} onChange={(e) => setH(e.target.value)} onKeyDown={(e) => onInputKeyDown('h', e)} />
      <button type="button" aria-label="互换宽高" onClick={() => { setW(h); setH(w) }}>⇄</button>
      <button type="button" className={styles.apply} disabled={!canApply} onClick={handleApply}>应用</button>
    </div>
    <div className={styles.tiers} role="group" aria-label="输出清晰度档位">
      {mode === 'pixels'
        ? pixelTiers.map((o) => <button key={o.value} type="button" aria-pressed={pixelTier === o.value} data-custom-tier={o.value} onClick={() => setPixelTier(o.value)}>{o.label}</button>)
        : ratioTiers.map((o) => <button key={o.value} type="button" aria-pressed={ratioTier === o.value} data-custom-tier={o.value} onClick={() => setRatioTier(o.value)}>{o.label}</button>)}
    </div>
    {mode === 'pixels' && !snapped && <span className={styles.error}>请输入正整数宽高，例如 1024 × 1536</span>}
    {mode === 'pixels' && snapped?.changed && (
      <div className={styles.hintRow} data-custom-snap-hint>
        <span className={styles.warn}>{`长宽需为 16 的倍数，建议 ${snapped.w} × ${snapped.h}`}</span>
        <button type="button" className={styles.quickBtn} data-custom-snap-fill onClick={() => { setW(String(snapped.w)); setH(String(snapped.h)) }}>一键填入</button>
      </div>
    )}
    {mode === 'ratio' && (reducedRatio
      ? <span className={styles.hint} data-custom-ratio-reduced>{`最简比例 ${reducedRatio}`}</span>
      : <span className={styles.error}>请输入正整数比例，例如 16:9</span>)}
    {effectivePreview && <span className={styles.preview} data-custom-effective-size>{`实际下发：${effectivePreview.w} × ${effectivePreview.h}`}</span>}
    {exceedsAspect && suggestedMaxAspect !== null && (
      <div className={styles.hintRow} data-custom-ratio-warn>
        <span className={styles.warn}>{`超出当前模型建议上限 ${suggestedMaxAspect}:1（已放开，仍可强行提交）`}</span>
        <button type="button" className={styles.quickBtn} data-custom-ratio-clamp onClick={() => { const c = clampRatioToMaxAspect(numW, numH, suggestedMaxAspect); if (c) { setW(String(c.w)); setH(String(c.h)) } }}>{`按 ${suggestedMaxAspect}:1 贴近`}</button>
      </div>
    )}
    {outsideDeclared && <span className={styles.warn} data-custom-ratio-warn>超出当前模型声明比例档位（已放开，仍可强行提交）</span>}
    {mode === 'pixels' && pixelEffective && control.tier && (
      <span className={styles.hint}>{`此模型按比例及档位发送：${normalizeCustomRatio(`${pixelEffective.w}:${pixelEffective.h}`)} · ${pixelResolutionTier(`${pixelEffective.w}x${pixelEffective.h}`, control.tiers).toUpperCase()}`}</span>
    )}
  </div>
}

function Count({ control }: { control: Extract<PickerControl, { kind: 'count' }> }) {
  const [draft, setDraft] = useState(String(control.value))
  useEffect(() => setDraft(String(control.value)), [control.value])
  const value = Number(draft)
  const valid = draft.trim() !== '' && Number.isInteger(value) && value >= 1 && value <= control.max && (!control.allowed || control.allowed.includes(value))
  const step = (dir: number) => {
    const n = valid ? value : control.value
    const choices = control.allowed
    return choices ? (dir > 0 ? choices.find((v) => v > n) : [...choices].reverse().find((v) => v < n)) ?? n : n + dir
  }
  const set = (v: number) => { const n = Math.max(1, Math.min(control.max, v)); setDraft(String(n)); control.onApply(n) }
  return <div className={styles.control}><div className={styles.row} data-custom-count>
    <button type="button" aria-label="减少张数" disabled={value <= 1} onClick={() => set(step(-1))}>−</button>
    <input type="number" aria-label="自定义张数" min={1} max={control.max} step={1} value={draft} onChange={(e) => setDraft(e.target.value)}
      onBlur={() => { if (valid) control.onApply(value) }} onKeyDown={(e) => { if (e.key === 'Enter' && valid) { e.preventDefault(); control.onApply(value) } }} />
    <button type="button" aria-label="增加张数" disabled={value >= control.max} onClick={() => set(step(1))}>+</button>
    <button type="button" className={styles.apply} disabled={!valid} onClick={() => control.onApply(value)}>应用</button>
  </div>{!valid ? <span className={styles.error}>{control.allowed ? '网页渠道仅支持 ' + control.allowed.join(' / ') + ' 张' : '请输入 1–' + control.max + ' 的整数'}</span> : <span className={styles.hint}>{control.allowed ? '网页渠道实际支持 ' + control.allowed.join(' / ') + ' 张' : '独立生成任务 · 1–' + control.max + ' 张'}</span>}</div>
}
