#!/usr/bin/env node

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import readline from 'node:readline'

const useDevelopmentConfig = process.argv.includes('--dev')
const useReleaseGateConfig = process.argv.includes('--release-gate')
const configPath = path.join(
  process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local'),
  'com.gi1346.kongjie',
  useReleaseGateConfig
    ? 'canvas-gateway.release-gate.json'
    : useDevelopmentConfig
      ? 'canvas-gateway.dev.json'
      : 'canvas-gateway.json',
)
const packageVersion = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version

function gatewayConfig() {
  const envUrl = process.env.QINGHUA_CANVAS_URL?.trim()
  const envToken = process.env.QINGHUA_CANVAS_TOKEN?.trim()
  if (envUrl && envToken) return { url: envUrl, token: envToken }
  const parsed = JSON.parse(readFileSync(configPath, 'utf8'))
  if (typeof parsed?.url !== 'string' || typeof parsed?.token !== 'string') {
    throw new Error(`Canvas 网关配置无效：${configPath}`)
  }
  return { url: parsed.url, token: parsed.token }
}

async function gatewayFetch(route, init = {}) {
  const config = gatewayConfig()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 35_000)
  try {
    const response = await fetch(`${config.url}${route}`, {
      ...init,
      signal: controller.signal,
      headers: {
        authorization: `Bearer ${config.token}`,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...init.headers,
      },
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new Error(body?.error || `Canvas 网关返回 HTTP ${response.status}`)
    }
    return body
  } finally {
    clearTimeout(timer)
  }
}

function write(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function result(id, value) {
  write({ jsonrpc: '2.0', id, result: value })
}

function error(id, code, message) {
  write({ jsonrpc: '2.0', id, error: { code, message } })
}

const DEFAULT_INSTRUCTIONS =
  '仅读写当前已打开画布（不跨项目/不切页）。先调 pingGateway / readGraph 看结构，按需查 listModels / listPresets / listSkills。runNode / runFrom / runGroup 异步返回 started，勿重发；等出图直接调 getRunStatus（默认本机静默等最多 45 秒），无需自己执行 sleep 命令。查成图用 readGraph 看 hasOutput / filePath，按需 readImage 抽检。'

function resolveWaitSec(args) {
  const raw = args?.waitSec
  if (raw === undefined || raw === null || raw === '') return 45
  const num = Number(raw)
  if (!Number.isFinite(num)) return 45
  return Math.max(0, Math.min(55, Math.floor(num)))
}

function resolvePollIntervalMs() {
  const raw = process.env.KONGJIE_MCP_POLL_INTERVAL_MS
  if (!raw) return 3000
  const num = Number(raw)
  if (!Number.isFinite(num)) return 3000
  return Math.max(50, Math.min(10_000, Math.floor(num)))
}

function hasActiveRunTasks(response, pollArgs) {
  if (!response || response.ok === false) return false
  const res = response.result
  if (!res || typeof res !== 'object' || res.ok === false) return false
  const states = res.states && typeof res.states === 'object' ? Object.values(res.states) : []
  if (states.some((st) => st && (st.kind === 'running' || st.kind === 'queued'))) {
    return true
  }
  const hasFilter =
    Boolean(typeof pollArgs?.nodeId === 'string' && pollArgs.nodeId.trim()) ||
    Boolean(typeof pollArgs?.groupId === 'string' && pollArgs.groupId.trim()) ||
    Boolean(
      Array.isArray(pollArgs?.nodeIds) &&
        pollArgs.nodeIds.some((v) => typeof v === 'string' && v.trim()),
    )
  return !hasFilter && res.isRunning === true && states.length === 0
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function handle(message) {
  if (!message || message.jsonrpc !== '2.0') return
  if (message.id === undefined) return
  try {
    if (message.method === 'initialize') {
      let instructions = DEFAULT_INSTRUCTIONS
      try {
        const caps = await gatewayFetch('/capabilities')
        if (typeof caps?.result?.instructions === 'string' && caps.result.instructions.trim()) {
          instructions = caps.result.instructions
        }
      } catch {
        // gateway not ready yet
      }
      result(message.id, {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: {
          name: 'kongjie-canvas',
          version: packageVersion,
        },
        instructions,
      })
      return
    }
    if (message.method === 'ping') {
      result(message.id, {})
      return
    }
    if (message.method === 'tools/list') {
      const capabilities = await gatewayFetch('/capabilities')
      result(message.id, {
        tools: capabilities.result?.tools ?? capabilities.tools ?? [],
      })
      return
    }
    if (message.method === 'tools/call') {
      const name = String(message.params?.name ?? '').trim()
      if (!name) throw new Error('tools/call 缺少工具名')
      const callArgs =
        message.params?.arguments && typeof message.params.arguments === 'object'
          ? { ...message.params.arguments }
          : {}
      if (name === 'importLocalAsset' && typeof callArgs.filePath === 'string' && callArgs.filePath.trim() && !callArgs.base64) {
        const bytes = readFileSync(callArgs.filePath.trim())
        if (bytes.byteLength > 64 * 1024 * 1024) {
          throw new Error('本地素材超过 64MB 上限，请压缩后再导入')
        }
        callArgs.base64 = bytes.toString('base64')
      }
      let response
      if (name === 'getRunStatus') {
        const waitSec = resolveWaitSec(callArgs)
        const pollIntervalMs = resolvePollIntervalMs()
        const { waitSec: _ignoredWaitSec, ...pollArgs } = callArgs
        void _ignoredWaitSec
        const deadline = Date.now() + waitSec * 1000
        const queryStatus = () =>
          gatewayFetch('/action', {
            method: 'POST',
            body: JSON.stringify({
              name,
              arguments: pollArgs,
              idempotencyKey: '',
            }),
          })
        response = await queryStatus()
        while (waitSec > 0 && hasActiveRunTasks(response, pollArgs)) {
          const remainingMs = deadline - Date.now()
          if (remainingMs <= 0) break
          await sleep(Math.min(pollIntervalMs, remainingMs))
          response = await queryStatus()
        }
      } else {
        response = await gatewayFetch('/action', {
          method: 'POST',
          body: JSON.stringify({
            name,
            arguments: callArgs,
            idempotencyKey: String(
              message.params?._meta?.idempotencyKey ??
                (message.id === undefined ? '' : `mcp:${message.id}`),
            ),
          }),
        })
      }
      const payloadResult = response?.result
      const content =
        response?.ok !== false &&
        payloadResult &&
        typeof payloadResult === 'object' &&
        typeof payloadResult.imageBase64 === 'string' &&
        payloadResult.imageBase64
          ? (() => {
              const { imageBase64, dataUrl: _dataUrl, ...meta } = payloadResult
              void _dataUrl
              return [
                { type: 'text', text: JSON.stringify({ ok: true, result: meta }, null, 2) },
                {
                  type: 'image',
                  data: imageBase64,
                  mimeType: payloadResult.previewMime || payloadResult.mime || 'image/jpeg',
                },
              ]
            })()
          : [{ type: 'text', text: JSON.stringify(response, null, 2) }]
      result(message.id, {
        content,
        isError: response?.ok === false,
      })
      return
    }
    error(message.id, -32601, `未知方法：${message.method}`)
  } catch (cause) {
    error(message.id, -32000, cause instanceof Error ? cause.message : String(cause))
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
})
rl.on('line', (line) => {
  if (!line.trim()) return
  let message
  try {
    message = JSON.parse(line)
  } catch {
    error(null, -32700, '不是有效 JSON')
    return
  }
  void handle(message)
})
