import { describe, expect, it, onTestFinished, vi } from 'vitest'
import * as webChannels from '../../domain/shared/webChannels'
import { createMemoryPlatform } from '../memory'
import { createWebChannelAdapter } from './webChannelAdapter'
import { clearMemoryFlowCardRefsForTest } from './webChannelFlowRefs'
import { createWebChannelAccountStore } from '../../state/project/webChannelAccountStore'
import { createWebChannelStore } from '../../state/project/webChannelStore'
import type { AgentBrowserPort } from '../agentBrowser'
import type { BrowserViewPort } from '../browserView'
import type { ResolvedChannelConfig } from './registry'

// 元宝保留独立驱动，空界默认四站不包含它。仅为这两条兼容性测试提供站点。
function withYuanbaoDriver() {
  const defaults = webChannels.defaultWebChannels()
  return vi.spyOn(webChannels, 'defaultWebChannels').mockReturnValue([...defaults, {
    id: 'yuanbao', name: '腾讯元宝', shortLabel: '元宝', url: configFor('yuanbao').baseUrl,
    enabled: true, ready: true, description: '元宝驱动测试',
    models: [{ id: 'hy-image-3.5-preview', name: 'Hy Image', category: 'image', hint: 'AI 生图' }],
  }])
}

function configFor(siteId: 'flow' | 'doubao' | 'yuanbao' | 'gemini'): ResolvedChannelConfig {
  const urls = {
    flow: 'https://flow.google.com',
    doubao: 'https://www.doubao.com/chat/',
    yuanbao: 'https://yuanbao.tencent.com/chat/naQivTmsDa',
    gemini: 'https://gemini.google.com/app',
  }
  return {
    id: `web:${siteId}`,
    protocol: `web-channel:${siteId}`,
    baseUrl: urls[siteId],
    credentialRef: null,
    modelCache: [],
    apiKey: null,
  }
}

function browserMock(reply: unknown): AgentBrowserPort {
  return {
    load: vi.fn().mockResolvedValue(JSON.stringify({ loggedIn: true })),
    snapshot: vi.fn(),
    runAsync: vi.fn().mockResolvedValue(JSON.stringify(reply)),
    show: vi.fn().mockResolvedValue(undefined),
    hide: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    subscribe: () => () => undefined,
  }
}

function browserViewMock(reply: unknown): BrowserViewPort {
  return {
    open: vi.fn().mockResolvedValue(undefined),
    navigate: vi.fn().mockResolvedValue(undefined),
    back: vi.fn().mockResolvedValue(undefined),
    forward: vi.fn().mockResolvedValue(undefined),
    reload: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue(undefined),
    setBounds: vi.fn().mockResolvedValue(undefined),
    show: vi.fn().mockResolvedValue(undefined),
    hide: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    extract: vi.fn().mockResolvedValue(JSON.stringify({ loggedIn: true })),
    runAsync: vi.fn().mockResolvedValue(JSON.stringify(reply)),
    subscribe: () => () => undefined,
  }
}

