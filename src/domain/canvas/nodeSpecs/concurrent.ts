import { NODE_MINIMUMS } from '../layout/constants'
import type { ConcurrentData } from '../table/concurrentModel'
import { generationSpec } from './generation'
import type { NodeSpec } from './types'

export const concurrentSpec: NodeSpec<ConcurrentData> = {
  type: 'concurrent',
  label: '并发生成',
  sizing: { min: NODE_MINIMUMS.concurrent },
  ports: { input: true, output: true },
  accepts: { upstream: ['table'] },
  createDefaultData: () => ({ concurrency: 0, mode: 'image', range: 'all', startRow: 1, generation: generationSpec.createDefaultData() }),
  collectInputs: () => [],
}
