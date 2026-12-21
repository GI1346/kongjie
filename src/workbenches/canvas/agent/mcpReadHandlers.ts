import type { CanvasStore } from '../../../state/workbenches/canvas/store'
import type { ChannelStore } from '../../../state/channel/channelStore'
import type { PlatformKit } from '../../../platform/ports'
import type { GenerationData, NodeSnapshot, PromptData } from '../../../domain/canvas/model/node'
import { PRESETS, PRESET_CATEGORIES } from '../../../domain/canvas/layout/presets'
import { imageParamsFor } from '../../../domain/canvas/layout/imageParams'
import { videoParamsFor } from '../../../domain/canvas/layout/videoParams'
import { childIdsOfNode } from '../../../domain/canvas/nodeSpecs/group'
import { describeError } from '../../../shared/result'
import type { CanvasExecutionApi } from '../execution/CanvasExecutionProvider'
import type { SkillStoreApi } from '../../../app/providers/SkillStoreContext'
import { getMcpAllowWriteAndGenerate } from '../../../state/ui/agentBridgeState'
import { compressImageForMcp, resolveAssetDiskPath } from './mcpImageCompress'
import { MCP_ALL_TOOLS } from './mcpToolCatalog'

export interface McpReadContext {
  store: CanvasStore
  channels: ChannelStore
  execution?: CanvasExecutionApi
  skills?: SkillStoreApi
  platform?: PlatformKit
  canvasOpen?: boolean
  projectName?: string | null
}

const asObj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function statusOfNode(node: NodeSnapshot, execution?: CanvasExecutionApi): string {
  const runState = execution?.nodeStateOf(node.id) ?? execution?.nodeStates.get(node.id)
  if (runState) return runState.kind
  const hash = (node.data as Partial<GenerationData>).assetHash
  return typeof hash === 'string' && hash.length > 0 ? 'succeeded' : 'idle'
}

function compactNodeSummary(node: NodeSnapshot, execution?: CanvasExecutionApi, filePath: string | null = null) {
  const data = node.data as Partial<GenerationData>
  const hasOutput = typeof data.assetHash === 'string' && data.assetHash.length > 0
  return {
    id: node.id, title: node.title, type: node.type, status: statusOfNode(node, execution),
    hasOutput, naturalWidth: data.naturalSize?.width ?? null, naturalHeight: data.naturalSize?.height ?? null,
    filePath: hasOutput ? filePath : null, parentId: node.parentId ?? null,
  }
}

