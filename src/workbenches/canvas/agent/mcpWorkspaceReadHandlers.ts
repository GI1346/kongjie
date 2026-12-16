import type { CanvasStore } from '../../../state/workbenches/canvas/store'
import type { ChannelStore } from '../../../state/channel/channelStore'
import type { PlatformKit } from '../../../platform/ports'
import type { SkillStoreApi } from '../../../app/providers/SkillStoreContext'
import { PRESETS } from '../../../domain/canvas/layout/presets'
import { dedupeIds, type InspirationCase } from '../../../domain/inspiration/cases'
import { loadInspirationSources } from '../../../state/project/inspirationSourceStore'
import { createProjectRepository } from '../../../state/project/repository'
import { createAssetLibraryRepository } from '../../../state/project/assetLibraryRepository'
import { createAssetHistoryRepository } from '../../../state/project/assetHistoryRepository'
import { createContextRepository } from '../../../state/shared/contextRepository'
import { activeCanvasId } from '../../../state/project/activeCanvas'
import { getAgentBridgeState, getMcpAllowWriteAndGenerate } from '../../../state/ui/agentBridgeState'
import {
  MCP_READ_TOOLS,
  MCP_WRITE_TOOLS,
  MCP_WORKSPACE_INSTRUCTIONS,
} from './mcpToolCatalog'

export interface McpWorkspaceReadContext {
  store?: CanvasStore | null
  channels: ChannelStore
  skills?: SkillStoreApi
  platform?: PlatformKit
  currentRoute?: string
}

function asObj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function sanitizeParams(params: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!params || typeof params !== 'object') return {}
  const out: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(params)) {
    if (/key|token|secret|auth|credential/i.test(key)) continue
    out[key] = val
  }
  return out
}

async function readAllInspirations(platform: PlatformKit): Promise<InspirationCase[]> {
  const [sources, rows] = await Promise.all([
    loadInspirationSources(platform.storage),
    platform.storage.query('inspirationCache', {}),
  ])
  const sourceById = new Map(sources.map((s) => [s.id, s]))
  const out: InspirationCase[] = []
  for (const rawRow of rows as unknown as Record<string, unknown>[]) {
    const rowSourceId = typeof rawRow?.sourceId === 'string' ? rawRow.sourceId : String(rawRow?.id ?? '')
    const sourceMeta = rowSourceId ? sourceById.get(rowSourceId) : undefined
    if (sourceMeta && !sourceMeta.enabled) continue
    const rawCases = Array.isArray(rawRow?.cases) ? dedupeIds(rawRow.cases as InspirationCase[]) : []
    for (const item of rawCases) {
      out.push({
        ...item,
        sourceId: item.sourceId || rowSourceId,
        sourceName: item.sourceName || sourceMeta?.name || rowSourceId,
        modelCategory: item.modelCategory ?? sourceMeta?.modelCategory,
        kind: item.kind ?? sourceMeta?.kind,
        tags: Array.isArray(item.tags) ? item.tags : [],
      })
    }
  }
  return out
}

