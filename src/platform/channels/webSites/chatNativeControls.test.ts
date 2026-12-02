import { parseHTML } from 'linkedom'
import { describe, expect, it } from 'vitest'
import { getWebSiteDriver } from './index'
import type { WebChannelId } from '../../../domain/shared/webChannels'
import { WEB_CHANNEL_DOM_HELPERS } from '../webChannelDomHelpers'

function fixture(id: WebChannelId, html: string) {
  const { document, window } = parseHTML('<html><body>' + html + '</body></html>')
  const proto = window.Element.prototype
  proto.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 200, height: 80, right: 200, bottom: 80, toJSON: () => ({}) })
  const actions: string[] = []
  const site = new Function('document', 'tClick', `
    const sleep = async () => {};
    const tTypeInto = async (el, text, append) => {
      const current = el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' ? el.value : (el.innerText || el.textContent || '');
      const next = append ? current + text : text;
      el.value = next;
      el.textContent = next;
    };
    const editorText = el => el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' ? el.value : (el.innerText || el.textContent || '');
    ${WEB_CHANNEL_DOM_HELPERS}
    const tEscape = async () => {document.querySelectorAll('[role="menu"]').forEach(el => el.remove());};
    ${getWebSiteDriver(id).runtime}
    return site;
  `)(document, async (el: HTMLElement) => { actions.push(el.id || el.innerText); el.click() })
  return { document, actions, site, editor: document.querySelector('textarea') }
}

