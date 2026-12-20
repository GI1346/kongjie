import type { ToolDeclaration } from '../../../domain/shared/execution/types'
import type { AgentToolName } from '../../../domain/agent/toolRegistry'
import type { GraphSnapshot } from '../../../domain/canvas/model/graph'
import type { CanvasStore } from '../../../state/workbenches/canvas/store'
import { childIdsOfNode } from '../../../domain/canvas/nodeSpecs/group'
import { groupNodes } from '../../../features/canvas/groupNodes'
import { ungroupNodes } from '../../../features/canvas/ungroupNodes'
import { buildGroupRunPlan } from '../../../features/canvas/execution/groupRunPlan'
import type { CanvasExecutionApi } from '../execution/CanvasExecutionProvider'
import { asStringArray } from './canvasReadTools'

export const AGENT_GROUP_TOOL_DECLARATIONS: readonly ToolDeclaration[] = [
  {
    name: 'manageGroups',
    description:
      '管理画布分组：action="group" 将多个顶层非容器节点打组（自动双向自适应包络，免费直接落地，支持 Ctrl+Z）；' +
      'action="ungroup" 解散指定分组并保留成员原位。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['group', 'ungroup'] },
        nodeIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'action="group" 时必填：要打组的真实画布节点 id 列表。',
        },
        groupId: {
          type: 'string',
          description: 'action="ungroup" 时必填：要解散的分组节点 id。',
        },
        title: {
          type: 'string',
          description: '可选：新建分组标题。',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'runGroup',
    description:
      '整组原地并发运行分组内全部可执行生成与 AI 提示词节点（自动跳过纯静态提示词、绝不产生空壳节点；会花钱，先让用户确认）。',
    parameters: {
      type: 'object',
      properties: {
        groupId: { type: 'string', description: '要整组并发运行的分组节点 id。' },
        memberIds: {
          type: 'array',
          items: { type: 'string' },
          description: '可选：未传 groupId 时直接指定成员节点 id 列表。',
        },
      },
    },
  },
  {
    name: 'stopRun',
    description:
      '停止指定节点、指定分组或当前画布全部正在运行的任务（免费立即生效）。',
    parameters: {
      type: 'object',
      properties: {
        nodeId: { type: 'string', description: '可选：停止指定节点。' },
        groupId: { type: 'string', description: '可选：停止指定分组及其成员。' },
      },
    },
  },
]

export const AGENT_GROUP_CAPABILITY_QUERIES: readonly {
  terms: readonly string[]
  names: readonly AgentToolName[]
}[] = [
  {
    terms: ['打组', '分组', '成组', '建组', '解组', '解散分组', '取消分组', 'group', 'ungroup'],
    names: ['manageGroups'],
  },
  {
    terms: ['整组', '整组运行', '整组生成', '分组运行', '跑整组', '并发运行', 'rungroup'],
    names: ['runGroup'],
  },
  {
    terms: ['停止', '中止', '停掉', '取消生成', '取消运行', 'stoprun'],
    names: ['stopRun'],
  },
]

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** 打组 / 解组共享执行器（自带 Agent 与 Canvas MCP 共用，全非容器收纳 + 双向自适应包络 + 单步 Ctrl+Z）。 */
export async function manageGroupsInStore(
  store: CanvasStore,
  args: Record<string, unknown>,
  resolveNodeIds?: (ids: readonly string[]) => string[],
): Promise<
  | {
      ok: true
      action: 'group'
      groupId: string
      title: string
      memberIds: string[]
    }
  | {
      ok: true
      action: 'ungroup'
      groupId: string
      releasedCount: number
    }
  | { ok: false; problems: string[]; error: string }
