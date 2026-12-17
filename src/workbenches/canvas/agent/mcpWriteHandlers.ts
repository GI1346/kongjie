import type { CanvasStore } from '../../../state/workbenches/canvas/store'
import type { ChannelStore } from '../../../state/channel/channelStore'
import type { PlatformKit } from '../../../platform/ports'
import type { GenerationData, NodeSnapshot, NodeType, PromptData } from '../../../domain/canvas/model/node'
import { computeArrangeMode } from '../../../domain/canvas/layout/arrangeModes'
import { NODE_MINIMUMS } from '../../../domain/canvas/layout/constants'
import { childIdsOfNode } from '../../../domain/canvas/nodeSpecs/group'
import { groupNodes } from '../../../features/canvas/groupNodes'
import { ungroupNodes } from '../../../features/canvas/ungroupNodes'
import { createId } from '../../../shared/id'
import { asAppError, errorTextOf, type AppError } from '../../../shared/result'
import type { CanvasExecutionApi } from '../execution/CanvasExecutionProvider'
import { updateCanvasRunStates } from '../execution/canvasRunState'
import type { SkillStoreApi } from '../../../app/providers/SkillStoreContext'
import { effectivePresetText, type PromptToolAction } from '../../../domain/prompt/presetText'
import { buildGenerationPatch, buildPromptPatch } from './mcpParamResolver'

export interface McpWriteContext {
  store: CanvasStore
  channels: ChannelStore
  execution?: CanvasExecutionApi
  skills?: SkillStoreApi
  platform?: PlatformKit
}

const VALID_NODE_TYPES = new Set<NodeType>([
  'prompt',
  'generation',
  'compare',
  'fusion',
  'table',
  'concurrent',
])

const asObj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined

const RUN_STARTED_HINT = '任务已在后台启动，请间隔调用 get_run_status 轮询进度，切勿重复调用 run_node / run_group'
const RUN_ALREADY_RUNNING_HINT = '目标节点正在生成中，请直接用 get_run_status 查询进度'
const inFlightMcpRuns = new Set<string>()
const runKeyOf = (projectId: string, nodeId: string) => `${projectId}:${nodeId}`

export function resetMcpInFlightRunsForTests(): void {
  inFlightMcpRuns.clear()
}

function isNodeBusy(projectId: string, nodeId: string, execution: CanvasExecutionApi): boolean {
  if (inFlightMcpRuns.has(runKeyOf(projectId, nodeId))) return true
  const state = execution.nodeStateOf(nodeId) ?? execution.nodeStates.get(nodeId)
  return state?.kind === 'running' || state?.kind === 'queued'
}

function clearInFlightKeys(projectId: string, nodeIds?: readonly string[]): void {
  if (!nodeIds) {
    const prefix = `${projectId}:`
    for (const key of [...inFlightMcpRuns]) if (key.startsWith(prefix)) inFlightMcpRuns.delete(key)
    return
  }
  for (const id of nodeIds) inFlightMcpRuns.delete(runKeyOf(projectId, id))
}

function launchBackgroundRun(projectId: string, nodeIds: readonly string[], store: CanvasStore, run: () => Promise<unknown>): void {
  for (const id of nodeIds) inFlightMcpRuns.add(runKeyOf(projectId, id))
  const handleError = (error: unknown) => {
    const msg = errorTextOf(error)
    const appError: AppError = asAppError(error) ?? { kind: 'validation', field: 'execution', reason: msg }
    updateCanvasRunStates(projectId, (prev) => {
      const next = new Map(prev)
      for (const id of nodeIds) {
        if (next.get(id)?.kind !== 'succeeded') {
          next.set(id, { kind: 'failed', error: appError, attempts: 1 })
        }
      }
      return next
    })
    store.notify(`后台生成启动失败：${msg}`, 'error')
  }
  try {
    void Promise.resolve(run()).catch(handleError).finally(() => clearInFlightKeys(projectId, nodeIds))
  } catch (error) {
    handleError(error)
    clearInFlightKeys(projectId, nodeIds)
  }
}

function nextAutoPosition(store: CanvasStore, offsetIdx: number, gapX = 300, gapY = 260) {
  const nodes = store.getSnapshot().nodes.filter((n) => !n.parentId)
  const baseX = nodes.length > 0 ? Math.max(...nodes.map((n) => n.x + n.w)) + 80 : 120
  const baseY = nodes.length > 0 ? Math.min(...nodes.map((n) => n.y)) : 120
  const col = offsetIdx % 3
  const row = Math.floor(offsetIdx / 3)
  return { x: Math.round(baseX + col * gapX), y: Math.round(baseY + row * gapY) }
}

