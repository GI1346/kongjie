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
  '空界 Canvas MCP 仅读写当前已打开的画布（不跨项目、不切页）。先调 pingGateway / readGraph 看精简结构，按需查 listModels / listPresets / listSkills。runNode / runFrom / runGroup 异步返回 started，勿重发。轮询用 readGraph 看 hasOutput 与 naturalWidth×naturalHeight；批量出图仅用 readImage 抽检 2–3 张。'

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
      const response = await gatewayFetch('/action', {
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
