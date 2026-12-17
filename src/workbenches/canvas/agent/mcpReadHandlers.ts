import type { CanvasStore } from '../../../state/workbenches/canvas/store'
import type { ChannelStore } from '../../../state/channel/channelStore'
import type { PlatformKit } from '../../../platform/ports'
import type { GenerationData, NodeSnapshot, PromptData } from '../../../domain/canvas/model/node'
import { PRESETS, PRESET_CATEGORIES } from '../../../domain/canvas/layout/presets'
import { imageParamsFor } from '../../../domain/canvas/layout/imageParams'
import { videoParamsFor } from '../../../domain/canvas/layout/videoParams'
import { childIdsOfNode } from '../../../domain/canvas/nodeSpecs/group'
import {
  dedupeIds,
  filterCases,
  tagCounts,
  type InspirationCase,
} from '../../../domain/inspiration/cases'
import { loadInspirationSources } from '../../../state/project/inspirationSourceStore'
import type { CanvasExecutionApi } from '../execution/CanvasExecutionProvider'
import type { SkillStoreApi } from '../../../app/providers/SkillStoreContext'
import { getMcpAllowWriteAndGenerate } from '../../../state/ui/agentBridgeState'

export interface McpReadContext {
  store: CanvasStore
  channels: ChannelStore
  execution?: CanvasExecutionApi
  skills?: SkillStoreApi
  platform?: PlatformKit
  projectName?: string
}

