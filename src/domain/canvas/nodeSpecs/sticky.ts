import type { StickyData } from '../model/node'
import type { NodeInput } from '../model/runRecord'
import type { InputContext, NodeSpec } from './types'
import { NODE_MINIMUMS } from '../layout/constants'

/**
 * 纯文字便签节点规格（#1375）。
 *
 * 定位是画布上的实体纸质便签：
 * - 无任何输入/输出端点（`ports: { input: false, output: false }`），不可连线；
 * - 不可运行、不接收上游、不向下游产出任何推理上下文（`collectInputs` 恒返回空）。
 */
export const stickySpec: NodeSpec<StickyData> = {
  type: 'sticky',
  label: '便签',
  sizing: { min: NODE_MINIMUMS.sticky },
  ports: { input: false, output: false },
  accepts: { upstream: [] },
  createDefaultData(): StickyData {
    return { text: '', color: 'yellow', fontSize: 'md' }
  },
  collectInputs(_ctx: InputContext<StickyData>): NodeInput[] {
    return []
  },
}
