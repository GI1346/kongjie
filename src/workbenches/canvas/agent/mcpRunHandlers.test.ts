import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAllSpecs } from '../../../domain/canvas/nodeSpecs'
import { createMemoryPlatform } from '../../../platform/memory'
import { createManualRecipes } from '../../../state/channel/channelStore/manualRecipes'
import { createCanvasStore } from '../../../state/workbenches/canvas/store'
import { canvasRunStatesOf } from '../execution/canvasRunState'
import type { CanvasExecutionApi } from '../execution/CanvasExecutionProvider'
import { executeMcpRunTool, resetMcpInFlightRunsForTests } from './mcpRunHandlers'

const tick = () => new Promise(resolve => setTimeout(resolve, 0))
function setup(runNode: CanvasExecutionApi['runNode']) {
  const store = createCanvasStore({ platform: createMemoryPlatform(), projectId: 'batch', debounceMs: 0 })
  for (const id of ['a','b','c','d']) store.dispatch({
    kind: 'node.create', id, type: 'generation', projectId: 'batch', at: { x: 0, y: 0 },
    data: { mode: 'image', prompt: id },
  })
  const graph = store.getSnapshot()
  vi.spyOn(store, 'getSnapshot').mockReturnValue({ ...graph, edges: [
    { id: 'ac', source: 'a', target: 'c' }, { id: 'bd', source: 'b', target: 'd' },
  ] as typeof graph.edges })
  const execution: CanvasExecutionApi = {
    runNode, cancel: vi.fn(), runGroup: vi.fn(), appendRecord: vi.fn(), completeText: vi.fn(),
    isRunning: false, nodeStates: new Map(), nodeStateOf: () => undefined,
  }
  return (tool: string, args: object) => executeMcpRunTool(tool, args, { store, execution })
}

describe('MCP 并发与锁定', () => {
  beforeEach(() => {
    registerAllSpecs()
    resetMcpInFlightRunsForTests()
    canvasRunStatesOf('batch').clear()
  })

  it('全部停止会中止正在准备的节点和未派发的下游', async () => {
    const calls: string[] = []
    const run = setup(async (id, opts) => {
      calls.push(id)
      await new Promise<void>(resolve => opts?.signal?.addEventListener('abort', () => resolve()))
      return undefined
    })
    await run('runFrom', { nodeId: 'a' })
    expect(await run('stopRun', {})).toMatchObject({ stoppedNodeIds: ['a','c'] })
    await tick()
    expect(calls).toEqual(['a'])
    expect(canvasRunStatesOf('batch').get('c')?.kind).toBe('canceled')
  })

  it.each(['throw','failed'])('单支失败 %s 只阻止该支下游', async mode => {
    const calls: string[] = []
    const run = setup(async id => {
      calls.push(id)
      if (id !== 'a') return undefined
      if (mode === 'throw') throw new Error('a failed')
      return { ok: true, planId: 'p', executedNodeIds: [id], incomplete: true }
    })
    await run('runFrom', { nodeIds: ['a','b'] })
    await tick()
    expect(calls).toEqual(['a','b','d'])
    expect(canvasRunStatesOf('batch').has('b')).toBe(false)
    expect(canvasRunStatesOf('batch').get('c')?.kind).toBe('canceled')
  })

  it('混合提交只启动空闲节点', async () => {
    const calls: string[] = []
    const run = setup(async id => { calls.push(id); await tick(); return undefined })
    await run('runNode', { nodeId: 'a' })
    expect(await run('runNode', { nodeIds: ['a','b','b'] })).toMatchObject({
      status: 'started', nodeIds: ['b'], alreadyRunningIds: ['a'],
    })
    expect(calls).toEqual(['a','b'])
    await tick()
  })

  it('写入失败保持上次成功锁定，后续读等待已提交的写入', async () => {
    const { storage } = createMemoryPlatform()
    const locks = createManualRecipes(storage)
    await locks.save('image', 'a', 'm', { ratio: '1:1' })
    vi.spyOn(storage, 'put').mockRejectedValueOnce(new Error('write failed'))
    await expect(locks.save('image', 'b', 'm', {})).rejects.toThrow('write failed')
    expect((await locks.read()).image?.channelId).toBe('a')
    expect(await locks.read()).toEqual(await createManualRecipes(storage).read())
    const saved = locks.save('image', 'c', 'm', { quality: 'high' })
    expect((await locks.read()).image?.channelId).toBe('c')
    await saved
  })
})
