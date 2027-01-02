import { useState, useRef, type Dispatch, type SetStateAction } from 'react'
import { IconCheck, IconClose, IconUndo, IconRedo, IconMirrorH, IconMirrorV } from '../toolbar/icons'
import type { RotationCrop } from '../rotate/bakeRotate'
import styles from './LightboxLayer.module.css'
type Setter<T> = Dispatch<SetStateAction<T>>
export function RotationTools({ angle, setAngle, mirrorH, mirrorV, setMirrorH, setMirrorV, setMode, rotating2, saveRotation, frame, setFrame, initialFrame, size }: {
  angle: number; setAngle: Setter<number>; mirrorH: boolean; mirrorV: boolean
  setMirrorH: Setter<boolean>; setMirrorV: Setter<boolean>; setMode: (mode: 'view') => void
  rotating2: boolean; saveRotation: () => Promise<void>; frame?: RotationCrop; setFrame: Setter<RotationCrop | undefined>
  initialFrame?: RotationCrop; size?: {width:number; height:number}
}) {
  const [rotateStep, setRotateStep] = useState(90)
  const [draft, setDraft] = useState<string>()
  const value = Math.round(angle * 10) / 10 % 360
  return (
          <div className={styles.cropBar} data-rotate-toolbar>
            <button
              type="button"
              className={styles.editorClose}
              data-rotate-close
              title="返回查看"
              aria-label="返回查看"
              onClick={() => setMode('view')}
            >
              <IconClose size={16} />
              <span>旋转与镜像</span>
            </button>
            <span className={styles.barDivider} />
            <button
              type="button"
              className={styles.editorTool}
              data-rotate-left
              title={`逆时针转 ${rotateStep}°`}
              aria-label="逆时针转"
              onClick={() => setAngle((a) => a - rotateStep)}
            >
              <IconUndo size={16} />
            </button>
            <label className={styles.editorAngle}>
              <input aria-label="旋转角度" type="number" step="0.1" className={styles.editorStep}
                style={{width:76}} value={draft ?? value} onBlur={()=>setDraft(undefined)}
                onDoubleClick={()=>{setAngle(0); setDraft(undefined)}}
                onKeyDown={e=>{if(e.key==='Enter') e.currentTarget.blur()}}
                onChange={e=>{
                  setDraft(e.target.value)
                  if(Number.isFinite(e.target.valueAsNumber)) setAngle(Math.round(e.target.valueAsNumber*10)/10%360)
                }}/>°
              <span data-rotate-angle style={{position:'absolute',opacity:0,pointerEvents:'none'}}>{value}°</span>
            </label>
            <button
              type="button"
              className={styles.editorTool}
              data-rotate-right
              title={`顺时针转 ${rotateStep}°`}
              aria-label="顺时针转"
              onClick={() => setAngle((a) => a + rotateStep)}
            >
              <IconRedo size={16} />
            </button>
            <label className={styles.editorStepWrap}>
              <span className={styles.ratioLabel}>步长</span>
              <input
                className={styles.editorStep}
                data-rotate-step
                type="number"
                min={1}
                max={180}
                step={1}
                value={rotateStep}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  if (Number.isFinite(n) && n >= 1 && n <= 180) setRotateStep(Math.round(n))
                }}
              />
              <span className={styles.ratioLabel}>°</span>
            </label>
            <span className={styles.barDivider} />
            <button
              type="button"
              className={mirrorH ? styles.editorToolOn : styles.editorTool}
              data-rotate-mirror-h
              aria-pressed={mirrorH}
              title="左右镜像" aria-label="左右镜像"
              onClick={() => setMirrorH((v) => !v)}
            >
              <IconMirrorH size={16} />
            </button>
            <button
              type="button"
              className={mirrorV ? styles.editorToolOn : styles.editorTool}
              data-rotate-mirror-v
              aria-pressed={mirrorV}
              title="上下镜像" aria-label="上下镜像"
              onClick={() => setMirrorV((v) => !v)}
            >
              <IconMirrorV size={16} />
            </button>
            <span className={styles.barDivider} />
            <button
              type="button"
              className={styles.editorSave}
              onClick={()=>setFrame(frame ? undefined : initialFrame)} aria-pressed={!!frame} data-rotate-crop
            >{frame ? '取消裁剪' : '裁剪'}</button>
            <button className={styles.editorClose} onClick={()=>{setAngle(0);setMirrorH(false);setMirrorV(false);setFrame(undefined)}}>重置</button>
            <span className={styles.editorAngle}>{size && [size.width,size.height].join('×')}</span>
            <button className={styles.editorSave}
              data-rotate-save
              disabled={rotating2}
              onClick={() => void saveRotation()}
            >
              <IconCheck size={16} />
              <span>{rotating2 ? '保存中…' : '保存'}</span>
            </button>
          </div>
  )
}

export function RotationFrame({ bounds, frame, setFrame, angle, setAngle }: {
  bounds: RotationCrop; frame?: RotationCrop; setFrame: Setter<RotationCrop | undefined>
  angle: number; setAngle: Setter<number>
}) {
  const drag = useRef<((e:React.PointerEvent)=>void) | null>(null)
  const rect = frame ?? bounds
  return <div className={styles.turnLayer} onPointerDown={e=>{
    if(e.button!==0 || (e.target as HTMLElement).classList.contains(styles.turnGrid!))return
    e.stopPropagation()
    const {clientX:x,clientY:y}=e
    const corner=(e.target as HTMLElement).dataset.corner
    const stage=e.currentTarget.getBoundingClientRect()
    e.currentTarget.setPointerCapture(e.pointerId)
    if(corner && frame){
      drag.current=p=>{
        const dx=(p.clientX-x)*(corner.includes('w')?-1:1),dy=(p.clientY-y)*(corner.includes('n')?-1:1)
        const width=Math.max(32,frame.width+dx),height=Math.max(32,frame.height+dy)
        setFrame({width,height,left:frame.left+(corner.includes('w')?frame.width-width:0),top:frame.top+(corner.includes('n')?frame.height-height:0)})
      }
    }else{
      const polar=(a:number,b:number)=>Math.atan2(b-stage.top-bounds.top-bounds.height/2,a-stage.left-bounds.left-bounds.width/2)
      let last=polar(x,y), total=angle
      drag.current=p=>{
        const next=polar(p.clientX,p.clientY),diff=next-last
        last=next
        total+=Math.atan2(Math.sin(diff),Math.cos(diff))*180/Math.PI
        setAngle(p.shiftKey?Math.round(total/15)*15:Math.round(total*10)/10)
      }
    }
  }} onPointerMove={e=>drag.current?.(e)} onLostPointerCapture={()=>{drag.current=null}} onClick={e=>e.stopPropagation()}>
    <div style={rect} className={styles.turnGrid} data-cut={!!frame}>
      {['nw','ne','sw','se'].map(c=><i key={c} data-corner={c} style={{
        left:c.includes('w')?-6:'calc(100% - 6px)',top:c.includes('n')?-6:'calc(100% - 6px)',
        cursor:frame?c+'-resize':'crosshair'
      }}/>)}
    </div>
    <span className={styles.turnHint}>框外拖动旋转 · Shift 吸附 15° · 框内拖动平移</span>
  </div>
}