export async function executeMcpWriteTool(
  tool: string,
  rawArgs: unknown,
  ctx: McpWriteContext,
): Promise<unknown> {
  const args = asObj(rawArgs)
  const store = ctx.store
  const graph = store.getSnapshot()

  switch (tool) {
    case 'create_node': {
      const type = str(args.type) as NodeType
      if (!VALID_NODE_TYPES.has(type)) return { ok: false, error: `不支持创建的节点类型：${type}` }
      const built =
        type === 'generation'
          ? buildGenerationPatch(args, ctx, true)
          : type === 'prompt'
            ? buildPromptPatch(args, ctx, true)
            : { ok: true as const, patch: {} }
      if (!built.ok) return built
      const pos = {
        x: num(args.x) ?? nextAutoPosition(store, 0).x,
        y: num(args.y) ?? nextAutoPosition(store, 0).y,
      }
      const w = num(args.w)
      const h = num(args.h)
      const id = createId('node')
      store.dispatch({
        kind: 'node.create',
        projectId: graph.projectId,
        id,
        type,
        at: pos,
        ...(str(args.title) ? { title: str(args.title) } : {}),
        ...(w && h ? { size: { w, h } } : {}),
        data: built.patch,
      })
      const created = store.getSnapshot().nodes.find((n) => n.id === id)
      return { ok: true, nodeId: id, node: created }
    }

    case 'batch_create_nodes': {
      const items = Array.isArray(args.nodes) ? args.nodes : []
      if (items.length === 0) return { ok: false, error: 'nodes 不能为空' }
      const gapX = num(args.gapX) ?? 300
      const gapY = num(args.gapY) ?? 260
      const planId = createId('mcp-batch')
      const createdIds: string[] = []
      const basePos = nextAutoPosition(store, 0, gapX, gapY)
      store.beginPlan(planId, `MCP 批量创建 ${items.length} 个节点`)
      try {
        for (let i = 0; i < items.length; i += 1) {
          const item = asObj(items[i])
          const type = str(item.type) as NodeType
          if (!VALID_NODE_TYPES.has(type)) {
            return { ok: false, error: `第 ${i + 1} 项节点类型无效：${type}` }
          }
          const built =
            type === 'generation'
              ? buildGenerationPatch(item, ctx, true)
              : type === 'prompt'
                ? buildPromptPatch(item, ctx, true)
                : { ok: true as const, patch: {} }
          if (!built.ok) return built
          const id = createId('node')
          const col = i % 3
          const row = Math.floor(i / 3)
          const at = {
            x: num(item.x) ?? Math.round(basePos.x + col * gapX),
            y: num(item.y) ?? Math.round(basePos.y + row * gapY),
          }
          const w = num(item.w)
          const h = num(item.h)
          store.dispatch({
            kind: 'node.create',
            projectId: graph.projectId,
            id,
            type,
            at,
            ...(str(item.title) ? { title: str(item.title) } : {}),
            ...(w && h ? { size: { w, h } } : {}),
            data: built.patch,
          })
          createdIds.push(id)
        }
      } finally {
        store.endPlan()
      }
      let groupId: string | null = null
      if (str(args.groupTitle) && createdIds.length > 0) {
        groupId = groupNodes(store, createdIds)
        if (groupId) store.dispatch({ kind: 'node.rename', id: groupId, title: str(args.groupTitle) })
      }
      return { ok: true, nodeIds: createdIds, ...(groupId ? { groupId } : {}) }
    }

    case 'update_node': {
      const nodeId = str(args.nodeId)
      const node = graph.nodes.find((n) => n.id === nodeId)
      if (!node) return { ok: false, error: `节点不存在：${nodeId}` }
      const planId = createId('mcp-upd')
      store.beginPlan(planId, 'MCP 更新节点')
      try {
        if (str(args.title)) store.dispatch({ kind: 'node.rename', id: nodeId, title: str(args.title) })
        const x = num(args.x)
        const y = num(args.y)
        const w = num(args.w)
        const h = num(args.h)
        if (x !== undefined || y !== undefined || w !== undefined || h !== undefined) {
          store.dispatch({
            kind: 'node.resize',
            id: nodeId,
            rect: { x: x ?? node.x, y: y ?? node.y, w: w ?? node.w, h: h ?? node.h },
            phase: 'end',
          })
        }
        if (typeof args.disabled === 'boolean') {
          store.dispatch({ kind: 'node.setDisabled', ids: [nodeId], disabled: args.disabled })
        }
      } finally {
        store.endPlan()
      }
      return { ok: true, node: store.getSnapshot().nodes.find((n) => n.id === nodeId) }
    }

    case 'update_node_prompt': {
      const nodeId = str(args.nodeId)
      const node = graph.nodes.find((n) => n.id === nodeId)
      if (!node || node.type !== 'prompt') return { ok: false, error: `提示词节点不存在：${nodeId}` }
      const built = buildPromptPatch(args, ctx, false)
      if (!built.ok) return built
      if (Object.keys(built.patch).length > 0) {
        store.dispatch({ kind: 'node.updateData', id: nodeId, patch: built.patch, transient: false })
      }
      const action = str(args.action) as PromptToolAction | ''
      if (action && ['optimize', 'translate', 'describe'].includes(action) && ctx.execution) {
        const latest = store.getSnapshot().nodes.find((n) => n.id === nodeId) as NodeSnapshot<PromptData> | undefined
        const pData = latest?.data
        if (pData?.channelId && pData?.model) {
          const result = await ctx.execution.completeText({
            channelId: pData.channelId,
            model: pData.model,
            subjectId: nodeId,
            purpose: action,
            system: effectivePresetText(action, undefined),
            text: pData.text || pData.draft || '',
            signal: new AbortController().signal,
          })
          store.dispatch({ kind: 'node.updateData', id: nodeId, patch: { text: result.trim() }, transient: false })
        }
      }
      return { ok: true, node: store.getSnapshot().nodes.find((n) => n.id === nodeId) }
    }

    case 'update_node_params': {
      const nodeId = str(args.nodeId)
      const node = graph.nodes.find((n) => n.id === nodeId)
      if (!node || node.type !== 'generation') return { ok: false, error: `生成节点不存在：${nodeId}` }
      const built = buildGenerationPatch(args, ctx, false, node.data as Partial<GenerationData>)
      if (!built.ok) return built
      store.dispatch({ kind: 'node.updateData', id: nodeId, patch: built.patch, transient: false })
      return { ok: true, node: store.getSnapshot().nodes.find((n) => n.id === nodeId) }
    }

    case 'import_local_asset': {
      const rawBase64 = str(args.base64)
      if (!rawBase64) return { ok: false, error: '缺少 base64 素材数据' }
      const cleaned = rawBase64.replace(/^data:[^;]+;base64,/, '')
      const decoded = atob(cleaned)
      const bytes = Uint8Array.from(decoded, (ch: string) => ch.charCodeAt(0))
      const mime = str(args.mime) || 'image/png'
      const hash = createId('mcp-asset')
      store.dispatch({
        kind: 'asset.put',
        asset: { hash, mime, bytes, createdAt: Date.now(), projectId: graph.projectId },
      })
      const pos = { x: num(args.x) ?? nextAutoPosition(store, 0).x, y: num(args.y) ?? nextAutoPosition(store, 0).y }
      const id = createId('node')
      store.dispatch({
        kind: 'node.create',
        projectId: graph.projectId,
        id,
        type: 'generation',
        at: pos,
        title: str(args.title) || str(args.name) || '导入素材',
        size: NODE_MINIMUMS.generation,
        data: { mode: mime.startsWith('video/') ? 'video' : 'image', assetHash: hash, assetMime: mime, assetOrigin: 'upload', thumbOrder: [hash] },
      })
      return { ok: true, nodeId: id, assetHash: hash }
    }

    case 'delete_nodes': {
      const ids = Array.isArray(args.nodeIds)
        ? args.nodeIds.filter((id): id is string => typeof id === 'string' && graph.nodes.some((n) => n.id === id))
        : []
      if (ids.length === 0) return { ok: false, error: '未提供有效节点 ID' }
      store.dispatch({ kind: 'node.delete', ids })
      return { ok: true, deletedIds: ids }
    }

    case 'connect_nodes': {
      const sourceId = str(args.sourceId)
      const targetId = str(args.targetId)
      if (!sourceId || !targetId) return { ok: false, error: 'sourceId 与 targetId 必填' }
      store.dispatch({
        kind: 'edge.connect',
        source: sourceId,
        target: targetId,
        ...(str(args.sourcePort) ? { sourcePort: str(args.sourcePort) } : {}),
        ...(str(args.targetPort) ? { targetPort: str(args.targetPort) } : {}),
      })
      return { ok: true, sourceId, targetId }
    }

    case 'disconnect_nodes': {
      const edgeId = str(args.edgeId)
      const sourceId = str(args.sourceId)
      const targetId = str(args.targetId)
      const edge = edgeId
        ? graph.edges.find((e) => e.id === edgeId)
        : graph.edges.find((e) => e.source === sourceId && e.target === targetId)
      if (!edge) return { ok: false, error: '未找到匹配的连线' }
      store.dispatch({ kind: 'edge.remove', id: edge.id })
      return { ok: true, removedEdgeId: edge.id }
    }

    case 'group_nodes': {
      const ids = Array.isArray(args.nodeIds)
        ? args.nodeIds.filter((id): id is string => typeof id === 'string')
        : []
      const groupId = groupNodes(store, ids)
      if (!groupId) return { ok: false, error: '没有可打组的顶层非容器节点' }
      if (str(args.title)) store.dispatch({ kind: 'node.rename', id: groupId, title: str(args.title) })
      return { ok: true, groupId }
    }

    case 'ungroup_nodes': {
      const groupId = str(args.groupId)
      const count = ungroupNodes(store, groupId)
      return { ok: true, groupId, releasedCount: count }
    }

    case 'auto_layout': {
      const mode = (str(args.mode) || 'grid') as 'grid' | 'row' | 'column'
      const rawIds = Array.isArray(args.nodeIds)
        ? args.nodeIds.filter((id): id is string => typeof id === 'string')
        : store.getSelection()
      const targets = graph.nodes.filter((n) => (rawIds.length ? rawIds.includes(n.id) : !n.parentId))
      const placements = computeArrangeMode(
        targets.map((n) => ({ id: n.id, rect: { x: n.x, y: n.y, w: n.w, h: n.h } })),
        mode,
      )
      const planId = createId('mcp-layout')
      store.beginPlan(planId, 'MCP 自动排列')
      try {
        for (const [id, pt] of placements.entries()) {
          const cur = targets.find((n) => n.id === id)
          if (!cur) continue
          const dx = pt.x - cur.x
          const dy = pt.y - cur.y
          if (dx !== 0 || dy !== 0) {
            store.dispatch({ kind: 'node.move', ids: [id], dx, dy, phase: 'end' })
          }
        }
      } finally {
        store.endPlan()
      }
      return { ok: true, mode, movedCount: placements.size }
    }

    case 'run_node': {
      if (!ctx.execution) return { ok: false, error: '画布执行引擎尚未就绪' }
      const nodeId = str(args.nodeId)
      if (!graph.nodes.some((n) => n.id === nodeId)) return { ok: false, error: `节点不存在：${nodeId}` }
      const nodeIds = [nodeId]
      if (isNodeBusy(graph.projectId, nodeId, ctx.execution)) {
        return { ok: true, status: 'already_running', nodeId, nodeIds, hint: RUN_ALREADY_RUNNING_HINT }
      }
      const execution = ctx.execution
      const inPlace = args.inPlace === true
      launchBackgroundRun(graph.projectId, nodeIds, store, () => execution.runNode(nodeId, { inPlace }))
      return { ok: true, status: 'started', nodeId, nodeIds, hint: RUN_STARTED_HINT }
    }

    case 'run_group': {
      if (!ctx.execution) return { ok: false, error: '画布执行引擎尚未就绪' }
      const groupId = str(args.groupId)
      let memberIds = Array.isArray(args.memberIds) ? args.memberIds.filter((id): id is string => typeof id === 'string') : []
      if (groupId) {
        const grp = graph.nodes.find((n) => n.id === groupId && n.type === 'group')
        if (!grp) return { ok: false, error: `分组不存在：${groupId}` }
        memberIds = [groupId, ...childIdsOfNode(grp, graph)]
      }
      if (memberIds.length === 0) return { ok: false, error: '未指定要运行的分组或成员节点' }
      const targetIds = memberIds.filter((id) => id !== groupId)
      const checkIds = targetIds.length > 0 ? targetIds : memberIds
      const busyIds = checkIds.filter((id) => isNodeBusy(graph.projectId, id, ctx.execution!))
      if (busyIds.length > 0) {
        return { ok: true, status: 'already_running', groupId: groupId || null, memberIds, nodeIds: busyIds, hint: RUN_ALREADY_RUNNING_HINT }
      }
      const execution = ctx.execution
      launchBackgroundRun(graph.projectId, checkIds, store, () => execution.runGroup(memberIds))
      return { ok: true, status: 'started', groupId: groupId || null, memberIds, nodeIds: checkIds, hint: RUN_STARTED_HINT }
    }

    case 'stop_run': {
      if (!ctx.execution) return { ok: false, error: '画布执行引擎尚未就绪' }
      const targetId = str(args.groupId) || str(args.nodeId)
      if (targetId) {
        ctx.execution.cancel(targetId)
        const grp = graph.nodes.find((n) => n.id === targetId && n.type === 'group')
        const clearIds = grp ? [targetId, ...childIdsOfNode(grp, graph)] : [targetId]
        clearInFlightKeys(graph.projectId, clearIds)
      } else {
        for (const id of ctx.execution.nodeStates.keys()) ctx.execution.cancel(id)
        clearInFlightKeys(graph.projectId)
      }
      return { ok: true, stopped: targetId || 'all' }
    }

    default:
      return { ok: false, error: `未知的写入/执行工具：${tool}` }
  }
}