export async function executeMcpReadTool(
  tool: string,
  rawArgs: unknown,
  ctx: McpReadContext,
): Promise<unknown> {
  const args = asObj(rawArgs)
  const graph = ctx.store.getSnapshot()
  const canvasOpen = ctx.canvasOpen ?? Boolean(graph.projectId)

  switch (tool) {
    case 'pingGateway':
      return {
        ok: true,
        service: 'kongjie-canvas-gateway',
        canvasOpen,
        projectId: canvasOpen ? graph.projectId : null,
        projectName: canvasOpen ? (ctx.projectName || graph.projectId) : null,
        allowWriteAndGenerate: getMcpAllowWriteAndGenerate(),
        nodeCount: canvasOpen ? graph.nodes.length : 0,
        toolCount: MCP_ALL_TOOLS.length,
        timestamp: Date.now(),
      }

    case 'readGraph': {
      const compact = args.compact !== false
      const locks = await ctx.channels.manualRecipes?.read()
      const lockedParams = Object.fromEntries(Object.entries(locks ?? {}).map(([mode, rec]) => [
        mode, { ...rec.params, channelId: rec.channelId, model: rec.model,
          channelName: ctx.channels.enabledChannels().find(c => c.id === rec.channelId)?.name ?? null },
      ]))
      const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.min(200, Math.floor(args.limit)) : 100
      const offset = typeof args.offset === 'number' && args.offset >= 0 ? Math.floor(args.offset) : 0
      const [typeFilter, groupFilter, query, scope] = [
        str(args.type), str(args.groupId), str(args.query).toLowerCase(), str(args.scope) || 'all',
      ]
      const selectedSet = scope === 'selection' ? new Set(ctx.store.getSelection()) : null
      let groupMemberSet: Set<string> | null = null
      if (scope === 'group' || groupFilter) {
        if (!groupFilter) return { ok: false, error: 'scope="group" 时请提供 groupId' }
        const grp = graph.nodes.find((n) => n.id === groupFilter && n.type === 'group')
        if (!grp) return { ok: false, error: `分组不存在：${groupFilter}` }
        groupMemberSet = new Set(childIdsOfNode(grp, graph))
      }

      const filtered = graph.nodes.filter((n) => {
        if (selectedSet && !selectedSet.has(n.id)) return false
        if (groupMemberSet && !groupMemberSet.has(n.id) && n.parentId !== groupFilter) return false
        if (typeFilter && n.type !== typeFilter) return false
        if (query && !n.title.toLowerCase().includes(query) && !n.id.toLowerCase().includes(query)) return false
        return true
      })
      const page = filtered.slice(offset, offset + limit)
      const hasAnyOutput = page.some((n) => Boolean((n.data as Partial<GenerationData>).assetHash))
      const cachedDataDir = hasAnyOutput ? ((await ctx.platform?.storageAdmin?.dataDir?.().catch(() => '')) ?? '') : ''
      const nodes = await Promise.all(
        page.map(async (n) => {
          const data = n.data as Partial<GenerationData>
          const assetHash = typeof data.assetHash === 'string' && data.assetHash ? data.assetHash : null
          const mime = typeof data.assetMime === 'string' && data.assetMime ? data.assetMime : assetHash ? 'image/png' : null
          const filePath = assetHash && mime ? await resolveAssetDiskPath(assetHash, mime, ctx.platform, cachedDataDir) : null
          const summary = compactNodeSummary(n, ctx.execution, filePath)
          return compact ? summary : { ...summary, x: Math.round(n.x), y: Math.round(n.y), w: Math.round(n.w), h: Math.round(n.h) }
        }),
      )
      const groups = graph.nodes
        .filter((n) => n.type === 'group')
        .map((g) => ({ id: g.id, title: g.title, memberIds: childIdsOfNode(g, graph) }))
      const edges = graph.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        ...(e.sourcePort ? { sourcePort: e.sourcePort } : {}),
        ...(e.targetPort ? { targetPort: e.targetPort } : {}),
      }))
      const hasMore = offset + nodes.length < filtered.length
      return {
        projectId: graph.projectId,
        projectName: ctx.projectName || graph.projectId,
        ...(offset === 0 && Object.keys(lockedParams).length ? { lockedParams } : {}),
        totalNodes: filtered.length,
        returnedNodes: nodes.length,
        offset,
        limit,
        hasMore,
        nextOffset: hasMore ? offset + nodes.length : null,
        truncated: hasMore,
        nodes,
        groups,
        edges,
      }
    }

    case 'readNodeDetail': {
      const nodeId = str(args.nodeId)
      const node = graph.nodes.find((n) => n.id === nodeId)
      if (!node) return { ok: false, error: `节点不存在：${nodeId}` }
      const data = node.data as Record<string, unknown>
      const gen = data as Partial<GenerationData>
      const pr = data as Partial<PromptData>
      const assetHash = typeof gen.assetHash === 'string' && gen.assetHash ? gen.assetHash : null
      const mime = typeof gen.assetMime === 'string' && gen.assetMime ? gen.assetMime : assetHash ? 'image/png' : null
      const filePath = assetHash && mime ? await resolveAssetDiskPath(assetHash, mime, ctx.platform) : null
      const runState = ctx.execution?.nodeStateOf(node.id) ?? ctx.execution?.nodeStates.get(node.id)
      const error = runState?.kind === 'failed' ? describeError(runState.error) : null

      const params: Record<string, unknown> =
        node.type === 'generation'
          ? {
              mode: gen.mode ?? 'image', channelId: gen.channelId ?? '', model: gen.model ?? '',
              ratio: gen.ratio ?? null, resolution: gen.resolution ?? null, quality: gen.quality ?? null,
              background: gen.background ?? null, outputMode: gen.outputMode ?? 'standard',
              count: gen.count ?? 1, preset: gen.preset ?? null,
            }
          : node.type === 'prompt'
            ? { channelId: pr.channelId ?? '', model: pr.model ?? '', skillId: pr.skillId ?? null, llmOutputMode: pr.llmOutputMode ?? 'text' }
            : {}

      return {
        id: node.id, title: node.title, type: node.type, parentId: node.parentId ?? null,
        x: Math.round(node.x), y: Math.round(node.y), w: Math.round(node.w), h: Math.round(node.h),
        disabled: node.disabled, status: statusOfNode(node, ctx.execution),
        prompt: typeof gen.prompt === 'string' ? gen.prompt : '',
        text: typeof pr.text === 'string' ? pr.text : '',
        draft: typeof pr.draft === 'string' ? pr.draft : '',
        params, hasOutput: Boolean(assetHash), assetHash, mime,
        naturalWidth: gen.naturalSize?.width ?? null, naturalHeight: gen.naturalSize?.height ?? null,
        filePath, error,
        incomingEdges: graph.edges.filter((e) => e.target === node.id).map((e) => ({ id: e.id, source: e.source })),
        outgoingEdges: graph.edges.filter((e) => e.source === node.id).map((e) => ({ id: e.id, target: e.target })),
      }
    }

    case 'readImage': {
      const nodeId = str(args.nodeId)
      const fullRes = args.fullRes === true
      const node = nodeId ? graph.nodes.find((n) => n.id === nodeId) : undefined
      let hash = str(args.assetHash)
      if (!hash && node) {
        hash = (node.data as Partial<GenerationData>).assetHash ?? ''
      }
      if (!hash) return { ok: false, error: '未提供有效的 assetHash 或节点暂无生成素材' }
      const asset = await ctx.platform?.assets.read(hash)
      if (!asset) return { ok: false, error: `未找到素材：${hash}` }

      const knownSize = (node?.data as Partial<GenerationData> | undefined)?.naturalSize ?? null
      const prepared = await compressImageForMcp(asset.bytes, asset.mime, { fullRes, knownSize })
      const filePath = await resolveAssetDiskPath(hash, asset.mime, ctx.platform)
      const imageBase64 = bytesToBase64(prepared.bytes)
      return {
        nodeId: nodeId || null, assetHash: hash,
        naturalWidth: prepared.naturalWidth, naturalHeight: prepared.naturalHeight,
        mime: asset.mime, filePath, fullRes, compressed: prepared.compressed,
        previewWidth: prepared.previewWidth, previewHeight: prepared.previewHeight, previewMime: prepared.mime,
        dataUrl: `data:${prepared.mime};base64,${imageBase64}`, imageBase64,
      }
    }

    case 'getRunStatus': {
      const filterIds = new Set<string>()
      const singleNodeId = str(args.nodeId)
      if (singleNodeId) filterIds.add(singleNodeId)
      if (Array.isArray(args.nodeIds)) {
        for (const v of args.nodeIds) if (typeof v === 'string' && v.trim()) filterIds.add(v.trim())
      }
      const groupId = str(args.groupId)
      if (groupId) {
        const grp = graph.nodes.find((n) => n.id === groupId && n.type === 'group')
        if (!grp) return { ok: false, error: `分组不存在：${groupId}` }
        filterIds.add(groupId)
        for (const cid of childIdsOfNode(grp, graph)) filterIds.add(cid)
      }
      const hasFilter = filterIds.size > 0
      const states: Record<string, unknown> = {}
      if (ctx.execution) {
        for (const [id, st] of ctx.execution.nodeStates.entries()) {
          if (hasFilter && !filterIds.has(id)) continue
          states[id] =
            st.kind === 'failed'
              ? { kind: st.kind, attempts: st.attempts, error: describeError(st.error) }
              : st
        }
      }
      return { isRunning: ctx.execution?.isRunning ?? false, states }
    }

    case 'listModels': {
      const modeFilter = str(args.mode)
      const enabled = ctx.channels.enabledChannels()
      const locks = await ctx.channels.manualRecipes?.read()
      const preferredByMode: Record<string, { channelId: string; model: string }> = {}
      if (typeof ctx.channels.defaultForNewNode === 'function') {
        const cats = ['image', 'video', 'chat'] as const
        const resolved = await Promise.all(cats.map((c) => ctx.channels.defaultForNewNode({}, c).catch(() => null)))
        cats.forEach((cat, idx) => {
          const rec = resolved[idx] ?? null
          const modeKey = cat === 'chat' ? 'text' : cat
          if (locks?.[cat]) preferredByMode[modeKey] = locks[cat]
          else if (rec && !rec.substituted && enabled.some((ch) => ch.id === rec.channelId && ch.models.some((m) => m.id === rec.model && m.category === cat))) {
            preferredByMode[modeKey] = { channelId: rec.channelId, model: rec.model }
          }
        })
      }
      const entries: Record<string, unknown>[] = []
      const seenFirstByMode = new Set<string>()
      for (const ch of enabled) {
        for (const m of ch.models) {
          const mode = m.category === 'chat' ? 'text' : m.category
          if (modeFilter && mode !== modeFilter) continue
          const pref = preferredByMode[mode]
          const isDefault = pref ? (ch.id === pref.channelId && m.id === pref.model) : !seenFirstByMode.has(mode)
          if (!pref) seenFirstByMode.add(mode)
          const imgCaps =
            mode === 'image'
              ? imageParamsFor(m.id, { protocol: ch.protocol, providerId: ch.id, baseUrl: ch.baseUrl })
              : null
          const vidCaps = mode === 'video' ? videoParamsFor(m.id) : null
          entries.push({
            channelId: ch.id, channelName: ch.name, protocol: ch.protocol, model: m.id, mode, isDefault,
            capabilities:
              mode === 'image' && imgCaps
                ? {
                    ratios: imgCaps.ratios, sizes: imgCaps.sizes,
                    qualities: imgCaps.qualities ?? [], backgrounds: imgCaps.backgrounds ?? [],
                    thinkingLevels: imgCaps.thinkingLevels ?? [],
                    supportsLayering: imgCaps.supportsLayering ?? Boolean(imgCaps.supportsRasterLayer || imgCaps.supportsSvgLayer),
                    supportsRasterLayer: Boolean(imgCaps.supportsRasterLayer),
                    supportsSvgLayer: Boolean(imgCaps.supportsSvgLayer),
                    ...(imgCaps.exactPixelsByTier ? { exactPixelsByTier: imgCaps.exactPixelsByTier } : {}),
                    customSize: true, maxCount: 20,
                  }
                : mode === 'video' && vidCaps
                  ? {
                      ratios: vidCaps.ratios, sizes: vidCaps.sizes, seconds: vidCaps.seconds ?? null,
                      modes: vidCaps.modes ?? [], supportsAudio: vidCaps.supportsAudio,
                    }
                  : { inputTypes: m.inputTypes ?? ['text'] },
          })
        }
      }
      const ordered = [...entries.filter((e) => e.isDefault === true), ...entries.filter((e) => e.isDefault !== true)]
      return { channelCount: enabled.length, modelCount: ordered.length, models: ordered }
    }

    case 'listPresets': {
      const categoryFilter = str(args.category)
      const presets = PRESETS.filter((p) => !categoryFilter || p.category === categoryFilter).map((p) => ({
        presetId: p.id, name: p.name, category: p.category,
        categoryLabel: PRESET_CATEGORIES.find((c) => c.id === p.category)?.label ?? p.category,
        description: p.hint, hasOptions: Boolean(p.options?.length),
      }))
      return { categories: PRESET_CATEGORIES, count: presets.length, presets }
    }

    case 'listSkills': {
      const all = ctx.skills?.skills ?? []
      const skillId = str(args.skillId)
      if (skillId) {
        const skill = all.find((s) => s.id === skillId)
        if (!skill) return { ok: false, error: `技能不存在：${skillId}` }
        return {
          skillId: skill.id, name: skill.name, source: 'source' in skill ? skill.source : 'user',
          category: 'category' in skill ? skill.category : '', summary: 'summary' in skill ? skill.summary : '',
          inputMode: skill.inputMode, content: skill.content,
        }
      }
      const [q, source, category] = [str(args.query).toLowerCase(), str(args.source).toLowerCase(), str(args.category).toLowerCase()]
      const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.min(50, Math.floor(args.limit)) : 10
      const offset = typeof args.offset === 'number' && args.offset >= 0 ? Math.floor(args.offset) : 0
      const filtered = all.filter((s) => {
        if (source && ('source' in s && typeof s.source === 'string' ? s.source : 'user').toLowerCase() !== source) return false
        if (category && !('category' in s && typeof s.category === 'string' ? s.category : '').toLowerCase().includes(category)) return false
        if (q) {
          const hay = [s.id, s.name, 'summary' in s ? s.summary : '', 'category' in s ? s.category : '']
            .filter((v): v is string => typeof v === 'string').join(' ').toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      })
      const page = filtered.slice(offset, offset + limit)
      return {
        total: all.length, matched: filtered.length, offset, limit, truncated: offset + page.length < filtered.length,
        skills: page.map((s) => ({
          skillId: s.id, name: s.name, source: 'source' in s ? s.source : 'user',
          category: 'category' in s ? s.category : '', summary: 'summary' in s ? s.summary : '', inputMode: s.inputMode,
        })),
      }
    }

    default:
      return { ok: false, error: `未知的只读工具：${tool}` }
  }
}
