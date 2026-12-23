import { describe, expect, it } from 'vitest'
import { parseHTML } from 'linkedom'
import { buildBridgeRuntime } from '../webChannelBridge'
import { WEB_CHANNEL_DOM_HELPERS } from '../webChannelDomHelpers'
import { WEB_CHANNEL_MEDIA_HELPERS } from '../webChannelMediaHelpers'
import { buildChatSiteRuntime, type ChatSiteSpec } from './chatCommon'
import { CHATGPT_DRIVER, CHATGPT_SPEC } from './chatgpt'
import { DEEPSEEK_SPEC } from './deepseek'
import { DOUBAO_DRIVER } from './doubao'
import { GEMINI_DRIVER, GEMINI_SPEC } from './gemini'
import { GROK_DRIVER, GROK_SPEC } from './grok'
import { YUANBAO_DRIVER, YUANBAO_SPEC } from './yuanbao'
import { WEB_CHANNEL_LEGACY_HELPERS } from '../webChannelLegacyHelpers'
import { FLOW_DRIVER } from './flow'
import { FLOW_UNUSUAL_ACTIVITY_CODE, YUANBAO_STALE_BUNDLE_CODE } from './types'

interface FakeSite {
  applyConfig: (cfg: Record<string, unknown>, editor: Element) => Promise<void>
  submit: (editor: Element, prompt: string, cfg?: Record<string, unknown>) => Promise<unknown>
  attachInputs: (editor: Element, inputs: unknown[]) => Promise<void>
  snapshot: () => { count: number; lastText: string }
  collect: (cfg: Record<string, unknown>, snap: unknown, ctx: Record<string, unknown>) => Promise<{ status: string; text?: string; message?: string } | null>
  findEditor: (cfg?: Record<string, unknown>) => Promise<unknown>
  onTimeout?: (cfg: Record<string, unknown>, snap: unknown, ctx: Record<string, unknown>) => Promise<{ status: string; assets?: unknown[] } | null>
}

/** 在 linkedom 假页面里跑对话站点运行时（布局全部当作 200×80 可见，原生通道走 legacy = 不可用）。 */
function loadSite(spec: ChatSiteSpec | string, html: string, nativeBridge?: object, tick: (ms: number) => void = () => {}): { site: FakeSite; document: Document } {
  const { document, window } = parseHTML(`<!doctype html><html><body>${html}</body></html>`)
  const proto = (window as unknown as { Element: { prototype: Record<string, unknown> } }).Element.prototype
  proto.scrollIntoView = () => undefined
  proto.getBoundingClientRect = () => ({ top: 10, left: 10, right: 210, bottom: 90, width: 200, height: 80 })
  const fakeWindow = Object.assign(window, {
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', filter: 'none' }),
    innerHeight: 800,
    innerWidth: 1280,
  })
  if (nativeBridge) Object.defineProperty(fakeWindow, '__qhBridge', { value: nativeBridge, configurable: true })
  const factory = new Function('window', 'document', 'location', 'performance', 'tick', `
    const sleep = async (ms) => tick(ms);
    const fetch = async () => ({ ok: false });
    ${buildBridgeRuntime({ mode: nativeBridge ? 'bridge' : 'legacy', strict: typeof spec === 'string' })}
    ${WEB_CHANNEL_DOM_HELPERS}
    ${WEB_CHANNEL_MEDIA_HELPERS}
    ${typeof spec === 'string' ? spec : buildChatSiteRuntime(spec)}
    return site;
  `)
  const site = factory(fakeWindow, document, { hostname: 'x', pathname: '/' }, { getEntriesByType: () => [] }, tick) as FakeSite
  return { site, document: document as unknown as Document }
}

const baseCtx = () => ({
  editor: null as unknown,
  submitInfo: { perfBefore: 0, btn: 'send', diagBtns: '', nativeClicked: true, nativeErr: '', topHit: 'trusted' },
  submittedAt: Date.now() - 5000,
  sawActivity: true,
  deadline: Date.now() + 60000,
})