> {
  const action = str(args.action)
  const resolveOne = (id: string) => (resolveNodeIds ? resolveNodeIds([id])[0] ?? id : id)

  if (action === 'group') {
    const rawIds = asStringArray(args.nodeIds)
    const ids = resolveNodeIds ? resolveNodeIds(rawIds) : rawIds
    if (ids.length === 0) {
      const msg = 'manageGroups(group) 缺少 nodeIds'
      return { ok: false, problems: [msg], error: msg }
    }
    const title = str(args.title)
    const groupId = groupNodes(store, ids, title || undefined)
    if (!groupId) {
      const msg = '没有可打组的顶层非容器节点'
      return { ok: false, problems: [msg], error: msg }
    }
    await store.flush()
    const after = store.getSnapshot()
    const groupNode = after.nodes.find((n) => n.id === groupId)
    return {
      ok: true,
      action: 'group',
      groupId,
      title: groupNode?.title ?? title,
      memberIds: groupNode ? childIdsOfNode(groupNode, after) : [],
    }
  }

  if (action === 'ungroup') {
    const rawGroupId = str(args.groupId)
    const groupId = rawGroupId ? resolveOne(rawGroupId) : ''
    if (!groupId) {
      const msg = 'manageGroups(ungroup) 缺少 groupId'
      return { ok: false, problems: [msg], error: msg }
    }
    const group = store.getSnapshot().nodes.find((n) => n.id === groupId && n.type === 'group')
    if (!group) {
      const msg = `分组不存在：${groupId}`
      return { ok: false, problems: [msg], error: msg }
    }
    const releasedCount = ungroupNodes(store, groupId)
    await store.flush()
    return { ok: true, action: 'ungroup', groupId, releasedCount }
  }

  const msg = `无效的 manageGroups action：${action || '(空)'}（仅支持 group / ungroup）`
  return { ok: false, problems: [msg], error: msg }
}

export interface ResolvedGroupRunTargets {
  groupId: string | null
  groupTitle: string
  memberIds: string[]
  executableNodeIds: string[]
  skippedStaticPromptIds: string[]
}

/**
 * 解析整组运行目标并复用 `buildGroupRunPlan`：
 * 自动跳过纯静态提示词，绝不产生空壳节点。
 */
export function resolveGroupRunTargets(
  graph: GraphSnapshot,
  args: Record<string, unknown>,
  resolveNodeIds?: (ids: readonly string[]) => string[],
): { ok: true; resolved: ResolvedGroupRunTargets } | { ok: false; problems: string[]; error: string } {
  const resolveOne = (id: string) => (resolveNodeIds ? resolveNodeIds([id])[0] ?? id : id)
  const rawGroupId = str(args.groupId)
  const groupId = rawGroupId ? resolveOne(rawGroupId) : ''
  let memberIds = asStringArray(args.memberIds)
  if (resolveNodeIds && memberIds.length > 0) memberIds = resolveNodeIds(memberIds)
  let groupTitle = ''

  if (groupId) {
    const grp = graph.nodes.find((n) => n.id === groupId && n.type === 'group')
    if (!grp) {
      const msg = `分组不存在：${groupId}`
      return { ok: false, problems: [msg], error: msg }
    }
    groupTitle = grp.title || groupId
    memberIds = [groupId, ...childIdsOfNode(grp, graph)]
  }
  if (memberIds.length === 0) {
    const msg = '未指定要运行的分组或成员节点'
    return { ok: false, problems: [msg], error: msg }
  }

  const plan = buildGroupRunPlan(graph, memberIds)
  const executableNodeIds = [...new Set(plan.tasks.map((t) => t.nodeId))]
  if (executableNodeIds.length === 0) {
    const msg = '该分组内没有可执行的生成或 AI 提示词节点（纯静态提示词已自动跳过）'
    return { ok: false, problems: [msg], error: msg }
  }

  const execSet = new Set(executableNodeIds)
  const skippedStaticPromptIds = memberIds.filter((id) => {
    if (execSet.has(id)) return false
    const node = graph.nodes.find((n) => n.id === id)
    return node?.type === 'prompt'
  })

  return {
    ok: true,
    resolved: { groupId: groupId || null, groupTitle, memberIds, executableNodeIds, skippedStaticPromptIds },
  }
}

export function stopCanvasRunsInExecution(
  graph: GraphSnapshot,
  execution: Pick<CanvasExecutionApi, 'cancel' | 'nodeStates'>,
  args: Record<string, unknown>,
  resolveNodeIds?: (ids: readonly string[]) => string[],
): { stopped: string; stoppedNodeIds: string[] } {
  const resolveOne = (id: string) => (resolveNodeIds ? resolveNodeIds([id])[0] ?? id : id)
  const rawGroupId = str(args.groupId)
  const rawNodeId = str(args.nodeId)
  const targetId = rawGroupId ? resolveOne(rawGroupId) : rawNodeId ? resolveOne(rawNodeId) : ''
  if (targetId) {
    const grp = graph.nodes.find((n) => n.id === targetId && n.type === 'group')
    const ids = grp ? [targetId, ...childIdsOfNode(grp, graph)] : [targetId]
    for (const id of ids) execution.cancel(id)
    return { stopped: targetId, stoppedNodeIds: ids }
  }
  const activeIds = [...execution.nodeStates.keys()]
  for (const id of activeIds) execution.cancel(id)
  return { stopped: 'all', stoppedNodeIds: activeIds }
}
