import { useEffect, useState } from 'react'
import { customDimensionsPatch, parseCustomSize, pixelResolutionTier, normalizeCustomRatio } from '../../../domain/canvas/layout/customSize'
import { customSizeHintOf } from './creation/creationQualityParams'
import styles from './PickerCustomControl.module.css'

export type PickerControl = {kind:'dimensions'; ratio:string; resolution:string; tier: boolean; openAiPixels?: boolean; tiers?: readonly string[]; allowedRatios: readonly string[]; onApply(value:{ratio:string;resolution:string}):void}
  | {kind:'count'; value:number; max:number; allowed?: readonly number[]; onApply(value:number):void}

export function PickerCustomControl({control}:{control:PickerControl}) {
  return control.kind==='dimensions' ? <Dimensions control={control}/> : <Count control={control}/>
}

function Dimensions({control}:{control:Extract<PickerControl,{kind:'dimensions'}>}) {
  const pixel=parseCustomSize(control.resolution)
  const ratio=normalizeCustomRatio(control.ratio) || '1:1'
  const [mode,setMode]=useState<'pixels'|'ratio'>(pixel || control.allowedRatios.includes(ratio) ? 'pixels':'ratio')
  const pair=()=> mode==='pixels' ? [String(pixel?.w ?? 1024),String(pixel?.h ?? 1024)] : ratio.split(':')
  const [w,setW]=useState(pair()[0]!), [h,setH]=useState(pair()[1]!)
  useEffect(()=>{const values=mode==='pixels' ? [String(pixel?.w ?? 1024),String(pixel?.h ?? 1024)] : ratio.split(':');setW(values[0]!);setH(values[1]!)},[mode,control.resolution,control.ratio])
  const patch=customDimensionsPatch(mode,w,h,control.resolution)
  const rejected = control.openAiPixels && mode==='ratio' && Math.max(Number(w)/Number(h),Number(h)/Number(w))>3
  const hint=mode==='pixels' ? customSizeHintOf(w+'x'+h)?.text : patch ? '最简比例 '+patch.ratio : '请输入正整数，长短边比不超过 4:1'
  return <div className={styles.control} data-custom-dimensions>
    <div className={styles.tabs} role="group" aria-label="自定义尺寸方式">
      <button type="button" aria-pressed={mode==='pixels'} onClick={()=>setMode('pixels')}>像素 W×H</button>
      <button type="button" aria-pressed={mode==='ratio'} onClick={()=>setMode('ratio')}>比例 W:H</button>
    </div>
    <div className={styles.row}>
      <input type="number" min={1} aria-label={mode==='pixels'?'像素宽度':'比例宽比'} value={w} onChange={e=>setW(e.target.value)}/>
      <span>{mode==='pixels'?'×':':'}</span>
      <input type="number" min={1} aria-label={mode==='pixels'?'像素高度':'比例高比'} value={h} onChange={e=>setH(e.target.value)}/>
      <button type="button" aria-label="互换宽高" onClick={()=>{setW(h);setH(w)}}>⇄</button>
      <button type="button" className={styles.apply} disabled={!patch || rejected} onClick={()=>{if(patch && !rejected)control.onApply(patch)}}>应用</button>
    </div>
    {hint && <span className={!patch?styles.error:styles.hint}>{hint}</span>}
    {rejected && <span className={styles.error}>此像素接口只接受 3:1 以内的比例。</span>}
    {patch && mode==='pixels' && control.tier && <span className={styles.hint}>此模型按比例及档位发送：{patch.ratio} · {pixelResolutionTier(patch.resolution,control.tiers).toUpperCase()}</span>}
    {patch && control.tier && control.allowedRatios.length>0 && !control.allowedRatios.some(r=>normalizeCustomRatio(r)===patch.ratio) && <span className={styles.error}>此比例不在模型声明档位中，将原样发送，由上游确认支持。</span>}
  </div>
}
function Count({control}:{control:Extract<PickerControl,{kind:'count'}>}) {
  const [draft,setDraft]=useState(String(control.value))
  useEffect(()=>setDraft(String(control.value)),[control.value])
  const value=Number(draft), valid=draft.trim()!=='' && Number.isInteger(value) && value>=1 && value<=control.max && (!control.allowed || control.allowed.includes(value))
  const step=(dir:number)=> {const n=valid?value:control.value;const choices=control.allowed;return choices ? (dir>0?choices.find(v=>v>n):[...choices].reverse().find(v=>v<n)) ?? n : n+dir}
  const set=(v:number)=>{const n=Math.max(1,Math.min(control.max,v));setDraft(String(n));control.onApply(n)}
  return <div className={styles.control}><div className={styles.row} data-custom-count>
    <button type="button" aria-label="减少张数" disabled={value<=1} onClick={()=>set(step(-1))}>−</button>
    <input type="number" aria-label="自定义张数" min={1} max={control.max} step={1} value={draft} onChange={e=>setDraft(e.target.value)}
      onBlur={()=>{if(valid)control.onApply(value)}} onKeyDown={e=>{if(e.key==='Enter'&&valid){e.preventDefault();control.onApply(value)}}}/>
    <button type="button" aria-label="增加张数" disabled={value>=control.max} onClick={()=>set(step(1))}>+</button>
    <button type="button" className={styles.apply} disabled={!valid} onClick={()=>control.onApply(value)}>应用</button>
  </div>{!valid ? <span className={styles.error}>{control.allowed?'网页渠道仅支持 '+control.allowed.join(' / ')+' 张':'请输入 1–'+control.max+' 的整数'}</span> : <span className={styles.hint}>{control.allowed?'网页渠道实际支持 '+control.allowed.join(' / ')+' 张':'独立生成任务 · 1–'+control.max+' 张'}</span>}</div>
}