describe('对话站点运行时（假页面）', () => {
  it.each([
    ['ChatGPT', CHATGPT_SPEC, 'https://files.oaiusercontent.com/generated.png'],
    ['Grok', GROK_SPEC, 'https://assets.grok.com/generated.png'],
  ])('%s 图片直接出现在主区域且没有新增文本消息时，超时兜底仍回收新图', async (_name, spec, src) => {
    const { site, document } = loadSite(spec, '<main><article>旧回答</article></main>')
    const snap = site.snapshot()
    document.querySelector('main')!.insertAdjacentHTML('beforeend', `<img src="${src}">`)
    Object.assign(document.querySelector('main img')!, { complete: true, naturalWidth: 1024, naturalHeight: 1024 })
    const out = await site.onTimeout?.(
      { kind: 'image', count: 1, prompt: '生成图片' },
      snap,
      baseCtx(),
    )
    expect(out).toMatchObject({ status: 'ok' })
    expect(out?.assets).toHaveLength(1)
  })

  it('图片回复没有新增 assistant 文本节点时，从主区域回收本轮新图', async () => {
    const { site, document } = loadSite(
      GEMINI_SPEC,
      '<main><model-response>旧回答</model-response></main><rich-textarea><div class="ql-editor" contenteditable="true"></div></rich-textarea>',
    )
    const snap = site.snapshot()
    document.querySelector('main')!.insertAdjacentHTML(
      'beforeend',
      '<img src="https://lh3.googleusercontent.com/generated=s2048">',
    )
    const image = document.querySelector('main img')!
    Object.assign(image, { complete: true, naturalWidth: 1024, naturalHeight: 1536 })
    const ctx = baseCtx()
    let out = null
    for (let i = 0; i < 3; i += 1) {
      out = await site.collect({ kind: 'image', count: 1, prompt: '生成图片' }, snap, ctx)
    }
    expect(out).toMatchObject({ status: 'ok' })
    expect((out as unknown as { assets: unknown[] }).assets).toHaveLength(1)
  })

  it('豆包回填本轮完整正文，忽略用户消息、免费时间和推荐追问', async () => {
    const { site, document } = loadSite(DOUBAO_DRIVER.runtime, '<main><article class="flow-markdown-body">旧回答</article></main><textarea></textarea>')
    const snap = site.snapshot()
    document.querySelector('main')!.insertAdjacentHTML('beforeend', `
      <div data-testid="send_message"><div data-testid="message_text_content">写故事</div></div>
      <div data-testid="receive_message"><div class="flow-markdown-body">有一只小乌龟。<br>它回家了。</div>
      <div data-testid="message_action">免费今天 23:15</div></div>
      <div data-testid="message_suggestion"><button>为这个故事取一个合适的标题</button></div>`)
    const ctx = { ...baseCtx(), editor: document.querySelector('textarea') }
    let result
    for (let i = 0; i < 4; i++) result = await site.collect({ kind: 'chat', prompt: '写故事' }, snap, ctx)
    expect(result?.text).toMatch(/^有一只小乌龟。[\s\S]*它回家了。$/)
  })

  it('豆包双图只收本轮回复的两个生成素材，排除参考图、历史图和同图缩略图', async () => {
    const { site, document } = loadSite(DOUBAO_DRIVER.runtime, '<main><div data-testid="receive_message"><img src="https://a/rc_gen_image/old.png"></div></main><textarea></textarea>')
    const snap = site.snapshot()
    const add = (role: string, urls: string[]) => {
      const message = document.createElement('div')
      message.dataset.testid = role
      document.querySelector('main')!.append(message)
      for (const path of urls) {
        const img = document.createElement('img')
        img.src = 'https://cdn.example/rc_gen_image/' + path
        Object.assign(img, { complete: true, naturalWidth: 1152, naturalHeight: 2048 })
        message.append(img)
      }
    }
    add('send_message', ['reference.png'])
    add('receive_message', ['one.jpeg~thumb.png', 'one.jpeg~full.png', 'one.jpeg~full.png?sig=2'])
    const ctx = { ...baseCtx(), editor: document.querySelector('textarea') }
    const cfg = { kind: 'image', prompt: '两张', count: 2 }
    expect(await site.collect(cfg, snap, ctx)).toBeNull()
    add('receive_message', ['two.jpeg~full.png'])
    expect(await site.collect(cfg, snap, ctx)).toBeNull()
    expect(await site.collect(cfg, snap, ctx)).toMatchObject({ assets: [
      { url: 'https://cdn.example/rc_gen_image/one.jpeg~full.png' },
      { url: 'https://cdn.example/rc_gen_image/two.jpeg~full.png' },
    ] })
  })

  it.each([true, false])('豆包只上传一次，等待两张参考图都加载（第二张成功=%s）', async (ready) => {
    let uploads = 0
    let ticks = 0
    const bridge = {
      done: false,
      set need(value: string) {
        if (value && JSON.parse(value).kind === 'files') uploads++
        this.done = true
      },
    }
    const { site, document } = loadSite(WEB_CHANNEL_LEGACY_HELPERS + DOUBAO_DRIVER.runtime,
      '<main><img src="history"></main><form><textarea></textarea><input type="file" multiple></form>', bridge, () => {
        if (++ticks === 24 || (ticks === 36 && ready)) {
          const thumb = document.createElement('img')
          Object.assign(thumb, { complete: true, naturalWidth: 80 })
          document.querySelector('form')!.prepend(thumb)
        }
      })
    const attach = site.attachInputs(document.querySelector('textarea')!, [{ name: 'a.png' }, { name: 'b.png' }])
    if (ready) await expect(attach).resolves.toBeUndefined()
    else await expect(attach).rejects.toThrow('未等到全部参考图')
    expect(uploads).toBe(1)
    expect(ticks).toBeGreaterThan(30)
  })

  it.each([true, false])('豆包冷启动分阶段等待上传控件、临时双预览和上传结束（真实多图=%s）', async (extraRemains) => {
    const steps: string[] = []
    let ticks = 0
    const bridge = {
      done: false,
      set need(value: string) {
        if (value && JSON.parse(value).kind === 'files') steps.push('上传')
        this.done = true
      },
    }
    const { site, document } = loadSite(WEB_CHANNEL_LEGACY_HELPERS + DOUBAO_DRIVER.runtime,
      '<form><textarea></textarea></form>', bridge, () => {
        const form = document.querySelector('form')!
        if (++ticks === 6) form.insertAdjacentHTML('beforeend', '<input type="file">')
        if (ticks === 12) {
          form.setAttribute('aria-busy', 'true')
          form.insertAdjacentHTML('afterbegin', '<div data-testid="attachment-image-card"><div data-testid="mdbox_image"><span><img></span><span><img></span></div></div><div data-file-id="b"><img></div>')
          for (const img of form.querySelectorAll('img')) Object.assign(img, { complete: true, naturalWidth: 80 })
        }
        if (ticks === 20 && !extraRemains) form.querySelector('[data-file-id="b"]')!.remove()
        if (ticks === 32) { steps.push('上传完成'); form.removeAttribute('aria-busy') }
      })
    const attach = site.attachInputs(document.querySelector('textarea')!, [{ name: 'a.png' }])
    if (extraRemains) await expect(attach).rejects.toThrow('预期 1，当前 2')
    else await expect(attach).resolves.toBeUndefined()
    expect(steps).toEqual(['上传', '上传完成'])
    expect(ticks).toBeGreaterThan(32)
  })

  it('ChatGPT：等停止按钮消失、文字稳定后返回最后一条助手消息', async () => {
    const { site, document } = loadSite(CHATGPT_SPEC, `
      <main><article><div data-message-author-role="assistant"><div class="markdown">旧回答</div></div></article></main>
      <form><div id="prompt-textarea" contenteditable="true"></div><button data-testid="stop-button">stop</button></form>`)
    const editor = await site.findEditor()
    const snap = site.snapshot()
    expect(snap).toMatchObject({ count: 1, lastText: '旧回答' })
    const ctx = { ...baseCtx(), editor }
    const art = document.createElement('article')
    art.innerHTML = '<div data-message-author-role="assistant"><div class="markdown">新的回答</div></div>'
    document.querySelector('main')!.appendChild(art)
    const cfg = { kind: 'chat', prompt: '你好', count: 1 }
    for (let i = 0; i < 4; i += 1) expect(await site.collect(cfg, snap, ctx)).toBeNull()
    document.querySelector('[data-testid="stop-button"]')!.remove()
    let out = null
    for (let i = 0; i < 4 && !out; i += 1) out = await site.collect(cfg, snap, ctx)
    expect(out).toEqual({ status: 'ok', text: '新的回答' })
  })

  it.each([
    [
      'ChatGPT',
      CHATGPT_DRIVER.runtime,
      '<button id="image-mode">创建图像或贴纸</button><form><div id="prompt-textarea" contenteditable="true"></div></form>',
    ],
    [
      'Gemini',
      GEMINI_DRIVER.runtime,
      '<form><rich-textarea><div class="ql-editor" contenteditable="true"></div></rich-textarea><button aria-label="添加文件、技能和连接器">+</button></form>',
    ],
  ])('%s 在注入提示词前先进入网页图片模式', async (name, runtime, html) => {
    const calls: string[] = []
    const bridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        calls.push(action.kind)
        if (action.kind === 'click') {
          const target = document.querySelector('#gemini-image-mode')
            || document.querySelector('#image-mode, [aria-label="添加文件、技能和连接器"]')!
          ;(target as HTMLElement).click()
        }
        if (action.kind === 'type') {
          const editor = document.querySelector('[contenteditable="true"]')!
          editor.textContent = String(editor.textContent || '') + action.text
        }
        this.done = true
      },
    }
    const { site, document } = loadSite(runtime, html, bridge)
    const editor = document.querySelector('[contenteditable="true"]') as HTMLElement
    if (name === 'ChatGPT') {
      document.querySelector('#image-mode')!.addEventListener('click', () => {
        editor.textContent = '创建图像'
      })
    } else {
      document.querySelector('[aria-label="添加文件、技能和连接器"]')!.addEventListener('click', () => {
        if (document.querySelector('#gemini-image-mode')) return
        document.body.insertAdjacentHTML('beforeend', '<button id="gemini-image-mode">制作图片</button>')
        document.querySelector('#gemini-image-mode')!.addEventListener('click', () => {
          editor.textContent = '制作图片'
          document.querySelector('#gemini-image-mode')!.remove()
        })
      })
    }
    await site.applyConfig({ kind: 'image', prompt: '画一个红色圆形', ratio: '1:1' }, editor)
    expect(editor.textContent).toContain(name === 'ChatGPT' ? '创建图像' : '制作图片')
    expect(editor.textContent).toContain('画一个红色圆形')
    expect(calls).toContain('click')
    expect(calls).toContain('type')
  })

  it('DeepSeek：跳过「深度思考」过程，只取正文', async () => {
    const { site, document } = loadSite(DEEPSEEK_SPEC, '<div id="list"></div><textarea id="chat-input"></textarea>')
    const editor = await site.findEditor()
    const snap = site.snapshot()
    expect(snap.count).toBe(0)
    document.querySelector('#list')!.innerHTML = '<div class="ds-message"><div class="ds-think-content"><div class="ds-markdown">思考中……</div></div><div class="ds-markdown">最终答案</div></div>'
    const ctx = { ...baseCtx(), editor }
    let out = null
    for (let i = 0; i < 5 && !out; i += 1) out = await site.collect({ kind: 'chat', prompt: '问题' }, snap, ctx)
    expect(out).toEqual({ status: 'ok', text: '最终答案' })
  })

  it('回复里出现限额字样时报错，而不是一直等', async () => {
    const { site, document } = loadSite(DEEPSEEK_SPEC, '<div id="list"></div><textarea id="chat-input"></textarea>')
    const editor = await site.findEditor()
    const snap = site.snapshot()
    document.querySelector('#list')!.innerHTML = '<div class="ds-message"><div class="ds-markdown">服务器繁忙，请稍后再试。</div></div>'
    const ctx = { ...baseCtx(), editor }
    let out = null
    for (let i = 0; i < 4 && !out; i += 1) out = await site.collect({ kind: 'chat', prompt: '问题' }, snap, ctx)
    expect(out?.status).toBe('error')
    expect(out?.message).toContain('服务器繁忙')
  })

  it('Google Flow：只认提交后新出现的「异常活动」卡片（画廊里的旧失败卡不算）', () => {
    const card = '<div class="card">我们发现了一些异常活动。请注意，修改页面的浏览器扩展程序可能会导致问题。本次生成不计费</div>'
    const { site, document } = loadSite(FLOW_DRIVER.runtime, `<main id="grid">${card}</main>`)
    const fakeSite = site as unknown as { snapshot: () => unknown; failure: (snap: unknown) => { status: string; code?: string } | null }
    const snap = fakeSite.snapshot()
    expect(fakeSite.failure(snap)).toBeNull()
    document.querySelector('#grid')!.insertAdjacentHTML('afterbegin', card)
    expect(fakeSite.failure(snap)).toMatchObject({ status: 'needs-verify', code: FLOW_UNUSUAL_ACTIVITY_CODE })
  })

  it.each([[286, 512], [512, 286]])('Flow 从 %i×%i 新预览收取 1K 原图', async (width, height) => {
    const bridge = {
      done: false, reply: '',
      set need(raw: string) {
        this.reply = JSON.parse(raw).kind === 'downloadTake' ? 'dl-original' : ''
        this.done = true
      },
    }
    const { site, document } = loadSite(FLOW_DRIVER.runtime, '<main><img id="old" src="old.webp"></main>', bridge)
    const snap = site.snapshot()
    document.querySelector('main')!.insertAdjacentHTML('afterbegin',
      '<article><img src="new.webp"><button>更多</button></article><div role="menuitem">下载</div><div role="menuitem">1K</div>')
    for (const img of document.querySelectorAll('img')) {
      Object.assign(img, { complete: true, naturalWidth: width, naturalHeight: height })
      img.getBoundingClientRect = () => ({ width: 149, height: 266 } as DOMRect)
    }
    const cfg = { siteId: 'flow', kind: 'image', resolution: '1K', prompt: '街拍' }
    const ctx = baseCtx()
    expect(await site.collect(cfg, snap, ctx)).toBeNull()
    expect(await site.collect(cfg, snap, ctx)).toMatchObject({ status: 'ok', assets: [{ nativeFile: 'dl-original', cardUrl: 'new.webp' }] })
  })

  it.each([true, false])('Flow 在加号素材选择器按素材路径选图，且仅在提示框确认后继续：%s', async (mounted) => {
    const clicks: number[] = []
    const url = 'https://flow.google.com/asb/street-photo'
    const bridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        if (action.kind === 'click') {
          clicks.push(action.x)
          if (action.x === 110) {
            document.body.insertAdjacentHTML('beforeend', `<div role="listbox"><img src="${url}-other=s128-rw"><img id="target" src="${url}=s128-rw"></div>`)
            document.querySelector('#target')!.getBoundingClientRect = () => ({ left: 200, top: 0, width: 80, height: 80 } as DOMRect)
          } else if (action.x === 240) {
            document.querySelector('[role="listbox"]')!.remove()
            if (mounted) {
              document.querySelector('textarea')!.replaceWith(document.createElement('textarea'))
              document.querySelector('form')!.insertAdjacentHTML('afterbegin', '<img src="attached.webp">')
            }
          }
        }
        this.done = true
      },
    }
    const { site, document } = loadSite(FLOW_DRIVER.runtime,
      '<form><div><textarea></textarea><button title="添加素材"></button><button>模型</button><button>生成</button></div></form>', bridge)
    const attach = site.attachInputs(document.querySelector('textarea')!, [{ flowRef: { cardUrl: url + '=s512-rw' } }])
    if (mounted) await attach
    else await expect(attach).rejects.toThrow('参考图未能挂入')
    expect(clicks).toEqual([110, 240])
  })

  it.each(['exact', 'wrong', 'upload', 'expired'])('Flow 素材详情确认与画布文件上传：%s', async (mode) => {
    const target = 'https://flow.google.com/asb/target'
    const steps: string[] = []
    const bridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        if (action.kind === 'chooseFiles') {
          expect(action.files).toEqual([{ name: expect.stringMatching(/^\d+-portrait\.png$/), base64: 'cG5n' }])
          expect(action.x).toBe(300)
          steps.push('上传原文件')
          document.querySelector('#opt')!.innerHTML = '<span class="asset-title">0-' + action.files[0].name + '</span>'
        } else if (action.kind === 'click' && action.x === 110) {
          const uploadControl = mode === 'upload'
            ? '<flow-add-menu-side-nav><div class="sidebar-footer"><button class="sidebar-upload-btn"><mat-icon>upload</mat-icon><span class="upload-text">上传媒体</span></button></div></flow-add-menu-side-nav>'
            : '<button class="upload-button"></button>'
          document.body.insertAdjacentHTML('beforeend', '<flow-add-menu-popover-content>' + uploadControl + '<flow-add-menu-asset-list><button role="option" id="opt"><img src="' + target + '=s128-rw"></button></flow-add-menu-asset-list><flow-add-menu-detail-pane><button class="detail-add-to-prompt-btn"></button></flow-add-menu-detail-pane></flow-add-menu-popover-content>')
          locate('#opt', 200)
          locate('.upload-button, .sidebar-upload-btn', 300)
          locate('.detail-add-to-prompt-btn', 400)
        } else if (action.x === 200) {
          steps.push('选图')
          document.querySelector('#opt')!.setAttribute('aria-selected', 'true')
        } else if (action.x === 400) {
          steps.push('确认')
          document.querySelector('flow-add-menu-popover-content')!.remove()
          document.querySelector('form')!.insertAdjacentHTML('afterbegin', '<img src="' + (mode === 'wrong' ? target + '-other' : target) + '=s64-rw">')
        }
        this.done = true
      },
    }
    const { site, document } = loadSite(FLOW_DRIVER.runtime,
      '<form><textarea></textarea><button class="add-ingredient-button">+</button><button>模型</button><button>生成</button></form>', bridge)
    function locate(selector: string, x: number) {
      document.querySelector(selector)!.getBoundingClientRect = () => ({ left: x - 10, top: 0, width: 20, height: 20 } as DOMRect)
    }
    const item = { name: 'portrait.png', base64: 'cG5n', ...(mode === 'upload' ? {} : { flowRef: { cardUrl: mode === 'expired' ? target + '-deleted' : target + '=s512-rw' } }) }
    const attach = site.attachInputs(document.querySelector('textarea')!, [item])
    if (mode === 'wrong') await expect(attach).rejects.toThrow('参考图未能挂入')
    else if (mode === 'upload' || mode === 'expired') await expect(attach).resolves.toMatchObject([{ inputIndex: 0, cardUrl: target + '=s64-rw' }])
    else await expect(attach).resolves.toEqual([])
    expect(steps).toEqual([...(mode === 'upload' || mode === 'expired' ? ['上传原文件'] : []), '选图', '确认'])
  })

  it.each(['direct', 'library', 'missing', 'decoy', 'multiple'])('Flow 桌面拖入原文件并确认：%s', async (mode) => {
    const src = 'https://flow.google.com/asb/upload-test'
    const actions: string[] = []
    let filename = ''
    let loadingPolls = 0
    let currentSrc = src
    const mount = () => {
      document.querySelector('form')!.insertAdjacentHTML('afterbegin', '<flow-ingredient-chip><img src="' + currentSrc + '"></flow-ingredient-chip>')
      Object.assign(document.querySelector('flow-ingredient-chip img')!, { complete: true, naturalWidth: 64 })
      if (mode === 'direct') {
        const chip = document.querySelector('flow-ingredient-chip')!
        chip.setAttribute('aria-busy', 'true')
        chip.querySelector('img')!.remove()
      }
    }
    const bridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        actions.push(action.kind)
        if (action.kind === 'dropFiles') {
          const second = mode === 'multiple' && filename !== ''
          expect(action.files).toEqual([{ name: expect.stringMatching(second ? /other\.png$/ : /portrait\.png$/), base64: second ? 'Yg==' : 'cG5n' }])
          filename = action.files[0].name
          if (second) currentSrc = src + '-2'
          if (mode === 'direct' || mode === 'multiple') mount()
          if (mode === 'decoy') document.querySelector('form')!.insertAdjacentHTML('afterbegin', '<img src="unrelated.png">')
        } else if (action.kind === 'click' && !document.querySelector('flow-add-menu-popover-content')) {
          document.body.insertAdjacentHTML('beforeend', '<flow-add-menu-popover-content><flow-add-menu-asset-list><button role="option"><span class="asset-title">other.png</span></button></flow-add-menu-asset-list></flow-add-menu-popover-content>')
          if (mode === 'library') document.querySelector('.asset-title')!.textContent = '0-' + filename
        } else if (action.kind === 'click') {
          document.querySelector('flow-add-menu-popover-content')!.remove()
          mount()
        }
        this.done = true
      },
    }
    const { site, document } = loadSite(FLOW_DRIVER.runtime, '<flow-base-prompt-box><form><textarea></textarea><button class="add-ingredient-button">+</button></form></flow-base-prompt-box>', bridge, (ms) => {
        if (mode !== 'direct' || ms !== 250) return
        const chip = document.querySelector('flow-ingredient-chip')!
        loadingPolls++
        if (loadingPolls === 3) chip.removeAttribute('aria-busy')
        if (loadingPolls === 16) {
          chip.insertAdjacentHTML('afterbegin', '<img src="' + currentSrc + '">')
          Object.assign(chip.querySelector('img')!, { complete: true, naturalWidth: 64 })
        }
      })
    const editor = document.querySelector('textarea')!
    document.elementFromPoint = () => editor
    const inputs = [{ name: 'portrait.png', base64: 'cG5n' }]
    if (mode === 'multiple') inputs.push({ name: 'other.png', base64: 'Yg==' })
    const task = site.attachInputs(editor, inputs)
    if (mode === 'missing' || mode === 'decoy') await expect(task).rejects.toThrow('未在提示框中确认')
    else await expect(task).resolves.toMatchObject(inputs.map((_, inputIndex) => ({ inputIndex, cardUrl: inputIndex ? src + '-2' : src })))
    expect(actions.filter((kind) => kind === 'dropFiles')).toHaveLength(inputs.length)
    expect(actions).not.toContain('chooseFiles')
    if (mode === 'direct') {
      expect(actions).toEqual(['dropFiles'])
      expect(loadingPolls).toBe(16)
    }
  })

  it.each(['ready', 'busy', 'broken', 'disabled', 'no-thumbnail', 'hidden'])('Flow 参考图提交等待加载和解码，且只点一次：%s', async (mode) => {
    let polls = 0
    let clicks = 0
    const bridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        if (action.kind === 'type') editor.value = action.text
        if (action.kind === 'key' && action.key === 'Enter') throw Error('意外的回车提交')
        if (action.kind === 'click' && action.x === 350) {
          expect(polls).toBeGreaterThanOrEqual(9)
          clicks++
        }
        this.done = true
      },
    }
    const { site, document } = loadSite(FLOW_DRIVER.runtime, '<flow-base-prompt-box><textarea></textarea><flow-ingredient-chip><button class="chip-container" aria-busy="true"><img src="ref.png"></button></flow-ingredient-chip><button class="generate-icon-button" disabled>arrow_forward</button></flow-base-prompt-box>', bridge, (ms) => {
      if (ms !== 250) return
      polls++
      if (polls === 3 && mode !== 'busy') chip.setAttribute('aria-busy', 'false')
      if (polls === 5 && mode !== 'broken') Object.assign(img, { complete: true, naturalWidth: 64 })
      if (polls === 7 && mode !== 'disabled') send.removeAttribute('disabled')
    })
    const editor = document.querySelector('textarea')!
    const chip = document.querySelector('.chip-container')!
    const img = document.querySelector('img')!
    if (mode === 'no-thumbnail') img.remove()
    if (mode === 'hidden') img.getBoundingClientRect = () => ({ width: 0, height: 0 } as DOMRect)
    const send = document.querySelector('.generate-icon-button')!
    send.getBoundingClientRect = () => ({ left: 330, top: 0, width: 40, height: 40 } as DOMRect)
    document.elementFromPoint = (x) => x === 350 ? send : editor
    const run = site.submit(editor, '修改背景', { kind: 'image', inputs: [{}] })
    if (mode === 'ready') await run
    else await expect(run).rejects.toThrow('已停止提交')
    expect(clicks).toBe(mode === 'ready' ? 1 : 0)
  })

  it.each(['img', 'background'])('Flow 重试时识别提示区已有的 %s 参考图，填写原提示词并提交一次', async (kind) => {
    const url = 'https://flow.google.com/asb/portrait'
    const prompt = '质感人像街拍，搭配棕色大衣'
    const actions: string[] = []
    const bridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        actions.push(action.kind)
        if (action.kind === 'type') {
          expect(action.text).toBe(prompt)
          document.querySelector('textarea')!.value = action.text
        }
        if (action.kind === 'click' && actions.includes('type')) {
          expect(action.x).toBe(350)
          expect(document.querySelector('textarea')!.value).toBe(prompt)
          document.querySelector('textarea')!.value = ''
        }
        this.done = true
      },
    }
    const thumb = kind === 'img' ? `<img src="${url}=s64-rw">` : `<div style="background-image:url('${url}=s64-rw')"></div>`
    const { site, document } = loadSite(FLOW_DRIVER.runtime,
      `<form>${thumb}<div><textarea></textarea><button>add</button><button>模型</button><button id="send">arrow_forward</button></div></form>`, bridge)
    const send = document.querySelector('#send')!
    send.getBoundingClientRect = () => ({ left: 330, top: 0, width: 40, height: 40 } as DOMRect)
    document.elementFromPoint = () => send
    const editor = document.querySelector('textarea')!
    await site.attachInputs(editor, [{ flowRef: { cardUrl: url + '=s512-rw' } }])
    await site.submit(editor, prompt)
    expect(actions).toEqual(['click', 'type', 'click'])
  })

  it.each(['toggle', 'menu'])('Flow 项目页从收起的设置开始，按 3:4 参考图提交一次（%s）', async (mode) => {
    const steps: string[] = []
    const url = 'https://flow.google.com/asb/portrait'
    const prompt = '替换比例'
    const bridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        if (action.kind === 'type') {
          expect(action.text).toBe(prompt)
          document.querySelector('textarea')!.value = action.text
          steps.push('填词')
        }
        if (action.kind === 'click') {
          const id = controls.get(action.x)
          if (id === 'settings' && !document.querySelector('flow-prompt-box-settings')) {
            steps.push('展开')
            queueMicrotask(() => {
              document.body.insertAdjacentHTML('beforeend', '<flow-prompt-box-settings></flow-prompt-box-settings>')
              const panel = document.querySelector('flow-prompt-box-settings')!
              if (mode === 'toggle') {
                queueMicrotask(() => {
                  panel.innerHTML = '<flow-toggles aria-label="宽高比"><mat-button-toggle><button>crop_portrait<span>4:5</span></button></mat-button-toggle><mat-button-toggle><button id="ratio" aria-pressed="false">crop_portrait<span>3:4</span></button></mat-button-toggle></flow-toggles>'
                  locate('ratio', 220)
                })
              } else {
                panel.innerHTML = '<flow-aspect-ratio-menu><button id="picker" aria-label="宽高比：1:1">1:1</button></flow-aspect-ratio-menu>'
                locate('picker', 200)
              }
            })
          } else if (id === 'picker') {
            steps.push('比例菜单')
            document.body.insertAdjacentHTML('beforeend', '<div role="menu"><flow-menu-item><button id="ratio" role="menuitemradio">纵向 3:4</button></flow-menu-item></div>')
            locate('ratio', 220)
          } else if (id === 'ratio') {
            steps.push('3:4')
            document.querySelector('#ratio')!.setAttribute('aria-pressed', 'true')
            document.querySelector('[role="menu"]')?.remove()
          } else if (id === 'settings') {
            steps.push('收起')
            document.querySelector('flow-prompt-box-settings')!.remove()
          } else if (id === 'send') {
            expect(document.querySelector('textarea')!.value).toBe(prompt)
            expect(document.querySelector('form img')).toBeTruthy()
            document.querySelector('textarea')!.value = ''
            steps.push('提交')
          } else if (action.x !== 110) throw Error('误点 ' + action.x)
        }
        this.done = true
      },
    }
    const { site, document } = loadSite(FLOW_DRIVER.runtime,
      '<aside><button>图片</button></aside><flow-prompt-box><form><img src="' + url + '=s64-rw"><div><textarea></textarea><button>添加</button><button id="settings" class="settings-trigger-button">Nano Banana 2.1</button><button id="send">arrow_forward</button></div></form></flow-prompt-box>', bridge)
    const controls = new Map<number, string>()
    function locate(id: string, x: number) {
      controls.set(x, id)
      document.querySelector('#' + id)!.getBoundingClientRect = () => ({ left: x - 20, top: 0, width: 40, height: 40 } as DOMRect)
    }
    locate('settings', 150)
    locate('send', 350)
    document.elementFromPoint = () => document.querySelector('#send')
    const editor = await site.findEditor({}) as Element
    await site.applyConfig({ kind: 'image', modelLabel: 'Nano Banana 2.1', ratio: '3:4' }, editor)
    await site.attachInputs(editor, [{ flowRef: { cardUrl: url + '=s512-rw' } }])
    await site.submit(editor, prompt)
    expect(steps).toEqual(['展开', ...(mode === 'menu' ? ['比例菜单'] : []), '3:4', '收起', '填词', '提交'])
  })

  it.each([true, false])('Flow 点击回执超时时核对 1:1 的实际选中态：%s', async (selected) => {
    const clicks: number[] = []
    const bridge = {
      done: false, err: '',
      set need(raw: string) {
        const action = JSON.parse(raw)
        if (action.kind === 'click') {
          clicks.push(action.x)
          if (clicks.length === 1) {
            document.querySelector('#chip')!.setAttribute('aria-expanded', 'true')
            document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button id="ratio" role="menuitemradio" aria-label="比例 1 : 1">crop_square</button></div>')
          } else if (selected) document.querySelector('#ratio')!.setAttribute('aria-checked', 'true')
          this.err = 'mouseReleased: CDP Input.dispatchMouseEvent 响应超时'
        } else if (action.key === 'Escape') {
          document.querySelector('[role="menu"]')?.remove()
          document.querySelector('#chip')!.setAttribute('aria-expanded', 'false')
        }
        this.done = true
      },
    }
    const { site, document } = loadSite(FLOW_DRIVER.runtime,
      '<form><textarea></textarea><button>add</button><button id="chip">Nano Banana 2.1</button><button>生成</button></form>', bridge)
    const config = site.applyConfig({ kind: 'image', ratio: '1:1', resolution: '2K' }, document.querySelector('textarea')!)
    if (selected) await config
    else await expect(config).rejects.toThrow('响应超时')
    expect(clicks).toHaveLength(2)
  })

  it('豆包非 /rc_gen_image/ 地址与实际出图少于预期时仍回收全部已完成图片', async () => {
    const { site, document } = loadSite(DOUBAO_DRIVER.runtime, '<main></main><textarea></textarea>')
    const snap = site.snapshot()
    const reply = document.createElement('div')
    reply.dataset.testid = 'receive_message'
    const img = document.createElement('img')
    img.src = 'https://p3-sign.byteimg.com/custom-bucket/cat-one.png?sig=abc'
    Object.assign(img, { complete: true, naturalWidth: 1024, naturalHeight: 1024 })
    reply.append(img)
    document.querySelector('main')!.append(reply)
    const ctx = { ...baseCtx(), editor: document.querySelector('textarea') }
    const cfg = { kind: 'image', prompt: '画两张猫', count: 2 }
    let out = null
    for (let i = 0; i < 8 && !out; i++) out = await site.collect(cfg, snap, ctx)
    expect(out).toMatchObject({ status: 'ok', assets: [{ url: 'https://p3-sign.byteimg.com/custom-bucket/cat-one.png?sig=abc' }] })
  })

  it('元宝返回「当前版本过低」时带出 stale-bundle 恢复码，横向 4 图全部回收', async () => {
    const { site: staleSite, document: staleDoc } = loadSite(YUANBAO_DRIVER.runtime, '<main></main><div class="agent-chat__input-box"><div class="ql-editor" contenteditable="true"></div></div>')
    const staleSnap = staleSite.snapshot()
    staleDoc.querySelector('main')!.innerHTML = '<div class="agent-chat__list__item--ai"><div class="hyc-content-md">当前版本过低，已无法继续使用。</div></div>'
    const staleCtx = baseCtx()
    let staleOut = null
    for (let i = 0; i < 3 && !staleOut; i++) staleOut = await staleSite.collect({ kind: 'image', prompt: '小猫钓鱼' }, staleSnap, staleCtx)
    expect(staleOut).toMatchObject({ status: 'error', code: YUANBAO_STALE_BUNDLE_CODE })

    const { site, document } = loadSite(YUANBAO_SPEC, '<main></main><div class="agent-chat__input-box"><div class="ql-editor" contenteditable="true"></div></div>')
    const snap = site.snapshot()
    const turn = document.createElement('div')
    turn.className = 'agent-chat__list__item--ai'
    for (let i = 1; i <= 3; i++) {
      const pic = document.createElement('img')
      pic.src = `https://cdn.example/yuanbao/cat-${i}.png`
      Object.assign(pic, { complete: true, naturalWidth: 1024, naturalHeight: 1024 })
      turn.append(pic)
    }
    document.querySelector('main')!.append(turn)
    const ctx = baseCtx()
    let out = null
    for (let i = 0; i < 8 && !out; i++) out = await site.collect({ kind: 'image', count: 4, prompt: '小猫钓鱼' }, snap, ctx)
    expect(out).toMatchObject({ status: 'ok' })
    expect((out as unknown as { assets: unknown[] }).assets).toHaveLength(3)
  })

  it('Grok 未指定数量时按网页实际生成的全部图片回收', async () => {
    const { site, document } = loadSite(GROK_DRIVER.runtime, '<main></main><div class="tiptap ProseMirror" contenteditable="true"></div>')
    const snap = site.snapshot()
    const turn = document.createElement('div')
    turn.id = 'response-1'
    for (const n of [1, 2]) {
      const pic = document.createElement('img')
      pic.src = `https://assets.grok.com/out-${n}.png`
      Object.assign(pic, { complete: true, naturalWidth: 1024, naturalHeight: 1024 })
      turn.append(pic)
    }
    document.querySelector('main')!.append(turn)
    const ctx = baseCtx()
    let out = null
    for (let i = 0; i < 4 && !out; i++) out = await site.collect({ kind: 'image', count: 1, prompt: '画只猫' }, snap, ctx)
    expect(out).toMatchObject({ status: 'ok', assets: [{ url: 'https://assets.grok.com/out-1.png' }, { url: 'https://assets.grok.com/out-2.png' }] })
  })

  it('元宝参考图优先通过 chooseFiles 原生拦截上传按钮，不弹出系统文件选择框', async () => {
    const actions: Array<{ kind: string; files?: unknown[] }> = []
    const bridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        actions.push(action)
        if (action.kind === 'chooseFiles') {
          this.done = true
          return
        }
        this.done = true
      },
    }
    const { site, document } = loadSite(
      YUANBAO_DRIVER.runtime,
      '<div class="agent-chat__input-box"><div class="ql-editor" contenteditable="true"></div><button aria-label="添加图片">+</button></div>',
      bridge,
    )
    const editor = document.querySelector('.ql-editor')!
    await expect(site.attachInputs(editor, [{ name: 'ref.png', base64: 'cG5n' }])).resolves.toBeUndefined()
    expect(actions).toHaveLength(1)
    expect(actions[0]?.kind).toBe('chooseFiles')
  })

  it('ChatGPT 在图像模式草稿已有相同提示词时不二次输入，彻底杜绝双倍提示词', async () => {
    let typeCalls = 0
    const bridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        if (action.kind === 'type') typeCalls += 1
        this.done = true
      },
    }
    const { site, document } = loadSite(
      CHATGPT_DRIVER.runtime,
      '<form><div id="prompt-textarea" contenteditable="true">创建图像 请用图像生成功能绘制：变成短发美女</div><button data-testid="send-button">发送</button></form>',
      bridge,
    )
    const editor = document.querySelector('#prompt-textarea')!
    await site.applyConfig({ kind: 'image', ratio: '9:16', prompt: '请用图像生成功能绘制：变成短发美女' }, editor)
    expect(typeCalls).toBe(0)
  })

  it('Grok 通过输入斜杠 / 呼出命令面板点选「Image Create and edit images」切入生图（绝不点 + 按钮），并保留比例与提示词', async () => {
    const clicks: string[] = []
    const typed: string[] = []
    const bridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        if (action.kind === 'click') {
          const all = [...document.querySelectorAll('button, [role="option"]')].filter((el) => {
            const r = el.getBoundingClientRect()
            return Math.round(r.left + r.width / 2) === action.x
          })
          const hit = all[all.length - 1]
          if (hit) {
            clicks.push((hit.textContent || hit.getAttribute('aria-label') || '').trim())
            if (hit.id === 'grok-slash-img') {
              document.querySelector('.slash-popup')?.remove()
              document.querySelector('.ProseMirror')!.textContent = ''
              document.querySelector('form')!.insertAdjacentHTML('beforeend', '<button aria-label="Aspect ratio 9:16">9:16</button>')
            }
          }
        } else if (action.kind === 'type') {
          typed.push(action.text)
          const ed = document.querySelector('.ProseMirror')!
          ed.textContent += action.text
          if (action.text === '/') {
            document.body.insertAdjacentHTML('beforeend', '<div class="slash-popup" role="listbox"><div id="grok-slash-img" role="option" tabindex="0">Image Create and edit images</div><div id="grok-slash-vid" role="option" tabindex="0">Video Create videos</div></div>')
            document.querySelector('#grok-slash-img')!.getBoundingClientRect = () => ({ left: 260, top: 40, width: 160, height: 30, right: 420, bottom: 70 }) as DOMRect
          }
        } else if (action.kind === 'clear') {
          document.querySelector('.ProseMirror')!.textContent = ''
        }
        this.done = true
      },
    }
    const { site, document } = loadSite(
      GROK_DRIVER.runtime,
      '<form><div class="tiptap ProseMirror" contenteditable="true"></div><button id="grok-plus" aria-label="添加文件、技能和连接器">+</button></form>',
      bridge,
    )
    document.querySelector('#grok-plus')!.getBoundingClientRect = () => ({ left: 40, top: 40, width: 32, height: 32, right: 72, bottom: 72 }) as DOMRect
    await site.applyConfig({ kind: 'image', ratio: '9:16', prompt: '生成图片：变成短发美女' }, document.querySelector('.ProseMirror')!)
    expect(typed).toContain('/')
    expect(clicks).not.toContain('+')
    expect(clicks).toContain('Image Create and edit images')
    expect(document.querySelector('.ProseMirror')!.textContent).toBe('生成图片：变成短发美女')
  })

  it('Grok 首页通过「创建图像」建议胶囊与 Image options 级联菜单设置比例和张数', async () => {
    const picked: string[] = []
    const bridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        if (action.kind === 'click') {
          const all = [...document.querySelectorAll('button, [role^="menuitem"]')].filter((el) => {
            const r = el.getBoundingClientRect()
            return action.x >= r.left && action.x <= r.right && action.y >= r.top && action.y <= r.bottom
          })
          const hit = all[all.length - 1]
          if (hit) {
            picked.push((hit.textContent || hit.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim())
            if (hit.id === 'grok-suggest') {
              hit.remove()
              document.querySelector('form')!.insertAdjacentHTML('beforeend', '<button id="grok-opts" aria-label="Image options" aria-haspopup="menu"></button>')
              document.querySelector('#grok-opts')!.getBoundingClientRect = () => ({ left: 100, top: 40, width: 32, height: 32, right: 132, bottom: 72 }) as DOMRect
            } else if (hit.id === 'grok-opts') {
              document.body.insertAdjacentHTML('beforeend', '<div id="menu-root" role="menu"><div id="row-ratio" role="menuitem">Aspect ratio Auto</div><div id="row-count" role="menuitem">Counts Auto</div></div>')
              document.querySelector('#row-ratio')!.getBoundingClientRect = () => ({ left: 100, top: 90, width: 120, height: 30, right: 220, bottom: 120 }) as DOMRect
              document.querySelector('#row-count')!.getBoundingClientRect = () => ({ left: 100, top: 125, width: 120, height: 30, right: 220, bottom: 155 }) as DOMRect
            } else if (hit.id === 'row-ratio') {
              document.body.insertAdjacentHTML('beforeend', '<div id="menu-sub" role="menu"><div id="val-ratio" role="menuitem">9:16</div></div>')
              document.querySelector('#val-ratio')!.getBoundingClientRect = () => ({ left: 230, top: 90, width: 80, height: 30, right: 310, bottom: 120 }) as DOMRect
            } else if (hit.id === 'val-ratio') {
              document.querySelector('#row-ratio')!.textContent = 'Aspect ratio 9:16'
              document.querySelector('#menu-sub')?.remove()
            } else if (hit.id === 'row-count') {
              document.body.insertAdjacentHTML('beforeend', '<div id="menu-sub-c" role="menu"><div id="val-count" role="menuitem">×1</div></div>')
              document.querySelector('#val-count')!.getBoundingClientRect = () => ({ left: 230, top: 125, width: 80, height: 30, right: 310, bottom: 155 }) as DOMRect
            } else if (hit.id === 'val-count') {
              document.querySelector('#row-count')!.textContent = 'Counts ×1'
              document.querySelectorAll('[role="menu"]').forEach((m) => m.remove())
            }
          }
        } else if (action.kind === 'type') {
          document.querySelector('.ProseMirror')!.textContent += action.text
        } else if (action.kind === 'clear') {
          document.querySelector('.ProseMirror')!.textContent = ''
        }
        this.done = true
      },
    }
    const { site, document } = loadSite(
      GROK_DRIVER.runtime,
      '<form><div class="tiptap ProseMirror" contenteditable="true"></div></form><button id="grok-suggest" data-slot="composer-suggestion">创建图像</button>',
      bridge,
    )
    document.querySelector('#grok-suggest')!.getBoundingClientRect = () => ({ left: 40, top: 100, width: 80, height: 32, right: 120, bottom: 132 }) as DOMRect
    await site.applyConfig({ kind: 'image', ratio: '9:16', count: 1, prompt: '生成图片：变成短发美女' }, document.querySelector('.ProseMirror')!)
    expect(picked).toEqual(expect.arrayContaining(['创建图像', 'Image options', '9:16', '×1']))
    expect(document.querySelector('.ProseMirror')!.textContent).toBe('生成图片：变成短发美女')
  })

  it('Gemini 新版 Neon 界面只显示 + 按钮时也能点击 + 打开菜单进入制作图片', async () => {
    const bridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        if (action.kind === 'click') {
          if (Math.abs(action.x - 50) <= 5 && !document.querySelector('#gemini-img')) {
            document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button id="gemini-img" role="menuitemcheckbox">制作图片</button></div>')
          } else if (document.querySelector('#gemini-img')) {
            document.querySelector('[role="menu"]')?.remove()
            document.querySelector('form')!.insertAdjacentHTML('beforeend', '<button aria-label="取消选择制作图片">图片</button><button id="gemini-ratio">宽高比</button>')
            document.querySelector('#gemini-ratio')!.getBoundingClientRect = () => ({ left: 90, top: 20, width: 60, height: 30, right: 150, bottom: 50 }) as DOMRect
          } else if (Math.abs(action.x - 120) <= 5) {
            document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button id="gemini-916" role="menuitemradio">9:16</button></div>')
            document.querySelector('#gemini-916')!.getBoundingClientRect = () => ({ left: 90, top: 60, width: 60, height: 30, right: 150, bottom: 90 }) as DOMRect
          } else if (document.querySelector('#gemini-916')) {
            document.querySelector('#gemini-ratio')!.setAttribute('data-picked', '9:16')
            document.querySelector('[role="menu"]')?.remove()
          }
        } else if (action.kind === 'type') {
          document.querySelector('.ql-editor')!.textContent += action.text
        } else if (action.kind === 'clear') {
          document.querySelector('.ql-editor')!.textContent = ''
        }
        this.done = true
      },
    }
    const { site, document } = loadSite(
      GEMINI_DRIVER.runtime,
      '<form><rich-textarea><div class="ql-editor" contenteditable="true"></div></rich-textarea><button id="gemini-plus" aria-label="上传和工具">+</button></form>',
      bridge,
    )
    document.querySelector('#gemini-plus')!.getBoundingClientRect = () => ({ left: 30, top: 20, width: 40, height: 40, right: 70, bottom: 60 }) as DOMRect
    await site.applyConfig({ kind: 'image', ratio: '9:16', prompt: '请生成图片：变成短发美女' }, document.querySelector('.ql-editor')!)
    expect(document.querySelector('[aria-label="取消选择制作图片"]')).toBeTruthy()
    expect(document.querySelector('#gemini-ratio')!.getAttribute('data-picked')).toBe('9:16')
    expect(document.querySelector('.ql-editor')!.textContent).toBe('请生成图片：变成短发美女')
  })

  it('Gemini body 带 enable-mweb-header-mavatar 且 blob URL fetch 失败时，不误跳过结果图并回退 canvas 取回图片', async () => {
    const { site, document } = loadSite(GEMINI_DRIVER.runtime, '<form><rich-textarea><div class="ql-editor" contenteditable="true"></div></rich-textarea></form>')
    document.body.className = 'enable-mweb-header-mavatar'
    const origCreate = document.createElement.bind(document)
    ;(document as unknown as { createElement: (t: string) => unknown }).createElement = (tag: string) => {
      if (tag.toLowerCase() === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ({
            drawImage: () => {},
            getImageData: () => ({ data: new Uint8ClampedArray([10, 20, 30, 255, 200, 100, 50, 255, 10, 20, 30, 255, 10, 20, 30, 255, 255, 0, 0, 255]) }),
          }),
          toDataURL: () => 'data:image/png;base64,' + 'A'.repeat(4200),
        }
      }
      return origCreate(tag)
    }
    const snap = site.snapshot()
    const mr = origCreate('model-response')
    const outImg = origCreate('img')
    outImg.setAttribute('src', 'blob:https://gemini.google.com/gen-1')
    Object.assign(outImg, { complete: true, naturalWidth: 768, naturalHeight: 1376 })
    mr.append(outImg)
    document.body.append(mr)
    const ctx = baseCtx()
    let out = null
    for (let i = 0; i < 4 && !out; i++) out = await site.collect({ kind: 'image', count: 1, prompt: '生成图片' }, snap, ctx)
    expect(out).toMatchObject({ status: 'ok', assets: [{ url: 'blob:https://gemini.google.com/gen-1', width: 768, height: 1376 }] })
    expect((out as unknown as { assets: Array<{ dataUrl: string }> }).assets[0]?.dataUrl).toContain('data:image/png;base64,')
  })

  it.each(['chatgpt', 'doubao'])('%s 单选上传框逐张添加场景图和产品图，每次重新获取控件', async (siteId) => {
    const batches: string[][] = []
    const targets: Element[] = []
    const bridge = {
      done: false,
      fileTarget: null as Element | null,
      set need(raw: string) {
        const action = JSON.parse(raw)
        if (action.kind === 'files') {
          batches.push(action.files.map((f: { name: string }) => f.name))
          const input = this.fileTarget!
          targets.push(input)
          const preview = document.createElement('img')
          preview.setAttribute('src', 'blob:' + action.files[0].name)
          Object.assign(preview, { complete: true, naturalWidth: 80, naturalHeight: 80 })
          input.parentElement!.append(preview)
          input.replaceWith(input.cloneNode())
        }
        this.done = true
      },
    }
    const runtime = siteId === 'chatgpt' ? CHATGPT_DRIVER.runtime : WEB_CHANNEL_LEGACY_HELPERS + DOUBAO_DRIVER.runtime
    const { site, document } = loadSite(runtime, '<form><textarea id="prompt-textarea"></textarea><input type="file" accept="image/*"></form>', bridge)
    await site.attachInputs(document.querySelector('textarea')!, [{ name: 'scene.png' }, { name: 'product.png' }])
    expect(batches).toEqual([['scene.png'], ['product.png']])
    expect(new Set(targets).size).toBe(2)
    expect([...document.querySelectorAll('img')].map(img => img.src)).toEqual(['blob:scene.png', 'blob:product.png'])
  })

  it('单选上传框未出现图一的预览时，停止在图一并保留错误序号', async () => {
    const batches: string[][] = []
    const bridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        batches.push(action.files.map((file: { name: string }) => file.name))
        this.done = true
      },
    }
    const { site, document } = loadSite(CHATGPT_DRIVER.runtime,
      '<form><textarea id="prompt-textarea"></textarea><input type="file"></form>', bridge)
    await expect(site.attachInputs(document.querySelector('textarea')!,
      [{ name: 'scene.png' }, { name: 'product.png' }])).rejects.toThrow('参考图 1 未完成挂载')
    expect(batches).toEqual([['scene.png']])
  })

  it('多张参考图上传时跳过 multiple=false 的 input，优先选中 multiple=true 的图片上传控件', async () => {
    let selectedFiles = 0
    let targetId = ''
    const bridge = {
      done: false,
      fileTarget: null as Element | null,
      set need(raw: string) {
        const action = JSON.parse(raw)
        if (action.kind === 'files') {
          selectedFiles = action.files.length
          targetId = this.fileTarget?.id || ''
        }
        this.done = true
      },
    }
    const { site, document } = loadSite(
      CHATGPT_DRIVER.runtime,
      '<form><input id="single" type="file" accept="image/*"><input id="multi" type="file" multiple accept="image/*,video/*"><div id="prompt-textarea" contenteditable="true"></div></form>',
      bridge,
    )
    const editor = document.querySelector('#prompt-textarea')!
    await site.attachInputs(editor, [{ name: '1.png', base64: 'cG5n' }, { name: '2.png', base64: 'cG5n' }])
    expect(selectedFiles).toBe(2)
    expect(targetId).toBe('multi')
  })

  it('ChatGPT 首页同时存在侧栏 /images 链接和输入区 + 按钮时，优先点 + 菜单选创建图像', async () => {
    const clicked: string[] = []
    const bridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        if (action.kind === 'click') {
          const all = [...document.querySelectorAll('a, button, [role^="menuitem"]')].filter((el) => {
            const r = el.getBoundingClientRect()
            return action.x >= r.left && action.x <= r.right && action.y >= r.top && action.y <= r.bottom
          })
          const hit = all[all.length - 1]
          if (hit) {
            clicked.push(hit.id || hit.textContent?.trim() || '')
            if (hit.id === 'gpt-plus') {
              document.body.insertAdjacentHTML('beforeend', '<div class="contents"><div data-composer-overlay-floating-ui="true" class="composer-home-top-menu"><button id="gpt-create-img">创建图像\n可视化呈现任何内容</button></div></div>')
              document.querySelector('#gpt-create-img')!.getBoundingClientRect = () => ({ left: 260, top: 40, width: 100, height: 30, right: 360, bottom: 70 }) as DOMRect
            } else if (hit.id === 'gpt-create-img') {
              document.querySelector('[data-composer-overlay-floating-ui="true"]')?.parentElement?.remove()
              document.querySelector('#prompt-textarea')!.textContent = '创建图像'
            }
          }
        } else if (action.kind === 'type') {
          document.querySelector('#prompt-textarea')!.textContent += action.text
        } else if (action.kind === 'clear') {
          document.querySelector('#prompt-textarea')!.textContent = ''
        }
        this.done = true
      },
    }
    const { site, document } = loadSite(
      CHATGPT_DRIVER.runtime,
      '<nav><a id="nav-images" href="/images">图像</a></nav><form><div id="prompt-textarea" contenteditable="true"></div><button id="gpt-plus" data-testid="composer-plus-btn" aria-label="添加文件等">+</button></form>',
      bridge,
    )
    document.querySelector('#nav-images')!.getBoundingClientRect = () => ({ left: 10, top: 10, width: 60, height: 24, right: 70, bottom: 34 }) as DOMRect
    document.querySelector('#gpt-plus')!.getBoundingClientRect = () => ({ left: 120, top: 40, width: 32, height: 32, right: 152, bottom: 72 }) as DOMRect
    await site.applyConfig({ kind: 'image', ratio: '9:16', prompt: '请用图像生成功能绘制：变成短发美女' }, document.querySelector('#prompt-textarea')!)
    expect(clicked).toEqual(['gpt-plus', 'gpt-create-img'])
    expect(clicked).not.toContain('nav-images')
    expect(document.querySelector('#prompt-textarea')!.textContent).toContain('变成短发美女')
  })

  it('Grok 在复用当日 /c/ 会话时（dailyExpectedPath 已存在），不点「新建聊天」直接留在本会话生成', async () => {
    let clickedNew = false
    const bridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        if (action.kind === 'click' && action.x < 100) clickedNew = true
        if (action.kind === 'type') document.querySelector('.ProseMirror')!.textContent = action.text
        this.done = true
      },
    }
    const { site, document } = loadSite(
      `const dailyExpectedPath = '/c/today-grok';\n${GROK_DRIVER.runtime}`,
      '<aside><button id="new-g">新建聊天</button></aside><form><div class="tiptap ProseMirror" contenteditable="true"></div></form>',
      bridge,
    )
    document.querySelector('#new-g')!.getBoundingClientRect = () => ({ left: 10, top: 10, width: 60, height: 30, right: 70, bottom: 40 }) as DOMRect
    await expect(site.applyConfig({ kind: 'image', prompt: '生成图片：衣服改成玫红色' }, document.querySelector('.ProseMirror')!)).resolves.toBeUndefined()
    expect(clickedNew).toBe(false)
    expect(document.querySelector('.ProseMirror')!.textContent).toBe('生成图片：衣服改成玫红色')
  })

  it('元宝图生图只回收 AI 回复气泡中的生成图，绝不把用户气泡的参考图当成果或加到结果里', async () => {
    const { site, document } = loadSite(YUANBAO_SPEC, '<main><div class="agent-chat__input-box"><div class="ql-editor" contenteditable="true"></div></div></main>')
    const snap = site.snapshot()
    document.querySelector('main')!.insertAdjacentHTML('beforeend', `
      <div class="agent-chat__list__item--human"><img id="ref-pic" src="https://yb.example/ref-yellow.png"></div>
      <div class="agent-chat__list__item--ai"><div class="hyc-content-md">将上衣改为玫红色</div><img id="gen-pic" src="https://yb.example/gen-pink.png"></div>`)
    for (const img of document.querySelectorAll('#ref-pic, #gen-pic')) {
      Object.assign(img, { complete: true, naturalWidth: 1376, naturalHeight: 768 })
    }
    const ctx = baseCtx()
    let out = null
    for (let i = 0; i < 4 && !out; i += 1) {
      out = await site.collect({ kind: 'image', count: 1, prompt: '衣服改成玫红色' }, snap, ctx)
    }
    expect(out).toMatchObject({ status: 'ok' })
    const assets = (out as unknown as { assets: Array<{ url: string }> }).assets
    expect(assets).toHaveLength(1)
    expect(assets[0]?.url).toBe('https://yb.example/gen-pink.png')
  })

  it('ChatGPT 输入提示词后发送按钮短暂处于禁用态时，轻敲激活并成功点击提交而不误报未找到发送按钮', async () => {
    let clickedSend = false
    let nudged = false
    const bridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        if (action.kind === 'key' && action.key === 'Backspace') {
          nudged = true
          document.querySelector('#gpt-send')!.removeAttribute('disabled')
        }
        if (action.kind === 'click') clickedSend = true
        this.done = true
      },
    }
    const { site, document } = loadSite(
      CHATGPT_DRIVER.runtime,
      '<form><div id="prompt-textarea" contenteditable="true">创建图像 请用图像生成功能绘制：小猫钓鱼</div><button id="gpt-send" aria-label="发送" disabled></button></form>',
      bridge,
    )
    const editor = document.querySelector('#prompt-textarea')!
    const submitRes = await site.submit(editor, '请用图像生成功能绘制：小猫钓鱼', { kind: 'image', inputs: [] })
    expect(nudged).toBe(true)
    expect(clickedSend).toBe(true)
    expect(submitRes).toMatchObject({ btn: '发送', nativeClicked: true })
  })

  it('Gemini 结果图为 blob 预览时，原生触发「下载完整尺寸的图片」接管原图并在失败时平滑回退', async () => {
    const actions: string[] = []
    let failDownload = false
    const bridge = {
      done: false,
      err: '',
      reply: null as string | null,
      set need(raw: string) {
        const action = JSON.parse(raw)
        actions.push(action.kind)
        if (action.kind === 'downloadTake') {
          this.err = failDownload ? '没有收到文件' : ''
          this.reply = failDownload ? null : 'dl-1'
        } else {
          this.err = ''
          this.reply = null
        }
        this.done = true
      },
    }
    const { site, document } = loadSite(
      GEMINI_DRIVER.runtime,
      '<main><model-response>旧回答</model-response></main><rich-textarea><div class="ql-editor" contenteditable="true"></div></rich-textarea>',
      bridge,
    )
    const snap = site.snapshot()
    document.querySelector('main')!.insertAdjacentHTML('beforeend', `
      <model-response><generated-image>
        <img id="gem-img" src="blob:https://gemini.google.com/preview-1">
        <button id="gem-dl" aria-label="下载完整尺寸的图片"></button>
      </generated-image></model-response>`)
    Object.assign(document.querySelector('#gem-img')!, { complete: true, naturalWidth: 768, naturalHeight: 1376 })
    const ctx = baseCtx()
    let out = null
    for (let i = 0; i < 3 && !out; i += 1) {
      out = await site.collect({ kind: 'image', count: 1, prompt: '画只猫' }, snap, ctx)
    }
    expect(out).toMatchObject({ status: 'ok', assets: [{ nativeFile: 'dl-1', url: 'blob:https://gemini.google.com/preview-1' }] })
    expect(actions).toEqual(['move', 'downloadArm', 'click', 'downloadTake'])

    failDownload = true
    document.querySelector('#gem-img')!.setAttribute('src', 'https://lh3.googleusercontent.com/fallback=s512')
    const outFallback = await site.collect({ kind: 'image', count: 1, prompt: '画只猫' }, snap, baseCtx())
    expect(outFallback).toBeNull()
  })

  it('元宝结果图优先走卡片原生下载按钮，无按钮时点开大图灯箱取原图并自动关闭灯箱', async () => {
    const actions: string[] = []
    const cardBridge = {
      done: false,
      err: '',
      reply: null as string | null,
      set need(raw: string) {
        const action = JSON.parse(raw)
        actions.push(action.kind)
        if (action.kind === 'downloadTake') {
          this.err = ''
          this.reply = 'dl-1'
        } else {
          this.err = ''
          this.reply = null
        }
        this.done = true
      },
    }
    const cardPage = loadSite(
      YUANBAO_DRIVER.runtime,
      '<main><div class="agent-chat__input-box"><div class="ql-editor" contenteditable="true"></div></div></main>',
      cardBridge,
    )
    const snap1 = cardPage.site.snapshot()
    cardPage.document.querySelector('main')!.insertAdjacentHTML('beforeend', `
      <div class="agent-chat__list__item--ai"><div class="yb-card">
        <img id="yb-thumb-1" src="https://yb.example/thumb1.png">
        <button id="yb-dl-1" aria-label="下载"></button>
      </div></div>`)
    Object.assign(cardPage.document.querySelector('#yb-thumb-1')!, { complete: true, naturalWidth: 480, naturalHeight: 270 })
    const ctx1 = baseCtx()
    let out1 = null
    for (let i = 0; i < 3 && !out1; i += 1) {
      out1 = await cardPage.site.collect({ kind: 'image', count: 1, prompt: '画图' }, snap1, ctx1)
    }
    expect(out1).toMatchObject({ status: 'ok', assets: [{ nativeFile: 'dl-1', url: 'https://yb.example/thumb1.png' }] })
    expect(actions).toEqual(['move', 'downloadArm', 'click', 'downloadTake'])

    let viewerOpened = false
    let viewerClosed = false
    const lbBridge = {
      done: false,
      err: '',
      reply: null as string | null,
      set need(raw: string) {
        const action = JSON.parse(raw)
        if (action.kind === 'click' && !viewerOpened && action.y < 120) {
          viewerOpened = true
          lbPage.document.body.insertAdjacentHTML('beforeend', `
            <div class="t-image-viewer" role="dialog">
              <img id="yb-full-2" src="https://yb.example/full-1920.png">
              <button id="yb-close-2" aria-label="关闭"></button>
            </div>`)
          const viewer = lbPage.document.querySelector('.t-image-viewer')!
          viewer.getBoundingClientRect = () => ({ left: 0, top: 200, right: 1000, bottom: 900, width: 1000, height: 700 }) as DOMRect
          lbPage.document.querySelector('#yb-close-2')!.getBoundingClientRect = () => ({ left: 940, top: 210, right: 980, bottom: 250, width: 40, height: 40 }) as DOMRect
          Object.assign(lbPage.document.querySelector('#yb-full-2')!, { complete: true, naturalWidth: 1920, naturalHeight: 1080 })
        } else if (action.kind === 'click' && viewerOpened && action.x >= 900) {
          viewerClosed = true
          lbPage.document.querySelector('.t-image-viewer')?.remove()
        } else if (action.kind === 'key' && action.key === 'Escape') {
          viewerClosed = true
          lbPage.document.querySelector('.t-image-viewer')?.remove()
        }
        this.err = ''
        this.reply = null
        this.done = true
      },
    }
    const lbPage = loadSite(
      YUANBAO_DRIVER.runtime,
      '<main><div class="agent-chat__input-box"><div class="ql-editor" contenteditable="true"></div></div></main>',
      lbBridge,
    )
    const snap2 = lbPage.site.snapshot()
    lbPage.document.querySelector('main')!.insertAdjacentHTML('beforeend', `
      <div class="agent-chat__list__item--ai"><div class="yb-card">
        <img id="yb-thumb-2" src="https://yb.example/thumb2.png">
      </div></div>`)
    const thumb2 = lbPage.document.querySelector('#yb-thumb-2')!
    thumb2.getBoundingClientRect = () => ({ left: 20, top: 20, right: 220, bottom: 100, width: 200, height: 80 }) as DOMRect
    Object.assign(thumb2, { complete: true, naturalWidth: 480, naturalHeight: 270 })
    const ctx2 = baseCtx()
    let out2 = null
    for (let i = 0; i < 3 && !out2; i += 1) {
      out2 = await lbPage.site.collect({ kind: 'image', count: 1, prompt: '画图' }, snap2, ctx2)
    }
    expect(viewerOpened).toBe(true)
    expect(viewerClosed).toBe(true)
    expect(out2).toMatchObject({ status: 'ok', assets: [{ url: 'https://yb.example/full-1920.png', width: 1920, height: 1080 }] })
  })

  it('ChatGPT 创建图像菜单显示「还可生成 0 张图像」时立刻报额度用完，且生图后支持「下载此图像」原生接管原图', async () => {
    const quotaBridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        if (action.kind === 'click' && action.x < 200) {
          quotaPage.document.body.insertAdjacentHTML(
            'beforeend',
            '<div data-composer-overlay-floating-ui="true"><button id="gpt-quota-zero">创建图像 20:51 前还可生成 0 张图像</button></div>',
          )
        }
        this.done = true
      },
    }
    const quotaPage = loadSite(
      CHATGPT_DRIVER.runtime,
      '<form><div id="prompt-textarea" contenteditable="true"></div><button id="gpt-plus" data-testid="composer-plus-btn" aria-label="添加文件等">+</button></form>',
      quotaBridge,
    )
    quotaPage.document.querySelector('#gpt-plus')!.getBoundingClientRect = () => ({ left: 50, top: 40, width: 32, height: 32, right: 82, bottom: 72 }) as DOMRect
    await expect(
      quotaPage.site.applyConfig({ kind: 'image', prompt: '画只小猫' }, quotaPage.document.querySelector('#prompt-textarea')!),
    ).rejects.toThrow(/额度已用完.*20:51 前还可生成 0 张图像/)

    const dlActions: string[] = []
    const dlBridge = {
      done: false,
      err: '',
      reply: null as string | null,
      set need(raw: string) {
        const action = JSON.parse(raw)
        dlActions.push(action.kind)
        if (action.kind === 'downloadTake') {
          this.err = ''
          this.reply = 'dl-1'
        } else {
          this.err = ''
          this.reply = null
        }
        this.done = true
      },
    }
    const dlPage = loadSite(
      CHATGPT_DRIVER.runtime,
      '<main><article><div data-message-author-role="assistant">旧回答</div></article></main><form><div id="prompt-textarea" contenteditable="true"></div></form>',
      dlBridge,
    )
    const snap = dlPage.site.snapshot()
    dlPage.document.querySelector('main')!.insertAdjacentHTML('beforeend', `
      <article>
        <div data-message-author-role="assistant">
          <img id="gpt-img" src="https://files.oaiusercontent.com/gen-1.png">
          <button id="gpt-dl" aria-label="下载此图像"></button>
        </div>
      </article>`)
    Object.assign(dlPage.document.querySelector('#gpt-img')!, { complete: true, naturalWidth: 1024, naturalHeight: 1536 })
    const ctx = baseCtx()
    let out = null
    for (let i = 0; i < 3 && !out; i += 1) {
      out = await dlPage.site.collect({ kind: 'image', count: 1, prompt: '画只小猫' }, snap, ctx)
    }
    expect(out).toMatchObject({ status: 'ok', assets: [{ nativeFile: 'dl-1', url: 'https://files.oaiusercontent.com/gen-1.png' }] })
    expect(dlActions).toEqual(['move', 'downloadArm', 'click', 'downloadTake'])
  })

  it('Grok 出图处于加载态或渐进去噪替换图片时等待完全清晰稳定再回收，绝不拉取噪点过渡图', async () => {
    let sleepTicks = 0
    const { site, document } = loadSite(
      GROK_DRIVER.runtime,
      '<main></main><div class="tiptap ProseMirror" contenteditable="true"></div>',
      undefined,
      () => {
        sleepTicks += 1
        if (sleepTicks === 3) {
          const img = document.querySelector('#grok-prog')!
          img.setAttribute('src', 'https://assets.grok.com/final-crisp.png')
        }
      },
    )
    const snap = site.snapshot()
    document.querySelector('main')!.insertAdjacentHTML(
      'beforeend',
      '<div id="response-1"><div data-testid="assistant-message"><div id="grok-wrap" class="animate-pulse"><img id="grok-prog" src="data:image/jpeg;base64,noisypreview"></div></div></div>',
    )
    Object.assign(document.querySelector('#grok-prog')!, { complete: true, naturalWidth: 1280, naturalHeight: 720 })
    const ctx = baseCtx()
    for (let i = 0; i < 3; i += 1) {
      expect(await site.collect({ kind: 'image', count: 1, prompt: '生成图' }, snap, ctx)).toBeNull()
    }
    document.querySelector('#grok-wrap')!.className = 'done'
    let out = null
    for (let i = 0; i < 4 && !out; i += 1) {
      out = await site.collect({ kind: 'image', count: 1, prompt: '生成图' }, snap, ctx)
    }
    expect(out).toMatchObject({ status: 'ok', assets: [{ url: 'https://assets.grok.com/final-crisp.png', width: 1280, height: 720 }] })
  })

  it('豆包多行提示词存在右上角展开按钮与快速下拉时，仍精准点中发送按钮并提交成功', async () => {
    const prompt = '你是创作助手。请直接完成这个请求。\n\n写一个小乌龟的故事'
    const clicked: string[] = []
    const html = `
      <div class="chat-input-container" data-testid="chat_input_container">
        <textarea></textarea>
        <button id="expand-btn" aria-label="展开"></button>
        <button id="chat-tab" aria-pressed="true">对话</button>
        <button id="project-tab">项目</button>
        <button id="img-tab">图片生成</button>
        <button id="fast-btn">快速</button>
        <button id="flow-end-msg-send" data-testid="chat_input_send_button" aria-label="发送"></button>
      </div>`
    const bridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        if (action.kind === 'click') {
          const hit = (document as unknown as { elementFromPoint: (x: number, y: number) => Element | null }).elementFromPoint(action.x, action.y)
          if (hit) {
            clicked.push(hit.id || hit.textContent || '')
            if (hit.id === 'flow-end-msg-send') {
              ;(document.querySelector('textarea') as HTMLTextAreaElement).value = ''
              document.body.insertAdjacentHTML('beforeend', '<div data-testid="send_message"></div>')
            }
          }
        }
        bridge.done = true
      },
    }
    const { site, document } = loadSite(WEB_CHANNEL_LEGACY_HELPERS + DOUBAO_DRIVER.runtime, html, bridge)
    const rects: Record<string, { left: number; top: number; width: number; height: number }> = {
      expand: { left: 480, top: 10, width: 32, height: 32 },
      chat: { left: 40, top: 80, width: 50, height: 28 },
      project: { left: 100, top: 80, width: 50, height: 28 },
      img: { left: 160, top: 80, width: 64, height: 28 },
      fast: { left: 420, top: 80, width: 48, height: 28 },
      send: { left: 472, top: 80, width: 32, height: 32 },
    }
    const setRect = (sel: string, r: { left: number; top: number; width: number; height: number }) => {
      const el = document.querySelector(sel) as HTMLElement & { scrollIntoView?: () => void }
      el.getBoundingClientRect = () => ({ ...r, right: r.left + r.width, bottom: r.top + r.height } as DOMRect)
      el.scrollIntoView = () => {}
    }
    setRect('#expand-btn', rects.expand)
    setRect('#chat-tab', rects.chat)
    setRect('#project-tab', rects.project)
    setRect('#img-tab', rects.img)
    setRect('#fast-btn', rects.fast)
    setRect('#flow-end-msg-send', rects.send)
    Object.assign(document, {
      elementFromPoint: (x: number, y: number) => {
        for (const el of document.querySelectorAll('button')) {
          const r = el.getBoundingClientRect()
          if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return el
        }
        return null
      },
    })
    const cfg = { kind: 'chat', prompt }
    const editor = await site.findEditor(cfg) as HTMLTextAreaElement
    editor.dispatchEvent = () => true
    await site.applyConfig(cfg, editor)
    expect((editor as HTMLTextAreaElement).value).toBe(prompt)
    const info = await site.submit(editor as Element, prompt, cfg)
    expect(clicked).toEqual(['flow-end-msg-send'])
    expect((editor as HTMLTextAreaElement).value).toBe('')
    expect(info).toMatchObject({ topHit: 'self' })
  })

  it('ChatGPT 对话请求会先退出图像模式，且图文混排带尾随空块时完整提取正文', async () => {
    const clicks: string[] = []
    const bridge = {
      done: false,
      set need(raw: string) {
        const action = JSON.parse(raw)
        if (action.kind === 'click') {
          const exitBtn = document.querySelector('#exit-img') as HTMLElement | null
          if (exitBtn) {
            clicks.push('exit-img')
            exitBtn.remove()
            document.querySelector('#prompt-textarea')!.textContent = ''
          }
        }
        if (action.kind === 'type') {
          const ed = document.querySelector('#prompt-textarea')!
          ed.textContent = String(ed.textContent || '') + action.text
        }
        this.done = true
      },
    }
    const { site, document } = loadSite(
      CHATGPT_DRIVER.runtime,
      '<main><article><div data-message-author-role="assistant"><div class="markdown">旧对话</div></div></article></main><form><button id="exit-img" aria-label="移除图像">创建图像</button><div id="prompt-textarea" contenteditable="true">创建图像</div></form>',
      bridge,
    )
    const editor = await site.findEditor()
    await site.applyConfig({ kind: 'chat', prompt: '写一个小乌龟的故事' }, editor as Element)
    expect(clicks).toEqual(['exit-img'])
    expect(document.querySelector('#exit-img')).toBeNull()
    expect(document.querySelector('#prompt-textarea')!.textContent).toContain('写一个小乌龟的故事')

    const snap = site.snapshot()
    document.querySelector('main')!.insertAdjacentHTML('beforeend', `
      <article>
        <div data-message-author-role="assistant">
          <img src="https://files.oaiusercontent.com/turtle.png">
          <div class="markdown">小乌龟乐乐的冒险\n\n从前，在一片美丽的大森林里，住着一只可爱的小乌龟，名字叫乐乐。</div>
        </div>
        <div data-message-author-role="assistant"><div class="markdown"></div></div>
      </article>`)
    const ctx = { ...baseCtx(), editor }
    let out = null
    for (let i = 0; i < 4 && !out; i += 1) {
      out = await site.collect({ kind: 'chat', prompt: '写一个小乌龟的故事' }, snap, ctx)
    }
    expect(out?.status).toBe('ok')
    expect(out?.text).toContain('小乌龟乐乐的冒险')
    expect(out?.text).toContain('名字叫乐乐')
  })

  it('ChatGPT 回复改用 section[data-turn="assistant"] 或打开右侧 Canvas 文档编辑器时仍准确提取正文', async () => {
    const { site, document } = loadSite(
      CHATGPT_DRIVER.runtime,
      '<main><article><div data-message-author-role="assistant"><div class="markdown">旧对话</div></div></article></main><form><div id="prompt-textarea" contenteditable="true"></div></form>',
    )
    const snap = site.snapshot()
    document.querySelector('main')!.insertAdjacentHTML('beforeend', `
      <section data-testid="conversation-turn-2" data-turn="assistant">
        <div class="prose markdown-new">森林里的比赛开始了，小乌龟乐乐一步一步往前爬。</div>
      </section>`)
    const ctx = { ...baseCtx(), editor: document.querySelector('#prompt-textarea') }
    let out = null
    for (let i = 0; i < 4 && !out; i += 1) {
      out = await site.collect({ kind: 'chat', prompt: '写故事' }, snap, ctx)
    }
    expect(out?.status).toBe('ok')
    expect(out?.text).toContain('森林里的比赛开始了')

    const canvasCtx = { ...baseCtx(), editor: document.querySelector('#prompt-textarea') }
    document.querySelector('[data-turn="assistant"]')!.remove()
    document.body.insertAdjacentHTML('beforeend', '<div data-testid="canvas-editor"><div class="ProseMirror"><p>最终还是乐乐先冲过终点。</p></div></div>')
    let canvasOut = null
    for (let i = 0; i < 6 && !canvasOut; i += 1) {
      canvasOut = await site.collect({ kind: 'chat', prompt: '写故事' }, snap, canvasCtx)
    }
    expect(canvasOut?.status).toBe('ok')
    expect(canvasOut?.text).toContain('最终还是乐乐先冲过终点')
  })

  it('ChatGPT 首页直接出词且DOM无助手角色与markdown类名（A=0/0）时，剔除回显提示词并提取完整回答', async () => {
    const { site, document } = loadSite(
      CHATGPT_DRIVER.runtime,
      '<main><div>今天想聊点什么？</div></main><form><div id="prompt-textarea" contenteditable="true"></div></form>',
    )
    const prompt = '你是创作助手。请直接完成这个请求。\n\n写一个小乌龟的故事'
    const snap = site.snapshot()
    document.querySelector('main')!.innerHTML = `
      <div>你说：</div>
      <div>你是创作助手。请直接完成这个请求。</div>
      <div>写一个小乌龟的故事</div>
      <div>ChatGPT 说：</div>
      <div><p>小乌龟乐乐住在森林边缘的小河旁。</p><p>虽然走得慢，它却一步步最先到达终点。</p></div>`
    const ctx = { ...baseCtx(), editor: document.querySelector('#prompt-textarea') }
    let out = null
    for (let i = 0; i < 6 && !out; i += 1) {
      out = await site.collect({ kind: 'chat', prompt }, snap, ctx)
    }
    expect(out?.status).toBe('ok')
    expect(out?.text).toContain('小乌龟乐乐住在森林边缘的小河旁')
    expect(out?.text).toContain('一步步最先到达终点')
    expect(out?.text).not.toContain('你是创作助手')
    expect(out?.text).not.toContain('你说')
  })

  it('ChatGPT 虚拟列表裁剪导致助手节点数量未增且末尾为空壳时，回扫近三条并提取新正文', async () => {
    const { site, document } = loadSite(
      CHATGPT_DRIVER.runtime,
      '<main><article><div data-message-author-role="assistant"><div class="markdown">第一轮回答</div></div></article><article><div data-message-author-role="assistant"><div class="markdown">第二轮回答</div></div></article></main><form><div id="prompt-textarea" contenteditable="true"></div></form>',
    )
    const snap = site.snapshot()
    const main = document.querySelector('main')!
    main.innerHTML = `
      <article><div data-message-author-role="assistant"><div class="markdown">全新创作的小乌龟故事正文</div></div></article>
      <article><div data-message-author-role="assistant"><div class="markdown"></div></div></article>`
    const ctx = { ...baseCtx(), editor: document.querySelector('#prompt-textarea') }
    let out = null
    for (let i = 0; i < 4 && !out; i += 1) {
      out = await site.collect({ kind: 'chat', prompt: '写故事' }, snap, ctx)
    }
    expect(out).toEqual({ status: 'ok', text: '全新创作的小乌龟故事正文' })
  })
})
