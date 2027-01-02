import { useEffect, useMemo, useRef, useState } from 'react'
import { useCanvasStore } from '../storeContext'
import { usePlatform } from '../../../app/providers/PlatformProvider'
import { saveEditedImage } from '../rotate/bakeRotate'
import { autoCurve, changed, clamp, histogram, hueOf, identity, initialTone, levels, processor, table, type Tone, type Curve } from './tone'
import styles from './ToneEditor.module.css'

const ranges=['全图','红色','黄色','绿色','青色','蓝色','洋红']
const channels=['RGB','红','绿','蓝']
const gradients='linear-gradient(to right,red,yellow,lime,cyan,blue,magenta,red)'
const presets:Record<string, Curve>={
  原始:identity(),
  提亮:[{x:0,y:0},{x:125,y:154},{x:255,y:255}],
  加深:[{x:0,y:0},{x:125,y:96},{x:255,y:255}],
  增强对比:[{x:0,y:0},{x:64,y:45},{x:191,y:210},{x:255,y:255}],
}
type EditorProps={hash:string;nodeId:string;close:()=>void}

export function ToneEditor({hash,nodeId,close}:EditorProps){
  const store=useCanvasStore(),platform=usePlatform()
  const dialog=useRef<HTMLDialogElement>(null)
  const source=useRef<ImageBitmap|null>(null)
  const canvas=useRef<HTMLCanvasElement>(null)
  const [original,setOriginal]=useState<ImageData>()
  const [tone,setTone]=useState(initialTone)
  const [curves,setCurves]=useState(false)
  const [before,setBefore]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [picker,setPicker]=useState('')
  const patch=(p:Partial<Tone>)=>setTone(t=>({...t,...p}))
  useEffect(()=>{
    const el=dialog.current!
    el.showModal()
    let done=false
    void (async()=>{
      const asset=await platform.assets.read(hash)
      if(!asset) throw new Error()
      const img=await createImageBitmap(new Blob([asset.bytes.slice().buffer],{type:asset.mime}))
      if(done){img.close();return}
      source.current=img
      const c=canvas.current!,scale=Math.min(1,1250/img.width,940/img.height)
      c.width=Math.max(1,Math.round(img.width*scale))
      c.height=Math.max(1,Math.round(img.height*scale))
      const g=c.getContext('2d')!
      g.drawImage(img,0,0,c.width,c.height)
      setOriginal(g.getImageData(0,0,c.width,c.height))
    })().catch(()=>{if(!done)setError('原图读取失败')})
    return ()=>{done=true;source.current?.close();source.current=null;el.close()}
  },[hash,platform])
  useEffect(()=>{
    if(!original)return
    const id=requestAnimationFrame(()=>{
      const output=new ImageData(original.data.slice(),original.width,original.height)
      if(!before) processor(tone)(output.data)
      canvas.current?.getContext('2d')?.putImageData(output,0,0)
    })
    return ()=>cancelAnimationFrame(id)
  },[original,tone,before])

  const save=async()=>{
    const img=source.current,node=store.getSnapshot().nodes.find(n=>n.id===nodeId)
    if(!img||!node||busy||!changed(tone))return
    setBusy(true)
    const c=document.createElement('canvas')
    try{
      c.width=img.width;c.height=img.height
      const g=c.getContext('2d',{willReadFrequently:true})!
      g.drawImage(img,0,0)
      const process=processor(tone)
      for(let y=0;y<c.height;y+=128){
        const band=g.getImageData(0,y,c.width,Math.min(128,c.height-y))
        process(band.data)
        g.putImageData(band,0,y)
        if(y%512===0)await new Promise(r=>setTimeout(r,0))
        if(source.current!==img)return
      }
      await saveEditedImage(store,node,c,'调色')
      store.closeLightbox()
    }catch{setError('保存失败，请检查原图和可用内存');setBusy(false)}
    finally{c.width=0}
  }
  const pick=(e:React.MouseEvent<HTMLCanvasElement>)=>{
    if(!picker||!original)return
    const r=e.currentTarget.getBoundingClientRect()
    const x=Math.floor((e.clientX-r.left)/r.width*original.width)
    const y=Math.floor((e.clientY-r.top)/r.height*original.height)
    const i=4*(x+y*original.width),p=original.data.slice(i,i+4)
    if(!p[3])return
    if(picker==='取色')patch({center:Math.round(hueOf(p[0]!,p[1]!,p[2]!))%360})
    else{
      processor({...tone,curves:initialTone().curves})(p)
      const next=tone.curves.slice()
      const gray=Math.round((p[0]!+p[1]!+p[2]!)/3)
      for(let j=0;j<3;j++){
        const v=p[j]!
        next[j+1]=picker==='黑场'?levels(v,255):picker==='白场'?levels(0,v):
          v===0||v===255?identity():[{x:0,y:0},{x:v,y:gray},{x:255,y:255}]
      }
      patch({curves:next})
    }
    setPicker('')
  }
  const dropper=(name:string)=><button key={name} aria-pressed={picker===name} onClick={()=>setPicker(picker===name?'':name)}>{name}</button>
  const slider=(name:string,key:'hue'|'saturation'|'lightness'|'feather',max:number,min=-max)=>{
    const update=(value:number)=>patch({[key]:clamp(Math.round(value),max,min)})
    return <label>{name}
      <input aria-label={name} type="range" min={min} max={max} value={tone[key]} onChange={e=>update(Number(e.target.value))}/>
      <input aria-label={name+'数值'} data-tone-hue={key==='hue'?true:undefined} type="number" min={min} max={max} value={tone[key]} onChange={e=>update(Number(e.target.value))}/>
    </label>
  }
  const custom=tone.center>=0&&tone.center%60!==0
  return <dialog ref={dialog} className={styles.editor} aria-label="调色" onCancel={e=>{e.preventDefault();if(!busy)close()}}
    onKeyDown={e=>e.stopPropagation()}>
    <header><strong>调色</strong><span>{error|| (picker?'点击图片采样 · '+picker:source.current&&[source.current.width,source.current.height].join(' × '))}</span>
      <button onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);setBefore(true)}} onLostPointerCapture={()=>setBefore(false)}
        onKeyDown={e=>{if(e.key===' ')setBefore(true)}} onKeyUp={()=>setBefore(false)} onBlur={()=>setBefore(false)}>按住看原图</button>
      <button disabled={busy} onClick={()=>{setTone(initialTone());setPicker('')}}>重置</button>
      <button disabled={busy} onClick={close}>取消</button>
      <button data-tone-save disabled={busy||!original||!changed(tone)} onClick={()=>void save()}>{busy?'保存中…':'保存为新图'}</button>
    </header>
    <section><div className={styles.stage}><canvas ref={canvas} onClick={pick} style={{cursor:picker?'crosshair':'default'}}/></div>
      <aside>
        <nav><button aria-pressed={!curves} onClick={()=>{setCurves(false);setPicker('')}}>色相 / 饱和度</button>
          <button data-tone-curves aria-pressed={curves} onClick={()=>{setCurves(true);setPicker('')}}>曲线</button></nav>
        {curves?<CurvePanel {...{tone,patch,original,dropper}}/>:<>
          <nav><select aria-label="颜色范围" value={tone.center} onChange={e=>patch({center:Number(e.target.value)})}>
            {ranges.map((name,i)=><option key={name} value={i===0?-1:(i-1)*60}>{name}</option>)}
            {custom&&<option value={tone.center}>取色 {tone.center}°</option>}
          </select>{dropper('取色')}</nav>
          <div style={{height:12,background:gradients}}/>
          <Spectrum tone={tone}/>
          {slider('色相','hue',180)}
          {slider('饱和度','saturation',100)}
          {slider('明度','lightness',100)}
          {tone.center>=0&&slider('羽化','feather',90,0)}
          <label><input type="checkbox" checked={tone.colorize} onChange={e=>patch({colorize:e.target.checked})}/>着色</label>
        </>}
      </aside>
    </section>
  </dialog>
}

