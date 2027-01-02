import { describe, it, expect } from 'vitest'
import { autoCurve, changed, histogram, identity, initialTone, processor, table } from './tone'

describe('照片调色',()=>{
  it('默认恒等、透明像素不计入直方图',()=>{
    const p=new Uint8ClampedArray([0,1,255,0,5,129,240,128])
    const q=p.slice()
    processor(initialTone())(q)
    expect(q).toEqual(p)
    expect(histogram(q,1)[0]).toBe(0)
    expect(histogram(q,1)[5]).toBe(1)
    expect(changed(initialTone())).toBe(false)
  })
  it('蓝色局部调整保留红、白和 alpha',()=>{
    const p=new Uint8ClampedArray([0,0,255,128,255,0,0,255,255,255,255,255])
    processor({...initialTone(),center:240,hue:120,lightness:-20})(p)
    expect([...p]).toEqual([204,0,0,128,255,0,0,255,255,255,255,255])
  })
  it('先分通道后总曲线，端点可调整',()=>{
    const t=initialTone()
    t.curves[0]=[{x:0,y:255},{x:255,y:0}]
    t.curves[1]=[{x:0,y:0},{x:255,y:120}]
    const p=new Uint8ClampedArray([255,0,0,255])
    processor(t)(p)
    expect([...p]).toEqual([135,255,255,255])
    expect(autoCurve(new Uint32Array(256))).toEqual(identity())
  })
  it('平滑插值采样命中控制点，单调曲线不产生反向阶梯',()=>{
    const lut=table([identity()[0]!,{x:60,y:125},identity()[1]!])
    expect(lut[60]).toBe(125)
    expect(lut.every((n,i)=>!i||n>=lut[i-1]!)).toBe(true)
  })
})
