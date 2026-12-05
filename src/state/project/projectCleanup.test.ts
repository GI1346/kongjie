import { expect,it } from 'vitest'
import { createMemoryStorage } from '../../platform/memory'
import { createProjectRepository } from './repository'
import { freshAssetOf, rememberFreshAsset } from '../../platform/freshAssets'

it('purges only trashed projects, removes snapshots/ledger/log rows and invalidates owned assets while protecting shares', async () => {
  const storage=createMemoryStorage()
  const repo=createProjectRepository(storage)
  const a=await repo.create({name:'trash'}), b=await repo.create({name:'keep'})
  await repo.remove(a.id)
  for(const hash of ['private','shared','favorite','inspiration']) await storage.put('assets',{id:hash,hash,projectId:a.id,bytes:new Uint8Array(32),thumb:new Uint8Array(8)})
  await storage.put('nodes',{id:'n',projectId:a.id,data:{generationHistory:[{assetHash:'private'}]}})
  await storage.put('snapshots',{id:'snapshot',projectId:a.id,nodes:[{data:{assetHash:'shared'}}]})
  await storage.put('referenceItems',{id:'ref',projectId:a.id,assetHash:'favorite'})
  await storage.put('referenceUsages',{id:'usage',projectId:a.id})
  await storage.put('runRecords',{id:'log',projectId:a.id,outputHashes:['private']})
  await storage.put('nodes',{id:'keep',projectId:b.id,data:{rows:[{cells:{x:{assets:[{assetHash:'shared'}]}}}]}})
  await storage.put('assetLibrary',{id:'saved',hash:'favorite'})
  await storage.put('inspirationCache',{id:'source',cases:[{imageHash:'inspiration'}]})
  rememberFreshAsset('private',new Blob(['test']))
  const [trash]=await repo.listDeleted()
  expect(trash.cleanup).toMatchObject({associatedAssets:4,deletedAssets:1,deletedLogs:1,estimatedBytes:40})
  const stats=await repo.purgeMany([a.id,b.id])
  expect(stats).toMatchObject({deletedProjects:1,deletedAssets:1,deletedLogs:1,freedBytes:40})
  expect(freshAssetOf('private')).toBeNull()
  expect((await storage.query('assets',{})).map(row=>row.id).sort()).toEqual(['favorite','inspiration','shared'])
  for(const table of ['snapshots','referenceItems','referenceUsages','runRecords'] as const) expect(await storage.query(table,{})).toEqual([])
  expect(await storage.query('nodes',{})).toHaveLength(1)
})