function asObj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function summarizeNode(node: NodeSnapshot) {
  const data = node.data as Record<string, unknown>
  return {
    id: node.id,
    type: node.type,
    title: node.title,
    parentId: node.parentId,
    x: node.x,
    y: node.y,
    w: node.w,
    h: node.h,
    disabled: node.disabled,
    ...(node.type === 'prompt'
      ? {
          text: (data as Partial<PromptData>).text ?? '',
          draft: (data as Partial<PromptData>).draft ?? '',
          skillId: (data as Partial<PromptData>).skillId ?? null,
          llmOutputMode: (data as Partial<PromptData>).llmOutputMode ?? 'text',
          channelId: (data as Partial<PromptData>).channelId ?? '',
          model: (data as Partial<PromptData>).model ?? '',
        }
      : {}),
    ...(node.type === 'generation'
      ? {
          mode: (data as Partial<GenerationData>).mode ?? 'image',
          prompt: (data as Partial<GenerationData>).prompt ?? '',
          channelId: (data as Partial<GenerationData>).channelId ?? '',
          model: (data as Partial<GenerationData>).model ?? '',
          ratio: (data as Partial<GenerationData>).ratio ?? null,
          resolution: (data as Partial<GenerationData>).resolution ?? null,
          quality: (data as Partial<GenerationData>).quality ?? null,
          outputMode: (data as Partial<GenerationData>).outputMode ?? 'standard',
          count: (data as Partial<GenerationData>).count ?? 1,
          preset: (data as Partial<GenerationData>).preset ?? null,
          assetHash: (data as Partial<GenerationData>).assetHash ?? null,
          naturalSize: (data as Partial<GenerationData>).naturalSize ?? null,
        }
      : {}),
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export async function executeMcpReadTool(
  tool: string,
  rawArgs: unknown,
  ctx: McpReadContext,
): Promise<unknown> {
  const args = asObj(rawArgs)
  const graph = ctx.store.getSnapshot()

  switch (tool) {
    case 'ping_gateway':
      return {
        ok: true,
        service: 'kongjie-canvas-gateway',
        projectId: graph.projectId,
        allowWriteAndGenerate: getMcpAllowWriteAndGenerate(),
        nodeCount: graph.nodes.length,
        timestamp: Date.now(),
      }

    case 'get_project_meta':
      return {
        projectId: graph.projectId,
        projectName: ctx.projectName ?? graph.projectId,
        nodeCount: graph.nodes.length,
        edgeCount: graph.edges.length,
        groupCount: graph.nodes.filter((n) => n.type === 'group').length,
        allowWriteAndGenerate: getMcpAllowWriteAndGenerate(),
      }

    case 'get_canvas_state':
      return {
        projectId: graph.projectId,
        viewport: ctx.store.getViewport(),
        selection: ctx.store.getSelection(),
        nodes: graph.nodes.map(summarizeNode),
        edges: graph.edges,
      }

    case 'list_nodes': {
      const typeFilter = str(args.type)
      const groupFilter = str(args.groupId)
      const nodes = graph.nodes.filter((n) => {
        if (typeFilter && n.type !== typeFilter) return false
        if (groupFilter && n.parentId !== groupFilter) return false
        return true
      })
      return { count: nodes.length, nodes: nodes.map(summarizeNode) }
    }

    case 'get_node_detail': {
      const nodeId = str(args.nodeId)
      const node = graph.nodes.find((n) => n.id === nodeId)
      if (!node) return { ok: false, error: `节点不存在：${nodeId}` }
      return {
        node: { ...summarizeNode(node), data: node.data },
        incomingEdges: graph.edges.filter((e) => e.target === node.id),
        outgoingEdges: graph.edges.filter((e) => e.source === node.id),
        runState: ctx.execution?.nodeStateOf(node.id) ?? null,
      }
    }

    case 'list_groups': {
      const groups = graph.nodes
        .filter((n) => n.type === 'group')
        .map((g) => ({
          ...summarizeNode(g),
          memberIds: childIdsOfNode(g, graph),
        }))
      return { count: groups.length, groups }
    }

    case 'get_edges': {
      const nodeId = str(args.nodeId)
      const edges = nodeId
        ? graph.edges.filter((e) => e.source === nodeId || e.target === nodeId)
        : graph.edges
      return { count: edges.length, edges }
    }

    case 'search_nodes': {
      const q = str(args.query).toLowerCase()
      if (!q) return { count: 0, nodes: [] }
      const matches = graph.nodes.filter((n) => {
        const d = n.data as Record<string, unknown>
        const hay = [n.title, d.text, d.draft, d.prompt, d.model]
          .filter((v): v is string => typeof v === 'string')
          .join('\n')
          .toLowerCase()
        return hay.includes(q)
      })
      return { count: matches.length, nodes: matches.map(summarizeNode) }
    }

    case 'get_run_status': {
      const filterIds = Array.isArray(args.nodeIds)
        ? new Set(args.nodeIds.filter((v): v is string => typeof v === 'string'))
        : null
      const states: Record<string, unknown> = {}
      if (ctx.execution) {
        for (const [id, st] of ctx.execution.nodeStates.entries()) {
          if (!filterIds || filterIds.has(id)) states[id] = st
        }
      }
      return {
        isRunning: ctx.execution?.isRunning ?? false,
        states,
      }
    }

    case 'read_asset_image': {
      const nodeId = str(args.nodeId)
      let hash = str(args.assetHash)
      if (!hash && nodeId) {
        const node = graph.nodes.find((n) => n.id === nodeId)
        hash = (node?.data as Partial<GenerationData> | undefined)?.assetHash ?? ''
      }
      if (!hash) return { ok: false, error: '未提供有效的 assetHash 或节点暂无生成素材' }
      const asset = await ctx.platform?.assets.read(hash)
      if (!asset) return { ok: false, error: `未找到素材：${hash}` }
      const base64 = bytesToBase64(asset.bytes)
      return {
        assetHash: hash,
        mime: asset.mime,
        dataUrl: `data:${asset.mime};base64,${base64}`,
      }
    }

    case 'list_history': {
      const nodeId = str(args.nodeId)
      const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.min(50, Math.floor(args.limit)) : 10
      const targets = nodeId ? graph.nodes.filter((n) => n.id === nodeId) : graph.nodes.filter((n) => n.type === 'generation')
      return {
        items: targets.map((n) => {
          const data = n.data as Partial<GenerationData>
          return {
            nodeId: n.id,
            title: n.title,
            activeIndex: data.activeHistoryIndex ?? 0,
            versions: (data.generationHistory ?? []).slice(0, limit),
          }
        }),
      }
    }

    case 'list_models': {
      const modeFilter = str(args.mode)
      const enabled = ctx.channels.enabledChannels()
      const entries: Record<string, unknown>[] = []
      const seenFirstByMode = new Set<string>()
      for (const ch of enabled) {
        for (const m of ch.models) {
          const mode = m.category === 'chat' ? 'text' : m.category
          if (modeFilter && mode !== modeFilter) continue
          const isDefault = !seenFirstByMode.has(mode)
          seenFirstByMode.add(mode)
          const imgCaps = mode === 'image' ? imageParamsFor(m.id, { protocol: ch.protocol, providerId: ch.id, baseUrl: ch.baseUrl }) : null
          const vidCaps = mode === 'video' ? videoParamsFor(m.id) : null
          entries.push({
            channelId: ch.id,
            channelName: ch.name,
            protocol: ch.protocol,
            model: m.id,
            mode,
            isDefault,
            capabilities:
              mode === 'image' && imgCaps
                ? {
                    ratios: imgCaps.ratios,
                    sizes: imgCaps.sizes,
                    qualities: imgCaps.qualities ?? [],
                    backgrounds: imgCaps.backgrounds ?? [],
                    thinkingLevels: imgCaps.thinkingLevels ?? [],
                    supportsLayering: imgCaps.supportsLayering ?? Boolean(imgCaps.supportsRasterLayer || imgCaps.supportsSvgLayer),
                    supportsRasterLayer: Boolean(imgCaps.supportsRasterLayer),
                    supportsSvgLayer: Boolean(imgCaps.supportsSvgLayer),
                    ...(imgCaps.exactPixelsByTier ? { exactPixelsByTier: imgCaps.exactPixelsByTier } : {}),
                    customSize: true,
                    maxCount: 20,
                  }
                : mode === 'video' && vidCaps
                  ? {
                      ratios: vidCaps.ratios,
                      sizes: vidCaps.sizes,
                      seconds: vidCaps.seconds ?? null,
                      modes: vidCaps.modes ?? [],
                      supportsAudio: vidCaps.supportsAudio,
                    }
                  : { inputTypes: m.inputTypes ?? ['text'] },
          })
        }
      }
      return {
        channelCount: enabled.length,
        modelCount: entries.length,
        models: entries,
      }
    }

    case 'list_presets': {
      const categoryFilter = str(args.category)
      const presets = PRESETS.filter((p) => !categoryFilter || p.category === categoryFilter).map((p) => ({
        presetId: p.id,
        name: p.name,
        category: p.category,
        categoryLabel: PRESET_CATEGORIES.find((c) => c.id === p.category)?.label ?? p.category,
        description: p.hint,
        hasOptions: Boolean(p.options?.length),
      }))
      return { categories: PRESET_CATEGORIES, count: presets.length, presets }
    }

    case 'list_skills': {
      const q = str(args.query).toLowerCase()
      const source = str(args.source).toLowerCase()
      const category = str(args.category).toLowerCase()
      const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.min(200, Math.floor(args.limit)) : 50
      const all = ctx.skills?.skills ?? []
      const filtered = all.filter((s) => {
        if (source) {
          const src = ('source' in s && typeof s.source === 'string' ? s.source : 'user').toLowerCase()
          if (src !== source) return false
        }
        if (category) {
          const cat = ('category' in s && typeof s.category === 'string' ? s.category : '').toLowerCase()
          if (!cat.includes(category)) return false
        }
        if (q) {
          const hay = [s.id, s.name, 'summary' in s ? s.summary : '', 'category' in s ? s.category : '']
            .filter((v): v is string => typeof v === 'string')
            .join(' ')
            .toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      })
      return {
        total: all.length,
        matched: filtered.length,
        skills: filtered.slice(0, limit).map((s) => ({
          skillId: s.id,
          name: s.name,
          source: 'source' in s ? s.source : 'user',
          category: 'category' in s ? s.category : '',
          summary: 'summary' in s ? s.summary : '',
          inputMode: s.inputMode,
        })),
      }
    }

    case 'get_skill_detail': {
      const skillId = str(args.skillId)
      const skill = (ctx.skills?.skills ?? []).find((s) => s.id === skillId)
      if (!skill) return { ok: false, error: `技能不存在：${skillId}` }
      return {
        skillId: skill.id,
        name: skill.name,
        source: 'source' in skill ? skill.source : 'user',
        category: 'category' in skill ? skill.category : '',
        summary: 'summary' in skill ? skill.summary : '',
        inputMode: skill.inputMode,
        content: skill.content,
      }
    }

    case 'list_inspirations': {
      if (!ctx.platform?.storage) return { ok: false, error: '当前运行环境暂不支持读取灵感库缓存' }
      const q = str(args.query)
      const category = str(args.category).toLowerCase()
      const tag = str(args.tag).toLowerCase()
      const sourceIdFilter = str(args.sourceId)
      const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.min(200, Math.floor(args.limit)) : 50
      const [sources, rows] = await Promise.all([
        loadInspirationSources(ctx.platform.storage),
        ctx.platform.storage.query('inspirationCache', {}),
      ])
      const sourceById = new Map(sources.map((s) => [s.id, s]))
      const allCases: InspirationCase[] = []
      for (const rawRow of rows as unknown as Record<string, unknown>[]) {
        const rowSourceId = typeof rawRow?.sourceId === 'string' ? rawRow.sourceId : String(rawRow?.id ?? '')
        const sourceMeta = rowSourceId ? sourceById.get(rowSourceId) : undefined
        if (sourceMeta && !sourceMeta.enabled) continue
        const rawCases = Array.isArray(rawRow?.cases) ? dedupeIds(rawRow.cases as InspirationCase[]) : []
        for (const item of rawCases) {
          allCases.push({
            ...item,
            sourceId: item.sourceId || rowSourceId,
            sourceName: item.sourceName || sourceMeta?.name || rowSourceId,
            modelCategory: item.modelCategory ?? sourceMeta?.modelCategory,
            kind: item.kind ?? sourceMeta?.kind,
            tags: Array.isArray(item.tags) ? item.tags : [],
          })
        }
      }
      let filtered = filterCases(allCases, {
        ...(q ? { query: q } : {}),
        ...(sourceIdFilter ? { sourceId: sourceIdFilter } : {}),
      })
      if (category) {
        filtered = filtered.filter((c) => {
          const cat = (c.modelCategory ?? '').toLowerCase()
          return (
            cat.includes(category) ||
            c.sourceName.toLowerCase().includes(category) ||
            c.tags.some((t) => t.toLowerCase().includes(category))
          )
        })
      }
      if (tag) {
        filtered = filtered.filter((c) => c.tags.some((t) => t.toLowerCase() === tag || t.toLowerCase().includes(tag)))
      }
      const categories = [...new Set(allCases.map((c) => c.modelCategory).filter((v): v is string => Boolean(v)))]
      return {
        total: allCases.length,
        matched: filtered.length,
        categories,
        topTags: tagCounts(allCases).slice(0, 30),
        ...(allCases.length === 0 ? { hint: '本地灵感库尚未缓存案例，请先在空界左侧打开一次「灵感库」同步索引。' } : {}),
        inspirations: filtered.slice(0, limit).map((item) => ({
          id: item.id,
          title: item.title,
          prompt: item.prompt,
          tags: item.tags,
          category: item.modelCategory ?? '',
          sourceId: item.sourceId,
          sourceName: item.sourceName,
          kind: item.kind ?? 'image',
          ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
          ...(item.credit ? { credit: item.credit } : {}),
        })),
      }
    }

    default:
      return { ok: false, error: `未知的只读工具：${tool}` }
  }
}
