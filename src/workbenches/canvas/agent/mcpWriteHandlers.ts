import type { CanvasStore } from '../../../state/workbenches/canvas/store'
import type { ChannelStore } from '../../../state/channel/channelStore'
import type { PlatformKit } from '../../../platform/ports'
import type { GenerationData } from '../../../domain/canvas/model/node'
import { assetNodeSize } from '../../../domain/canvas/layout/assetNodeSize'
import { generationSpec } from '../../../domain/canvas/nodeSpecs/generation'
import { assetMimeOfName } from '../../../domain/shared/assetLocation'
import { fingerprintBytes } from '../../../domain/shared/hash'
import { imageSizeFromHeader } from '../../../domain/shared/imageSize'
import { cropAsset, extractSelection } from '../../../features/canvas/extractSelection'
import { splitNodeToGrid } from '../../../features/canvas/splitToGrid'
import { createId } from '../../../shared/id'
import type { CanvasExecutionApi } from '../execution/CanvasExecutionProvider'
import type { SkillStoreApi } from '../../../app/providers/SkillStoreContext'
import { arrangeNodesInStore, compareNodesInStore, moveNodesInStore, renameNodeInStore, resizeNodesInStore } from './agentCanvasMutationTools'
import { placeNodeWithoutOverlap } from './agentGeometry'
import { planProblems } from './agentPlanGate'
import { expandMcpBatch, layoutMcpBatch, normalizeMcpApplyPlanArgs, withoutUpstreamText } from './mcpBatch'
import { applyAgentPlan } from './applyAgentPlan'
import { buildGenerationPatch, buildPromptPatch, type McpParamResolveContext } from './mcpParamResolver'
import { executeMcpRunTool, MCP_RUN_TOOL_NAMES, resetMcpInFlightRunsForTests } from './mcpRunHandlers'

export { resetMcpInFlightRunsForTests }

export interface McpWriteContext {
  store: CanvasStore
  channels: ChannelStore
  execution?: CanvasExecutionApi
  skills?: SkillStoreApi
  platform?: PlatformKit
  readLocalFile?: (filePath: string) => Promise<Uint8Array>
}

const asObj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim()) : []

function inferMediaMime(explicit: string, dataUriMime: string, fileHint: string): string {
  const raw = (explicit || dataUriMime).split(';')[0]!.trim().toLowerCase()
  if (raw) return raw
  if (/\.svg$/i.test(fileHint)) return 'image/svg+xml'
  return assetMimeOfName(fileHint) ?? ''
}

function titleFromFileHint(hint: string): string {
  const base = hint.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '').trim() ?? ''
  return base ? base.slice(0, 32) : '导入素材'
}

function nextOriginForPlan(store: CanvasStore): { x: number; y: number } {
  const nodes = store.getSnapshot().nodes.filter((n) => !n.parentId)
  return nodes.length === 0
    ? { x: 120, y: 120 }
    : { x: Math.round(Math.max(...nodes.map((n) => n.x + n.w)) + 80), y: Math.round(Math.min(...nodes.map((n) => n.y))) }
}

async function loadRecipeDefaults(channels: ChannelStore): Promise<McpParamResolveContext['recipeDefaults']> {
  const saved = await channels.manualRecipes?.read()
  const locks = Object.fromEntries(Object.entries(saved ?? {}).map(([k, v]) => [k, { ...v, locked: true }]))
  if (typeof channels.defaultForNewNode !== 'function') return locks
  const [image, video, chat] = await Promise.all((['image', 'video', 'chat'] as const).map((cat) => channels.defaultForNewNode({}, cat).catch(() => null)))
  return { image, video, chat, ...locks }
}

function dedupeUpstreamPrompt(
  targetLocalId: string,
  data: Record<string, unknown>,
  edges: readonly { source: string; target: string }[],
  planByLocal: Map<string, { type: string; data: Record<string, unknown> }>,
  attachByLocal: Map<string, string>,
  graphNodes: readonly { id: string; type: string; data: unknown }[],
): Record<string, unknown> {
  let genPrompt = typeof data.prompt === 'string' ? data.prompt.trim() : ''
  if (!genPrompt) return data
  for (const e of edges) {
    if (e.target !== targetLocalId) continue
    const exId = attachByLocal.get(e.source)
    const srcNode = exId ? graphNodes.find((n) => n.id === exId) : planByLocal.get(e.source)
    if (srcNode?.type !== 'prompt') continue
    genPrompt = withoutUpstreamText(genPrompt, asObj(srcNode.data))
  }
  return { ...data, prompt: genPrompt }
}