describe('webChannelAdapter', () => {
  it('优先使用项目浏览器标签视图执行、豆包数量交给网页控件、跨源图通过 remoteBytes 落物', async () => {
    const mem = createMemoryPlatform()
    const viewPort = browserViewMock({
      status: 'ok',
      assets: [{ url: 'https://p3-flow-sign.byteimg.com/mock-image.png', dataUrl: '', width: 1024, height: 1024 }],
    })
    const remoteReq = vi.fn().mockResolvedValue({
      status: 200,
      headers: { 'content-type': 'image/png' },
      text: '',
      bodyBase64: 'iVBORw0KGgo=',
    })
    const adapter = createWebChannelAdapter(configFor('doubao'), {
      network: mem.network,
      assets: mem.assets,
      browserView: viewPort,
      remoteBytes: { request: remoteReq },
    })
    const out = await adapter.generateImage(
      { kind: 'image', channelId: 'web:doubao', model: 'seedream-5.5', prompt: '雪山小猫', inputs: [], params: { ratio: '9:16', count: 3 } },
      new AbortController().signal,
    )
    expect(viewPort.runAsync).toHaveBeenCalledWith('web-doubao', 'https://www.doubao.com/chat/', expect.any(String), expect.any(Number), { navigate: true })
    const script = (viewPort.runAsync as ReturnType<typeof vi.fn>).mock.calls[0]?.[2] as string
    expect(script).toContain('雪山小猫')
    expect(script).toContain('生成要求')
    expect(script).not.toContain('【节点参数】')
    expect(remoteReq).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://p3-flow-sign.byteimg.com/mock-image.png', method: 'GET' }), expect.any(AbortSignal))
    expect(out).toHaveLength(1)
    expect(out[0]?.mime).toBe('image/png')
    expect(out[0]?.bytes.byteLength).toBeGreaterThan(0)
    expect(script).toContain('isFinishedResultImage')
    expect(script).toContain('hasVisibleCaptchaChallenge')
    expect(script).toContain('naturalWidth < 512')
    expect(script).toContain('arrow_forward')
    expect(script).toContain('pathOnly')
    expect(script).toContain('__qhBridge')
    expect(script).not.toContain('__qhNeedClick')
    expect(script).toContain('attachReferenceInputs')
  })

  it.each(['flow', 'doubao'] as const)('%s 参考文件缺失时停止提交', async (site) => {
    const mem = createMemoryPlatform()
    const browserView = browserViewMock({})
    const adapter = createWebChannelAdapter(configFor(site), { network: mem.network, assets: mem.assets, browserView })
    await expect(adapter.generateImage({
      kind: 'image', channelId: `web:${site}`, model: site === 'flow' ? 'nano-banana-2.1' : 'seedream-5.5', prompt: '改比例', params: {},
      inputs: [{ kind: 'asset', nodeId: 'ref', assetHash: 'missing', mime: 'image/png' }],
    }, new AbortController().signal)).rejects.toMatchObject({ appError: { kind: 'validation', reason: expect.stringContaining('无法读取画布参考图') } })
    expect(browserView.runAsync).not.toHaveBeenCalled()
  })

  it('将上游 NodeInput(assetHash) 真实读取字节并作为参考图 base64 注入网页脚本', async () => {
    const mem = createMemoryPlatform()
    const refBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4])
    const refHash = 'abc1234567890def'
    const viewPort = browserViewMock({
      status: 'ok',
      assets: [{ dataUrl: 'data:image/png;base64,iVBORw0KGgo=', width: 2048, height: 1152 }],
    })
    const readAsset = vi.fn()
      .mockResolvedValueOnce({ bytes: Uint8Array.of(255, 216, 255, 224), mime: 'application/octet-stream' })
      .mockResolvedValueOnce({ bytes: refBytes, mime: 'image/png' })
    const adapter = createWebChannelAdapter(configFor('flow'), {
      network: mem.network,
      assets: { ...mem.assets, read: readAsset },
      browserView: viewPort,
    })
    await adapter.generateImage(
      {
        kind: 'image',
        channelId: 'web:flow',
        model: 'nano-banana-2.1',
        prompt: '给小猫加一顶草帽',
        inputs: [
          { kind: 'asset', nodeId: 'scene', assetHash: 'scene001', mime: 'application/octet-stream' },
          { kind: 'asset', nodeId: 'n1', assetHash: refHash, mime: 'image/png' },
        ],
        params: { ratio: '16:9', resolution: '2K', count: 1 },
      },
      new AbortController().signal,
    )
    expect(readAsset).toHaveBeenCalledWith(refHash)
    const script = (viewPort.runAsync as ReturnType<typeof vi.fn>).mock.calls[0]?.[2] as string
    const scene = '{"name":"scene001.jpg","mime":"image/jpeg","base64":"/9j/4A=="}'
    const product = '{"name":"abc12345.png","mime":"image/png","base64":"iVBORw0KGgoBAgME"}'
    expect(script).toContain(`[${scene},${product}]`)
    expect(script).toContain('"mime":"image/png"')
    expect(script).toContain('"base64":"iVBORw0KGgoBAgME"')
  })

  it('记住 Flow 生成图的站内卡片地址、项目页与倒序索引，重启后恢复且不篡改全局 fetch/XHR 原型', async () => {
    const mem = createMemoryPlatform()
    const cardUrl = 'https://storage.googleapis.com/flow-media/11111111-2222-3333-4444-555555555555.png?sig=v1'
    const projectUrl = 'https://flow.google.com/project/76575c16-e381-4308-861c-f2e56d9c87db'
    const viewPort = browserViewMock({
      status: 'ok',
      assets: [{ dataUrl: 'data:image/png;base64,iVBORw0KGgoBAgME', cardUrl, projectUrl, fromEndIndex: 2, width: 1376, height: 768 }],
    })
    const readAsset = vi.fn().mockResolvedValue({
      bytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]),
      mime: 'image/png',
    })
    const adapter = createWebChannelAdapter(configFor('flow'), {
      network: mem.network,
      storage: mem.storage,
      assets: { ...mem.assets, read: readAsset },
      browserView: viewPort,
    })
    const first = await adapter.generateImage(
      { kind: 'image', channelId: 'web:flow', model: 'nano-banana-2.1', prompt: '小猫钓鱼', inputs: [], params: {} },
      new AbortController().signal,
    )
    const generatedHash = first[0]!.hash
    clearMemoryFlowCardRefsForTest()
    await adapter.generateImage(
      {
        kind: 'image',
        channelId: 'web:flow',
        model: 'nano-banana-2.1',
        prompt: '小猫戴草帽',
        inputs: [{ kind: 'asset', nodeId: 'n1', assetHash: generatedHash, mime: 'image/png' }],
        params: {},
      },
      new AbortController().signal,
    )
    const secondCall = (viewPort.runAsync as ReturnType<typeof vi.fn>).mock.calls[1]
    expect(secondCall?.[1]).toBe(configFor('flow').baseUrl)
    const secondScript = secondCall?.[2] as string
    expect(secondScript).toContain(`"flowCardUrl":"${cardUrl}"`)
    expect(secondScript).toContain('"fromEndIndex":2')
    expect(secondScript).toContain(`"projectUrl":"${projectUrl}"`)
    expect(secondScript).toContain('"action":"index"')
    expect(secondScript).toContain('attachFlowCardToPrompt')
    expect(secondScript).not.toContain('window.fetch =')
    expect(secondScript).not.toContain('XMLHttpRequest.prototype.open =')
  })

  it('本地图上传后即使生成失败也记住准确素材，重启后按账号复用', async () => {
    const mem = createMemoryPlatform()
    const store = createWebChannelAccountStore(mem.storage)
    const { account } = await store.createAccount('flow')
    await store.markStatus(account.id, 'logged-in')
    await store.setDefault(account.id)
    const projectUrl = 'https://flow.google.com/project/upload-test'
    const cardUrl = 'https://flow.google.com/asb/uploaded'
    const browserView = browserViewMock({ status: 'error', message: '生成失败' })
    const run = vi.mocked(browserView.runAsync!)
    run.mockResolvedValueOnce(JSON.stringify({ status: 'error', message: '生成失败', inputRefs: [{ inputIndex: 0, cardUrl, projectUrl }] }))
    const adapter = createWebChannelAdapter(configFor('flow'), {
      ...mem, browserView, assets: { ...mem.assets, read: vi.fn().mockResolvedValue({ bytes: new Uint8Array([1]), mime: 'image/png' }) },
    })
    const generate = () => adapter.generateImage({
      kind: 'image', channelId: 'web:flow', model: 'nano-banana-2.1', prompt: '用原图', params: {},
      inputs: [{ kind: 'asset', nodeId: 'a', assetHash: 'external-photo', mime: 'image/png' }],
    }, new AbortController().signal)
    await expect(generate()).rejects.toThrow()
    clearMemoryFlowCardRefsForTest()
    await expect(generate()).rejects.toThrow()
    expect(run.mock.calls[1]?.[1]).toBe(configFor('flow').baseUrl)
    expect(run.mock.calls.slice(0, 2).map(call => call[0])).toEqual([`wa-${account.profileKey}`, `wa-${account.profileKey}`])
    expect(run.mock.calls[1]?.[2]).toContain(JSON.stringify(cardUrl))
    await store.setDefault('flow-default')
    await expect(generate()).rejects.toThrow()
    expect(run.mock.calls[2]?.[0]).toBe('web-flow')
    expect(run.mock.calls[2]?.[2]).not.toContain(JSON.stringify(cardUrl))
  })

  it('拒绝把 SVG 占位图误当成最终生图产物落库', async () => {
    const mem = createMemoryPlatform()
    const viewPort = browserViewMock({
      status: 'ok',
      assets: [{ dataUrl: 'data:image/svg+xml;base64,PHN2Zy8+' }],
    })
    const adapter = createWebChannelAdapter(configFor('doubao'), {
      network: mem.network,
      assets: mem.assets,
      browserView: viewPort,
    })
    await expect(
      adapter.generateImage(
        { kind: 'image', channelId: 'web:doubao', model: 'seedream-5.5', prompt: '小猫钓鱼', inputs: [], params: {} },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({
      appError: { kind: 'validation', reason: expect.stringContaining('未返回可用的图片产物') },
    })
  })

  it('项目浏览器遇到 needs-auth 时派发唤醒事件打开对应标签页', async () => {
    const mem = createMemoryPlatform()
    const viewPort = browserViewMock({ status: 'needs-auth', message: '尚未登录豆包' })
    const fakeWin = new EventTarget()
    const events: CustomEvent[] = []
    const onEvt = (e: Event) => events.push(e as CustomEvent)
    fakeWin.addEventListener('qinghua:open-project-browser', onEvt)
    vi.stubGlobal('window', fakeWin)
    try {
      const adapter = createWebChannelAdapter(configFor('flow'), {
        network: mem.network,
        assets: mem.assets,
        browserView: viewPort,
      })
      await expect(
        adapter.generateImage(
          { kind: 'image', channelId: 'web:flow', model: 'nano-banana-pro', prompt: 'cat', inputs: [], params: {} },
          new AbortController().signal,
        ),
      ).rejects.toThrow()
      expect(events.some((e) => e.detail?.tabId === 'web-flow' && e.detail?.show === true)).toBe(true)
    } finally {
      fakeWin.removeEventListener('qinghua:open-project-browser', onEvt)
      vi.unstubAllGlobals()
    }
  })

  it('generateImage 从网页回传 dataUrl 落成 GeneratedAsset', async () => {
    const mem = createMemoryPlatform()
    const adapter = createWebChannelAdapter(configFor('flow'), {
      network: mem.network,
      assets: mem.assets,
      agentBrowser: browserMock({
        status: 'ok',
        assets: [{ dataUrl: 'data:image/png;base64,iVBORw0KGgo=', width: 1024, height: 1024 }],
      }),
    })
    const out = await adapter.generateImage(
      { kind: 'image', channelId: 'web:flow', model: 'imagen4', prompt: '画只橘猫', inputs: [], params: {} },
      new AbortController().signal,
    )
    expect(out).toHaveLength(1)
    expect(out[0]?.mime).toBe('image/png')
    expect(out[0]?.bytes.byteLength).toBeGreaterThan(0)
  })

  it('透传 Flow 2K / Nano Banana 2.1 思考等级 / Omni 1.2 Flash 15s + 1080p 与豆包深度思考参数', async () => {
    const mem = createMemoryPlatform()
    const flowBrowser = browserMock({
      status: 'ok',
      assets: [{ dataUrl: 'data:image/png;base64,iVBORw0KGgo=', width: 2048, height: 1152 }],
    })
    const flowAdapter = createWebChannelAdapter(configFor('flow'), {
      network: mem.network,
      assets: mem.assets,
      agentBrowser: flowBrowser,
    })
    await flowAdapter.generateImage(
      {
        kind: 'image',
        channelId: 'web:flow',
        model: 'nano-banana-2.1',
        prompt: '画只橘猫',
        inputs: [],
        params: { ratio: '16:9', resolution: '2K', count: 2, quality: 'high' },
      },
      new AbortController().signal,
    )
    const imgScript = (flowBrowser.runAsync as ReturnType<typeof vi.fn>).mock.calls[0]?.[2] as string
    expect(imgScript).toContain('"resolution":"2K"')
    expect(imgScript).toContain('"thinkingLevel":"high"')
    expect(imgScript).toContain('"modelLabel":"Nano Banana 2.1"')

    const videoBrowser = browserMock({
      status: 'ok',
      assets: [{ dataUrl: 'data:video/mp4;base64,AAAA', mime: 'video/mp4' }],
    })
    const flowVideoAdapter = createWebChannelAdapter(configFor('flow'), {
      network: mem.network,
      assets: mem.assets,
      agentBrowser: videoBrowser,
    })
    await flowVideoAdapter.generateVideo(
      {
        kind: 'video',
        channelId: 'web:flow',
        model: 'omni-1.2-flash',
        prompt: '奔跑的猫',
        inputs: [],
        params: { ratio: '16:9', videoMode: 'ingredients', size: '1080p', durationSec: 15, count: 1 },
      },
      new AbortController().signal,
    )
    const vidScript = (videoBrowser.runAsync as ReturnType<typeof vi.fn>).mock.calls[0]?.[2] as string
    expect(vidScript).toContain('"size":"1080p"')
    expect(vidScript).toContain('"durationSec":15')
    expect(vidScript).toContain('"videoMode":"ingredients"')
  })

  it('遇到 needs-auth 时亮出窗口并提示用户登录', async () => {
    const mem = createMemoryPlatform()
    const browser = browserMock({ status: 'needs-auth', message: '尚未登录 Google Flow' })
    const adapter = createWebChannelAdapter(configFor('flow'), {
      network: mem.network,
      assets: mem.assets,
      agentBrowser: browser,
    })
    await expect(
      adapter.generateImage(
        { kind: 'image', channelId: 'web:flow', model: 'nano-banana-pro', prompt: 'cat', inputs: [], params: {} },
        new AbortController().signal,
      ),
    ).rejects.toThrow()
    expect(browser.show).toHaveBeenCalledTimes(1)
  })

  it('completeText 返回豆包对话结果并支持深度思考档位', async () => {
    const mem = createMemoryPlatform()
    const browser = browserMock({ status: 'ok', text: '优化后的中文提示词' })
    const adapter = createWebChannelAdapter(configFor('doubao'), {
      network: mem.network,
      assets: mem.assets,
      agentBrowser: browser,
    })
    const res = await adapter.completeText(
      { kind: 'text', channelId: 'web:doubao', model: 'chat-thinking', prompt: '润色一下', inputs: [], params: {} },
      new AbortController().signal,
    )
    expect(res.text).toBe('优化后的中文提示词')
    const chatScript = (browser.runAsync as ReturnType<typeof vi.fn>).mock.calls[0]?.[2] as string
    expect(chatScript).toContain('"modelId":"chat-thinking"')

    const doubaoImgBrowser = browserMock({
      status: 'ok',
      assets: [{ dataUrl: 'data:image/png;base64,iVBORw0KGgo=', width: 1024, height: 1024 }],
    })
    const doubaoImgAdapter = createWebChannelAdapter(configFor('doubao'), {
      network: mem.network,
      assets: mem.assets,
      agentBrowser: doubaoImgBrowser,
    })
    await doubaoImgAdapter.generateImage(
      { kind: 'image', channelId: 'web:doubao', model: 'seedream-5.5', prompt: '雪山小猫', inputs: [], params: { ratio: '9:16' } },
      new AbortController().signal,
    )
    const sdScript = (doubaoImgBrowser.runAsync as ReturnType<typeof vi.fn>).mock.calls[0]?.[2] as string
    expect(sdScript).toContain('"modelLabel":"Seedream 5.5"')
    expect(sdScript).toContain('"ratio":"9:16"')
    expect(sdScript).toContain('insertText')
  })

  it('Flow 提示「异常活动」时自动刷新标签页重试一次；仍失败则给出明确提示', async () => {
    const mem = createMemoryPlatform()
    const unusual = JSON.stringify({ status: 'needs-verify', code: 'flow-unusual-activity', message: 'x' })
    const ok = JSON.stringify({ status: 'ok', assets: [{ dataUrl: 'data:image/png;base64,iVBORw0KGgoBAgME', mime: 'image/png' }] })
    const viewPort = browserViewMock({})
    ;(viewPort.runAsync as ReturnType<typeof vi.fn>).mockReset().mockResolvedValueOnce(unusual).mockResolvedValueOnce(ok)
    const adapter = createWebChannelAdapter(configFor('flow'), { network: mem.network, storage: mem.storage, assets: mem.assets, browserView: viewPort })
    const out = await adapter.generateImage(
      { kind: 'image', channelId: 'web:flow', model: 'nano-banana-2.1', prompt: '小猫', inputs: [], params: {} },
      new AbortController().signal,
    )
    expect(out).toHaveLength(1)
    const calls = (viewPort.runAsync as ReturnType<typeof vi.fn>).mock.calls
    expect(calls).toHaveLength(2)
    expect(calls[0]?.[4]).toEqual({ navigate: true })
    expect(calls[1]?.[4]).toEqual({ fresh: true, navigate: true })

    ;(viewPort.runAsync as ReturnType<typeof vi.fn>).mockReset().mockResolvedValue(unusual)
    await expect(adapter.generateImage(
      { kind: 'image', channelId: 'web:flow', model: 'nano-banana-2.1', prompt: '小猫', inputs: [], params: {} },
      new AbortController().signal,
    )).rejects.toMatchObject({ appError: { reason: expect.stringContaining('刷新标签页后仍提示') } })
    expect((viewPort.runAsync as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2)
  })

  it('元宝返回 stale-bundle 时自动绕过缓存硬刷新一次后继续出图', async () => {
    const mem = createMemoryPlatform()
    onTestFinished(withYuanbaoDriver().mockRestore)
    const stale = JSON.stringify({ status: 'error', code: 'yuanbao-stale-bundle', message: '当前版本过低' })
    const ok = JSON.stringify({ status: 'ok', assets: [{ dataUrl: 'data:image/png;base64,iVBORw0KGgoBAgME', mime: 'image/png' }] })
    const viewPort = browserViewMock({})
    ;(viewPort.runAsync as ReturnType<typeof vi.fn>).mockReset().mockResolvedValueOnce(stale).mockResolvedValueOnce(ok)
    const adapter = createWebChannelAdapter(configFor('yuanbao'), { network: mem.network, storage: mem.storage, assets: mem.assets, browserView: viewPort })
    const out = await adapter.generateImage(
      { kind: 'image', channelId: 'web:yuanbao', model: 'hy-image-3.5-preview', prompt: '小猫', inputs: [], params: {} },
      new AbortController().signal,
    )
    expect(out).toHaveLength(1)
    const calls = (viewPort.runAsync as ReturnType<typeof vi.fn>).mock.calls
    expect(calls).toHaveLength(2)
    expect(calls[0]?.[4]).toEqual({ navigate: true })
    expect(calls[1]?.[4]).toEqual({ fresh: true, navigate: false })
  })

  it('WebP 参考图在存在浏览器的 canvas 编码环境时转为 PNG 再投递，无编码环境时安全保留原格式', async () => {
    const mem = createMemoryPlatform()
    const webpBytes = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4])
    const viewPort = browserViewMock({ status: 'ok', assets: [{ dataUrl: 'data:image/png;base64,iVBORw0KGgoBAgME', mime: 'image/png' }] })
    const adapter = createWebChannelAdapter(configFor('flow'), {
      network: mem.network,
      browserView: viewPort,
      assets: { ...mem.assets, read: vi.fn().mockResolvedValue({ bytes: webpBytes, mime: 'image/webp' }) },
    })
    await adapter.generateImage(
      { kind: 'image', channelId: 'web:flow', model: 'nano-banana-2.1', prompt: '加草帽', inputs: [{ kind: 'asset', nodeId: 'n1', assetHash: 'webp123456', mime: 'image/webp' }], params: {} },
      new AbortController().signal,
    )
    const fallbackScript = (viewPort.runAsync as ReturnType<typeof vi.fn>).mock.calls[0]?.[2] as string
    expect(fallbackScript).toContain('"name":"webp1234.webp"')

    const pngBytes = new Uint8Array([137, 80, 78, 71])
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:mock-webp'), revokeObjectURL: vi.fn() }))
    vi.stubGlobal('Image', class MockImage {
      naturalWidth = 64
      naturalHeight = 64
      onload: (() => void) | null = null
      set src(_v: string) { queueMicrotask(() => this.onload?.()) }
    })
    vi.stubGlobal('document', {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: vi.fn() }),
        toBlob: (cb: (b: Blob | null) => void, mime: string) => cb(new Blob([pngBytes], { type: mime })),
      }),
    })
    try {
      await adapter.generateImage(
        { kind: 'image', channelId: 'web:flow', model: 'nano-banana-2.1', prompt: '加草帽2', inputs: [{ kind: 'asset', nodeId: 'n1', assetHash: 'webp123456', mime: 'image/webp' }], params: {} },
        new AbortController().signal,
      )
      const convertedScript = (viewPort.runAsync as ReturnType<typeof vi.fn>).mock.calls[1]?.[2] as string
      expect(convertedScript).toContain('"name":"webp1234.png"')
      expect(convertedScript).toContain('"mime":"image/png"')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('元宝与 Gemini 回传下载原图或升档大图时，从图像文件头解析真实像素尺寸而非沿用缩略图尺寸', async () => {
    const mem = createMemoryPlatform()
    onTestFinished(withYuanbaoDriver().mockRestore)
    // 1920x1080 PNG header (IHDR: 0x00000780 x 0x00000438)
    const png1920 = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x07, 0x80, 0x00, 0x00, 0x04, 0x38,
      0x08, 0x06, 0x00, 0x00, 0x00,
    ])
    const b64 = btoa(String.fromCharCode(...png1920))
    for (const siteId of ['yuanbao', 'gemini'] as const) {
      await createWebChannelStore(mem.storage).toggleSite(siteId, true)
      const adapter = createWebChannelAdapter(configFor(siteId), {
        network: mem.network,
        storage: mem.storage,
        assets: mem.assets,
        agentBrowser: browserMock({
          status: 'ok',
          assets: [{ dataUrl: `data:image/png;base64,${b64}`, width: 480, height: 270 }],
        }),
      })
      const model = siteId === 'yuanbao' ? 'hy-image-3.5-preview' : 'image'
      const out = await adapter.generateImage(
        { kind: 'image', channelId: `web:${siteId}`, model, prompt: '短发美女', inputs: [], params: {} },
        new AbortController().signal,
      )
      expect(out[0]?.width).toBe(1920)
      expect(out[0]?.height).toBe(1080)
    }
  })
})
