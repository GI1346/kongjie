import { expect,it } from 'vitest'
import { createMemoryStorage } from '../../platform/memory'
import type { NetworkPort,NetworkResponse } from '../../platform/ports'
import { createInspirationRepository, pauseInspirationWrites } from './inspirationRepository'
import { inspirationMediaUrls, validatedInspirationMime } from '../../domain/inspiration/media'

const fixtureUrl='https://raw.githubusercontent.com/example/repo/main/image.png'
function image(seed:number) {return Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,seed,73,72,68,82])}
function response(bytes:Uint8Array,type:string,status=200):NetworkResponse {return {status,headers:{'Content-Type':type},arrayBuffer:async()=>bytes.buffer as ArrayBuffer,text:async()=>'',json:async <T>()=>null as T}}
function network(fn:NetworkPort['request']):NetworkPort {return {request:fn,async *stream(){}}}

it('requires image header and supported file magic while accepting a mislabeled PNG; maps only known GitHub mirrors',()=>{
  expect(validatedInspirationMime(image(1),'image/jpeg')).toBe('image/png')
  expect(validatedInspirationMime(Uint8Array.from([0,0,0,16,102,116,121,112,97,118,105,102,0,0,0,0]),'image/avif')).toBe('image/avif')
  expect(validatedInspirationMime(image(1),'text/html')).toBeNull()
  expect(validatedInspirationMime(new TextEncoder().encode('<html>error</html>'),'image/png')).toBeNull()
  expect(inspirationMediaUrls(fixtureUrl)).toEqual([fixtureUrl,'https://cdn.jsdelivr.net/gh/example/repo@main/image.png'])
  expect(inspirationMediaUrls('https://cdn.jsdelivr.net/gh/example/repo@main/image.png')).toEqual(['https://cdn.jsdelivr.net/gh/example/repo@main/image.png',fixtureUrl])
  expect(inspirationMediaUrls('http://127.0.0.1/image.png')).toEqual([])
  expect(inspirationMediaUrls('https://cdn.jsdelivr.net/gh/BaYue-SYJ/shuixian-prompts@main/shuixian-unified/images/originals/14347.jpg')[0]).toBe('https://r2.qqsrc.com/images/originals/14347.jpg')
})

it('repairs missing cache, rejects HTML, retries mirror and merges 24 simultaneous cache writes',async()=>{
  const storage=createMemoryStorage()
  const cases=Array.from({length:24},(_,i)=>({id:'c'+i,imageUrl:fixtureUrl+'?i='+i,...(i===0?{imageHash:'missing'}:{})}))
  await storage.put('inspirationCache',{id:'s',sourceId:'s',cases,fetchedAt:1})
  const requested:string[]=[]
  const repo=createInspirationRepository(storage,network(async req=>{
    requested.push(req.url); expect(req.publicOnly).toBe(true)
    return req.url.includes('raw.githubusercontent') ? response(new TextEncoder().encode('<html>error</html>'),'image/png') : response(image(Number(new URL(req.url).searchParams.get('i'))),'image/png')
  }),true)
  const hashes=await Promise.all(cases.map(c=>repo.cacheImage('s',c.id,c.imageUrl)))
  expect(hashes.every(Boolean)).toBe(true)
  expect(new Set(hashes).size).toBe(24)
  expect((await repo.read('s'))?.cases.map(c=>c.imageHash)).toEqual(hashes)
  expect(await storage.query('assets',{})).toHaveLength(24)
  expect(requested).toHaveLength(48)
})

it('never writes a bad response, clears stale imageHash, and ignores late writes during maintenance',async()=>{
  const storage=createMemoryStorage()
  await storage.put('inspirationCache',{id:'s',cases:[{id:'c',imageUrl:fixtureUrl,imageHash:'bad'}]})
  const repo=createInspirationRepository(storage,network(async()=>response(new TextEncoder().encode('<html>error</html>'),'image/png')))
  expect(await repo.cacheImage('s','c',fixtureUrl)).toBeNull()
  expect((await repo.read('s'))?.cases[0]?.imageHash).toBeUndefined()
  expect(await storage.query('assets',{})).toEqual([])
  let finish!: (response:NetworkResponse)=>void
  const late=createInspirationRepository(storage,network(()=>new Promise(resolve=>{finish=resolve})))
  const pending=late.cacheImage('s','c',fixtureUrl)
  while(!finish) await Promise.resolve()
  const resume=await pauseInspirationWrites(storage)
  await storage.delete('inspirationCache','s'); finish(response(image(3),'image/png'))
  expect(await pending).toBeNull(); expect(await storage.query('assets',{})).toEqual([]); resume()
})
