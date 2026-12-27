#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { startCanvasMcpGateway } from './canvas-mcp-test-fixture.mjs'

if (process.platform !== 'win32') {
  console.log('canvas MCP stdio test skipped: Windows PowerShell is not available')
  process.exit(0)
}

const root = path.resolve(import.meta.dirname, '..')
const adapter =
  process.env.QH_CANVAS_MCP_ADAPTER ??
  path.join(root, 'src-tauri', 'resources', 'canvas-mcp.ps1')
function waitForExit(child) {
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`canvas MCP adapter exited with ${code}`))
    })
  })
}

let runStatusMode = 'early-done'
let runStatusCalls = 0
const fixture = await startCanvasMcpGateway({
  onAction(parsed) {
    if (parsed.name !== 'getRunStatus') return undefined
    if ('waitSec' in (parsed.arguments ?? {})) {
      throw new Error('getRunStatus forwarded waitSec to gateway')
    }
    if (parsed.idempotencyKey !== '') {
      throw new Error(`getRunStatus must not cache idempotencyKey, got: ${parsed.idempotencyKey}`)
    }
    runStatusCalls += 1
    if (runStatusMode === 'early-done' && runStatusCalls >= 3) {
      return {
        ok: true,
        result: { isRunning: false, states: { 'n-1': { kind: 'succeeded' } } },
      }
    }
    if (runStatusMode === 'early-done' && runStatusCalls === 1) {
      return {
        ok: true,
        result: { isRunning: true, states: { 'n-1': { kind: 'queued' } } },
      }
    }
    return {
      ok: true,
      result: { isRunning: true, states: { 'n-1': { kind: 'running' } } },
    }
  },
})
try {
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', adapter],
    {
      cwd: root,
      env: {
        ...process.env,
        QINGHUA_CANVAS_URL: fixture.url,
        QINGHUA_CANVAS_TOKEN: fixture.token,
        KONGJIE_MCP_POLL_INTERVAL_MS: '80',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  )
  let stderr = ''
  let buffer = ''
  let nextId = 1
  const pending = new Map()

  child.stderr.on('data', (chunk) => {
    stderr += chunk
  })
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    for (;;) {
      const newline = buffer.indexOf('\n')
      if (newline < 0) break
      const line = buffer.slice(0, newline).replace(/\r$/, '').trim()
      buffer = buffer.slice(newline + 1)
      if (!line) continue
      const message = JSON.parse(line)
      const waiter = pending.get(message.id)
      if (!waiter) continue
      pending.delete(message.id)
      if (message.error) {
        const err = new Error(message.error.message)
        err.code = message.error.code
        waiter.reject(err)
      } else waiter.resolve(message.result)
    }
  })

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`canvas MCP ${method} timed out`))
      }, 10_000)
      pending.set(id, {
        resolve(value) {
          clearTimeout(timer)
          resolve(value)
        },
        reject(error) {
          clearTimeout(timer)
          reject(error)
        },
      })
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })

  const sendRaw = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`canvas MCP ${method} timed out`))
      }, 10_000)
      pending.set(id, {
        resolve(value) {
          clearTimeout(timer)
          resolve({ result: value })
        },
        reject(error) {
          clearTimeout(timer)
          resolve({ error })
        },
      })
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })

  const initialized = await send('initialize')
  if (initialized.serverInfo?.name !== 'kongjie-canvas') {
    throw new Error('canvas MCP initialize did not identify kongjie-canvas')
  }
  const unknownRes = await sendRaw('resources/list')
  if (!unknownRes.error || typeof unknownRes.error.code !== 'number' || unknownRes.error.code !== -32601) {
    throw new Error(`canvas MCP error.code must be integer -32601, got: ${JSON.stringify(unknownRes)}`)
  }
  const listed = await send('tools/list')
  if (!Array.isArray(listed.tools) || listed.tools[0]?.name !== 'readGraph') {
    throw new Error('canvas MCP tools/list did not expose readGraph')
  }
  const called = await send('tools/call', {
    name: 'readGraph',
    arguments: { scope: 'all' },
    _meta: { idempotencyKey: 'canvas-mcp-test-call' },
  })
  const text = called.content?.[0]?.text ?? ''
  let payload
  try {
    payload = JSON.parse(text)
  } catch {
    payload = null
  }
  if (called.isError === true || payload?.result?.nodes !== 2) {
    throw new Error(
      `canvas MCP tools/call did not return the gateway result: ${JSON.stringify(called)}`,
    )
  }
  if (fixture.actionCalls() !== 1) {
    throw new Error(`canvas MCP forwarded ${fixture.actionCalls()} actions instead of one`)
  }

  // getRunStatus 本地长轮询：queued -> running -> succeeded 提前完成返回
  runStatusMode = 'early-done'
  runStatusCalls = 0
  const polled = await send('tools/call', {
    name: 'getRunStatus',
    arguments: { nodeId: 'n-1', waitSec: 10 },
  })
  const polledPayload = JSON.parse(polled.content?.[0]?.text ?? '{}')
  if (
    polled.isError === true ||
    runStatusCalls !== 3 ||
    polledPayload?.result?.states?.['n-1']?.kind !== 'succeeded'
  ) {
    throw new Error(
      `canvas MCP getRunStatus early-return failed (calls=${runStatusCalls}): ${JSON.stringify(polled)}`,
    )
  }

  // getRunStatus waitSec=0 立即返回不等待
  runStatusMode = 'always-running'
  runStatusCalls = 0
  const immediate = await send('tools/call', {
    name: 'getRunStatus',
    arguments: { nodeId: 'n-1', waitSec: 0 },
  })
  const immediatePayload = JSON.parse(immediate.content?.[0]?.text ?? '{}')
  if (
    immediate.isError === true ||
    runStatusCalls !== 1 ||
    immediatePayload?.result?.states?.['n-1']?.kind !== 'running'
  ) {
    throw new Error(
      `canvas MCP getRunStatus waitSec=0 failed (calls=${runStatusCalls}): ${JSON.stringify(immediate)}`,
    )
  }

  // getRunStatus 达到 waitSec 上限正常返回最新状态
  runStatusMode = 'always-running'
  runStatusCalls = 0
  const capped = await send('tools/call', {
    name: 'getRunStatus',
    arguments: { nodeId: 'n-1', waitSec: 1 },
  })
  const cappedPayload = JSON.parse(capped.content?.[0]?.text ?? '{}')
  if (
    capped.isError === true ||
    runStatusCalls < 2 ||
    cappedPayload?.result?.states?.['n-1']?.kind !== 'running'
  ) {
    throw new Error(
      `canvas MCP getRunStatus waitSec cap failed (calls=${runStatusCalls}): ${JSON.stringify(capped)}`,
    )
  }

  child.stdin.end()
  await waitForExit(child)
  if (stderr.trim()) throw new Error(`canvas MCP wrote stderr: ${stderr.trim()}`)

  // release-gate 必须读自己的配置，不能覆盖或误读开发版实例的端口与 token。
  const isolatedData = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    '.playwright-verify',
    'mcp-config',
  )
  mkdirSync(path.join(isolatedData, 'com.gi1346.kongjie'), { recursive: true })
  for (const [configName, token] of [
    ['canvas-gateway.dev.json', 'wrong-development-token'],
    ['canvas-gateway.release-gate.json', fixture.token],
    ['canvas-gateway.json', fixture.token],
  ]) {
    writeFileSync(
      path.join(isolatedData, 'com.gi1346.kongjie', configName),
      JSON.stringify({ url: fixture.url, token }),
    )
  }
  // 豆包只填命令路径，使用同一隔离网关核对无参数 STDIO 入口。
  async function probeAdapter(program, args, cwd) {
    const probeChild = spawn(program, args, {
      cwd,
      env: {
        ...process.env,
        LOCALAPPDATA: isolatedData,
        QINGHUA_CANVAS_URL: '',
        QINGHUA_CANVAS_TOKEN: '',
      },
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const probeResponse = await new Promise((resolve, reject) => {
      let output = ''
      const timer = setTimeout(
        () => reject(new Error('canvas MCP config probe timed out')),
        15_000,
      )
      probeChild.stderr.on('data', (chunk) => reject(new Error(String(chunk))))
      probeChild.stdout.on('data', (chunk) => {
        output += chunk
        const line = output.split(/\r?\n/).find(Boolean)
        if (!line) return
        clearTimeout(timer)
        resolve(JSON.parse(line))
      })
      probeChild.once('error', reject)
      probeChild.stdin.end(
        `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })}\n`,
      )
    })
    try {
      if (probeResponse.result?.tools?.[0]?.name !== 'readGraph') {
        throw new Error(`MCP config probe failed: ${JSON.stringify(probeResponse)}`)
      }
    } finally {
      if (probeChild.exitCode === null) probeChild.kill()
    }
  }
  await probeAdapter('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', adapter, '-ReleaseGate'], root)
  if (!process.env.QH_CANVAS_MCP_ADAPTER) {
    await probeAdapter('cmd.exe', ['/d', '/c', 'canvas-mcp.cmd'], path.dirname(adapter))
  }
  console.log('canvas MCP stdio passed: initialize, tools/list, tools/call')
} finally {
  await fixture.close()
}