function Spectrum({tone}:{tone:Tone}){
  const ref=useRef<HTMLCanvasElement>(null)
  useEffect(()=>{
    const g=ref.current!.getContext('2d')!
    for(let x=0;x<360;x++){g.fillStyle='hsl('+x+' 100% 50%)';g.fillRect(x,0,1,1)}
    const data=g.getImageData(0,0,360,1)
    processor(tone)(data.data)
    g.putImageData(data,0,0)
  },[tone])
  return <canvas ref={ref} width={360} height={1} style={{width:'100%',height:12,display:'block',marginTop:2}}/>
}

function CurvePanel({tone,patch,original,dropper}:{
  tone:Tone;patch:(p:Partial<Tone>)=>void;original?:ImageData;dropper:(name:string)=>React.ReactNode
}){
  const [channel,setChannel]=useState(0),[index,select]=useState(0)
  const points=tone.curves[channel]!,point=points[index]
  const hist=useMemo(()=>histogram(original?.data??new Uint8ClampedArray(),channel),[original,channel])
  const grid=useRef<HTMLCanvasElement>(null)
  useEffect(()=>{
    const el=grid.current!,g=el.getContext('2d')!
    const peak=Math.log1p(Math.max(...hist))||1
    g.setTransform(2,0,0,2,0,0)
    g.clearRect(0,0,256,256)
    g.strokeStyle=g.fillStyle=getComputedStyle(el).color
    g.globalAlpha=.23
    hist.forEach((v,x)=>g.fillRect(x,256,1,-245*Math.log1p(v)/peak))
    g.beginPath()
    for(let n=64;n<255;n+=64){
      g.moveTo(n,0);g.lineTo(n,256);g.moveTo(0,n);g.lineTo(256,n)
    }
    g.lineWidth=1;g.stroke()
    g.setLineDash([4,4]);g.beginPath();g.moveTo(0,255);g.lineTo(255,0);g.stroke()
    g.setLineDash([]);g.globalAlpha=1;g.lineWidth=1.6;g.beginPath()
    table(points).forEach((v,x)=>g.lineTo(x,255-v))
    g.stroke()
    points.forEach((p,i)=>{
      g.beginPath();g.arc(p.x,255-p.y,i===index?6:4,0,2*Math.PI);g.fill()
    })
  },[hist,index,points])
  const set=(curve:Curve,i=0)=>{
    const curves=tone.curves.slice()
    curves[channel]=curve
    patch({curves});select(i)
  }
  const move=(x:number,y:number)=>{
    if(!point)return
    const left=points[index-1],right=points[index+1]
    const next=points.slice()
    next[index]={x:left&&right?clamp(x,right.x-1,left.x+1):point.x,y:clamp(y)}
    set(next,index)
  }
  const position=(e:React.PointerEvent<HTMLCanvasElement>)=>{
    const b=e.currentTarget.getBoundingClientRect()
    return {x:clamp(Math.round((e.clientX-b.left)*255/b.width)),y:clamp(Math.round((b.bottom-e.clientY)*255/b.height))}
  }
  const remove=()=>{if(index>0&&index<points.length-1)set(points.filter((_,i)=>i!==index))}
  return <>
    <nav>{channels.map((name,i)=><button key={name} aria-pressed={channel===i} onClick={()=>{setChannel(i);select(0)}}>{name}</button>)}</nav>
    <nav><select aria-label="曲线预设" value="" onChange={e=>set(presets[e.target.value]!)}>
      <option value="" disabled>预设</option>{Object.keys(presets).map(k=><option key={k}>{k}</option>)}
    </select><button onClick={()=>set(autoCurve(hist))}>自动</button><button onClick={()=>set(identity())}>重置通道</button></nav>
    <canvas ref={grid} width={512} height={512} tabIndex={0} aria-label="曲线控制点" data-tone-grid
      onKeyDown={e=>{if(e.key==='Delete'||e.key==='Backspace')remove()}}
      onPointerDown={e=>{
        const p=position(e)
        e.currentTarget.focus()
        e.currentTarget.setPointerCapture(e.pointerId)
        const i=points.findIndex(q=>Math.hypot(q.x-p.x,q.y-p.y)<9||q.x===p.x)
        if(i>=0)select(i)
        else{
          const next=[...points,p].sort((a,b)=>a.x-b.x)
          set(next,next.indexOf(p))
        }
      }}
      onPointerMove={e=>{
        if(!e.currentTarget.hasPointerCapture(e.pointerId))return
        const p=position(e);move(p.x,p.y)
      }}/>
    <nav>{point&&<><label>输入<input type="number" min={0} max={255} value={point.x} disabled={!index||index===points.length-1} onChange={e=>move(Math.round(Number(e.target.value)),point.y)}/></label>
      <label>输出<input type="number" min={0} max={255} value={point.y} onChange={e=>move(point.x,Math.round(Number(e.target.value)))}/></label></>}
      <button disabled={!point||!index||index===points.length-1} onClick={remove}>删除点</button></nav>
    <nav>吸管{['黑场','灰场','白场'].map(dropper)}</nav>
  </>
}
