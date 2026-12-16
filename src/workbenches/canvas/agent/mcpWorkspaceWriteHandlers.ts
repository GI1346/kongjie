import type { CanvasStore } from '../../../state/workbenches/canvas/store'
import type { ChannelStore } from '../../../state/channel/channelStore'
import type { PlatformKit } from '../../../platform/ports'
import type { GenerationData } from '../../../domain/canvas/model/node'
import { generationSpec } from '../../../domain/canvas/nodeSpecs/generation'
import { assetNodeSize } from '../../../domain/canvas/layout/assetNodeSize'
import { projectRoute, type WorkbenchId } from '../../../domain/shared/workbench'
import { createId } from '../../../shared/id'
import { createProjectRepository } from '../../../state/project/repository'
import { createAssetLibraryRepository } from '../../../state/project/assetLibraryRepository'
import { createContextRepository } from '../../../state/shared/contextRepository'
import {
  activeCanvasId,
  activeWorkbenchId,
  rememberActiveWorkbench,
} from '../../../state/project/activeCanvas'
import {
  getAgentBridgeState,
  setAgentBridgeProjectMeta,
} from '../../../state/ui/agentBridgeState'
import { defaultRecipeChannelFor } from '../../../features/settings/defaultRecipeTarget'
import { focusAndSelectCanvasNode } from '../surface/fitView'

export interface McpWorkspaceWriteContext {
  store?: CanvasStore | null
  channels: ChannelStore
  platform?: PlatformKit
  navigate?: (to: string) => void
}

function asObj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function normalizeWorkbench(raw: string): WorkbenchId {
  if (raw === 'ecommerce') return 'ecommerce'
  if (raw === 'storyboard' || raw === 'comic') return 'storyboard'
  return 'canvas'
}

function nextAutoOrigin(store: CanvasStore): { x: number; y: number } {
  const nodes = store.getSnapshot().nodes.filter((n) => !n.parentId)
  if (!nodes.length) return { x: 120, y: 120 }
  const maxRight = Math.max(...nodes.map((n) => n.x + n.w))
  const minTop = Math.min(...nodes.map((n) => n.y))
  return { x: Math.round(maxRight + 80), y: Math.round(minTop) }
}

