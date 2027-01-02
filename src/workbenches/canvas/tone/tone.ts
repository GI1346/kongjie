export type Point = {x:number; y:number}
export type Curve = Point[]
export const identity = (): Curve => [{x:0,y:0},{x:255,y:255}]
export const initialTone = () => ({
  hue:0, saturation:0, lightness:0, center:-1, feather:30, colorize:false,
  curves:[identity(),identity(),identity(),identity()],
})
export type Tone = ReturnType<typeof initialTone>
export const changed = (t:Tone) => !!(t.hue || t.saturation || t.lightness || t.colorize || t.curves.some(c=>c.some(p=>p.x!==p.y)))
export const clamp = (x:number,max=255,min=0) => Math.min(max,Math.max(min,x))

// Monotone cubic interpolation. A turning point has a horizontal tangent.
export function table(points:Curve) {
  const slopes = points.slice(1).map((p,i)=>(p.y-points[i]!.y)/(p.x-points[i]!.x))
  const tangent = points.map((_,i)=>{
    const a=slopes[i-1],b=slopes[i]
    if(a===undefined)return b ?? 0
    if(b===undefined)return a
    return a*b<=0 ? 0 : 2*a*b/(a+b)
  })
  const lut=new Uint8ClampedArray(256)
  for(let i=1;i<points.length;i++){
    const a=points[i-1]!,b=points[i]!,dx=b.x-a.x
    for(let x=a.x;x<=b.x;x++){
      const t=(x-a.x)/dx,u=1-t
      lut[x]=a.y*u*u*(1+2*t)+b.y*t*t*(1+2*u)+dx*t*u*(u*tangent[i-1]!-t*tangent[i]!)
    }
  }
  return lut
}

export function hueOf(r:number,g:number,b:number) {
  const hi=Math.max(r,g,b),d=hi-Math.min(r,g,b)
  if(!d)return 0
  return (360+60*(hi===r?(g-b)/d:hi===g?2+(b-r)/d:4+(r-g)/d))%360
}
function component(h:number,l:number,a:number,n:number) {
  const k=(n+h/30+12)%12
  return Math.round(255*(l-a*Math.max(-1,Math.min(k-3,9-k,1))))
}
export function processor(t:Tone) {
  const master=table(t.curves[0]!)
  const maps=t.curves.slice(1).map(c=>table(c).map(v=>master[v]!))
  const adjust=t.hue||t.saturation||t.lightness||t.colorize
  return (pixels:Uint8ClampedArray)=>{
    for(let i=0;i<pixels.length;i+=4){
      if(!pixels[i+3])continue
      let r=pixels[i]!,g=pixels[i+1]!,b=pixels[i+2]!
      if(adjust){
        const hi=Math.max(r,g,b),lo=Math.min(r,g,b),h=hueOf(r,g,b)
        const dist=Math.abs((h-t.center+540)%360-180)
        const weight=t.center<0?1:hi===lo?0:clamp((30+t.feather-dist)/Math.max(1,t.feather),1)
        if(weight){
          let l=(hi+lo)/510
          const s=hi===lo?0:(hi-lo)/(255-Math.abs(hi+lo-255))
          const sat=t.colorize?clamp((35+t.saturation)/100,1):clamp(s*(1+t.saturation/100),1)
          const angle=(360+(t.colorize?0:h)+t.hue)%360
          l+=(t.lightness>0?1-l:l)*t.lightness/100
          const a=sat*Math.min(l,1-l)
          r=Math.round(r+(component(angle,l,a,0)-r)*weight)
          g=Math.round(g+(component(angle,l,a,8)-g)*weight)
          b=Math.round(b+(component(angle,l,a,4)-b)*weight)
        }
      }
      pixels[i]=maps[0]![r]!
      pixels[i+1]=maps[1]![g]!
      pixels[i+2]=maps[2]![b]!
    }
  }
}
export function histogram(pixels:Uint8ClampedArray, channel:number){
  const counts=new Uint32Array(256)
  for(let i=0;i<pixels.length;i+=4){
    if(!pixels[i+3])continue
    const v=channel?pixels[i+channel-1]!:Math.round(pixels[i]!*.299+pixels[i+1]!*.587+pixels[i+2]!*.114)
    counts[v]=counts[v]!+1
  }
  return counts
}
export function levels(low:number,high:number):Curve{
  if(high<=low)return identity()
  return [{x:0,y:0},...(low?[{x:low,y:0}]:[]),...(high<255?[{x:high,y:255}]:[]),{x:255,y:255}]
}
export function autoCurve(hist:Uint32Array){
  const cutoff=hist.reduce((a,b)=>a+b,0)*0.005
  let low=0, high=255, sum=0
  while(low<255&&(sum+=hist[low]!)<=cutoff)low++
  sum=0
  while(high>0&&(sum+=hist[high]!)<=cutoff)high--
  return levels(low,high)
}