export async function executeMcpWriteTool(
  tool: string,
  rawArgs: unknown,
  ctx: McpWriteContext,
): Promise<unknown> {
  if (MCP_RUN_TOOL_NAMES.has(tool)) {
    return executeMcpRunTool(tool, rawArgs, { store: ctx.store, execution: ctx.execution })
  }

  const args = asObj(rawArgs)
  const store = ctx.store
  const graph = store.getSnapshot()

  switch (tool) {
    case 'applyPlan': {
      if ('groupTitle' in args) return { ok: false, error: '外部 MCP 不支持打组，请移除 groupTitle' }
      const normalizedArgs = normalizeMcpApplyPlanArgs(args)
      const existing = graph.nodes.flatMap((n) => {
        if (n.type === 'batch' || n.type === 'loop' || n.type === 'table' || n.type === 'concurrent') return []
        return [{ id: n.id, type: n.type }]
      })
      const checked = planProblems(normalizedArgs, existing)
      if (!checked.plan) {
        return { ok: false, error: checked.problems.join('；'), problems: checked.problems }
      }
      const attached = new Set((checked.plan.attach ?? []).map((a) => a.localId))
      const attachByLocal = new Map((checked.plan.attach ?? []).map((a) => [a.localId, a.existingNodeId]))
      if ([...attached].some(id => !checked.plan!.edges.some(e => e.source === id || e.target === id))) {
        return { ok: false, error: '请用 edges 指明复用节点的对应关系' }
      }
      const planByLocal = new Map(checked.plan.nodes.map((n) => [n.localId, n]))
      const recipeDefaults = await loadRecipeDefaults(ctx.channels)
      const resolveCtx = { store, channels: ctx.channels, recipeDefaults, strict: true }
      const resolvedNodesPlan = []
      for (const node of checked.plan.nodes) {
        if (attached.has(node.localId)) {
          resolvedNodesPlan.push(node)
          continue
        }
        if (node.type === 'generation') {
          const cleanData = dedupeUpstreamPrompt(node.localId, node.data, checked.plan.edges, planByLocal, attachByLocal, graph.nodes)
          const built = buildGenerationPatch(cleanData, resolveCtx, true)
          if (!built.ok) return { ok: false, error: built.error, ...(built.available ? { available: built.available } : {}) }
          resolvedNodesPlan.push({ ...node, data: { ...built.patch, count: cleanData.count ?? 1 } })
        } else if (node.type === 'prompt') {
          const built = buildPromptPatch(node.data, resolveCtx, true)
          if (!built.ok) return { ok: false, error: built.error, ...(built.available ? { available: built.available } : {}) }
          resolvedNodesPlan.push({ ...node, data: { ...node.data, ...built.patch } })
        } else {
          resolvedNodesPlan.push(node)
        }
      }
      let plan
      try {
        plan = expandMcpBatch({ ...checked.plan, nodes: resolvedNodesPlan }, graph)
      } catch (error) {
        return { ok: false, error: (error as Error).message }
      }
      const applied = applyAgentPlan(store, plan, nextOriginForPlan(store), { explicitWiring: true, layoutBatch: layoutMcpBatch })
      if (!applied.ok) return { ok: false, error: applied.problems.join('；'), problems: applied.problems }
      const generationIds = applied.resolvedNodes.filter(n => n.created && n.type === 'generation').map(n => n.nodeId)
      await store.flush()
      return { ok: true, createdNodeIds: applied.createdNodeIds, resolvedNodes: applied.resolvedNodes, generationIds }
    }

    case 'updateNode': {
      if (args.lockDefaults === true) {
        if (args.nodeId || args.nodeIds) return { ok: false, error: '锁定参数请省略节点 ID，单独提交要锁定的字段' }
        if (!ctx.channels.manualRecipes) return { ok: false, error: '当前无法保存锁定参数' }
        const fields = { ...asObj(args.data), ...args }
        const mode = str(fields.mode) || 'image'
        if (mode !== 'image' && mode !== 'video' && mode !== 'chat') return { ok: false, error: '未知锁定类型' }
        const recipeDefaults = await loadRecipeDefaults(ctx.channels)
        const resolveCtx = { store, channels: ctx.channels, recipeDefaults, strict: true }
        const built = mode === 'chat'
          ? buildPromptPatch({ ...fields, model: fields.model ?? recipeDefaults?.chat?.model }, resolveCtx, true)
          : buildGenerationPatch(fields, resolveCtx, true)
        if (!built.ok) return built
        const { channelId, model } = built.patch
        if (!str(channelId) || !str(model)) return { ok: false, error: '请指定有效的渠道及模型' }
        await ctx.channels.manualRecipes.save(mode, str(channelId), str(model), built.patch)
        return { ok: true, locked: (await ctx.channels.manualRecipes.read())[mode] }
      }
      const ids = [...new Set([...strList(args.nodeIds), ...(str(args.nodeId) ? [str(args.nodeId)] : [])])]
      if (ids.length === 0) return { ok: false, error: '缺少 nodeId 或 nodeIds' }
      if (Number(asObj(args.data).count ?? args.count ?? 1) !== 1) return { ok: false, error: '多张请用 applyPlan 的 count 拆为独立节点' }
      const targets = ids.map((id) => graph.nodes.find((n) => n.id === id))
      const missing = ids.filter((_, idx) => !targets[idx])
      if (missing.length > 0) return { ok: false, error: `节点不存在：${missing.join('、')}` }

      const flatData: Record<string, unknown> = { ...asObj(args.data) }
      for (const [k, v] of Object.entries(args)) {
        if (k !== 'nodeId' && k !== 'nodeIds' && k !== 'data' && flatData[k] === undefined) flatData[k] = v
      }
      if (typeof flatData.prompt === 'string' || typeof flatData.text === 'string') {
        const blocked = targets.filter((n) => n && Boolean((n.data as { assetHash?: unknown }).assetHash))
        if (blocked.length > 0) {
          return {
            ok: false,
            error: `已出图节点不可覆盖正文（${blocked.map((n) => `「${n!.title || n!.id}」`).join('、')}）。请改用 applyPlan 新建 generation 节点并通过 attach + edges 连接旧图，再调 runNode 运行新节点`,
          }
        }
      }

      const recipeDefaults = await loadRecipeDefaults(ctx.channels)
      const resolveCtx = { store, channels: ctx.channels, recipeDefaults, strict: true }
      const patches: { id: string; patch: Record<string, unknown> }[] = []
      for (const node of targets) {
        if (!node) continue
        if (node.type === 'generation') {
          const built = buildGenerationPatch(flatData, resolveCtx, false, node.data as Partial<GenerationData>)
          if (!built.ok) return { ok: false, error: built.error, ...(built.available ? { available: built.available } : {}) }
          for (const edge of graph.edges) {
            if (edge.target !== node.id || typeof built.patch.prompt !== 'string') continue
            const source = graph.nodes.find(n => n.id === edge.source)
            if (source?.type === 'prompt') built.patch.prompt = withoutUpstreamText(built.patch.prompt, asObj(source.data))
          }
          patches.push({ id: node.id, patch: built.patch })
        } else if (node.type === 'prompt') {
          const built = buildPromptPatch(flatData, resolveCtx, false)
          if (!built.ok) return { ok: false, error: built.error, ...(built.available ? { available: built.available } : {}) }
          patches.push({ id: node.id, patch: built.patch })
        } else {
          patches.push({ id: node.id, patch: flatData })
        }
      }

      store.beginPlan(createId('mcp-update'), `MCP 更新 ${patches.length} 个节点`)
      try {
        for (const item of patches) {
          if (Object.keys(item.patch).length > 0) {
            store.dispatch({ kind: 'node.updateData', id: item.id, patch: item.patch, transient: false })
          }
        }
      } finally {
        store.endPlan()
      }
      await store.flush()
      return { ok: true, updatedNodeIds: ids }
    }

    case 'renameNode':
      return renameNodeInStore(store, args)

    case 'moveNodes':
      return moveNodesInStore(store, args)

    case 'resizeNodes':
      return resizeNodesInStore(store, args)

    case 'arrangeNodes': {
      const rawLayout = str(args.layout) || str(args.mode) || 'grid'
      const layout = rawLayout === 'row' ? 'horizontal' : rawLayout === 'column' ? 'vertical' : rawLayout
      const explicitIds = strList(args.nodeIds)
      const nodeIds = explicitIds.length > 0 ? explicitIds : store.getSelection().length >= 2 ? [...store.getSelection()] : graph.nodes.filter((n) => !n.parentId).map((n) => n.id)
      return arrangeNodesInStore(store, { ...args, nodeIds, layout })
    }

    case 'connectNodes': {
      const sourceId = str(args.sourceId), targetId = str(args.targetId)
      if (!sourceId || !targetId) return { ok: false, error: 'sourceId 与 targetId 必填' }
      if (!graph.nodes.some((n) => n.id === sourceId)) return { ok: false, error: `起点节点不存在：${sourceId}` }
      if (!graph.nodes.some((n) => n.id === targetId)) return { ok: false, error: `终点节点不存在：${targetId}` }
      store.dispatch({ kind: 'edge.connect', source: sourceId, target: targetId, ...(str(args.sourcePort) ? { sourcePort: str(args.sourcePort) } : {}), ...(str(args.targetPort) ? { targetPort: str(args.targetPort) } : {}) })
      await store.flush()
      return { ok: true, sourceId, targetId }
    }

    case 'deleteItems': {
      const nodeIds = [...new Set(strList(args.nodeIds))].filter((id) => graph.nodes.some((n) => n.id === id))
      const edgeIdSet = new Set(strList(args.edgeIds).filter((id) => graph.edges.some((e) => e.id === id)))
      for (const pair of Array.isArray(args.pairs) ? args.pairs.map(asObj) : []) {
        const src = str(pair.source), dst = str(pair.target)
        for (const e of graph.edges) if (e.source === src && e.target === dst) edgeIdSet.add(e.id)
      }
      const edgeIds = [...edgeIdSet]
      if (nodeIds.length === 0 && edgeIds.length === 0) {
        return { ok: false, error: '请提供有效的 nodeIds 或 edgeIds' }
      }
      store.beginPlan(createId('mcp-del'), `MCP 删除 ${nodeIds.length} 节点 / ${edgeIds.length} 连线`)
      try {
        for (const id of edgeIds) store.dispatch({ kind: 'edge.remove', id })
        if (nodeIds.length > 0) store.dispatch({ kind: 'node.delete', ids: nodeIds })
      } finally {
        store.endPlan()
      }
      await store.flush()
      return { ok: true, deletedNodeIds: nodeIds, deletedEdgeIds: edgeIds }
    }

    case 'importLocalAsset': {
      const filePath = str(args.filePath)
      const rawBase64 = str(args.base64)
      let bytes: Uint8Array | null = null
      let dataUriMime = ''
      if (rawBase64) {
        const m = /^data:([^;]+);base64,/i.exec(rawBase64)
        if (m) dataUriMime = m[1]!
        const cleaned = rawBase64.replace(/^data:[^;]+;base64,/i, '')
        try {
          const decoded = atob(cleaned)
          bytes = Uint8Array.from(decoded, (ch) => ch.charCodeAt(0))
        } catch {
          return { ok: false, error: '无效的 base64 素材数据' }
        }
      } else if (filePath) {
        try {
          if (ctx.readLocalFile) {
            bytes = await ctx.readLocalFile(filePath)
          } else {
            const fs = await import('@tauri-apps/plugin-fs')
            bytes = await fs.readFile(filePath)
          }
        } catch (err) {
          return { ok: false, error: `读取本地文件失败：${err instanceof Error ? err.message : String(err)}` }
        }
      } else {
        return { ok: false, error: 'importLocalAsset 需要提供 filePath 或 base64' }
      }
      if (!bytes || bytes.length === 0) return { ok: false, error: '导入素材内容为空' }
      const mime = inferMediaMime(str(args.mime), dataUriMime, filePath || str(args.name))
      if (!mime.startsWith('image/') && !mime.startsWith('video/') && !mime.startsWith('audio/')) {
        return { ok: false, error: `不支持的素材类型：${mime || '未知'}（仅支持图片/视频/音频）` }
      }
      const mediaKind = mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'image'
      const hash = (await fingerprintBytes(bytes).catch(() => '')) || createId('mcp-asset')
      const naturalSize = mediaKind === 'image' ? imageSizeFromHeader(bytes) : null
      const size = assetNodeSize(naturalSize)
      const autoOrigin = nextOriginForPlan(store)
      const at = { x: num(args.x) ?? autoOrigin.x, y: num(args.y) ?? autoOrigin.y }
      const id = createId('node')
      const title = str(args.title) || str(args.name) || titleFromFileHint(filePath)
      const data: GenerationData = {
        ...generationSpec.createDefaultData(),
        mode: mediaKind === 'video' ? 'video' : 'image',
        assetHash: hash,
        assetMime: mime,
        assetOrigin: 'upload',
        ...(naturalSize ? { naturalSize } : {}),
        thumbOrder: [hash],
      }
      store.beginPlan(createId('mcp-import'), `MCP 导入素材 ${title}`)
      try {
        store.dispatch({
          kind: 'asset.put',
          asset: { hash, mime, bytes, ...(naturalSize ?? {}), createdAt: Date.now(), projectId: graph.projectId },
        })
        store.dispatch({ kind: 'node.create', projectId: graph.projectId, id, type: 'generation', at, title, size, data })
      } finally {
        store.endPlan()
      }
      await store.flush()
      return {
        ok: true, nodeId: id, assetHash: hash, mime, mediaKind,
        naturalWidth: naturalSize?.width ?? null, naturalHeight: naturalSize?.height ?? null,
      }
    }



    case 'compareNodes':
      return compareNodesInStore(store, args)

    case 'sliceImage': {
      if (!ctx.platform) return { ok: false, error: '当前运行环境不支持图片裁剪' }
      const nodeId = str(args.nodeId)
      const mode = args.mode === 'crop' ? 'crop' : args.mode === 'extract' ? 'extract' : null
      const rect = asObj(args.rect)
      const x = Number(rect.x), y = Number(rect.y), w = Number(rect.w), h = Number(rect.h)
      if (!nodeId || !mode || ![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) {
        return { ok: false, error: 'sliceImage 需要有效的 nodeId、mode(extract|crop) 与 rect{x,y,w,h}' }
      }
      const runner = mode === 'crop' ? cropAsset : extractSelection
      const res = await runner(
        { platform: ctx.platform, store },
        { nodeId, rect: { x, y, w, h }, ...(str(args.ratio) ? { ratio: str(args.ratio) } : {}) },
      )
      if (res.ok && res.nodeId) {
        const created = store.getSnapshot().nodes.find((item) => item.id === res.nodeId)
        if (created) placeNodeWithoutOverlap(store, created.id, created)
        await store.flush()
      }
      return res
    }

    case 'splitGrid': {
      if (!ctx.platform) return { ok: false, error: '当前运行环境不支持宫格切图' }
      const nodeId = str(args.nodeId)
      const rows = Math.floor(Number(args.rows))
      const cols = Math.floor(Number(args.cols))
      if (!nodeId || !Number.isFinite(rows) || !Number.isFinite(cols) || rows < 1 || cols < 1 || rows > 64 || cols > 64) {
        return { ok: false, error: 'splitGrid 需要 nodeId 及 1–64 范围内的 rows 与 cols' }
      }
      const res = await splitNodeToGrid({ platform: ctx.platform, store }, { nodeId, rows, cols })
      if (res.ok && res.nodeIds?.length) {
        for (const id of res.nodeIds) {
          const created = store.getSnapshot().nodes.find((item) => item.id === id)
          if (created) placeNodeWithoutOverlap(store, created.id, created)
        }
        await store.flush()
      }
      return res
    }

    default:
      return { ok: false, error: `未知的画布操控工具：${tool}` }
  }
}
