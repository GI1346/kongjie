import { describe, expect, it, vi } from 'vitest'
import { inferModelVendor, modelVendorGroupLabel } from '../../domain/project/modelVendor'
import { selectedModelCatalog } from '../../domain/project/modelCatalog'
import type { Channel } from '../../domain/project/channel'
import { imageParamsFor } from '../../domain/canvas/layout/imageParams'
import { videoParamsFor } from '../../domain/canvas/layout/videoParams'
import type { NetworkPort, NetworkRequest, NetworkResponse } from '../ports'
import { toModelCapability } from './openaiCommon'
import { createOpenAiImagesAdapter } from './openaiImages'
import { createOpenAiVideoAdapter } from './openaiVideo'
import { createOpenAiChatAdapter } from './openaiChat'

const jsonRes = (status: number, body: unknown): NetworkResponse => ({
  status,
  headers: { 'content-type': 'application/json' },
  text: async () => JSON.stringify(body),
  json: async <T>() => body as T,
  arrayBuffer: async () => new Uint8Array([0, 1, 2, 3]).buffer,
})

describe('Agnes AI 全系 11 模型分类、厂商归属与协议适配', () => {
  it('11 个模型全部归属 Agnes 厂商；5 对话 + 3 生图 + 3 视频分类准确，agnes-sys1-1.0 排除在选择器之外', () => {
    const chatIds = [
      'agnes-2.5-pro',
      'agnes-2.5-pro-beta',
      'agnes-2.5-pro-theta',
      'agnes-3.0-flash',
      'agnes-3.0-pro',
    ]
    const imageIds = ['agnes-image-2.0-flash', 'agnes-image-2.1-flash', 'agnes-image-2.5-flash']
    const videoIds = ['agnes-video-2.5', 'agnes-video-2.5-flash', 'agnes-video-3.0-preview']
    const excludedId = 'agnes-sys1-1.0'

    const allIds = [...chatIds, ...imageIds, ...videoIds, excludedId]
    for (const id of allIds) {
      expect(inferModelVendor(id)).toBe('agnes')
      expect(modelVendorGroupLabel('agnes')).toBe('Agnes')
    }

    const caps = allIds.map((id) => toModelCapability(id))
    for (const id of chatIds) expect(caps.find((c) => c.id === id)?.category).toBe('chat')
    for (const id of imageIds) expect(caps.find((c) => c.id === id)?.category).toBe('image')
    for (const id of videoIds) expect(caps.find((c) => c.id === id)?.category).toBe('video')
    expect(caps.find((c) => c.id === excludedId)?.category).toBe('unknown')

    const ch = {
      id: 'ch_agnes',
      name: 'Agnes',
      protocol: 'agnes',
      baseUrl: 'https://apihub.agnes-ai.com/v1',
      enabled: true,
      models: caps,
      modelCache: caps,
    } as unknown as Channel
    expect(selectedModelCatalog([ch], 'chat').map((m) => m.id)).toEqual(chatIds)
    expect(selectedModelCatalog([ch], 'image').map((m) => m.id)).toEqual(imageIds)
    expect(selectedModelCatalog([ch], 'video').map((m) => m.id)).toEqual(videoIds)
    expect(selectedModelCatalog([ch], 'chat').map((m) => m.id)).not.toContain(excludedId)
  })

  it('agnes-image-2.5-flash：支持 1K/2K/3K/4K + 8 档比例，extra_body 携带 image 与 response_format，严禁顶层字段与 tags', async () => {
    const spec = imageParamsFor('agnes-image-2.5-flash')
    expect(spec?.sizes).toEqual(['1K', '2K', '3K', '4K'])
    expect(spec?.ratios).toEqual(['1:1', '3:4', '4:3', '16:9', '9:16', '2:3', '3:2', '21:9'])

    const calls: NetworkRequest[] = []
    const network: NetworkPort = {
      request: vi.fn(async (req) => {
        calls.push(req)
        return jsonRes(200, { data: [{ b64_json: btoa('png-bytes') }] })
      }),
      stream: async function* () {},
    }
    const assets = {
      read: vi.fn(async () => ({ bytes: new Uint8Array([1, 2, 3]), mime: 'image/png' })),
      write: vi.fn(),
      sourceUrl: vi.fn(),
    }
    const adapter = createOpenAiImagesAdapter(
      { id: 'ch_agnes', protocol: 'agnes', baseUrl: 'https://apihub.agnes-ai.com/v1', apiKey: 'sk-test', credentialRef: 'c1' },
      { network, assets: assets as never },
    )

    await adapter.generateImage(
      {
        kind: 'image',
        channelId: 'ch_agnes',
        model: 'agnes-image-2.5-flash',
        prompt: '合成海报',
        inputs: [{ kind: 'asset', nodeId: 'n1', assetHash: 'h1', mime: 'image/png' }],
        params: { resolution: '3k', ratio: '21:9', count: 1 },
      },
      new AbortController().signal,
    )

    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://apihub.agnes-ai.com/v1/images/generations')
    const body = calls[0]!.body as Record<string, unknown>
    expect(body.size).toBe('3K')
    expect(body.ratio).toBe('21:9')
    expect(body.response_format).toBeUndefined()
    expect(body.image).toBeUndefined()
    expect(body.tags).toBeUndefined()
    expect(body.extra_body).toEqual({
      response_format: 'b64_json',
      image: ['data:image/png;base64,AQID'],
    })
  })

  it('agnes-video-3.0-preview（仅 text + 固定 1080P + n:1）与 agnes-video-2.5-flash（固定 720P + /agnesapi 无 /v1 轮询 + 瞬时失败不重发创建）', async () => {
    const spec30 = videoParamsFor('agnes-video-3.0-preview')
    expect(spec30?.modes).toEqual(['text'])
    expect(spec30?.sizes).toEqual(['1080P'])
    const spec25f = videoParamsFor('agnes-video-2.5-flash')
    expect(spec25f?.sizes).toEqual(['720P'])
    expect(spec25f?.seconds).toEqual({ min: 4, max: 12, default: 5 })

    // 1. agnes-video-3.0-preview：仅 text + 1080P + n:1 + /agnesapi?video_id=...&model_name=...（无 /v1 前缀）
    const calls30: NetworkRequest[] = []
    const net30: NetworkPort = {
      request: vi.fn(async (req) => {
        calls30.push(req)
        if (req.method === 'POST') return jsonRes(200, { video_id: 'vid-30-abc' })
        if (req.url.includes('/agnesapi')) {
          return jsonRes(200, { internal_status: 'SUCCESS', url: 'https://cdn.agnes.test/v30.mp4' })
        }
        return jsonRes(200, {})
      }),
      stream: async function* () {},
    }
    const adapter30 = createOpenAiVideoAdapter(
      { id: 'ch_agnes', protocol: 'agnes', baseUrl: 'https://apihub.agnes-ai.com/v1', apiKey: 'sk-test', credentialRef: 'c1' },
      { network: net30, assets: { read: vi.fn() } as never },
      { pollIntervalMs: 1, sleep: async () => {} },
    )
    const out30 = await adapter30.generateVideo(
      {
        kind: 'video',
        channelId: 'ch_agnes',
        model: 'agnes-video-3.0-preview',
        prompt: '雪山延时摄影',
        inputs: [],
        params: { ratio: '16:9', size: '720P', durationSec: 6, videoMode: 'first-last-frame' },
      },
      new AbortController().signal,
    )
    expect(out30).toHaveLength(1)
    expect(calls30[0]!.url).toBe('https://apihub.agnes-ai.com/v1/videos')
    expect(calls30[0]!.body).toMatchObject({
      model: 'agnes-video-3.0-preview',
      mode: 'text',
      size: '1080P',
      seconds: '6',
      n: 1,
    })
    expect(calls30[1]!.url).toBe(
      'https://apihub.agnes-ai.com/agnesapi?video_id=vid-30-abc&model_name=agnes-video-3.0-preview',
    )
    expect(calls30[1]!.url).not.toContain('/v1/agnesapi')

    // 2. agnes-video-2.5-flash：固定 720P + 轮询遇 502 / 429 只重查同一 video_id，绝不重发 POST /v1/videos
    let pollAttempt = 0
    const postCalls: NetworkRequest[] = []
    const pollUrls: string[] = []
    const net25f: NetworkPort = {
      request: vi.fn(async (req) => {
        if (req.method === 'POST') {
          postCalls.push(req)
          return jsonRes(200, { video_id: 'vid-25f-xyz' })
        }
        if (req.url.includes('/agnesapi')) {
          pollUrls.push(req.url)
          pollAttempt += 1
          if (pollAttempt === 1) return jsonRes(502, { error: 'bad gateway' })
          if (pollAttempt === 2) return jsonRes(429, { error: 'rate limit' })
          return jsonRes(200, { internal_status: 'SUCCESS', url: 'https://cdn.agnes.test/v25f.mp4' })
        }
        return jsonRes(200, {})
      }),
      stream: async function* () {},
    }
    const adapter25f = createOpenAiVideoAdapter(
      { id: 'ch_agnes', protocol: 'agnes', baseUrl: 'https://apihub.agnes-ai.com/v1', apiKey: 'sk-test', credentialRef: 'c1' },
      { network: net25f, assets: { read: vi.fn() } as never },
      { pollIntervalMs: 1, sleep: async () => {} },
    )
    const out25f = await adapter25f.generateVideo(
      {
        kind: 'video',
        channelId: 'ch_agnes',
        model: 'agnes-video-2.5-flash',
        prompt: '海浪拍岸',
        inputs: [],
        params: { ratio: '9:16', size: '1080P', durationSec: 8 },
      },
      new AbortController().signal,
    )
    expect(out25f).toHaveLength(1)
    expect(postCalls).toHaveLength(1)
    expect(postCalls[0]!.body).toMatchObject({
      model: 'agnes-video-2.5-flash',
      size: '720P',
      seconds: '8',
      aspect_ratio: '9:16',
    })
    expect(pollUrls).toHaveLength(3)
    expect(
      pollUrls.every(
        (u) => u === 'https://apihub.agnes-ai.com/agnesapi?video_id=vid-25f-xyz&model_name=agnes-video-2.5-flash',
      ),
    ).toBe(true)
  })

  it('Agnes 对话模型支持 chat_template_kwargs.enable_thinking 与 MP4 视频 Data URI', async () => {
    const calls: NetworkRequest[] = []
    const network: NetworkPort = {
      request: vi.fn(async (req) => {
        calls.push(req)
        return jsonRes(200, {
          choices: [{ message: { content: '视频分析完成' }, finish_reason: 'stop' }],
        })
      }),
      stream: async function* () {},
    }
    const assets = {
      read: vi.fn(async () => ({ bytes: new Uint8Array([0, 0, 0, 24]), mime: 'video/mp4' })),
    }
    const adapter = createOpenAiChatAdapter(
      { id: 'ch_agnes', protocol: 'agnes', baseUrl: 'https://apihub.agnes-ai.com/v1', apiKey: 'sk-test', credentialRef: 'c1' },
      { network, assets: assets as never },
    )
    const res = await adapter.completeText(
      {
        kind: 'text',
        channelId: 'ch_agnes',
        model: 'agnes-3.0-pro',
        prompt: '分析这段视频节奏',
        inputs: [{ kind: 'asset', nodeId: 'v1', assetHash: 'vh1', mime: 'video/mp4' }],
        params: { enableThinking: true },
      },
      new AbortController().signal,
    )
    expect(res.text).toBe('视频分析完成')
    const body = calls[0]!.body as Record<string, unknown>
    expect(body.chat_template_kwargs).toEqual({ enable_thinking: true })
    const userContent = ((body.messages as { content: unknown }[])[0]!.content) as Record<string, unknown>[]
    expect(userContent.some((p) => p.type === 'video_url')).toBe(true)
  })
})