export async function executeMcpWorkspaceReadTool(
  tool: string,
  rawArgs: unknown,
  ctx: McpWorkspaceReadContext,
): Promise<unknown> {
  const args = asObj(rawArgs)

  switch (tool) {
    case 'get_workspace_overview': {
      const allowWrite = getMcpAllowWriteAndGenerate()
      const bridge = getAgentBridgeState()
      const activeProjectId = ctx.store?.getSnapshot().projectId || activeCanvasId() || bridge.projectMeta?.projectId || null
      const enabledChannels = ctx.channels.enabledChannels()
      const enabledModelCount = enabledChannels.reduce((acc, ch) => acc + (ch.models?.length ?? 0), 0)
      let projectCount: number | null = null
      let myAssetCount: number | null = null
      let inspirationCount: number | null = null
      if (ctx.platform?.storage) {
        const [projects, libAssets, inspRows] = await Promise.all([
          createProjectRepository(ctx.platform.storage).list().catch(() => null),
          createAssetLibraryRepository(ctx.platform.storage).list().catch(() => null),
          readAllInspirations(ctx.platform).catch(() => null),
        ])
        if (projects) projectCount = projects.length
        if (libAssets) myAssetCount = libAssets.length
        if (inspRows) inspirationCount = inspRows.length
      }
      return {
        product: '空界画布（Kongjie Canvas）',
        guide: MCP_WORKSPACE_INSTRUCTIONS,
        allowWriteAndGenerate: allowWrite,
        mode: allowWrite ? 'full' : 'readonly',
        canvasOpen: Boolean(ctx.store),
        currentRoute: ctx.currentRoute ?? (typeof window !== 'undefined' ? window.location.pathname : ''),
        activeProjectId,
        activeProjectName: bridge.projectMeta?.projectName ?? null,
        workspaces: [
          { view: 'canvas', route: '/canvas/:projectId', label: '无限画布', description: '节点编排、生图/生视频、打组并发运行、我的素材与默认值' },
          { view: 'projects', route: '/projects', label: '项目管理', description: '新建、切换、重命名画布/电商/漫剧项目' },
          { view: 'ecommerce', route: '/ecommerce/:projectId', label: '电商工作台', description: '商品主图与详情图表单化批量出图' },
          { view: 'comic', route: '/storyboard/:projectId', label: '漫剧工作台', description: '剧本 → 分集 → 分镜制作与出图' },
          { view: 'skills', route: '/skills', label: '技能库', description: '内置 / LibTV / 即梦 / 我的技能提示词规范' },
          { view: 'inspirations', route: '/inspiration', label: '灵感库', description: '开源提示词与视觉参考案例检索' },
          { view: 'history', route: '/assets', label: '生成历史', description: '历史产出与收藏素材管理' },
        ],
        canvasCapabilities: {
          nodeTypes: ['generation', 'prompt', 'group', 'fusion', 'table', 'compare', 'concurrent'],
          countRange: { min: 1, max: 20 },
          customSizeAlignment: 16,
          supportsPresets: true,
          supportsSkills: true,
          supportsInspirations: true,
          supportsMyAssets: true,
          supportsCanvasDefaults: true,
          supportsGroupParallelRun: true,
          supportsUndoRedo: true,
        },
        recommendedWorkflow: [
          '1. 调用 get_workspace_overview / list_projects 了解当前工作区与已有项目',
          '2. 按需调用 list_models / list_presets / list_skills / list_inspirations / list_my_assets / get_canvas_defaults 发现可用能力',
          '3. 需要新画布时调用 create_project 或 open_project，或使用 navigate_view 切换工作区',
          '4. 使用 place_asset_on_canvas / batch_create_nodes / connect_nodes / group_nodes 编排画布，并调用 run_group 原地并发执行',
          '5. 通过 get_run_status 与 read_asset_image 做视觉质检，必要时 focus_node 定位或 undo/redo 回退',
        ],
        counts: {
          projects: projectCount,
          enabledChannels: enabledChannels.length,
          enabledModels: enabledModelCount,
          presets: PRESETS.length,
          skills: ctx.skills?.skills.length ?? 0,
          inspirations: inspirationCount,
          myAssets: myAssetCount,
          readTools: MCP_READ_TOOLS.length,
          writeTools: MCP_WRITE_TOOLS.length,
          totalTools: MCP_READ_TOOLS.length + MCP_WRITE_TOOLS.length,
        },
      }
    }

    case 'list_projects': {
      if (!ctx.platform?.storage) return { ok: false, error: '当前运行环境不支持读取项目列表' }
      const wbFilter = str(args.workbench)
      const normalizedWb = wbFilter === 'comic' ? 'storyboard' : wbFilter
      const q = str(args.query).toLowerCase()
      const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.min(200, Math.floor(args.limit)) : 100
      const repo = createProjectRepository(ctx.platform.storage)
      const all = await repo.list()
      const activeId = ctx.store?.getSnapshot().projectId || activeCanvasId() || getAgentBridgeState().projectMeta?.projectId || null
      const filtered = all.filter((p) => {
        if (normalizedWb && p.workbench !== normalizedWb) return false
        if (q && !p.name.toLowerCase().includes(q) && !p.id.toLowerCase().includes(q)) return false
        return true
      })
      return {
        activeProjectId: activeId,
        total: all.length,
        matched: filtered.length,
        projects: filtered.slice(0, limit).map((p) => ({
          id: p.id,
          name: p.name,
          workbench: p.workbench,
          updatedAt: p.updatedAt,
          createdAt: p.createdAt,
          nodeCount: p.nodeCount,
          isActive: activeId === p.id,
        })),
      }
    }

    case 'get_inspiration_detail': {
      if (!ctx.platform?.storage) return { ok: false, error: '当前运行环境暂不支持读取灵感库缓存' }
      const id = str(args.id)
      if (!id) return { ok: false, error: '缺少必填参数 id' }
      const all = await readAllInspirations(ctx.platform)
      const hit = all.find((item) => item.id === id)
      if (!hit) return { ok: false, error: `灵感案例不存在：${id}` }
      return {
        id: hit.id,
        title: hit.title,
        prompt: hit.prompt,
        tags: hit.tags,
        category: hit.modelCategory ?? '',
        sourceId: hit.sourceId,
        sourceName: hit.sourceName,
        kind: hit.kind ?? 'image',
        imageUrl: hit.imageUrl || '',
        ...(hit.videoUrl ? { videoUrl: hit.videoUrl } : {}),
        ...(hit.credit ? { credit: hit.credit } : {}),
        ...(hit.creditUrl ? { creditUrl: hit.creditUrl } : {}),
        ...(hit.docUrl ? { docUrl: hit.docUrl } : {}),
      }
    }

    case 'list_my_assets': {
      if (!ctx.platform?.storage) return { ok: false, error: '当前运行环境不支持读取我的素材库' }
      const q = str(args.query).toLowerCase()
      const kind = str(args.kind) || 'all'
      const source = str(args.source) || 'all'
      const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.min(200, Math.floor(args.limit)) : 50
      const libRepo = createAssetLibraryRepository(ctx.platform.storage)
      const contextRepo = createContextRepository(ctx.platform.storage)
      const [rawAssets, hidden, rawKits] = await Promise.all([
        source === 'kits' || source === 'history' ? Promise.resolve([]) : libRepo.list(),
        libRepo.listHidden(),
        source === 'library' || source === 'history' ? Promise.resolve([]) : contextRepo.listKits(),
      ])

      const assetItems: Record<string, unknown>[] = []
      const seenHashes = new Set<string>()

      for (const asset of rawAssets) {
        if (hidden.has(asset.hash)) continue
        const mediaType = asset.mime.startsWith('video/') ? 'video' : 'image'
        if (kind === 'image' && mediaType !== 'image') continue
        if (kind === 'video' && mediaType !== 'video') continue
        if (kind === 'kit') continue
        const name = (asset.prompt ?? '').trim().slice(0, 48) || `素材 ${asset.hash.slice(0, 8)}`
        if (q) {
          const hay = [asset.hash, name, asset.prompt ?? '', asset.model ?? '', ...(asset.tags ?? [])].join(' ').toLowerCase()
          if (!hay.includes(q)) continue
        }
        seenHashes.add(asset.hash)
        assetItems.push({
          id: asset.hash,
          hash: asset.hash,
          name,
          type: mediaType,
          mime: asset.mime,
          width: asset.width ?? null,
          height: asset.height ?? null,
          tags: asset.tags ?? [],
          prompt: asset.prompt ?? '',
          model: asset.model ?? '',
          savedAt: asset.savedAt,
          source: 'library',
        })
      }

      if (source === 'history' || (source === 'all' && kind !== 'kit' && assetItems.length < limit)) {
        const histRepo = createAssetHistoryRepository(ctx.platform.storage)
        const page = await histRepo.listPage({ limit: 40 }).catch(() => ({ items: [] }))
        for (const item of page.items) {
          if (item.kind !== 'output' || hidden.has(item.hash) || seenHashes.has(item.hash)) continue
          const mediaType = item.mime.startsWith('video/') ? 'video' : 'image'
          if (kind === 'image' && mediaType !== 'image') continue
          if (kind === 'video' && mediaType !== 'video') continue
          const name = (item.prompt ?? '').trim().slice(0, 48) || `历史产出 ${item.hash.slice(0, 8)}`
          if (q) {
            const hay = [item.hash, name, item.prompt ?? '', item.model ?? '', ...(item.tags ?? [])].join(' ').toLowerCase()
            if (!hay.includes(q)) continue
          }
          seenHashes.add(item.hash)
          assetItems.push({
            id: item.hash,
            hash: item.hash,
            name,
            type: mediaType,
            mime: item.mime,
            width: item.width ?? null,
            height: item.height ?? null,
            tags: item.tags ?? [],
            prompt: item.prompt ?? '',
            model: item.model ?? '',
            createdAt: item.createdAt,
            source: 'history',
          })
        }
      }

      const kitItems: Record<string, unknown>[] = []
      if (source === 'all' || source === 'kits' || kind === 'kit') {
        for (const kit of rawKits) {
          if (q) {
            const hay = [kit.id, kit.name, kit.description, kit.kind].join(' ').toLowerCase()
            if (!hay.includes(q)) continue
          }
          const version = await contextRepo.currentKitVersion(kit).catch(() => null)
          kitItems.push({
            id: kit.id,
            name: kit.name,
            type: 'kit',
            kitKind: kit.kind,
            description: kit.description,
            assetHashes: version?.assetHashes ?? [],
            resources: version?.resources ?? [],
            guide: version?.guide ?? '',
            updatedAt: kit.updatedAt,
            source: 'kit',
          })
        }
      }

      return {
        total: assetItems.length + kitItems.length,
        assetCount: assetItems.length,
        kitCount: kitItems.length,
        assets: assetItems.slice(0, limit),
        kits: kitItems.slice(0, limit),
      }
    }

    case 'get_canvas_defaults': {
      const catArg = str(args.category)
      const categories: ('image' | 'video' | 'chat')[] =
        catArg === 'image' || catArg === 'video' || catArg === 'chat'
          ? [catArg]
          : ['image', 'video', 'chat']
      const allChannels = ctx.channels.getState().channels
      const channelNameOf = (id: string) => allChannels.find((c) => c.id === id)?.name ?? ''
      const defaults: Record<string, unknown> = {}
      for (const cat of categories) {
        const resolved = await ctx.channels.defaultForNewNode({}, cat)
        if (!resolved) {
          defaults[cat] = null
          continue
        }
        const safeParams = sanitizeParams(resolved.params)
        defaults[cat] = {
          channelId: resolved.channelId,
          channelName: channelNameOf(resolved.channelId),
          model: resolved.model,
          ratio: typeof safeParams.ratio === 'string' ? safeParams.ratio : null,
          quality: typeof safeParams.quality === 'string' ? safeParams.quality : null,
          resolution: typeof safeParams.resolution === 'string' ? safeParams.resolution : null,
          count: typeof safeParams.count === 'number' ? safeParams.count : 1,
          params: safeParams,
        }
      }
      return {
        recipeMemory: ctx.channels.getState().recipeMemory,
        defaults,
      }
    }

    default:
      return { ok: false, error: `未知的工作区只读工具：${tool}` }
  }
}
