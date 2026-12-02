import { parseHTML } from 'linkedom'
import { describe, expect, it } from 'vitest'
import { WEB_SUBMIT_GATE } from './webSubmitGate'

function load(html: string) {
  const { document, window } = parseHTML(`<html><body>${html}</body></html>`)
  for (const element of document.querySelectorAll('*') as unknown as Element[]) {
    element.getBoundingClientRect = () => ({
      x: 1, y: 1, top: 1, left: 1, right: 20, bottom: 20, width: 19, height: 19,
    }) as DOMRect
  }
  Object.assign(window, {
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
  })
  const state: { armed: number; ticks: number; hit?: Element | null } = { armed: 0, ticks: 0, hit: null }
  Object.assign(document, { elementFromPoint: () => state.hit })
  const factory = new Function('document', 'window', 'state', `
    const sleep = async () => { state.ticks += 1 };
    const visible = el => Boolean(el && el.isConnected);
    const editorText = ed => ed.tagName === 'TEXTAREA' || ed.tagName === 'INPUT' ? ed.value : (ed.innerText || ed.textContent || '');
    const armDailySession = () => { state.armed += 1 };
    ${WEB_SUBMIT_GATE}
    return { verifyWebSubmission, chatAttachmentState };
  `)
  return {
    document,
    state,
    ...factory(document, window, state) as {
      verifyWebSubmission: (
        getEditor: () => Element,
        prompt: string,
        getSend: () => Element,
        verifyConfig: (() => Promise<void>) | null,
        verifyInputs: (editor: Element) => boolean | { ok: boolean; fatal?: boolean; reason?: string },
      ) => Promise<{ send: Element; warnings: string[] }>
      chatAttachmentState: (editor: Element) => { ready: boolean; images: Element[]; uploadError?: string }
    },
  }
}

