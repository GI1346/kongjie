import { describe, expect, it, vi } from 'vitest'
import { protocolById } from '../../domain/project/protocol'
import { createMemoryPlatform } from '../memory'
import type { NetworkResponse, StreamChunk } from '../ports'
import { parseSSELine } from '../sse'
import { createChannelAdapter, type ResolvedChannelConfig } from './registry'
import type { ChannelDeps, TextRunRequest } from './types'

const cfg: ResolvedChannelConfig = { id: 'chat', protocol: '65536-chat', protocolDefinition: protocolById('65536-chat'), baseUrl: 'https://api-cn.65536.space', credentialRef: 'ref', apiKey: 'fixture-key' }
const signal = () => new AbortController().signal
const request: TextRunRequest = { kind: 'text', channelId: 'chat', model: 'gpt-6.2-astra', prompt: 'hello', inputs: [], params: {} }
const refused = (status: number, body = 'gateway down'): StreamChunk => ({ type: 'error', error: { kind: 'http', status, body } })
const json = (body: unknown, status = 200): NetworkResponse => ({ status, headers: {}, text: async () => JSON.stringify(body), json: async <T>() => body as T, arrayBuffer: async () => new ArrayBuffer(0) })
const collect = async (iterable: AsyncIterable<StreamChunk>) => { const chunks = []; for await (const chunk of iterable) chunks.push(chunk); return chunks }
function harness() {
  const platform = createMemoryPlatform()
  const req = vi.fn<ChannelDeps['network']['request']>()
  const stream = vi.fn<ChannelDeps['network']['stream']>()
  return { req, stream, adapter: createChannelAdapter(cfg, { ...platform, network: { request: req, stream } }) }
}

