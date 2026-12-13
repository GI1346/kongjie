import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { protocolById } from '../../domain/project/protocol'
import { createMemoryPlatform } from '../memory'
import type { NetworkResponse, RemoteTextResponse } from '../ports'
import { createChannelAdapter, type ResolvedChannelConfig } from './registry'
import type { ChannelDeps, ImageRunRequest, VideoRunRequest } from './types'

const cfg: ResolvedChannelConfig = { id: 'task', protocol: '65536-task', protocolDefinition: protocolById('65536-task'), baseUrl: 'https://task.65536.space', credentialRef: 'ref', apiKey: 'fixture-key' }
const signal = () => new AbortController().signal
const gif = new Uint8Array([71, 73, 70, 56, 57, 97, 1, 0, 1, 0, 0, 0])
const image: ImageRunRequest = { kind: 'image', channelId: 'task', model: 'gpt-image-2.6-astra-native', prompt: 'draw', inputs: [], params: {} }
const video: VideoRunRequest = { ...image, kind: 'video', model: 'grok-imagine-video' }
const ref = (index: number) => ({ kind: 'asset' as const, nodeId: `node-${index}`, assetHash: `hash-${index}`, mime: 'image/gif' })
const json = (body: unknown, status = 200): NetworkResponse => ({ status, headers: {}, text: async () => JSON.stringify(body), json: async <T>() => body as T, arrayBuffer: async () => new ArrayBuffer(0) })
const bytes = (data: Uint8Array, mime: string): NetworkResponse => ({ ...json({}), headers: { 'Content-Type': mime }, arrayBuffer: async () => new Uint8Array(data).buffer })
const submitted = () => json({ task_id: 'ticket a' }, 202)
const readyImage = () => json({ status: 'done', result: { data: [{ b64_json: btoa(String.fromCharCode(...gif)) }] } })
const readyVideo = () => json({ status: 'done', video_url: 'https://media.example/video.mp4' })
function harness(extra: Partial<ChannelDeps> = {}) {
  const platform = createMemoryPlatform()
  const req = vi.fn<ChannelDeps['network']['request']>()
  const read = vi.fn().mockResolvedValue({ bytes: gif, mime: 'image/gif' })
  const adapter = createChannelAdapter(cfg, { ...platform, assets: { ...platform.assets, read }, ...extra, network: { ...platform.network, request: req } })
  return { req, adapter, read }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('65536 async task adapter', () => {
  it('uses the selected key, prefers advertised output types, and filters to image and video', async () => {
    const { req, adapter } = harness()
    req.mockResolvedValue(json({ data: [
      { id: 'gpt-image-2.6-native' }, { id: 'gemini-3.1-flash-image' }, { id: 'seedvr2-7b' },
      { id: 'grok-imagine-image' }, { id: 'grok-imagine-video-1.5-preview' },
      { id: 'seedance-2.5-native' }, { id: 'veo-omni-flash-edit' },
      { id: 'looks-like-chat', capabilities: { video_generation: true } },
      { id: 'gpt-6.2-sol' }, { id: 'gpt-image-hidden', capabilities: ['chat'] },
    ] }))
    const result = await adapter.verify(cfg, signal())
    expect(result).toMatchObject({ ok: true })
    expect((await adapter.listModels(cfg, signal())).map((model) => model.category)).toEqual([
      'image', 'image', 'image', 'image', 'video', 'video', 'video', 'video',
    ])
    expect(req.mock.calls[0]?.[0]).toMatchObject({ url: 'https://task.65536.space/v1/models', method: 'GET', headers: { Authorization: 'Bearer fixture-key' } })
  })

  it.each([
    ['gpt-image-2-n', { size: '16:9' }],
    ['gpt-image-2.5-eco', { size: '16:9', resolution: '4k', quality: 'high' }],
    ['gpt-image-2.6-eco2', { size: '16:9', resolution: '4k', quality: 'high' }],
    ['seedvr2-7b', { size: '16:9', resolution: '4k', image: expect.stringMatching(/^data:image\/gif;base64,/) }],
    ['gpt-image-2.6-native', { size: '16:9', resolution: '4k', quality: 'high', n: 3 }],
  ] as const)('builds the exact image payload for %s and recognizes inline GIF', async (model, fields) => {
    const { req, adapter, read } = harness()
    req.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(readyImage())
    const result = adapter.generateImage({ ...image, model, params: { count: 3, ratio: '16:9', resolution: '4K', quality: 'high' }, inputs: model === 'seedvr2-7b' ? [ref(0), ref(1)] : [] }, signal())
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await result).toEqual([expect.objectContaining({ mime: 'image/gif', bytes: gif })])
    expect(req.mock.calls[0]?.[0].body).toEqual({ kind: 'image', model, input: { prompt: 'draw', response_format: 'url', ...fields } })
    expect(req.mock.calls[0]?.[0].headers).toMatchObject({ Authorization: 'Bearer fixture-key', 'Content-Type': 'application/json', 'Idempotency-Key': expect.stringMatching(/^[\da-f-]{36}$/) })
    expect(req.mock.calls[1]?.[0].url).toBe('https://task.65536.space/v1/tasks/ticket%20a')
    expect(read).toHaveBeenCalledTimes(model === 'seedvr2-7b' ? 1 : 0)
  })

  it('gemini-nano-banana-3：按 gemini 档位传比例与分辨率（默认 2k），不下发 n，参考图上限 14', async () => {
    const { req, adapter, read } = harness()
    req.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(readyImage())
    const result = adapter.generateImage({ ...image, model: 'gemini-nano-banana-3', params: { count: 4, ratio: '21:9' }, inputs: Array.from({ length: 18 }, (_, index) => ref(index)) }, signal())
    await vi.advanceTimersByTimeAsync(2_000)
    await result
    const input = (req.mock.calls[0]?.[0].body as { input: Record<string, unknown> }).input
    expect(input).toMatchObject({ size: '21:9', resolution: '2k', thinking_level: 'medium', include_thoughts: false })
    expect(input).not.toHaveProperty('n')
    expect(input).not.toHaveProperty('background')
    expect(input.image_urls).toHaveLength(14)
    expect(read).toHaveBeenCalledTimes(14)
  })

  it('65535 /v1/tasks：4 款 Gemini 图像模型的 thinking_level / include_thoughts 与透明底隔离', async () => {
    const { req, adapter } = harness()
    req.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(readyImage())
    const run3 = adapter.generateImage({
      ...image,
      model: 'gemini-nano-banana-3',
      params: { thinkingLevel: 'high', includeThoughts: true, background: 'transparent' },
    }, signal())
    await vi.advanceTimersByTimeAsync(2_000)
    await run3
    expect((req.mock.calls[0]?.[0].body as { input: Record<string, unknown> }).input).toMatchObject({
      thinking_level: 'high',
      include_thoughts: true,
      background: 'transparent',
    })

    req.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(readyImage())
    const run21 = adapter.generateImage({
      ...image,
      model: 'gemini-nano-banana-2.1',
      params: { thinkingLevel: 'minimal', includeThoughts: false, background: 'transparent' },
    }, signal())
    await vi.advanceTimersByTimeAsync(2_000)
    await run21
    const input21 = (req.mock.calls[2]?.[0].body as { input: Record<string, unknown> }).input
    expect(input21).toMatchObject({ thinking_level: 'minimal', include_thoughts: false })
    expect(input21).not.toHaveProperty('background')
  })

  it('sends explicit custom pixels ahead of the ratio and tier; custom ratio is forwarded unchanged', async()=>{
    const {req,adapter}=harness()
    req.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(readyImage()).mockResolvedValueOnce(submitted()).mockResolvedValueOnce(readyImage())
    const first=adapter.generateImage({...image,params:{size:'1280x1920',ratio:'16:9',resolution:'2k',count:1}},signal())
    await vi.advanceTimersByTimeAsync(2000);await first
    expect(req.mock.calls[0]?.[0].body).toMatchObject({input:{size:'1280x1920'}})
    expect((req.mock.calls[0]?.[0].body as {input:Record<string,unknown>}).input).not.toHaveProperty('resolution')
    const second=adapter.generateImage({...image,params:{ratio:'5:7',resolution:'2k',count:1}},signal())
    await vi.advanceTimersByTimeAsync(2000);await second
    expect(req.mock.calls[2]?.[0].body).toMatchObject({input:{size:'5:7',resolution:'2k'}})
  })

  it('prefers hosted reference URLs, caps images at 16, and detects GIF by magic bytes', async () => {
    const upload = vi.fn().mockResolvedValue({ url: 'https://media.example/reference' })
    const { req, adapter, read } = harness({ hosting: { upload, test: async () => ({ ok: true, message: '' }) } })
    req.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(json({ status: 'done', result_urls: ['https://media.example/image'] })).mockResolvedValueOnce(bytes(gif, 'application/octet-stream'))
    const result = adapter.generateImage({ ...image, inputs: Array.from({ length: 18 }, (_, index) => ref(index)) }, signal())
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await result).toMatchObject([{ mime: 'image/gif' }])
    expect(read).toHaveBeenCalledTimes(16)
    expect(req.mock.calls[0]?.[0].body).toEqual({ kind: 'image', model: image.model, input: { prompt: 'draw', response_format: 'url', image_urls: Array(16).fill('https://media.example/reference') } })
    expect(req.mock.calls[2]?.[0].headers).toBeUndefined()
  })

  it.each(['first-last-frame', 'all-purpose', 'text'] as const)('maps video references for %s and does not send auto ratio', async (mode) => {
    const { req, adapter } = harness()
    req.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(readyVideo()).mockResolvedValueOnce(bytes(gif, 'video/mp4'))
    const result = adapter.generateVideo({ ...video, params: { videoMode: mode, durationSec: 8, ratio: 'auto', size: '720P' }, inputs: [ref(0), ref(1)] }, signal())
    await vi.advanceTimersByTimeAsync(3_999)
    expect(req).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(await result).toMatchObject([{ mime: 'video/mp4' }])
    const uri = expect.stringMatching(/^data:image\/gif;base64,/)
    expect(req.mock.calls[0]?.[0].body).toEqual({ kind: 'video', operation: 'generate', model: video.model, input: {
      prompt: 'draw', seconds: 8, resolution: '720p',
      ...(mode === 'first-last-frame' ? { input_mode: 'first_frame', input_reference: { image_url: uri }, last_frame_url: uri } : {}),
      ...(mode === 'all-purpose' ? { input_mode: 'reference', reference_image_urls: [uri, uri] } : {}),
    } })
  })

  it('falls back to download_url on the server origin with authentication', async () => {
    const { req, adapter } = harness()
    req.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(json({ status: 'done', video_url: 'https://cdn.example/expired', download_url: '/downloads/ticket' })).mockResolvedValueOnce(json({}, 403)).mockResolvedValueOnce(bytes(gif, 'video/mp4'))
    const result = adapter.generateVideo(video, signal())
    await vi.advanceTimersByTimeAsync(4_000)
    expect(await result).toMatchObject([{ mime: 'video/mp4', bytes: gif }])
    expect(req.mock.calls[2]?.[0].headers).toBeUndefined()
    expect(req.mock.calls[3]?.[0]).toMatchObject({ url: 'https://task.65536.space/downloads/ticket', headers: { Authorization: 'Bearer fixture-key' } })
  })

  it('falls back to native bytes on CORS and preserves a playable public URL if unavailable', async () => {
    const native = vi.fn<NonNullable<NonNullable<ChannelDeps['remoteBytes']>['request']>>().mockImplementation(async (request): Promise<RemoteTextResponse> => request.method === 'POST'
      ? { status: 202, headers: {}, text: JSON.stringify({ task_id: 'ticket a' }) }
      : { status: 200, headers: { 'content-type': 'video/mp4' }, text: '', bodyBase64: btoa(String.fromCharCode(...gif)) })
    for (const useNative of [true, false]) {
      const { req, adapter } = harness(useNative ? { remoteBytes: { request: native } } : {})
      if (!useNative) req.mockResolvedValueOnce(submitted())
      req.mockResolvedValueOnce(readyVideo()).mockRejectedValueOnce({ kind: 'network', detail: 'cors' })
      const result = adapter.generateVideo(video, signal())
      await vi.advanceTimersByTimeAsync(4_000)
      expect(await result).toMatchObject([useNative ? { bytes: gif } : { url: 'https://media.example/video.mp4', bytes: new Uint8Array() }])
    }
    expect(native).toHaveBeenCalledTimes(2)
    expect(native.mock.calls[0]?.[0]).toMatchObject({ method: 'POST', url: 'https://task.65536.space/v1/tasks', headers: { 'Idempotency-Key': expect.any(String) } })
    expect(native.mock.calls[1]?.[0]).toMatchObject({ method: 'GET', url: 'https://media.example/video.mp4' })
  })

  it.each([
    ['timeout', { kind: 'network', detail: 'timeout' }],
    ['connection reset', { kind: 'network', detail: 'offline' }],
    ['proxy 403', { kind: 'http', status: 403 }],
    ['proxy 502', { kind: 'http', status: 502 }],
  ] as const)('VPN \u4e0b\u7ed3\u679c\u56fe %s \u65f6\u81ea\u52a8\u5207\u6362\u539f\u751f\u4ee3\u7406/\u76f4\u8fde\u901a\u9053\u91cd\u65b0\u4e0b\u8f7d', async (_label, failure) => {
    const native = vi.fn<NonNullable<NonNullable<ChannelDeps['remoteBytes']>['request']>>().mockImplementation(async (request): Promise<RemoteTextResponse> => request.method === 'POST'
      ? { status: 202, headers: {}, text: JSON.stringify({ task_id: 'ticket a' }) }
      : { status: 200, headers: { 'content-type': 'image/gif' }, text: '', bodyBase64: btoa(String.fromCharCode(...gif)) })
    const { req, adapter } = harness({ remoteBytes: { request: native } })
    req.mockResolvedValueOnce(json({ status: 'done', result_urls: ['https://cdn.example.cn/out.gif'] })).mockRejectedValueOnce(failure)
    const result = adapter.generateImage(image, signal())
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await result).toMatchObject([{ mime: 'image/gif', bytes: gif }])
    expect(native.mock.calls[1]?.[0]).toMatchObject({ method: 'GET', url: 'https://cdn.example.cn/out.gif', publicOnly: true })
  })

  it('\u4e0d\u518d\u541e\u6389\u771f\u5b9e\u539f\u56e0\uff1a\u7f3a\u56fe\u7247\u5b57\u6bb5\u65f6\u5217\u51fa\u54cd\u5e94\u5b57\u6bb5\uff0c\u4e0b\u8f7d\u5931\u8d25\u65f6\u5e26\u4e0a host \u4e0e HTTP \u72b6\u6001', async () => {
    const { req, adapter } = harness()
    req.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(json({ status: 'done', result: { foo: 1 }, extra: 'x' }))
    const missing = expect(adapter.generateImage(image, signal())).rejects.toMatchObject({ appError: { detail: 'accepted', message: expect.stringMatching(/未在响应中找到图片字段.*status.*extra.*result\.foo/) } })
    await vi.advanceTimersByTimeAsync(2_000)
    await missing
    req.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(json({ status: 'done', result_urls: ['https://cdn.example.cn/out.png'] })).mockRejectedValueOnce({ kind: 'http', status: 502 })
    const failed = expect(adapter.generateImage(image, signal())).rejects.toMatchObject({ appError: { detail: 'accepted', message: expect.stringContaining('下载结果图失败：cdn.example.cn HTTP 502') } })
    await vi.advanceTimersByTimeAsync(2_000)
    await failed
  })

  it.each(['failed', 'canceled', 'cancelled', 'error'])('treats status %s inside HTTP 200 as terminal', async (status) => {
    const { req, adapter } = harness()
    req.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(json({ status, error_code: 'GROUP_BUSY', error_message: 'no capacity' }))
    const result = expect(adapter.generateImage(image, signal())).rejects.toMatchObject({ appError: { detail: 'accepted', message: expect.stringContaining('GROUP_BUSY：no capacity') } })
    await vi.advanceTimersByTimeAsync(2_000)
    await result
    expect(req).toHaveBeenCalledTimes(2)
  })

  it('does not send credentials to a download_url on another origin', async () => {
    const { req, adapter } = harness()
    req.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(json({ status: 'done', download_url: 'https://other.example/video' }))
    const result = expect(adapter.generateVideo(video, signal())).rejects.toMatchObject({ appError: { detail: 'accepted' } })
    await vi.advanceTimersByTimeAsync(4_000)
    await result
    expect(req).toHaveBeenCalledTimes(2)
  })

  it('backs off after 429 and stops immediately at 402', async () => {
    const { req, adapter } = harness()
    req.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(json({}, 429))
      .mockRejectedValueOnce({ kind: 'http', status: 429 }).mockRejectedValueOnce({ kind: 'http', status: 402 })
    const result = expect(adapter.generateImage(image, signal())).rejects.toMatchObject({ appError: { detail: 'accepted', message: expect.stringContaining('账户余额不足（402）') } })
    for (const [elapsed, expected] of [[2_000, 2], [3_999, 2], [1, 3], [7_999, 3], [1, 4], [20_000, 4]]) {
      await vi.advanceTimersByTimeAsync(elapsed!)
      expect(req).toHaveBeenCalledTimes(expected!)
    }
    await result
  })

  it.each([408, 429, 502])('does not resubmit ambiguous HTTP %s', async (status) => {
    const { req, adapter } = harness()
    req.mockResolvedValueOnce(json({}, status))
    await expect(adapter.generateImage(image, signal())).rejects.toMatchObject({ appError: { kind: 'execution', detail: 'accepted' } })
    expect(req).toHaveBeenCalledTimes(1)
  })

  it('does not resubmit if the submission connection drops, and aborts a pending poll', async () => {
    const { req, adapter } = harness()
    req.mockRejectedValueOnce({ kind: 'network', detail: 'dns' })
    await expect(adapter.generateImage(image, signal())).rejects.toMatchObject({ appError: { detail: 'accepted' } })
    req.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(json({ status: 'queued-with-new-name' }))
    const controller = new AbortController()
    const result = expect(adapter.generateImage(image, controller.signal)).rejects.toMatchObject({ appError: { detail: 'aborted' } })
    await vi.advanceTimersByTimeAsync(2_000)
    expect(req).toHaveBeenCalledTimes(3)
    controller.abort()
    await result
    await vi.advanceTimersByTimeAsync(20_000)
    expect(req).toHaveBeenCalledTimes(3)
  })
})