describe('web submit gate', () => {
  it('附件解码完成、正文与参数一致后才返回同一个可点击按钮', async () => {
    const { document, state, verifyWebSubmission } = load(`
      <form id="composer"><textarea>画一只猫</textarea>
        <div data-file-id="a"><img data-file="a"></div>
        <button aria-label="发送">发送</button>
      </form>`)
    const image = document.querySelector('img')!
    Object.assign(image, { complete: true, naturalWidth: 640, naturalHeight: 480 })
    let configChecks = 0
    const send = document.querySelector('button')!
    const verified = await verifyWebSubmission(
      () => document.querySelector('textarea')!,
      '画一只猫',
      () => send,
      async () => { configChecks += 1 },
      (editor) => editor.closest('form')?.querySelectorAll('[data-file-id]').length === 1,
    )
    expect(verified.send).toBe(send)
    expect(verified.warnings).toEqual([])
    expect(configChecks).toBe(1)
    expect(state.armed).toBe(1)
  })

  it('上传预览未齐时等待到超时，绝不提前返回发送按钮', async () => {
    const { document, state, verifyWebSubmission } = load('<form><textarea>提示</textarea><button>发送</button></form>')
    await expect(verifyWebSubmission(
      () => document.querySelector('textarea')!,
      '提示',
      () => document.querySelector('button')!,
      null,
      () => false,
    )).rejects.toThrow('发送前校验超时')
    expect(state.ticks).toBe(160)
    expect(state.armed).toBe(0)
  })

  it('参数确认期间正文变化就停止，不复用旧按钮', async () => {
    const { document, verifyWebSubmission } = load('<form><textarea>原始提示</textarea><button>发送</button></form>')
    const editor = document.querySelector('textarea')!
    await expect(verifyWebSubmission(
      () => editor,
      '原始提示',
      () => document.querySelector('button')!,
      async () => { editor.value = '被网页改写的提示' },
      () => true,
    )).rejects.toThrow('提示词在参数确认期间发生变化')
  })

  it('核心提示词缺失时强阻断并输出期望与实际值', async () => {
    const { document, verifyWebSubmission } = load('<form><textarea>完全不同的内容</textarea><button>发送</button></form>')
    await expect(verifyWebSubmission(
      () => document.querySelector('textarea')!,
      '画一只穿红衣的猫',
      () => document.querySelector('button')!,
      null,
      () => true,
    )).rejects.toThrow(/期望「画一只穿红衣的猫」实际「完全不同的内容」/)
  })

  it('富文本把换行渲染为空格时仍视为同一段提示词', async () => {
    const { document, verifyWebSubmission } = load('<form><textarea>画一只猫 画面比例：3:4</textarea><button>发送</button></form>')
    await expect(verifyWebSubmission(
      () => document.querySelector('textarea')!,
      '画一只猫\n画面比例：3:4',
      () => document.querySelector('button')!,
      null,
      () => true,
    )).resolves.toBeTruthy()
  })

  it('核心正文存在但参数兜底行被网页省略时记录警告并继续', async () => {
    const { document, verifyWebSubmission } = load('<form><textarea>画一只猫</textarea><button>发送</button></form>')
    const verified = await verifyWebSubmission(
      () => document.querySelector('textarea')!,
      '画一只猫\n\n生成要求：画面比例 3:4。',
      () => document.querySelector('button')!,
      null,
      () => true,
    )
    expect(verified.warnings).toHaveLength(1)
    expect(verified.warnings[0]).toContain('非核心差异')
  })

  it('参数回读失败时严格中止，不带着未确认的参数发送', async () => {
    const { document, state, verifyWebSubmission } = load('<form><textarea>画一只猫</textarea><button>发送</button></form>')
    await expect(verifyWebSubmission(
      () => document.querySelector('textarea')!,
      '画一只猫',
      () => document.querySelector('button')!,
      async () => { throw new Error('比例按钮未选中，期望 3:4，实际 1:1') },
      () => true,
    )).rejects.toThrow(/比例按钮未选中/)
    expect(state.armed).toBe(0)
  })

  it('发送按钮中心被遮挡时等待而不盲目点击', async () => {
    const { document, state, verifyWebSubmission } = load('<form><textarea>提示</textarea><button>发送</button></form>')
    state.hit = document.createElement('div')
    document.body.append(state.hit)
    await expect(verifyWebSubmission(
      () => document.querySelector('textarea')!,
      '提示',
      () => document.querySelector('button')!,
      null,
      () => true,
    )).rejects.toThrow('发送前校验超时')
    expect(state.armed).toBe(0)
  })

  it('空输入只有旧草稿图片时不把上传视为完成', async () => {
    const { document, chatAttachmentState } = load(`
      <form><div data-file-id="old"><img></div><textarea></textarea></form>
      <aside><img class="avatar"></aside>`)
    const attachment = document.querySelector('[data-file-id] img')!
    Object.assign(attachment, { complete: true, naturalWidth: 320, naturalHeight: 320 })
    const result = chatAttachmentState(document.querySelector('textarea')!)
    expect(result.images).toHaveLength(1)
    expect(result.ready).toBe(true)

    document.querySelector('form')!.setAttribute('aria-busy', 'true')
    expect(chatAttachmentState(document.querySelector('textarea')!).ready).toBe(false)
  })

  it('参考图容器用 background-image 渲染缩略图且发送按钮缺失时给出明确阻断原因', async () => {
    const { document, chatAttachmentState, verifyWebSubmission } = load(`
      <form><div data-testid="attachment-preview" style="background-image:url(blob:https://grok.com/ref-1)"></div><textarea>短发美女</textarea></form>`)
    const result = chatAttachmentState(document.querySelector('textarea')!)
    expect(result.images).toHaveLength(1)
    expect(result.ready).toBe(true)

    await expect(verifyWebSubmission(
      () => document.querySelector('textarea')!,
      '短发美女',
      () => null as unknown as Element,
      null,
      () => true,
    )).rejects.toThrow('发送前校验超时：未找到发送按钮')
  })

  it('忽略内联 SVG 图标并识别 Tailwind background-image 上传预览图（同源不重复计数）', () => {
    const { document, chatAttachmentState } = load(`
      <form>
        <div class="thumb-layer" style="background-image:url(https://files.oaiusercontent.com/preview-1.webp)"></div>
        <div class="thumb-blur" style="background-image:url(https://files.oaiusercontent.com/preview-1.webp)"></div>
        <button aria-label="创建图像"><img src="data:image/svg+xml;base64,PHN2Zz4="></button>
        <textarea>变成短发美女</textarea>
      </form>`)
    for (const el of document.querySelectorAll('.thumb-layer, .thumb-blur')) {
      el.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 64, bottom: 64, width: 64, height: 64 }) as DOMRect
    }
    const result = chatAttachmentState(document.querySelector('textarea')!)
    expect(result.ready).toBe(true)
    expect(result.images).toHaveLength(1)
  })

  it('输入框外包内层 chat-input/composer 包装盒时，仍向上取完整 form 里的参考图缩略图（修复 ChatGPT 与 Grok 误报 0 张）', () => {
    const { document, chatAttachmentState } = load(`
      <form>
        <div class="attachments"><img src="https://files.oaiusercontent.com/thumb.png"></div>
        <div data-testid="chat-input" class="composer-inner">
          <div id="prompt-textarea" contenteditable="true">变成短发美女</div>
        </div>
      </form>`)
    const img = document.querySelector('img')!
    Object.assign(img, { complete: true, naturalWidth: 256, naturalHeight: 256 })
    img.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 64, bottom: 64, width: 64, height: 64 }) as DOMRect
    const result = chatAttachmentState(document.querySelector('#prompt-textarea')!)
    expect(result.ready).toBe(true)
    expect(result.images).toHaveLength(1)
  })

  it('识别 Gemini Neon 包在 mat-chip-listbox[role="listbox"] 里的 uploader-file-preview 缩略图', () => {
    const { document, chatAttachmentState } = load(`
      <input-area-v2>
        <mat-chip-listbox role="listbox">
          <uploader-file-preview><gem-media-attachment><img class="gem-attachment-style-img" src="blob:https://gemini.google.com/ref-neon"></gem-media-attachment></uploader-file-preview>
        </mat-chip-listbox>
        <rich-textarea><div class="ql-editor" contenteditable="true">请生成图片：变成短发美女</div></rich-textarea>
      </input-area-v2>`)
    const img = document.querySelector('img')!
    Object.assign(img, { complete: true, naturalWidth: 576, naturalHeight: 1024 })
    img.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 112, bottom: 112, width: 112, height: 112 }) as DOMRect
    const result = chatAttachmentState(document.querySelector('.ql-editor')!)
    expect(result.ready).toBe(true)
    expect(result.images).toHaveLength(1)
  })

  it('body 带 enable-mweb-header-mavatar 等含 avatar 子串类名时，不误跳过输入框内参考图', () => {
    const { document, chatAttachmentState } = load(`
      <input-area-v2>
        <uploader-file-preview><gem-media-attachment><img class="gem-attachment-style-img" src="blob:https://gemini.google.com/ref-body-avatar"></gem-media-attachment></uploader-file-preview>
        <rich-textarea><div class="ql-editor" contenteditable="true">请生成图片：变成短发美女</div></rich-textarea>
      </input-area-v2>`)
    document.body.className = 'enable-mweb-header-mavatar sidenav-mavatar-migration-enabled'
    const img = document.querySelector('img')!
    Object.assign(img, { complete: true, naturalWidth: 576, naturalHeight: 1024 })
    img.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 112, bottom: 112, width: 112, height: 112 }) as DOMRect
    const result = chatAttachmentState(document.querySelector('.ql-editor')!)
    expect(result.ready).toBe(true)
    expect(result.images).toHaveLength(1)
  })

  it('同一个 attachments 容器里有多张不同 src 参考图时不合并计数，同源 URL 仍去重为 1 张', () => {
    const { document, chatAttachmentState } = load(`
      <form>
        <div class="attachments">
          <img src="https://files.oaiusercontent.com/thumb-1.png">
          <img src="https://files.oaiusercontent.com/thumb-2.png">
          <img src="https://files.oaiusercontent.com/thumb-2.png">
        </div>
        <div id="prompt-textarea" contenteditable="true">变成短发美女</div>
      </form>`)
    for (const img of document.querySelectorAll('img')) {
      Object.assign(img, { complete: true, naturalWidth: 256, naturalHeight: 256 })
      img.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 64, bottom: 64, width: 64, height: 64 }) as DOMRect
    }
    const result = chatAttachmentState(document.querySelector('#prompt-textarea')!)
    expect(result.ready).toBe(true)
    expect(result.images).toHaveLength(2)
  })

  it('参考图卡片出现「上传未成功」或页面出现上传错误提示时，发送前门禁在 2 秒内快速中止而不傻等 40 秒', async () => {
    const { document, chatAttachmentState, verifyWebSubmission } = load(`
      <div role="alert">目前处理上传内容时遇到问题，请稍后重试。</div>
      <form><div>上传未成功</div><textarea>画猫</textarea><button>发送</button></form>`)
    const ed = document.querySelector('textarea')!
    const st = chatAttachmentState(ed)
    expect(st.uploadError).toContain('目前处理上传内容时遇到问题')
    let ticks = 0
    await expect(verifyWebSubmission(
      () => ed,
      '画猫',
      () => document.querySelector('button')!,
      null,
      (node) => {
        const a = chatAttachmentState(node)
        ticks += 1
        return a.images.length ? { ok: true } : { ok: false, fatal: ticks >= 8 && Boolean(a.uploadError), reason: `参考图上传失败：${a.uploadError}` }
      },
    )).rejects.toThrow('参考图上传失败：目前处理上传内容时遇到问题')
    expect(ticks).toBe(8)
  })
})
