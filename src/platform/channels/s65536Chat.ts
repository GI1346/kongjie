import { imageInputsOf } from '../../domain/shared/execution/inputs'
import { asAppError } from '../../shared/result'
import type { NetworkRequest, StreamChunk } from '../ports'
import { bytesToBase64 } from './base64'
import { prepareModelImageInput } from './chatImageInput'
import { createOpenAiChatAdapter, type OpenAiChatConfig } from './openaiChat'
import { authHeader, classifyError, openAiBaseUrl, upstreamAuthFailureOf } from './openaiCommon'
import { abortIfNeeded, s65536Catalog, s65536Delay, s65536Request } from './s65536Common'
import { ChannelError, type ChannelAdapter, type ChannelDeps, type TextResult, type TextRunRequest } from './types'

const CHAT_TIMEOUT_MS = 180_000
const BACKOFF = [250, 900] as const
const output = (chunk: StreamChunk) => Boolean(chunk.text || chunk.reasoning || chunk.toolCall || chunk.toolCallDeltas?.length)
const requiresResponses = (error: unknown) => {
  const app = asAppError(error)
  return app?.kind === 'http' && [400, 404, 405, 422].includes(app.status) &&
    /(?:\b(?:use|requires?|only supports?|only available (?:via|at|through)|switch to|supported (?:only )?at)\b[^.\n]{0,90}\/v1\/responses|\/v1\/responses[^.\n]{0,35}\b(?:required|only)\b|(?:请使用|必须使用|仅支持)\s*\/v1\/responses)/i.test(app.body ?? '')
}

async function responsesRequest(base: string, key: string | null, deps: ChannelDeps, request: TextRunRequest, stream: boolean, signal: AbortSignal): Promise<NetworkRequest> {
  abortIfNeeded(signal)
  const refs = await Promise.all(imageInputsOf(request.inputs).map(async (ref) => {
    const payload = await deps.assets.read(ref.assetHash)
    if (!payload?.bytes.length) throw new ChannelError({ kind: 'validation', field: '参考图', reason: '找不到本地素材' })
    const image = await prepareModelImageInput({ bytes: payload.bytes, mime: payload.mime || ref.mime })
    return { type: 'input_image', image_url: `data:${image.mime};base64,${bytesToBase64(image.bytes)}` }
  }))
  abortIfNeeded(signal)
  const messages = request.messages?.length ? [...request.messages] : [{ role: 'user' as const, content: request.prompt }]
  let userIndex = messages.length - 1
  while (userIndex >= 0 && messages[userIndex]?.role !== 'user') userIndex--
  if (refs.length && userIndex < 0) userIndex = messages.push({ role: 'user', content: request.prompt }) - 1
  const input = messages.flatMap<Record<string, unknown>>((message, index) => {
    if (message.role === 'tool') return [{ type: 'function_call_output', call_id: message.toolCallId, output: message.content }]
    const items: Record<string, unknown>[] = []
    if (message.content || index === userIndex) items.push({
      role: message.role,
      content: index === userIndex && refs.length ? [{ type: 'input_text', text: message.content }, ...refs] : message.content,
    })
    for (const call of message.toolCalls ?? []) items.push({ type: 'function_call', call_id: call.id, name: call.name, arguments: call.args })
    return items
  })
  return {
    url: `${base}/responses`, method: 'POST', headers: { ...authHeader(key), 'Content-Type': 'application/json' },
    timeoutMs: request.timeoutMs ?? CHAT_TIMEOUT_MS,
    body: {
      model: request.model, input, stream,
      ...(request.tools?.length ? {
        tools: request.tools.map((tool) => ({ type: 'function', name: tool.name, description: tool.description, parameters: tool.parameters, strict: false })),
        tool_choice: request.toolChoice ?? 'auto',
      } : {}),
    },
  }
}