describe('网页渠道参数应用及提交前的第二次读回', () => {
  it('DeepSeek 两次相同配置不会多点开关，上传中改变任一开关将阻止发送', async () => {
    const { site, editor, document, actions } = fixture('deepseek', `
      <aside><button aria-pressed="true">深度思考</button></aside>
      <form><textarea id="chat-input"></textarea><button id="think" class="ds-toggle-button" aria-pressed="true">深度思考</button>
      <button id="search" class="ds-toggle-button" aria-pressed="false">智能搜索</button></form>`)
    for (const b of document.querySelectorAll('form button')) b.addEventListener('click', () => b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')))
    const config = { modelId: 'chat-thinking', deepThinking: false, smartSearch: true }
    await site.applyConfig(config, editor)
    await site.applyConfig(config, editor)
    await site.verifyConfig(config, editor)
    expect(actions).toEqual(['think', 'search'])
    document.querySelector('#think')!.setAttribute('aria-pressed', 'true')
    await expect(site.verifyConfig(config, editor)).rejects.toThrow('深度思考')
  })

  it('Grok 只配置原生比例（非 Auto 时严格中止），不再读取虚假数量控件', async () => {
    const { document, editor, site, actions } = fixture('grok', `
      <form><textarea></textarea><button id="image" aria-pressed="true">Image</button>
      <div role="group" aria-label="Aspect ratio"><button id="autoRatio" aria-pressed="true">Auto</button><button id="portrait" aria-pressed="false">2:3</button></div></form>`)
    for (const btn of document.querySelectorAll('[role="group"] button')) btn.addEventListener('click', () => {
      for (const other of btn.parentElement!.querySelectorAll('button')) other.setAttribute('aria-pressed', String(btn === other))
    })
    const config = { kind: 'image', ratio: '2:3' }
    await site.applyConfig(config, editor)
    await site.verifyConfig(config, editor)
    expect(actions).toEqual(['portrait'])
    document.querySelector<HTMLElement>('#autoRatio')!.click()
    await expect(site.verifyConfig(config, editor)).rejects.toThrow('Aspect ratio 2:3')
  })

  it('元宝 AI 生图兼容左侧栏「AI 创作」入口，再选择原生模型、比例与清晰度', async () => {
    const { site, editor, document, actions } = fixture('yuanbao', `
      <nav><div id="ai-create" role="button" aria-label="AI 创作" class="yb-ai-creation-entry__item">AI 创作</div></nav>
      <form><textarea></textarea></form>`)
    const config = { kind: 'image', modelLabel: 'Hy Image3.5 preview', ratio: '3:4', resolution: '2K' }
    document.querySelector('#ai-create')!.addEventListener('click', () => {
      document.querySelector('form')!.insertAdjacentHTML('beforeend', `<div data-creation-mini-toolbar="true">
        <button aria-label="切换模型">Hy Image3.5 preview</button><button aria-label="比例">3:4</button><button id="size" aria-label="分辨率" aria-expanded="false">2K</button></div>`)
    })
    await site.applyConfig(config, editor)
    await site.verifyConfig(config, editor)
    expect(actions).toEqual(['ai-create'])
  })

  it('元宝 AI 生图从已命名的会话编辑区进入，再选择原生模型、比例与清晰度', async () => {
    const { site, editor, document, actions } = fixture('yuanbao', '<form><textarea></textarea><button id="image">AI 生图</button></form>')
    const config = { kind: 'image', modelLabel: 'Hy Image3.5 preview', ratio: '3:4', resolution: '2K' }
    document.querySelector('#image')!.addEventListener('click', () => {
      document.querySelector('form')!.insertAdjacentHTML('beforeend', `<div data-creation-mini-toolbar>
        <button aria-label="切换模型">Hy Image3.5 preview</button><button aria-label="比例">3:4</button><button id="size" aria-label="分辨率" aria-expanded="false">1.5K</button></div>`)
      const size = document.querySelector('#size')!
      size.addEventListener('click', () => {
        size.setAttribute('aria-expanded', 'true')
        document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button id="two" role="menuitemcheckbox" aria-checked="false">2K</button></div>')
        document.querySelector('#two')!.addEventListener('click', () => {
          size.textContent = '2K'
          size.setAttribute('aria-expanded', 'false')
          document.querySelector('[role="menu"]')!.remove()
        })
      })
    })
    await site.applyConfig(config, editor)
    await site.verifyConfig(config, editor)
    expect(actions).toEqual(['image', 'size', 'two'])
    document.querySelector('#size')!.textContent = '1.5K'
    await expect(site.verifyConfig(config, editor)).rejects.toThrow()
  })

  it('元宝第一层回答模式菜单展示当前模型，第二层再切型号，读取模式 radio', async () => {
    const { site, editor, document } = fixture('yuanbao', '<form><textarea></textarea><button id="mode" data-thinking-mode-switcher-trigger aria-expanded="false">快速回答</button></form>')
    let model = 'Hy4'
    const trigger = document.querySelector('#mode')!
    const close = () => {
      for (const menu of document.querySelectorAll('[role="menu"]')) menu.remove()
      trigger.setAttribute('aria-expanded', 'false')
    }
    trigger.addEventListener('click', () => {
      if (trigger.getAttribute('aria-expanded') === 'true') return close()
      trigger.setAttribute('aria-expanded', 'true')
      document.body.insertAdjacentHTML('beforeend', `<div role="menu"><button aria-label="选择模型"><span>${model}</span></button><button id="expert" role="menuitemradio">专家模式</button></div>`)
      document.querySelector('[aria-label="选择模型"]')!.addEventListener('click', () => {
        document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button id="hy3" role="menuitemradio" aria-checked="false">Hy3</button></div>')
        document.querySelector('#hy3')!.addEventListener('click', () => { model = 'Hy3'; close() })
      })
      document.querySelector('#expert')!.addEventListener('click', () => { trigger.textContent = '专家模式'; close() })
    })
    const config = { kind: 'chat', modelLabel: 'Hy3', answerMode: '专家模式' }
    await site.applyConfig(config, editor)
    await site.verifyConfig(config, editor)
    expect(model).toBe('Hy3')
    expect(trigger.textContent).toBe('专家模式')
    model = 'Hy4'
    await expect(site.verifyConfig(config, editor)).rejects.toThrow('Hy3')
  })

  it('ChatGPT 无原生比例控件时用已注入的参数，已发现的控件消失则停止', async () => {
    const { site, editor, document } = fixture(
      'chatgpt',
      '<form><button id="image-mode">创建图像或贴纸</button><textarea></textarea></form>',
    )
    if (!editor) throw new Error('missing editor')
    document.querySelector('#image-mode')!.addEventListener('click', () => {
      editor.textContent = '创建图像'
      editor.value = '创建图像'
    })
    const cfg = { kind: 'image', ratio: '1:1' }
    await site.applyConfig(cfg, editor)
    await site.verifyConfig(cfg, editor)
    document.querySelector('form')!.insertAdjacentHTML('beforeend', '<button id="ratio" aria-label="Aspect ratio">1:1</button>')
    await site.applyConfig(cfg, editor)
    document.querySelector('#ratio')!.remove()
    await expect(site.verifyConfig(cfg, editor)).rejects.toThrow('1:1')
  })

  it('Grok 首页普通输入框未切入创建图像且无入口时严格中止，避免留在纯对话模式误发', async () => {
    const { site, editor } = fixture('grok', '<form><textarea aria-label="向 Grok 提任何问题"></textarea><button aria-label="发送">发送</button></form>')
    const cfg = { kind: 'image', ratio: '9:16', count: 1 }
    await expect(site.applyConfig(cfg, editor)).rejects.toThrow('创建图像')
  })

  it('Gemini 编辑器先挂载后工具栏延迟就绪时，等待后再点击 Tools -> 制作图片', async () => {
    const { document, window } = parseHTML('<html><body><form><rich-textarea><div class="ql-editor" contenteditable="true"></div></rich-textarea></form></body></html>')
    const proto = window.Element.prototype
    proto.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 200, height: 80, right: 200, bottom: 80, toJSON: () => ({}) })
    let ticks = 0
    const editor = document.querySelector('.ql-editor')!
    const site = new Function('document', 'tick', `
      const sleep = async () => tick();
      const tClick = async (el) => el.click();
      const tTypeInto = async (el, text) => { el.textContent = text; };
      const editorText = el => el.textContent || '';
      ${WEB_CHANNEL_DOM_HELPERS}
      const tEscape = async () => {};
      ${getWebSiteDriver('gemini').runtime}
      return site;
    `)(document, () => {
      ticks += 1
      if (ticks === 4) {
        const form = document.querySelector('form')!
        form.insertAdjacentHTML('beforeend', '<button id="tools">工具</button>')
        form.querySelector('#tools')!.addEventListener('click', () => {
          document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button id="img-opt" role="menuitem">制作图片</button></div>')
          document.querySelector('#img-opt')!.addEventListener('click', () => {
            form.insertAdjacentHTML('beforeend', '<button aria-label="取消选择图片"></button>')
          })
        })
      }
    })
    await expect(site.applyConfig({ kind: 'image', prompt: '生成图片：短发美女' }, editor)).resolves.toBeUndefined()
    expect(ticks).toBeGreaterThanOrEqual(4)
  })

  it('Grok SPA 在准备阶段跳转到旧 /c/ 会话时，点击「新建聊天」回到首页并切入「创建图像」', async () => {
    const { document, window } = parseHTML('<html><body><aside><button id="new-chat">新建聊天</button></aside><form><div class="tiptap ProseMirror" contenteditable="true"></div></form><button id="suggest" data-slot="composer-suggestion" style="display:none">创建图像</button></body></html>')
    window.Element.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 200, height: 80, right: 200, bottom: 80, toJSON: () => ({}) })
    const location = new URL('https://grok.com/c/old-session')
    const clicks: string[] = []
    const suggest = document.querySelector('#suggest') as HTMLElement
    suggest.getBoundingClientRect = () => (location.pathname === '/' ? { x: 0, y: 0, left: 0, top: 0, width: 100, height: 32, right: 100, bottom: 32, toJSON: () => ({}) } : { x: 0, y: 0, left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, toJSON: () => ({}) })
    const editor = document.querySelector('.ProseMirror')!
    const site = new Function('document', 'location', 'tClick', `
      const sleep = async () => {};
      const tTypeInto = async (el, text) => { el.textContent = text; };
      const editorText = el => el.textContent || '';
      ${WEB_CHANNEL_DOM_HELPERS}
      const tEscape = async () => {};
      ${getWebSiteDriver('grok').runtime}
      return site;
    `)(document, location, async (el: HTMLElement) => {
      clicks.push(el.id || el.textContent || '')
      if (el.id === 'new-chat') {
        location.pathname = '/'
      } else if (el.id === 'suggest') {
        editor.textContent = '创建图像 '
      }
    })
    await site.applyConfig({ kind: 'image', ratio: '9:16', prompt: '生成图片：变成短发美女' }, editor)
    expect(clicks).toEqual(['new-chat', 'suggest'])
    expect(location.pathname).toBe('/')
  })

  it('元宝比例按钮显示当前值 9:16 且无「比例」标签时也能确认与切换，同时普通工具栏不误判为 AI 生图栏', async () => {
    const f1 = fixture('yuanbao', `
      <form><textarea></textarea>
        <div data-creation-mini-toolbar="true">
          <button>Hy Image3.5 preview</button>
          <button id="yb-ratio">9:16</button>
          <button>1.5K</button>
        </div>
      </form>`)
    await expect(f1.site.applyConfig({ kind: 'image', modelLabel: 'Hy Image3.5 preview', ratio: '9:16', resolution: '1.5K' }, f1.editor)).resolves.toBeUndefined()
    await expect(f1.site.verifyConfig({ kind: 'image', modelLabel: 'Hy Image3.5 preview', ratio: '9:16', resolution: '1.5K' }, f1.editor)).resolves.toBeUndefined()

    f1.document.querySelector('#yb-ratio')!.addEventListener('click', () => {
      f1.document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button id="yb-169" role="menuitem">16:9</button></div>')
      f1.document.querySelector('#yb-169')!.addEventListener('click', () => {
        f1.document.querySelector('#yb-ratio')!.textContent = '16:9'
        f1.document.querySelector('[role="menu"]')!.remove()
      })
    })
    await expect(f1.site.applyConfig({ kind: 'image', modelLabel: 'Hy Image3.5 preview', ratio: '16:9', resolution: '1.5K' }, f1.editor)).resolves.toBeUndefined()
    expect(f1.document.querySelector('#yb-ratio')!.textContent).toBe('16:9')

    const f2 = fixture('yuanbao', `
      <form><textarea></textarea>
        <div data-input-toolbar-ai-creation="true">
          <button id="enter-img">AI 生图</button><button>深度研究</button><button>PPT 生成</button>
        </div>
      </form>`)
    f2.document.querySelector('#enter-img')!.addEventListener('click', () => {
      f2.document.querySelector('[data-input-toolbar-ai-creation]')!.remove()
      f2.document.querySelector('form')!.insertAdjacentHTML('beforeend', `
        <div data-creation-mini-toolbar="true"><button>Hy Image3.5 preview</button><button>9:16</button><button>1.5K</button></div>`)
    })
    await f2.site.applyConfig({ kind: 'image', modelLabel: 'Hy Image3.5 preview', ratio: '9:16', resolution: '1.5K' }, f2.editor)
    expect(f2.actions).toContain('enter-img')
  })
})
