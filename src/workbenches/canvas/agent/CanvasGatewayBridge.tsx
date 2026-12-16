import { NON_API_MODEL } from '../../../domain/canvas/model/generationSource'
import { useEffect } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { ChannelStore } from '../../../state/channel/channelStore'
import type { CanvasStore } from '../../../state/workbenches/canvas/store'
import { detectRuntime } from '../../../platform'
import { usePlatform } from '../../../app/providers/PlatformProvider'
import { useSkillsOptional } from '../../../app/providers/SkillStoreProvider'
import type { AgentNodeType } from '../../../domain/agent/plan'
import {
  channelIdForLogical,
  capabilityOfLogical,
} from '../../../domain/project/modelCatalog'
import type { Rect } from '../../../domain/agent/landing'
import { resolveDefaults } from '../../../features/canvas/createNodeWithDefaults'
import { getMcpAllowWriteAndGenerate } from '../../../state/ui/agentBridgeState'
import { useCanvasExecution } from '../execution/CanvasExecutionProvider'
import {
  executeConfirmedTool,
  executeReadTool,
  type AgentToolContext,
} from './tools'
import {
  MCP_READ_TOOL_NAMES,
  MCP_WRITE_TOOL_NAMES,
  mcpCapabilitiesPayload,
} from './mcpToolCatalog'
import { executeMcpReadTool } from './mcpReadHandlers'
import { executeMcpWriteTool } from './mcpWriteHandlers'

const LEGACY_READ_TOOLS = new Set(['readGraph', 'readAsset', 'readResult'])
const LEGACY_WRITE_TOOLS = new Set(['applyPlan', 'moveNodes', 'arrangeNodes'])

export interface CanvasGatewayRequest {
  requestId: string
  tool: string
  arguments: unknown
}

export interface CanvasGatewayExecutor {
  capabilities: () => unknown
  read: (tool: string, args: unknown) => Promise<unknown>
  write: (tool: string, args: unknown) => Promise<unknown>
  allowWrite?: () => boolean
}

