import { useEffect } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { ChannelStore } from '../../../state/channel/channelStore'
import type { CanvasStore } from '../../../state/workbenches/canvas/store'
import { detectRuntime } from '../../../platform'
import { usePlatform } from '../../../app/providers/PlatformProvider'
import { useChannels } from '../../../app/providers/ChannelStoreProvider'
import { useSkillsOptional } from '../../../app/providers/SkillStoreProvider'
import { getAgentBridgeState, getMcpAllowWriteAndGenerate } from '../../../state/ui/agentBridgeState'
import { useCanvasExecution, type CanvasExecutionApi } from '../execution/CanvasExecutionProvider'
import {
  CANVAS_OPTIONAL_READ_TOOLS,
  MCP_READ_TOOL_NAMES,
  MCP_WRITE_TOOL_NAMES,
  NO_CANVAS_OPEN_ERROR,
  mcpCapabilitiesPayload,
} from './mcpToolCatalog'
import { executeMcpReadTool } from './mcpReadHandlers'
import { executeMcpWriteTool } from './mcpWriteHandlers'

const EMPTY_CANVAS_STORE_SHIM = {
  getSnapshot: () => ({ projectId: '', nodes: [], edges: [] }),
  getSelection: () => [],
  getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
} as unknown as CanvasStore

interface ActiveCanvasBinding {
  store: CanvasStore
  execution: CanvasExecutionApi
}

let activeCanvasBinding: ActiveCanvasBinding | null = null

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
  isCanvasOpen?: () => boolean
}

export async function handleCanvasGatewayTool(
  request: Pick<CanvasGatewayRequest, 'tool' | 'arguments'>,
  executor: CanvasGatewayExecutor,
): Promise<{ ok: boolean; result?: unknown; error?: string }> {
  if (request.tool === '__capabilities') {
    return { ok: true, result: executor.capabilities() }
  }
  const tool = request.tool
  const isRead = MCP_READ_TOOL_NAMES.has(tool)
  const isWrite = MCP_WRITE_TOOL_NAMES.has(tool)

  if (!isRead && !isWrite) {
    return {
      ok: false,
      error: `工具 ${tool} 未开放给外部 Canvas MCP（当前仅开放当前画布的 23 项工具）。`,
    }
  }
  const canvasOpen = executor.isCanvasOpen ? executor.isCanvasOpen() : true
  if (!canvasOpen && !CANVAS_OPTIONAL_READ_TOOLS.has(tool)) {
    return { ok: false, error: NO_CANVAS_OPEN_ERROR }
  }
  if (isWrite && !(executor.allowWrite ? executor.allowWrite() : getMcpAllowWriteAndGenerate())) {
    return {
      ok: false,
      error: `当前处于「只读观察」模式，写入/生成工具 ${tool} 已被拦截。请在空界「外部 Agent 桥接中心」顶部切换为「全能力操控」。`,
    }
  }
  try {
    const result = isRead
      ? await executor.read(tool, request.arguments)
      : await executor.write(tool, request.arguments)
    if (result && typeof result === 'object' && (result as { ok?: unknown }).ok === false) {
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

/** 挂在 CanvasPage 内：把当前打开画布的 store 与执行器注册给全局 MCP 网关宿主。 */
export function CanvasGatewayBridge({
  store,
  channels: _channels,
}: {
  store: CanvasStore
  channels: ChannelStore
}) {
  void _channels
  const execution = useCanvasExecution()

  useEffect(() => {
    const binding: ActiveCanvasBinding = { store, execution }
    activeCanvasBinding = binding
    return () => {
      if (activeCanvasBinding === binding) activeCanvasBinding = null
    }
  }, [execution, store])

  return null
}

/** 挂在 App 路由级：监听本机 Canvas MCP 网关事件，严格仅读写当前已打开的画布页面。 */
export function WorkspaceGatewayHost() {
  const platform = usePlatform()
  const channels = useChannels()
  const skills = useSkillsOptional()

  useEffect(() => {
    if (detectRuntime() !== 'desktop') return
    let disposed = false
    let queue = Promise.resolve()
    const unlisten = listen<CanvasGatewayRequest>('canvas-gateway-request', (event) => {
      const run = async () => {
        const payload = event.payload
        const binding = activeCanvasBinding
        const projectName = getAgentBridgeState().projectMeta?.projectName ?? null
        const response = await handleCanvasGatewayTool(
          { tool: payload.tool, arguments: payload.arguments },
          {
            isCanvasOpen: () => Boolean(binding),
            allowWrite: () => getMcpAllowWriteAndGenerate(),
            capabilities: () =>
              mcpCapabilitiesPayload(getMcpAllowWriteAndGenerate(), Boolean(binding)),
            read: (tool, args) =>
              executeMcpReadTool(tool, args, {
                store: binding?.store ?? EMPTY_CANVAS_STORE_SHIM,
                channels,
                execution: binding?.execution,
                skills,
                platform,
                canvasOpen: Boolean(binding),
                projectName,
              }),
            write: (tool, args) => {
              if (!binding) return Promise.resolve({ ok: false, error: NO_CANVAS_OPEN_ERROR })
              return executeMcpWriteTool(tool, args, {
                store: binding.store,
                channels,
                execution: binding.execution,
                skills,
                platform,
              })
            },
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
        MCP_READ_TOOL_NAMES.has(event.payload.tool)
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
  }, [channels, platform, skills])

  return null
}