function responsesResult(body: unknown): TextResult {
  if (!body || typeof body !== 'object' || !('output' in body) || !Array.isArray(body.output)) {
    throw new ChannelError({ kind: 'execution', detail: 'accepted', message: 'Responses 已提交，但返回格式无效' })
  }
  if ('status' in body && body.status !== 'completed' && body.status !== 'incomplete') {
    throw new ChannelError({ kind: 'execution', detail: 'accepted', message: `Responses 返回状态：${String(body.status)}` })
  }
  const text: string[] = []
  const calls: NonNullable<TextResult['toolCalls']> = []
  for (const item of body.output) {
    if (item?.type === 'message' && Array.isArray(item.content)) for (const part of item.content) {
      if (part?.type === 'output_text' && typeof part.text === 'string') text.push(part.text)
    }
    if (item?.type === 'function_call' && typeof item.call_id === 'string' && typeof item.name === 'string') {
      calls.push({ id: item.call_id, name: item.name, args: typeof item.arguments === 'string' ? item.arguments : '' })
    }
  }
  return { text: text.join(''), ...(calls.length ? { finishReason: 'tool_calls', toolCalls: calls } : { finishReason: 'stop' }) }
}

/** Only this channel retries gateway rejections, and only before exposing any output. */
export function createS65536ChatAdapter(config: OpenAiChatConfig, deps: ChannelDeps): ChannelAdapter {
  const base = openAiBaseUrl(config)
  const chat = createOpenAiChatAdapter(config, {
    ...deps,
    network: { ...deps.network, async *stream(req, signal) {
      for (let attempt = 0; ; attempt++) {
        abortIfNeeded(signal)
        let emitted = false
        let retry = false
        for await (const chunk of deps.network.stream(req, signal)) {
          abortIfNeeded(signal)
          const error = chunk.error
          if (!emitted && attempt < BACKOFF.length && chunk.type === 'error' && !chunk.fromEvent &&
            error?.kind === 'http' && [502, 503, 504].includes(error.status) && !upstreamAuthFailureOf(error.body)) {
            retry = true
            break
          }
          emitted ||= output(chunk)
          yield chunk
        }
        if (!retry) return
        await s65536Delay(BACKOFF[attempt]!, signal)
      }
    } },
  })
  return {
    ...chat,
    ...s65536Catalog(base, config.apiKey, deps, ['chat']),
    async completeText(request, signal) {
      request = { ...request, timeoutMs: request.timeoutMs ?? CHAT_TIMEOUT_MS }
      abortIfNeeded(signal)
      try { return await chat.completeText(request, signal) }
      catch (error) { if (!requiresResponses(error)) throw error }
      const req = await responsesRequest(base, config.apiKey, deps, request, false, signal)
      let res
      try { res = await s65536Request(deps, req, signal) }
      catch {
        abortIfNeeded(signal)
        throw new ChannelError({ kind: 'execution', detail: 'accepted', message: 'Responses 请求已发送，结果未确认' })
      }
      if (res.status === 408 || res.status >= 500) throw new ChannelError({ kind: 'execution', detail: 'accepted', message: `Responses 请求已发送（HTTP ${res.status}），结果未确认` })
      if (res.status < 200 || res.status >= 300) throw new ChannelError(classifyError(null, res.status, await res.text().catch(() => '')).error)
      abortIfNeeded(signal)
      return responsesResult(await res.json().catch(() => null))
    },
    async *streamChat(request, signal) {
      request = { ...request, timeoutMs: request.timeoutMs ?? CHAT_TIMEOUT_MS }
      abortIfNeeded(signal)
      let emitted = false
      try {
        for await (const chunk of chat.streamChat!(request, signal)) {
          abortIfNeeded(signal)
          emitted ||= output(chunk)
          yield chunk
        }
        abortIfNeeded(signal)
        return
      } catch (error) { if (emitted || !requiresResponses(error)) throw error }
      const fallback = await responsesRequest(base, config.apiKey, deps, request, true, signal)
      for await (const chunk of deps.network.stream(fallback, signal)) {
        abortIfNeeded(signal)
        if (chunk.type === 'error') {
          if (chunk.error?.kind === 'http' && chunk.error.status < 500 && chunk.error.status !== 408) throw new ChannelError(chunk.error)
          throw new ChannelError({ kind: 'execution', detail: 'accepted', message: 'Responses 流中断，结果未确认' })
        }
        yield chunk
        if (chunk.type === 'done') return
      }
      abortIfNeeded(signal)
      throw new ChannelError({ kind: 'execution', detail: 'accepted', message: 'Responses 流结束但未收到完成事件' })
    },
  }
}