export async function executeMcpWorkspaceWriteTool(
  tool: string,
  rawArgs: unknown,
  ctx: McpWorkspaceWriteContext,
): Promise<unknown> {
  const args = asObj(rawArgs)

  switch (tool) {
    case 'create_project': {
      if (!ctx.platform?.storage) return { ok: false, error: '当前运行环境不支持创建项目' }
      const name = str(args.name) || '未命名项目'
      const workbench = normalizeWorkbench(str(args.workbench))
      const repo = createProjectRepository(ctx.platform.storage)
      const created = await repo.create({ name, workbench })
      rememberActiveWorkbench(workbench, created.id)
      const route = projectRoute(workbench, created.id)
      if (workbench === 'canvas') {
        setAgentBridgeProjectMeta({
          projectId: created.id,
          projectName: created.name,
          nodeCount: 0,
        })
      }
      ctx.navigate?.(route)
      return {
        ok: true,
        projectId: created.id,
        name: created.name,
        workbench: created.workbench,
        route,
      }
    }

    case 'open_project': {
      if (!ctx.platform?.storage) return { ok: false, error: '当前运行环境不支持切换项目' }
      const projectId = str(args.projectId)
      const nameQuery = str(args.name).toLowerCase()
      if (!projectId && !nameQuery) return { ok: false, error: '请提供 projectId 或 name' }
      const repo = createProjectRepository(ctx.platform.storage)
      const list = await repo.list()
      const target =
        (projectId ? list.find((p) => p.id === projectId) : undefined) ??
        (nameQuery
          ? list.find((p) => p.name.toLowerCase() === nameQuery) ??
            list.find((p) => p.name.toLowerCase().includes(nameQuery))
          : undefined)
      if (!target) {
        return { ok: false, error: `未找到目标项目：${projectId || str(args.name)}` }
      }
      rememberActiveWorkbench(target.workbench, target.id)
      const route = projectRoute(target.workbench, target.id)
      if (target.workbench === 'canvas') {
        setAgentBridgeProjectMeta({
          projectId: target.id,
          projectName: target.name,
          nodeCount: target.nodeCount,
        })
      }
      ctx.navigate?.(route)
      return {
        ok: true,
        projectId: target.id,
        name: target.name,
        workbench: target.workbench,
        route,
      }
    }

    case 'rename_project': {
      if (!ctx.platform?.storage) return { ok: false, error: '当前运行环境不支持重命名项目' }
      const projectId = str(args.projectId)
      const name = str(args.name)
      if (!projectId || !name) return { ok: false, error: '缺少必填参数 projectId 或 name' }
      const repo = createProjectRepository(ctx.platform.storage)
      const existing = await repo.get(projectId)
      if (!existing) return { ok: false, error: `项目不存在：${projectId}` }
      await repo.rename(projectId, name)
      const bridgeMeta = getAgentBridgeState().projectMeta
      if (bridgeMeta?.projectId === projectId) {
        setAgentBridgeProjectMeta({ ...bridgeMeta, projectName: name })
      }
      return { ok: true, projectId, name }
    }

    case 'place_asset_on_canvas': {
      if (!ctx.store) {
        return { ok: false, error: '当前未打开画布项目，请先调用 open_project 或 create_project 打开画布' }
      }
      if (!ctx.platform?.storage) return { ok: false, error: '当前运行环境不支持读取素材存储' }
      const refId = str(args.assetHash) || str(args.assetId)
      if (!refId) return { ok: false, error: '请提供 assetId 或 assetHash' }

      let targetHash = refId
      let mime = 'image/png'
      let width: number | undefined
      let height: number | undefined
      let prompt = ''
      let fallbackTitle = str(args.title)

      const libRepo = createAssetLibraryRepository(ctx.platform.storage)
      const libAssets = await libRepo.list()
      const libHit = libAssets.find((a) => a.hash === refId)
      if (libHit) {
        targetHash = libHit.hash
        mime = libHit.mime || mime
        width = libHit.width
        height = libHit.height
        prompt = libHit.prompt ?? ''
        fallbackTitle = fallbackTitle || prompt.slice(0, 24)
      } else {
        const contextRepo = createContextRepository(ctx.platform.storage)
        const kits = await contextRepo.listKits().catch(() => [])
        const kitHit = kits.find((k) => k.id === refId)
        if (kitHit) {
          const ver = await contextRepo.currentKitVersion(kitHit).catch(() => null)
          const firstHash = ver?.assetHashes?.[0] ?? ver?.resources?.[0]?.hash ?? ''
          if (!firstHash) return { ok: false, error: `套件「${kitHit.name}」不包含可放置的图像素材` }
          targetHash = firstHash
          fallbackTitle = fallbackTitle || kitHit.name
        }
      }

      const assetRows = (await ctx.platform.storage.query(
        'assets',
        { id: targetHash },
        { includePayload: false },
      )) as unknown as {
        id?: unknown
        hash?: unknown
        mime?: unknown
        width?: unknown
        height?: unknown
      }[]
      const assetRow = assetRows[0]
      if (!assetRow && !libHit) {
        return { ok: false, error: `未找到素材：${refId}` }
      }
      if (typeof assetRow?.mime === 'string' && assetRow.mime) mime = assetRow.mime
      if (typeof assetRow?.width === 'number' && assetRow.width > 0) width = assetRow.width
      if (typeof assetRow?.height === 'number' && assetRow.height > 0) height = assetRow.height

      const size = assetNodeSize(width && height ? { width, height } : null)
      const autoAt = nextAutoOrigin(ctx.store)
      const at = {
        x: num(args.x) ?? autoAt.x,
        y: num(args.y) ?? autoAt.y,
      }
      const nodeId = createId('node')
      const mode: GenerationData['mode'] = mime.startsWith('video/') ? 'video' : 'image'
      const data = {
        ...generationSpec.createDefaultData(),
        mode,
        assetHash: targetHash,
        assetOrigin: 'upload',
        assetMime: mime,
        thumbOrder: [targetHash],
        ...(prompt ? { prompt } : {}),
        ...(width && height ? { naturalSize: { width, height } } : {}),
      } as GenerationData

      ctx.store.beginPlan(`mcp:place-asset:${nodeId}`, '放置素材到画布')
      ctx.store.dispatch({
        kind: 'node.create',
        projectId: ctx.store.getSnapshot().projectId,
        type: 'generation',
        id: nodeId,
        at,
        size,
        title: fallbackTitle || '素材节点',
        data,
      })
      ctx.store.endPlan()
      return {
        ok: true,
        nodeId,
        assetHash: targetHash,
        title: fallbackTitle || '素材节点',
        x: at.x,
        y: at.y,
        w: size.w,
        h: size.h,
      }
    }

    case 'set_canvas_defaults': {
      const catRaw = str(args.category) || 'image'
      const category: 'image' | 'video' | 'chat' =
        catRaw === 'video' || catRaw === 'chat' ? catRaw : 'image'

      if (typeof args.recipeMemory === 'boolean') {
        await ctx.channels.setRecipeMemory(args.recipeMemory)
      }

      const current = await ctx.channels.defaultForNewNode({}, category)
      const enabled = ctx.channels.enabledChannels()
      const explicitChannelId = str(args.channelId)
      const explicitChannelName = str(args.channelName)
      const explicitModel = str(args.model)

      const matchedChannel = explicitChannelId
        ? enabled.find((c) => c.id === explicitChannelId)
        : explicitChannelName
          ? enabled.find(
              (c) =>
                c.name.toLowerCase() === explicitChannelName.toLowerCase() ||
                c.name.toLowerCase().includes(explicitChannelName.toLowerCase()),
            )
          : undefined

      const hasDefaultPatch =
        Boolean(explicitChannelId || explicitChannelName || explicitModel) ||
        args.ratio !== undefined ||
        args.quality !== undefined ||
        args.resolution !== undefined ||
        args.count !== undefined

      if (!hasDefaultPatch) {
        return {
          ok: true,
          category,
          recipeMemory: ctx.channels.getState().recipeMemory,
        }
      }

      if ((explicitChannelId || explicitChannelName) && !matchedChannel) {
        return {
          ok: false,
          error: `未找到已启用渠道：${explicitChannelId || explicitChannelName}`,
        }
      }

      const targetModel =
        explicitModel ||
        matchedChannel?.models?.find((m) =>
          category === 'chat' ? m.category === 'chat' : m.category === category,
        )?.id ||
        current?.model ||
        ''

      const targetChannelId =
        matchedChannel?.id ??
        (targetModel
          ? defaultRecipeChannelFor(enabled, targetModel, category, current?.channelId)
          : undefined) ??
        current?.channelId

      if (!targetChannelId || !targetModel) {
        return { ok: false, error: '没有可用的渠道或模型，无法保存画布默认值' }
      }

      const nextParams: Record<string, unknown> = { ...(current?.params ?? {}) }
      if (category !== 'chat') {
        nextParams.mode = category
        const ratio = str(args.ratio)
        if (ratio) nextParams.ratio = ratio
        const quality = str(args.quality)
        if (quality) nextParams.quality = quality
        const resolution = str(args.resolution)
        if (resolution) nextParams.resolution = resolution
        const count = num(args.count)
        if (count !== undefined) nextParams.count = Math.max(1, Math.min(20, Math.round(count)))
      }

      await ctx.channels.setDefaultRecipe(targetChannelId, targetModel, nextParams)
      const channelName = enabled.find((c) => c.id === targetChannelId)?.name ?? ''
      return {
        ok: true,
        category,
        channelId: targetChannelId,
        channelName,
        model: targetModel,
        params: nextParams,
        recipeMemory: ctx.channels.getState().recipeMemory,
      }
    }

    case 'navigate_view': {
      const view = str(args.view)
      const projectId = str(args.projectId)
      let route = ''
      switch (view) {
        case 'canvas': {
          const id = projectId || activeCanvasId()
          route = id ? `/canvas/${id}` : '/canvas'
          break
        }
        case 'projects':
          route = '/projects'
          break
        case 'ecommerce': {
          const id = projectId || activeWorkbenchId('ecommerce')
          route = id ? `/ecommerce/${id}` : '/ecommerce'
          break
        }
        case 'comic':
        case 'storyboard': {
          const id = projectId || activeWorkbenchId('storyboard')
          route = id ? `/storyboard/${id}` : '/storyboard'
          break
        }
        case 'skills':
          route = '/skills'
          break
        case 'inspirations':
          route = '/inspiration'
          break
        case 'history':
          route = '/assets'
          break
        default:
          return {
            ok: false,
            error: `未知视图：${view}（支持 canvas / projects / ecommerce / comic / skills / inspirations / history）`,
          }
      }
      ctx.navigate?.(route)
      return { ok: true, view, route }
    }

    case 'focus_node': {
      if (!ctx.store) {
        return { ok: false, error: '当前未打开画布项目，请先调用 open_project 打开画布' }
      }
      const targetId = str(args.nodeId) || str(args.groupId)
      if (!targetId) return { ok: false, error: '请提供 nodeId 或 groupId' }
      const focused = focusAndSelectCanvasNode(ctx.store, targetId)
      if (!focused) return { ok: false, error: `画布中未找到节点或分组：${targetId}` }
      return {
        ok: true,
        nodeId: targetId,
        selection: ctx.store.getSelection(),
        viewport: ctx.store.getViewport(),
      }
    }

    case 'undo': {
      if (!ctx.store) return { ok: false, error: '当前未打开画布项目' }
      const steps = Math.max(1, Math.min(20, Math.floor(num(args.steps) ?? 1)))
      let undone = 0
      while (undone < steps && ctx.store.canUndo()) {
        ctx.store.undo()
        undone += 1
      }
      return {
        ok: true,
        undone,
        canUndo: ctx.store.canUndo(),
        canRedo: ctx.store.canRedo(),
      }
    }

    case 'redo': {
      if (!ctx.store) return { ok: false, error: '当前未打开画布项目' }
      const steps = Math.max(1, Math.min(20, Math.floor(num(args.steps) ?? 1)))
      let redone = 0
      while (redone < steps && ctx.store.canRedo()) {
        ctx.store.redo()
        redone += 1
      }
      return {
        ok: true,
        redone,
        canUndo: ctx.store.canUndo(),
        canRedo: ctx.store.canRedo(),
      }
    }

    default:
      return { ok: false, error: `未知的工作区操控工具：${tool}` }
  }
}
