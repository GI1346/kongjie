import { spawn } from 'node:child_process'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { startCanvasMcpGateway } from './canvas-mcp-test-fixture.mjs'

const root = path.resolve(import.meta.dirname, '..')
const mjsAdapter = path.join(root, 'scripts', 'canvas-mcp.mjs')

function startStdioClient(command, args, env) {
  const child = spawn(command, args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let buf = ''
  let stderr = ''
  let nextId = 1
  const pending = new Map()

  child.stderr.on('data', (chunk) => {
    stderr += String(chunk)
  })
  child.stdout.on('data', (chunk) => {
    buf += String(chunk)
    for (;;) {
      const idx = buf.indexOf('\n')
      if (idx < 0) break
      const line = buf.slice(0, idx).replace(/\r$/, '').trim()
      buf = buf.slice(idx + 1)
      if (!line) continue
      const msg = JSON.parse(line)
      const waiter = pending.get(msg.id)
      if (!waiter) continue
      pending.delete(msg.id)
      waiter(msg)
    }
  })

  return {
    callTool(name, toolArgs) {
      return new Promise((resolve, reject) => {
        const id = nextId++
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(new Error(`MCP tools/call ${name} timed out`))
        }, 10_000)
        pending.set(id, (msg) => {
          clearTimeout(timer)
          resolve(msg)
        })
        child.stdin.write(
          `${JSON.stringify({
            jsonrpc: '2.0',
            id,
            method: 'tools/call',
            params: { name, arguments: toolArgs },
          })}\n`,
        )
      })
    },
    async close() {
      child.stdin.end()
      await new Promise((resolve) => {
        if (child.exitCode !== null) resolve()
        else child.once('exit', () => resolve())
      })
      return stderr
    },
  }
}

describe('canvas-mcp.mjs getRunStatus 本机长轮询', () => {
  it('提前完成立即返回，waitSec=0 立即返回，达到 waitSec 上限正常返回最新状态', async () => {
    let mode = 'early-done'
    let statusCalls = 0
    const received = []

    const fixture = await startCanvasMcpGateway({
      onAction(parsed) {
        if (parsed.name !== 'getRunStatus') return undefined
        received.push(parsed)
        statusCalls += 1
        if (mode === 'early-done' && statusCalls >= 3) {
          return {
            ok: true,
            result: { isRunning: false, states: { 'n-1': { kind: 'succeeded' } } },
          }
        }
        if (mode === 'early-done' && statusCalls === 1) {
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

    const client = startStdioClient(process.execPath, [mjsAdapter], {
      QINGHUA_CANVAS_URL: fixture.url,
      QINGHUA_CANVAS_TOKEN: fixture.token,
      KONGJIE_MCP_POLL_INTERVAL_MS: '60',
    })

    try {
      // 1. queued -> running -> succeeded，第 3 次完成立即提前返回
      const early = await client.callTool('getRunStatus', { nodeId: 'n-1', waitSec: 10 })
      expect(early.error).toBeUndefined()
      expect(early.result?.isError).toBe(false)
      const earlyPayload = JSON.parse(early.result?.content?.[0]?.text ?? '{}')
      expect(statusCalls).toBe(3)
      expect(earlyPayload.result.isRunning).toBe(false)
      expect(earlyPayload.result.states['n-1']?.kind).toBe('succeeded')
      expect(received.every((a) => !('waitSec' in (a.arguments ?? {})) && a.idempotencyKey === '')).toBe(
        true,
      )

      // 2. waitSec: 0 立即返回不等待
      mode = 'always-running'
      statusCalls = 0
      const immediate = await client.callTool('getRunStatus', { nodeId: 'n-1', waitSec: 0 })
      expect(immediate.error).toBeUndefined()
      const immPayload = JSON.parse(immediate.result?.content?.[0]?.text ?? '{}')
      expect(statusCalls).toBe(1)
      expect(immPayload.result.states['n-1']?.kind).toBe('running')

      // 3. 达到 waitSec 上限时正常返回最新状态
      mode = 'always-running'
      statusCalls = 0
      const capped = await client.callTool('getRunStatus', { nodeId: 'n-1', waitSec: 1 })
      expect(capped.error).toBeUndefined()
      expect(capped.result?.isError).toBe(false)
      const cappedPayload = JSON.parse(capped.result?.content?.[0]?.text ?? '{}')
      expect(statusCalls).toBeGreaterThanOrEqual(2)
      expect(cappedPayload.result.states['n-1']?.kind).toBe('running')
    } finally {
      const stderr = await client.close()
      await fixture.close()
      expect(stderr.trim()).toBe('')
    }
  })
})