const chatIds = ['gemini-3.1-pro', 'gemini-3.8-flash', 'gemini-4-argon', 'gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-4-neon', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-astra', 'gpt-6-sol', 'gpt-5.6-sol', 'gpt-5.6-terra', 'codex-auto-review']

describe('65536 chat adapter', () => {
  it('uses the supplied group key and preserves real model IDs; advertised capability wins', async () => {
    const { req, adapter } = harness()
    req.mockResolvedValue(json({ data: [...chatIds.map((id) => ({ id })), { id: 'arbitrary-id', capabilities: ['responses'] }, { id: 'gemini-image', capabilities: ['image'] }, { id: 'gpt-hidden', capabilities: ['video'] }] }))
    const result = await adapter.verify(cfg, signal())
    expect(result).toMatchObject({ ok: true })
    expect(await adapter.listModels(cfg, signal())).toEqual([...chatIds, 'arbitrary-id'].map((id) => expect.objectContaining({ id, category: 'chat' })))
    expect(req.mock.calls[0]?.[0]).toMatchObject({ url: 'https://api-cn.65536.space/v1/models', headers: { Authorization: 'Bearer fixture-key' } })
  })

  it.each([502, 503, 504])('backs off twice before output for HTTP %s', async (status) => {
    vi.useFakeTimers()
    try {
      const { stream, adapter } = harness()
      stream.mockImplementationOnce(async function* () { yield refused(status) }).mockImplementationOnce(async function* () { yield refused(status) }).mockImplementationOnce(async function* () { yield { type: 'delta', text: 'ok' }; yield { type: 'done' } })
      const result = collect(adapter.streamChat!(request, signal()))
      await vi.advanceTimersByTimeAsync(249)
      expect(stream).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(stream).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(900)
      expect(await result).toEqual([{ type: 'delta', text: 'ok' }, { type: 'done' }])
    } finally { vi.useRealTimers() }
  })

  it('does not retry after text, tool output, or an SSE error event', async () => {
    const { stream, adapter } = harness()
    stream.mockImplementationOnce(async function* () { yield { type: 'delta', text: 'partial' }; yield refused(502) })
    await expect(collect(adapter.streamChat!(request, signal()))).rejects.toMatchObject({ appError: { detail: 'accepted' } })
    stream.mockImplementationOnce(async function* () { yield { type: 'tool_call', toolCallDeltas: [{ index: 0, name: 'tool' }] }; yield refused(502) })
    await expect(collect(adapter.streamChat!(request, signal()))).rejects.toMatchObject({ appError: { detail: 'accepted' } })
    stream.mockImplementationOnce(async function* () { yield parseSSELine('data: {"error":{"message":"task failed"}}')! })
    await expect(collect(adapter.streamChat!(request, signal()))).rejects.toMatchObject({ appError: { detail: 'accepted' } })
    expect(stream).toHaveBeenCalledTimes(3)
  })

  it('honors cancellation during backoff', async () => {
    vi.useFakeTimers()
    try {
      const { stream, adapter } = harness()
      const controller = new AbortController()
      stream.mockImplementation(async function* () { yield refused(502) })
      const result = expect(collect(adapter.streamChat!(request, controller.signal))).rejects.toMatchObject({ appError: { detail: 'aborted' } })
      await vi.advanceTimersByTimeAsync(1)
      controller.abort()
      await result
      expect(stream).toHaveBeenCalledTimes(1)
    } finally { vi.useRealTimers() }
  })

  it('uses Responses only on explicit rejection and converts messages and tool output', async () => {
    const { req, adapter } = harness()
    req.mockResolvedValueOnce(json({ error: { message: 'This model requires /v1/responses' } }, 400)).mockResolvedValueOnce(json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'hello' }] }, { type: 'function_call', call_id: 'call-1', name: 'paint', arguments: '{"x":1}' }] }))
    expect(await adapter.completeText({ ...request, tools: [{ name: 'paint', parameters: {} }], messages: [{ role: 'assistant', content: '', toolCalls: [{ id: 'call-0', name: 'paint', args: '{}' }] }, { role: 'tool', content: 'ok', toolCallId: 'call-0' }] }, signal())).toMatchObject({ text: 'hello', toolCalls: [{ id: 'call-1', name: 'paint', args: '{"x":1}' }] })
    expect(req.mock.calls[1]?.[0]).toMatchObject({ url: 'https://api-cn.65536.space/v1/responses', body: { model: request.model, stream: false, input: [{ type: 'function_call', call_id: 'call-0' }, { type: 'function_call_output', call_id: 'call-0', output: 'ok' }] } })
  })

  it('streams Responses text and function argument deltas, then completion', async () => {
    const { stream, adapter } = harness()
    stream.mockImplementationOnce(async function* () { yield refused(400, 'Please use /v1/responses') })
    stream.mockImplementationOnce(async function* () {
      for (const event of [
        { type: 'response.created' },
        { type: 'response.output_text.delta', delta: 'yes' },
        { type: 'response.output_item.added', output_index: 1, item: { type: 'function_call', call_id: 'call-1', name: 'paint' } },
        { type: 'response.function_call_arguments.delta', output_index: 1, delta: '{}' },
        { type: 'response.completed' },
      ]) { const chunk = parseSSELine(`data: ${JSON.stringify(event)}`); if (chunk) yield chunk }
    })
    expect(await collect(adapter.streamChat!(request, signal()))).toEqual([
      { type: 'delta', text: 'yes' }, { type: 'tool_call', toolCallDeltas: [{ index: 1, id: 'call-1', name: 'paint' }] },
      { type: 'tool_call', toolCallDeltas: [{ index: 1, arguments: '{}' }] }, { type: 'done' },
    ])
    expect(stream.mock.calls[1]?.[0]).toMatchObject({ url: 'https://api-cn.65536.space/v1/responses', body: { stream: true } })
  })

  it('does not fall back for an ordinary rejection that only mentions the endpoint', async () => {
    const { req, adapter } = harness()
    req.mockResolvedValue(json({ error: { message: 'Unknown model. See /v1/responses in the FAQ.' } }, 400))
    await expect(adapter.completeText(request, signal())).rejects.toMatchObject({ appError: { kind: 'http', status: 400 } })
    expect(req).toHaveBeenCalledTimes(1)
  })
})

it('scopes direct streaming and keeps explicit caller timeouts', async () => {
  const platform = createMemoryPlatform()
  const stream = vi.fn<ChannelDeps['network']['stream']>(async function* () {
    yield { type: 'done' as const }
  })
  const deps = { ...platform, network: { ...platform.network, stream } }
  for (const direct of [true, false]) {
    const adapter = createChannelAdapter({ ...cfg, forceDirect: direct }, deps)
    await collect(adapter.streamChat!({ ...request, timeoutMs: direct ? 300_000 : undefined }, signal()))
  }
  expect(stream.mock.calls[0]?.[0]).toMatchObject({ forceDirect: true, timeoutMs: 300_000 })
  expect(stream.mock.calls[1]?.[0].forceDirect).toBeFalsy()
  expect(stream.mock.calls[1]?.[0].timeoutMs).toBe(180_000)
})