export async function handleCanvasGatewayTool(
  request: Pick<CanvasGatewayRequest, 'tool' | 'arguments'>,
  executor: CanvasGatewayExecutor,
): Promise<{ ok: boolean; result?: unknown; error?: string }> {
  if (request.tool === '__capabilities') {
    return { ok: true, result: executor.capabilities() }
  }
  const tool = request.tool
  const isRead = MCP_READ_TOOL_NAMES.has(tool) || LEGACY_READ_TOOLS.has(tool)
  const isLegacyWrite = LEGACY_WRITE_TOOLS.has(tool)
  const isMcpWrite = MCP_WRITE_TOOL_NAMES.has(tool)

  if (!isRead && !isLegacyWrite && !isMcpWrite) {
    return {
      ok: false,
      error: `工具 ${tool} 未开放给外部 Canvas MCP；删改和付费生成必须在应用内确认。`,
    }
  }
  if (isMcpWrite && !(executor.allowWrite ? executor.allowWrite() : getMcpAllowWriteAndGenerate())) {
    return {
      ok: false,
      error: `当前处于「只读观察」模式，写入/生成工具 ${tool} 已被拦截。请在空界「外部 Agent 桥接中心」顶部切换为「全能力操控」。`,
    }
  }
  try {
    const result = isRead
      ? await executor.read(tool, request.arguments)
      : await executor.write(tool, request.arguments)
    if (
      result &&
      typeof result === 'object' &&
      (result as { ok?: unknown }).ok === false
    ) {
      const raw = result as { error?: unknown; reason?: unknown; problems?: unknown }
      const problems = Array.isArray(raw.problems)
        ? raw.problems.filter((item): item is string => typeof item === 'string')
        : []
      return {
        ok: false,
        result,
        error:
          problems.join('；') ||
          (typeof raw.reason === 'string' ? raw.reason : '') ||
          (typeof raw.error === 'string' ? raw.error : 'Canvas 工具执行失败'),
      }
    }
    return { ok: true, result }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

function viewportWorldOf(viewport: { x: number; y: number; zoom: number }): Rect {
  const surface = document.querySelector<HTMLElement>('[data-canvas-surface]')
  const rect = surface?.getBoundingClientRect()
  const width = rect?.width ?? window.innerWidth
  const height = rect?.height ?? window.innerHeight
  return {
    x: viewport.x,
    y: viewport.y,
    w: width / Math.max(0.01, viewport.zoom),
    h: height / Math.max(0.01, viewport.zoom),
  }
}

export function CanvasGatewayBridge({
  store,
  channels,
}: {
  store: CanvasStore
  channels: ChannelStore
}) {
  const execution = useCanvasExecution()
  const skills = useSkillsOptional()
  const platform = usePlatform()

  useEffect(() => {
    if (detectRuntime() !== 'desktop') return
    let disposed = false
    let queue = Promise.resolve()
    const unlisten = listen<CanvasGatewayRequest>('canvas-gateway-request', (event) => {
      const run = async () => {
        const payload = event.payload
        const world = viewportWorldOf(store.getViewport())
        const selectedModelOf = (kind: 'image' | 'video'): string => {
          const allChannels = channels.getState().channels
          for (const id of store.getSelection()) {
            const node = store.getSnapshot().nodes.find((item) => item.id === id)
            const model =
              typeof (node?.data as { model?: unknown } | undefined)?.model === 'string'
                ? String((node?.data as { model?: string }).model).trim()
                : ''
            if (!model) continue
            const category = capabilityOfLogical(allChannels, model)?.category
            if (kind === 'video' ? category === 'video' : category !== 'video') return model
          }
          return ''
        }
        const legacyCtx: AgentToolContext = {
          store,
          origin: { x: world.x + world.w / 2, y: world.y + world.h / 2 },
          viewportWorld: world,
          selectedIds: () => store.getSelection(),
          selectedModelOf,
          defaultsForNewNode: async (types) => {
            const out: Partial<Record<AgentNodeType, Record<string, unknown>>> = {}
            for (const type of types) {
              out[type] = await resolveDefaults({ channels, type })
            }
            return out
          },
          recipeForGenerated: (type, node) => {
            if (type !== 'generation') return undefined
            const kind = node.data.mode === 'video' ? 'video' : 'image'
            const planned = typeof node.data.model === 'string' ? node.data.model.trim() : ''
            const model = [planned, selectedModelOf(kind)].find((item) => item && !NON_API_MODEL.test(item))
            if (!model) return undefined
            const channelId = channelIdForLogical(channels.enabledChannels(), model)
            return channelId ? { channelId, model } : undefined
          },
          channelIdForModel: (model) => channelIdForLogical(channels.enabledChannels(), model),
          categoryOfModel: (model) => {
            const category = capabilityOfLogical(channels.getState().channels, model)?.category
            return category === 'image' || category === 'video' || category === 'chat'
              ? category
              : undefined
          },
          runNodes: async () => {
            throw new Error('请使用 Canvas MCP 工具 run_node / run_group 触发执行')
          },
        }
        const mcpCtx = { store, channels, execution, skills, platform }
        const response = await handleCanvasGatewayTool(
          { tool: payload.tool, arguments: payload.arguments },
          {
            allowWrite: () => getMcpAllowWriteAndGenerate(),
            capabilities: () => mcpCapabilitiesPayload(getMcpAllowWriteAndGenerate()),
            read: (tool, args) =>
              LEGACY_READ_TOOLS.has(tool)
                ? executeReadTool(tool, args, legacyCtx)
                : executeMcpReadTool(tool, args, mcpCtx),
            write: (tool, args) =>
              LEGACY_WRITE_TOOLS.has(tool)
                ? executeConfirmedTool(tool, args, legacyCtx)
                : executeMcpWriteTool(tool, args, mcpCtx),
          },
        )
        if (disposed) return
        await invoke('canvas_gateway_respond', {
          requestId: payload.requestId,
          result: response,
        }).catch((error) => {
          console.error('[canvas-gateway] 回写结果失败', error)
        })
      }
      if (
        event.payload.tool === '__capabilities' ||
        MCP_READ_TOOL_NAMES.has(event.payload.tool) ||
        LEGACY_READ_TOOLS.has(event.payload.tool)
      ) {
        void run()
      } else {
        queue = queue.then(run, run)
      }
    })
    return () => {
      disposed = true
      void unlisten.then((off) => off()).catch((error) => {
        console.error('[canvas-gateway] 移除事件监听失败', error)
      })
    }
  }, [channels, execution, platform, skills, store])

  return null
}
