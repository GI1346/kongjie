import { parseHTML } from 'linkedom'
import { describe, expect, it, vi } from 'vitest'
import type { WebChannelId } from '../../../domain/shared/webChannels'
import { dailyWebSessionName, runDailyWebPages, type DailyPage } from '../webChannelDailyRun'
import { buildDailySessionRuntime } from './dailySession'

const name = '2026-12-01-空界'
const prompt = '画小猫\n画面比例：3:4'
const home = 'https://example.com/'
const channelPaths: Record<WebChannelId, string> = {
  flow: '/project/example', gemini: '/app/example', libtv: '/chat/example', deepseek: '/a/chat/s/example', grok: '/c/example',
  chatgpt: '/c/example', doubao: '/chat/example', yuanbao: '/chat/agent/example',
}
const key = (site: WebChannelId, account = 'profile-2') => 'qinghua.daily.v1.' + account + '.' + site
const history = (html = '') => '<aside><button>新建对话</button>' + html + '</aside><main><textarea></textarea></main>'
function fixture(
  siteId: WebChannelId,
  html: string,
  stored = new Map<string, string>(),
  page: DailyPage = { action: 'index', url: home },
  account = 'profile-2',
  forceNewWebSession = false,
) {
  const { document, window } = parseHTML('<html><body>' + html + '</body></html>')
  const location = new URL(page.url)
  const click = vi.fn(async (el: HTMLElement) => el.click())
  const complete = vi.fn()
  const localStorage = { getItem: (k: string) => stored.get(k), setItem: (k: string, v: string) => stored.set(k,v), removeItem: (k: string) => stored.delete(k) }
  const runtime = new Function('cfg','document','location','localStorage','tClick','complete', `
    const sleep = async () => {};
    const visible = el => !el.hidden && !el.closest('[hidden]');
    const pickEditor = () => document.querySelector('textarea');
    const tMove = async () => {};
    const tTypeInto = async (el, text) => el.value = text;
    const tKey = async () => {};
    ${buildDailySessionRuntime(siteId)}
    return { prepare: prepareDailySession, arm: armDailySession, record: recordDailySession, finish: finishDailySession, collect: completeDailyResult };
  `)({ siteId, dailyName: name, dailyAccount: account, dailyPage: page, prompt, forceNewWebSession }, document, location, localStorage, click, complete)
  function enableRename() {
    document.addEventListener('click', (event) => {
      const el = event.target as unknown as HTMLElement
      if (el.textContent === '重命名') {
        const row = el.closest('li')!
        document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><input value="旧标题"><button>保存</button></div>')
        document.querySelector('[role="dialog"] button')!.addEventListener('click', () => {
          row.querySelector('a')!.textContent = document.querySelector('input')!.value
          document.querySelector('[role="dialog"]')!.remove()
        })
      }
    })
  }
  return { runtime, document, window, location, click, stored, enableRename, complete }
}

describe('按账号、当地日期查找网页会话', () => {
  it('按当地日历处理跨午夜和补零', () => {
    expect(dailyWebSessionName(new Date(2026,11,1,0,0))).toBe(name)
    expect(dailyWebSessionName(new Date(2027,0,2,23,59))).toBe('2027-01-02-空界')
  })
  it.each(Object.entries(channelPaths) as [WebChannelId,string][])('%s 从历史区读取准确标题，不点相似标题或正文同名文字', async (id,path) => {
    const rows = '<a href="'+path+'2">'+name+' 2</a><a href="'+path+'"><span>'+name+'</span></a>'
    const f = fixture(id, id === 'flow' ? '<main>'+rows+'</main>' : history(rows)+'<article>'+name+'</article>')
    expect(await f.runtime.prepare()).toEqual({ status: 'daily-navigation', action:'open', url: new URL(path,home).href })
    expect(f.click).not.toHaveBeenCalled()
    const opened = fixture(id, history(), f.stored, { action:'open', url:new URL(path,home).href })
    expect(await opened.runtime.prepare()).toBeNull()
    expect(() => opened.runtime.arm()).not.toThrow()
    opened.location.pathname += '2'
    expect(() => opened.runtime.arm()).toThrow('已切换')
  })
  it('首次任务在空白草稿发送一次，创建历史记录后确认改名；同一网页域上的另一账号不读这条待恢复记录', async () => {
    const f = fixture('chatgpt', history('<a href="/c/old">旧</a>'))
    expect(await f.runtime.prepare()).toBeNull()
    expect(f.stored.size).toBe(0)
    f.runtime.arm()
    expect(f.stored.get(key('chatgpt'))).toContain('"promptHash"')
    const other = fixture('chatgpt', history(), f.stored, undefined, 'other')
    expect(await other.runtime.prepare()).toBeNull()
    f.location.pathname = '/c/new'
    f.document.querySelector('aside')!.insertAdjacentHTML('beforeend','<li><a href="/c/new">自动标题</a><button>重命名</button></li>')
    f.runtime.record()
    expect(f.stored.get(key('chatgpt'))).toContain('/c/new')
    f.enableRename()
    await f.runtime.finish()
    expect(f.document.querySelector('li a')!.textContent).toBe(name)
    expect(f.stored.size).toBe(0)
  })
  it.each(['chatgpt','grok'] as const)('%s 历史侧栏不可读但当前是空白输入页时仍可发送，结果照常返回并在后台提示补命名', async (siteId) => {
    const f = fixture(siteId, '<main><textarea></textarea></main>')
    expect(await f.runtime.prepare()).toBeNull()
    f.runtime.arm()
    expect(f.stored.get(key(siteId))).toContain('"promptHash"')
    await f.runtime.collect({ status: 'ok', text: '回复' })
    expect(f.complete).toHaveBeenCalledWith(expect.objectContaining({
      status: 'ok',
      text: '回复',
      dailyNotice: expect.stringContaining('网页还未显示本轮会话'),
    }))
  })
  it.each(['chatgpt','grok'] as const)('%s 历史列表一直滚动不到底时用新建对话兜底', async (siteId) => {
    const f = fixture(siteId, history())
    Object.assign(f.document.querySelector('aside')!, { scrollHeight: 1000, clientHeight: 100, scrollTop: 0 })
    expect(await f.runtime.prepare()).toBeNull()
    expect(f.click).toHaveBeenCalled()
  })
  it('新会话先留在空白对话发送，成功后出现历史条目再改名', async () => {
    const f = fixture('doubao', history())
    f.enableRename()
    f.document.querySelector('button')!.addEventListener('click', () => {
      f.location.pathname = '/chat/new-id'
      f.document.querySelector('aside')!.insertAdjacentHTML('beforeend','<li><a href="/chat/new-id">对话</a><button>重命名</button></li>')
    })
    expect(await f.runtime.prepare()).toBeNull()
    expect(f.document.querySelector('li a')!.textContent).toBe('对话')
    f.runtime.arm()
    f.runtime.record()
    await f.runtime.collect({ status: 'ok' })
    expect(f.document.querySelector('li a')!.textContent).toBe(name)
    expect(f.stored.size).toBe(1)
  })
  it('Grok 当前会话行只有操作按钮时，按页面标题定位并通过对话菜单改名', async () => {
    const f = fixture(
      'grok',
      history() +
        '<main><h1>临时标题</h1><button aria-haspopup="menu">对话操作</button></main>',
      new Map(),
    )
    f.document.title = '临时标题 - Grok'
    f.document.querySelector('aside button')!.addEventListener('click', () => {
      f.location.pathname = '/c/current'
      f.document.querySelector('aside')!.insertAdjacentHTML(
        'beforeend',
        '<button aria-label="临时标题 的操作">临时标题 的操作</button>',
      )
    })
    f.document.addEventListener('click', (event) => {
      const el = event.target as unknown as HTMLElement
      if (el.textContent !== '对话操作') return
      f.document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button>重命名</button></div>')
    })
    f.document.addEventListener('click', (event) => {
      const el = event.target as unknown as HTMLElement
      if (el.textContent !== '重命名') return
      f.document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><input value="临时标题"><button>保存</button></div>')
      f.document.querySelector('[role="dialog"] button')!.addEventListener('click', () => {
        f.document.title = name + ' - Grok'
        f.document.querySelector('main h1')!.textContent = name
        f.document.querySelector('[role="dialog"]')!.remove()
      })
    })
    expect(await f.runtime.prepare()).toBeNull()
    f.runtime.arm()
    await f.runtime.finish()
    expect(f.document.querySelector('main h1')!.textContent).toBe(name)
    expect(f.stored.size).toBe(0)
  })
  it('Grok 侧栏未渲染时，直接使用页面右上角对话菜单完成改名', async () => {
    const f = fixture(
      'grok',
      history() +
        '<main><h1>临时标题</h1><button aria-haspopup="menu">对话操作</button></main>',
      new Map(),
    )
    f.document.title = '临时标题 - Grok'
    f.document.querySelector('aside button')!.addEventListener('click', () => {
      f.location.pathname = '/c/current'
      f.document.querySelector('aside')!.insertAdjacentHTML(
        'beforeend',
        '<button aria-label="临时标题 的操作">临时标题 的操作</button>',
      )
    })
    f.document.addEventListener('click', (event) => {
      const el = event.target as unknown as HTMLElement
      if (el.textContent === '对话操作') {
        f.document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button>重命名</button></div>')
      }
      if (el.textContent === '重命名') {
        f.document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><input value="临时标题"><button>保存</button></div>')
        f.document.querySelector('[role="dialog"] button')!.addEventListener('click', () => {
          f.document.title = name + ' - Grok'
          f.document.querySelector('main h1')!.textContent = name
          f.document.querySelector('[role="dialog"]')!.remove()
        })
      }
    })
    expect(await f.runtime.prepare()).toBeNull()
    f.document.querySelector('aside')!.innerHTML = '<button>新建对话</button>'
    f.runtime.arm()
    await f.runtime.finish()
    expect(f.document.querySelector('main h1')!.textContent).toBe(name)
    expect(f.stored.size).toBe(0)
  })
  it('对话达到 20 次后顺延到 -2，强制新对话也顺延', async () => {
    const turnKey = 'qinghua.daily.turns.v1.profile-2.doubao.' + name
    for (const forceNewWebSession of [false, true]) {
      const stored = new Map([[turnKey, JSON.stringify({ name, serial: 1, turns: forceNewWebSession ? 1 : 20 })]])
      const f = fixture('doubao', history(), stored, undefined, 'profile-2', forceNewWebSession)
      expect(await f.runtime.prepare()).toBeNull()
      f.runtime.arm()
      expect(JSON.parse(f.stored.get(key('doubao'))!).name).toBe(name + '-2')
    }
  })
  it('上一轮重命名失败照常收取结果，下轮先恢复原会话，不创建副本', async () => {
    const f = fixture('chatgpt', history())
    await f.runtime.prepare()
    f.runtime.arm()
    f.location.pathname = '/c/first'
    f.document.querySelector('aside')!.insertAdjacentHTML('beforeend','<a href="/c/first">原始标题</a>')
    await f.runtime.collect({status:'ok',text:'回复'})
    expect(f.complete).toHaveBeenCalledWith(expect.objectContaining({status:'ok',text:'回复',dailyNotice:expect.stringContaining('重命名')}))
    const row = '<li><a href="/c/first">原始标题</a><button>重命名</button></li>'
    const next = fixture('chatgpt', history(row), f.stored)
    const page = await next.runtime.prepare()
    expect(next.click).not.toHaveBeenCalled()
    const resumed = fixture('chatgpt', history(row), next.stored, page)
    resumed.enableRename()
    expect(await resumed.runtime.prepare()).toBeNull()
    expect(resumed.document.querySelector('li a')!.textContent).toBe(name)
  })
  it('刚发送即跳转来不及保存 URL，恢复前核对首条消息指纹', async () => {
    const f = fixture('chatgpt', history())
    await f.runtime.prepare()
    f.runtime.arm()
    const row = '<li><a href="/c/first">临时</a><button>重命名</button></li>'
    const next = fixture('chatgpt', history(row), f.stored)
    const page = await next.runtime.prepare()
    for (const match of [false,true]) {
      const resumed = fixture('chatgpt',history(row)+'<div data-message-author-role="user">'+(match ? prompt:'另外一个会话')+'</div>',next.stored,page)
      resumed.enableRename()
      if (match) expect(await resumed.runtime.prepare()).toBeNull()
      else { await expect(resumed.runtime.prepare()).rejects.toThrow('无法确认'); expect(resumed.click).not.toHaveBeenCalled() }
    }
  })
  it('Flow 点击新建项目后直接停留在刚创建的新项目里生图（不再跳回列表引发死循环），整页跳转也可直接恢复', async () => {
    for (const hardNavigation of [false, true]) {
      const stored = new Map<string, string>()
      let runs = 0
      const result = await runDailyWebPages('flow', home, async page => {
        const f = fixture('flow', '<main><button>新建项目</button><a href="/project/old">昨天</a></main>', stored, page)
        f.document.querySelector('button')!.addEventListener('click', () => {
          f.location.pathname = '/project/new'
        })
        const transition = await f.runtime.prepare()
        if (hardNavigation && runs++ === 0) {
          return { status: 'web-document-changed', url: home + 'project/new' }
        }
        if (transition) return transition
        f.runtime.arm()
        return { status: 'ok', url: f.location.href }
      })
      expect(result).toEqual({ status: 'ok', url: home + 'project/new' })
    }

    // 遗留 pending.path（且卡片无 <a> 时）直接进入已知项目，不再清空重建
    const storedPending = new Map([[key('flow'), JSON.stringify({ name, before: [], path: '/project/existing' })]])
    const f = fixture('flow', '<main><flow-project-card>未命名项目</flow-project-card><button>新建项目</button></main>', storedPending)
    const transition = await f.runtime.prepare()
    expect(transition).toEqual({ status: 'daily-navigation', action: 'open', url: home + 'project/existing' })
    expect(f.click).not.toHaveBeenCalled()
  })

  it('豆包悬停历史项后才挂出无文字更多按钮时，等待悬停挂载并完成改名', async () => {
    const f = fixture('doubao', history('<div class="item-row"><a href="/chat/abc">变成短发美女</a></div>'))
    const { document, runtime } = f
    const runtimeWithHover = new Function('cfg', 'document', 'location', 'localStorage', 'tMove', 'tClick', 'tTypeInto', 'tKey', 'complete', `
      const sleep = async () => {};
      const visible = el => !el.hidden && !el.closest('[hidden]');
      const pickEditor = () => document.querySelector('textarea');
      ${buildDailySessionRuntime('doubao')}
      return { prepare: prepareDailySession, arm: armDailySession, finish: finishDailySession };
    `)(
      { siteId: 'doubao', dailyName: name, dailyAccount: 'profile-2', dailyPage: { action: 'index', url: home }, prompt },
      document,
      f.location,
      { getItem: (k: string) => f.stored.get(k), setItem: (k: string, v: string) => f.stored.set(k, v), removeItem: (k: string) => f.stored.delete(k) },
      async (el: HTMLElement) => {
        if (el.className === 'item-row' && !el.querySelector('.more-btn')) {
          el.insertAdjacentHTML('beforeend', '<button class="more-btn" aria-haspopup="menu"></button>')
          el.querySelector('.more-btn')!.addEventListener('click', () => {
            document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button id="do-rename">重命名</button></div>')
            document.querySelector('#do-rename')!.addEventListener('click', () => {
              document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><input value="变成短发美女"><button>保存</button></div>')
              document.querySelector('[role="dialog"] button')!.addEventListener('click', () => {
                document.querySelector('.item-row a')!.textContent = (document.querySelector('[role="dialog"] input') as HTMLInputElement).value
                document.querySelector('[role="dialog"]')!.remove()
              })
            })
          })
        }
      },
      async (el: HTMLElement) => el.click(),
      async (el: HTMLInputElement, text: string) => { el.value = text },
      async () => {},
      vi.fn(),
    )
    await runtime.prepare()
    f.location.pathname = '/chat/abc'
    const row = document.querySelector('.item-row a')!
    await (runtimeWithHover as { finish?: () => Promise<void> }).finish?.()
    // Simulate finish after arming: use direct prepare on a new session row
    const f2 = fixture('doubao', history('<div class="item-row"><a href="/chat/new-row">旧对话</a></div>'))
    const r2 = new Function('cfg', 'document', 'location', 'localStorage', 'tMove', 'tClick', 'tTypeInto', 'tKey', 'complete', `
      const sleep = async () => {};
      const visible = el => !el.hidden && !el.closest('[hidden]');
      const pickEditor = () => document.querySelector('textarea');
      ${buildDailySessionRuntime('doubao')}
      return { prepare: prepareDailySession, arm: armDailySession, finish: finishDailySession };
    `)(
      { siteId: 'doubao', dailyName: name, dailyAccount: 'profile-2', dailyPage: { action: 'index', url: home }, prompt },
      f2.document,
      f2.location,
      { getItem: (k: string) => f2.stored.get(k), setItem: (k: string, v: string) => f2.stored.set(k, v), removeItem: (k: string) => f2.stored.delete(k) },
      async (el: HTMLElement) => {
        if (el.className === 'item-row' && !el.querySelector('.more-btn')) {
          el.insertAdjacentHTML('beforeend', '<button class="more-btn" aria-haspopup="menu"></button>')
          el.querySelector('.more-btn')!.addEventListener('click', () => {
            f2.document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button id="do-rename">重命名</button></div>')
            f2.document.querySelector('#do-rename')!.addEventListener('click', () => {
              f2.document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><input value="新对话"><button>保存</button></div>')
              f2.document.querySelector('[role="dialog"] button')!.addEventListener('click', () => {
                f2.document.querySelector('.item-row a')!.textContent = (f2.document.querySelector('[role="dialog"] input') as HTMLInputElement).value
                f2.document.querySelector('[role="dialog"]')!.remove()
              })
            })
          })
        }
      },
      async (el: HTMLElement) => {
        if (el.textContent === '新建对话') {
          f2.location.pathname = '/chat/created'
          f2.document.querySelector('.item-row a')!.setAttribute('href', '/chat/created')
          f2.document.querySelector('aside')!.insertAdjacentHTML('beforeend', '<div class="item-row"><a href="/chat/created">变成短发美女</a></div>')
          return
        }
        el.click()
      },
      async (el: HTMLInputElement, text: string) => { el.value = text },
      async () => {},
      vi.fn(),
    )
    expect(row.textContent).toBe('变成短发美女')
    expect(await r2.prepare()).toBeNull()
    r2.arm()
    await r2.finish()
    expect([...f2.document.querySelectorAll('.item-row a')].some(a => a.textContent === name)).toBe(true)
  })
  it('拒绝跨站链接、错误页面以及发送后的无标记重载', async () => {
    await expect(runDailyWebPages('chatgpt',home,async () => ({status:'daily-navigation',action:'open',url:'https://other.example/c/x'}))).rejects.toThrow('链接')
    await expect(runDailyWebPages('chatgpt',home,async () => ({status:'web-document-changed',url:home+'c/submitted'}))).rejects.toThrow('检查网页是否已收到任务')
    const page: DailyPage = {action:'open',url:home+'project/right'}
    const f = fixture('flow','<main></main>',new Map(),page)
    f.location.pathname = '/project/wrong'
    await expect(f.runtime.prepare()).rejects.toThrow('不同')
  })

  it('恢复会话时即使找不到侧栏条目或重命名输入框缺失，也不阻断本次生图（不死锁）', async () => {
    const stored = new Map([[key('gemini'), JSON.stringify({ name, before: [], path: '/app/abc', promptHash: 'h1' })]])
    const f = fixture('gemini', '<main><textarea></textarea></main>', stored, { action: 'open', url: home + 'app/abc' })
    expect(await f.runtime.prepare()).toBeNull()
    expect(f.stored.size).toBe(0)

    const stored2 = new Map([[key('chatgpt'), JSON.stringify({ name, before: [], path: '/c/xyz', promptHash: 'h2' })]])
    const f2 = fixture('chatgpt', history('<li><a href="/c/xyz">旧标题</a></li>'), stored2, { action: 'open', url: home + 'c/xyz' })
    expect(await f2.runtime.prepare()).toBeNull()
    expect(f2.stored.size).toBe(0)
  })

  it('Flow 项目页重命名只点顶栏 ⋮ → 重命名，绝不误点侧栏「库 +」新建未命名集合', async () => {
    const clickedLabels: string[] = []
    const flowHtml = `
      <aside>
        <div id="lib-row"><span>库</span><button id="add-collection" aria-label="新建集合">+</button></div>
      </aside>
      <main>
        <span id="project-title">12月 01 - 19:40</span>
        <button id="header-more" aria-haspopup="menu">more_vert</button>
      </main>`
    const { document, window } = parseHTML('<html><body>' + flowHtml + '</body></html>')
    document.querySelector('#add-collection')!.getBoundingClientRect = () => ({ top: 380, left: 260, width: 28, height: 28, right: 288, bottom: 408 }) as DOMRect
    document.querySelector('#header-more')!.getBoundingClientRect = () => ({ top: 24, left: 420, width: 32, height: 32, right: 452, bottom: 56 }) as DOMRect
    document.querySelector('#project-title')!.getBoundingClientRect = () => ({ top: 24, left: 120, width: 120, height: 28, right: 240, bottom: 52 }) as DOMRect
    const location = new URL(home + 'project/flow-123')
    const stored = new Map<string, string>()
    const localStorage = { getItem: (k: string) => stored.get(k), setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k) }
    const complete = vi.fn()
    const tClick = async (el: HTMLElement) => {
      clickedLabels.push(el.id || (el.textContent || '').trim())
      if (el.id === 'add-collection') {
        throw new Error('误点了侧栏库 + 按钮！')
      }
      if (el.id === 'header-more') {
        document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button id="flow-rename">重命名</button></div>')
        return
      }
      if (el.id === 'flow-rename') {
        document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><input value="12月 01 - 19:40"><button id="confirm-rename">保存</button></div>')
        return
      }
      if (el.id === 'confirm-rename') {
        document.querySelector('#project-title')!.textContent = (document.querySelector('[role="dialog"] input') as HTMLInputElement).value
        document.querySelector('[role="dialog"]')!.remove()
      }
    }
    const rt = new Function('cfg', 'document', 'location', 'localStorage', 'tClick', 'complete', `
      const sleep = async () => {};
      const visible = el => !el.hidden && !el.closest('[hidden]');
      const pickEditor = () => document.querySelector('textarea');
      const tMove = async () => {};
      const tTypeInto = async (el, text) => el.value = text;
      const tKey = async () => {};
      ${buildDailySessionRuntime('flow')}
      return { prepare: prepareDailySession, finish: finishDailySession };
    `)({
      siteId: 'flow',
      dailyName: name,
      dailyAccount: 'profile-2',
      dailyPage: { action: 'recover-project', url: location.href },
      prompt,
    }, document, location, localStorage, tClick, complete)
    void window
    expect(await rt.prepare()).toBeNull()
    await rt.finish()
    expect(clickedLabels).toEqual(['header-more', 'flow-rename', 'confirm-rename'])
    expect(document.querySelector('#project-title')!.textContent).toBe(name)
  })

  it('ChatGPT 侧边栏识别「新聊天」入口完成新建会话准备', async () => {
    const f = fixture('chatgpt', '<aside><button id="new-chat">新聊天</button><a href="/c/old">旧</a></aside><main><textarea></textarea></main>')
    f.document.querySelector('#new-chat')!.addEventListener('click', () => {
      f.document.querySelector('aside a')!.removeAttribute('href')
    })
    expect(await f.runtime.prepare()).toBeNull()
    expect(f.click).toHaveBeenCalledTimes(1)
  })

  it('兼容 ChatGPT 深层 sidebar-item、豆包 local_ 临时路径升级及快捷键/图标重命名菜单', async () => {
    const f = fixture('chatgpt', '<aside><button>新聊天</button><div class="sidebar-item"><div><div><div><a href="/c/deep-1">变成短发美女</a></div></div></div><button aria-label="聊天操作"></button></div></aside><main><textarea></textarea></main>')
    const menuClicks: string[] = []
    const chatRt = new Function('cfg', 'document', 'location', 'localStorage', 'tClick', 'complete', `
      const sleep = async () => {};
      const visible = el => !el.hidden && !el.closest('[hidden]');
      const pickEditor = () => document.querySelector('textarea');
      const tMove = async () => {};
      const tTypeInto = async (el, text) => el.value = text;
      const tKey = async () => {};
      ${buildDailySessionRuntime('chatgpt')}
      return { prepare: prepareDailySession, finish: finishDailySession, arm: armDailySession };
    `)({ siteId: 'chatgpt', dailyName: name, dailyAccount: 'profile-2', dailyPage: { action: 'index', url: home }, prompt },
      f.document, f.location,
      { getItem: (k: string) => f.stored.get(k), setItem: (k: string, v: string) => f.stored.set(k, v), removeItem: (k: string) => f.stored.delete(k) },
      async (el: HTMLElement) => {
        menuClicks.push(el.getAttribute('aria-label') || (el.textContent || '').trim())
        if ((el.textContent || '').trim() === '新聊天') {
          f.document.querySelector('a[href="/c/deep-1"]')?.removeAttribute('href')
          setTimeout(() => {}, 0)
        } else if (el.getAttribute('aria-label') === '聊天操作') {
          f.document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button role="menuitem">重命名Ctrl+Shift+R</button></div>')
        } else if (/重命名/.test(el.textContent || '')) {
          f.document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><input value="旧"><button id="ok">确定</button></div>')
        } else if (el.id === 'ok') {
          f.document.querySelector('.sidebar-item a')!.textContent = name
          f.document.querySelector('[role="dialog"]')!.remove()
        }
      }, vi.fn())
    await chatRt.prepare()
    f.document.querySelector('.sidebar-item a')!.setAttribute('href', '/c/deep-1')
    f.location.pathname = '/c/deep-1'
    chatRt.arm()
    await chatRt.finish()
    expect(menuClicks).toContain('聊天操作')
    expect(f.document.querySelector('a[href="/c/deep-1"]')!.textContent).toBe(name)

    const fDb = fixture('doubao', '<aside><button>新建对话</button><a href="/chat/old-one">旧对话</a></aside><main><textarea></textarea></main>')
    const storedDb = new Map<string, string>()
    const writes: string[] = []
    const rtDb = new Function('cfg', 'document', 'location', 'localStorage', 'tClick', 'complete', `
      const sleep = async () => {};
      const visible = el => !el.hidden && !el.closest('[hidden]');
      const pickEditor = () => document.querySelector('textarea');
      const tMove = async () => {};
      const tTypeInto = async (el, text) => el.value = text;
      const tKey = async () => {};
      ${buildDailySessionRuntime('doubao')}
      return { prepare: prepareDailySession, arm: armDailySession, finish: finishDailySession };
    `)({ siteId: 'doubao', dailyName: name, dailyAccount: 'profile-2', dailyPage: { action: 'index', url: home }, prompt },
      fDb.document, fDb.location,
      { getItem: (k: string) => storedDb.get(k), setItem: (k: string, v: string) => { storedDb.set(k, v); writes.push(v) }, removeItem: (k: string) => storedDb.delete(k) },
      async (el: HTMLElement) => {
        if ((el.textContent || '').trim() === '新建对话') {
          fDb.document.querySelector('a[href="/chat/old-one"]')?.removeAttribute('href')
          return
        }
        if (el.getAttribute('aria-label') === '归档对话') throw new Error('误点了归档按钮')
        if (el.getAttribute('aria-label') === '更多') {
          fDb.document.body.insertAdjacentHTML('beforeend', '<div role="menu"><div role="menuitem">重命名<span>Ctrl+Shift+R</span></div></div>')
        } else if (/重命名/.test(el.textContent || '')) {
          fDb.document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><input value="变成短发美女"><button id="db-ok">确认</button></div>')
        } else if (el.id === 'db-ok') {
          fDb.document.querySelector('a[href="/chat/srv-888"]')!.textContent = name
          fDb.document.querySelector('[role="dialog"]')!.remove()
        }
      }, vi.fn())
    await rtDb.prepare()
    fDb.location.pathname = '/chat/local_temp123'
    rtDb.arm()
    fDb.location.pathname = '/chat/srv-888'
    fDb.document.querySelector('aside')!.insertAdjacentHTML('beforeend', '<a href="/chat/srv-888"><span>变成短发美女</span><button data-testid="conversation-list-v2-item-hide" aria-label="归档对话"></button><button data-testid="chat_list_item_more_button" aria-label="更多"></button></a>')
    await rtDb.finish()
    expect(writes.map((raw) => JSON.parse(raw).path)).toEqual(['/chat/local_temp123', '/chat/srv-888'])
    expect(fDb.document.querySelector('a[href="/chat/srv-888"]')!.textContent).toBe(name)
  })

  it('reuse 动作在目标页为空路径（如首页）且当前页为未命名旧会话时不误复用，触发回到首页', async () => {
    const f = fixture('grok', '<main><textarea></textarea></main>', new Map(), { action: 'reuse', url: home })
    f.location.pathname = '/c/unrelated-old-chat'
    expect(await f.runtime.prepare()).toEqual({ status: 'daily-navigation', action: 'index', url: 'https://example.com' })
  })

  it('Flow 项目页侧栏含同名「库」链接与顶栏搜索框时，仍优先走顶栏菜单改名 .editable-text-input', async () => {
    const flowHtml = `
      <aside><a href="/project/flow-99">folder 库 add keyboard_arrow_up</a></aside>
      <header>
        <input class="editable-text-input" value="12月 01 - 19:40">
        <button id="header-more" aria-label="更多项目选项" aria-haspopup="menu">more_vert</button>
        <input class="search-input" type="search" value="">
      </header>
      <main><textarea></textarea></main>`
    const { document, window } = parseHTML('<html><body>' + flowHtml + '</body></html>')
    document.querySelector('#header-more')!.getBoundingClientRect = () => ({ top: 18, left: 252, width: 40, height: 40, right: 292, bottom: 58 }) as DOMRect
    document.querySelector('.editable-text-input')!.getBoundingClientRect = () => ({ top: 25, left: 68, width: 184, height: 26, right: 252, bottom: 51 }) as DOMRect
    document.querySelector('.search-input')!.getBoundingClientRect = () => ({ top: 25, left: 438, width: 382, height: 26, right: 820, bottom: 51 }) as DOMRect
    const location = new URL(home + 'project/flow-99')
    const stored = new Map<string, string>()
    const localStorage = { getItem: (k: string) => stored.get(k), setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k) }
    const tClick = async (el: HTMLElement) => {
      if (el.id === 'header-more') {
        document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button id="flow-ren" role="menuitem">edit 重命名</button></div>')
      }
    }
    const rt = new Function('cfg', 'document', 'location', 'localStorage', 'tClick', 'complete', `
      const sleep = async () => {};
      const visible = el => !el.hidden && !el.closest('[hidden]');
      const pickEditor = () => document.querySelector('textarea');
      const tMove = async () => {};
      const tTypeInto = async (el, text) => el.value = text;
      const tKey = async () => {};
      ${buildDailySessionRuntime('flow')}
      return { prepare: prepareDailySession, finish: finishDailySession };
    `)({ siteId: 'flow', dailyName: name, dailyAccount: 'profile-2', dailyPage: { action: 'recover-project', url: location.href }, prompt }, document, location, localStorage, tClick, vi.fn())
    void window
    expect(await rt.prepare()).toBeNull()
    await rt.finish()
    expect((document.querySelector('.editable-text-input') as HTMLInputElement).value).toBe(name)
    expect((document.querySelector('.search-input') as HTMLInputElement).value).toBe('')
  })

  it('跳过仅含上传 file input 的空菜单并容忍 Grok 已在空白首页且新建按钮被遮挡时不误点遮罩', async () => {
    const f = fixture('grok', '<aside><button id="new-g">新建聊天 Ctrl J</button></aside><div id="overlay"></div><main><div class="ProseMirror" contenteditable="true"></div></main>')
    ;(f.document as unknown as { elementFromPoint?: () => Element | null }).elementFromPoint = () => f.document.querySelector('#overlay')
    const edRt = new Function('cfg', 'document', 'location', 'localStorage', 'tClick', 'complete', `
      const sleep = async () => {};
      const visible = el => !el.hidden && !el.closest('[hidden]');
      const pickEditor = () => document.querySelector('.ProseMirror');
      const tMove = async () => {};
      const tTypeInto = async () => {};
      const tKey = async () => {};
      ${buildDailySessionRuntime('grok')}
      return { prepare: prepareDailySession };
    `)({ siteId: 'grok', dailyName: name, dailyAccount: 'profile-2', dailyPage: { action: 'index', url: home }, prompt },
      f.document, f.location,
      { getItem: (k: string) => f.stored.get(k), setItem: (k: string, v: string) => f.stored.set(k, v), removeItem: (k: string) => f.stored.delete(k) },
      f.click, vi.fn())
    expect(await edRt.prepare()).toBeNull()
    expect(f.click).not.toHaveBeenCalled()

    const fDb = fixture('doubao', '<aside><button>新建对话</button><a href="/chat/old">旧</a></aside><div role="menu"><input type="file"></div><main><textarea></textarea></main>')
    const rtDb = new Function('cfg', 'document', 'location', 'localStorage', 'tClick', 'complete', `
      const sleep = async () => {};
      const visible = el => !el.hidden && !el.closest('[hidden]');
      const pickEditor = () => document.querySelector('textarea');
      const tMove = async () => {};
      const tTypeInto = async (el, text) => el.value = text;
      const tKey = async () => {};
      ${buildDailySessionRuntime('doubao')}
      return { prepare: prepareDailySession, arm: armDailySession, finish: finishDailySession };
    `)({ siteId: 'doubao', dailyName: name, dailyAccount: 'profile-2', dailyPage: { action: 'index', url: home }, prompt },
      fDb.document, fDb.location,
      { getItem: (k: string) => fDb.stored.get(k), setItem: (k: string, v: string) => fDb.stored.set(k, v), removeItem: (k: string) => fDb.stored.delete(k) },
      async (el: HTMLElement) => {
        if ((el.textContent || '').trim() === '新建对话') {
          fDb.document.querySelector('a[href="/chat/old"]')?.removeAttribute('href')
          return
        }
        if (el.getAttribute('aria-label') === '更多') {
          fDb.document.body.insertAdjacentHTML('beforeend', '<div role="menu"><div role="menuitem">重命名<span>Ctrl+Shift+R</span></div></div>')
        } else if (/重命名/.test(el.textContent || '')) {
          fDb.document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><input value="新"><button id="ok">确认</button></div>')
        } else if (el.id === 'ok') {
          fDb.document.querySelector('a[href="/chat/s2"]')!.textContent = name
          fDb.document.querySelector('[role="dialog"]')!.remove()
        }
      }, vi.fn())
    await rtDb.prepare()
    fDb.location.pathname = '/chat/s2'
    fDb.document.querySelector('aside')!.insertAdjacentHTML('beforeend', '<a href="/chat/s2"><span>新</span><button aria-label="更多"></button></a>')
    rtDb.arm()
    await rtDb.finish()
    expect(fDb.document.querySelector('a[href="/chat/s2"]')!.textContent).toBe(name)
  })

  it('Grok 读历史期间从首页被重定向到旧 /c/ 会话时，仍点击新建聊天回到空白首页', async () => {
    const html = `
      <aside id="app-sidebar">
        <button id="new-g">新建聊天 Ctrl J</button>
        <button aria-label="旧聊天 的操作"></button>
      </aside>
      <main><div class="ProseMirror" contenteditable="true"></div></main>`
    const f = fixture('grok', html)
    let readCount = 0
    const origQsa = f.document.querySelectorAll.bind(f.document)
    f.document.querySelectorAll = ((sel: string) => {
      if (sel.includes('aria-label$="的操作"')) {
        readCount += 1
        if (readCount >= 2) f.location.pathname = '/c/old-chat'
      }
      return origQsa(sel)
    }) as typeof f.document.querySelectorAll
    let clickedNew = false
    const rt = new Function('cfg', 'document', 'location', 'localStorage', 'tClick', 'complete', `
      const sleep = async () => {};
      const visible = el => !el.hidden && !el.closest('[hidden]');
      const pickEditor = () => document.querySelector('.ProseMirror');
      const tMove = async () => {};
      const tTypeInto = async () => {};
      const tKey = async () => {};
      ${buildDailySessionRuntime('grok')}
      return { prepare: prepareDailySession };
    `)({ siteId: 'grok', dailyName: name, dailyAccount: 'profile-2', dailyPage: { action: 'index', url: home }, prompt },
      f.document, f.location,
      { getItem: (k: string) => f.stored.get(k), setItem: (k: string, v: string) => f.stored.set(k, v), removeItem: (k: string) => f.stored.delete(k) },
      async (el: HTMLElement) => {
        if (el.id === 'new-g') {
          clickedNew = true
          f.location.pathname = '/'
        }
      }, vi.fn())
    expect(await rt.prepare()).toBeNull()
    expect(clickedNew).toBe(true)
    expect(f.location.pathname).toBe('/')
  })

  it('元宝 .yb-recent-conv-list__item 与 Gemini gem-nav-list-item 「的更多选项」完成每日重命名', async () => {
    const ybHtml = `
      <aside>
        <div class="yb-recent-conv-list">
          <div data-conversation-id="cid-1" class="yb-recent-conv-list__item active">
            <div class="yb-recent-conv-list__item-name">生成短发美女图片</div>
            <div class="yb-recent-conv-list__dropdown-trigger" aria-label="更多" role="button"></div>
          </div>
        </div>
      </aside><main><textarea></textarea></main>`
    const fYb = fixture('yuanbao', ybHtml, new Map([[key('yuanbao'), JSON.stringify({ name, before: [], path: '/chat/naQivTmsDa/cid-1', newSession: true, promptHash: 'h' })]]))
    fYb.location.pathname = '/chat/naQivTmsDa/cid-1'
    fYb.document.addEventListener('click', (e) => {
      const el = e.target as unknown as HTMLElement
      if (el.getAttribute('aria-label') === '更多') {
        fYb.document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button>重命名</button></div>')
      } else if (el.textContent === '重命名') {
        fYb.document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><input value="生成短发美女图片"><button>保存</button></div>')
        fYb.document.querySelector('[role="dialog"] button')!.addEventListener('click', () => {
          fYb.document.querySelector('.yb-recent-conv-list__item-name')!.textContent = (fYb.document.querySelector('[role="dialog"] input') as HTMLInputElement).value
          fYb.document.querySelector('[role="dialog"]')!.remove()
        })
      }
    })
    const rtYb = new Function('cfg', 'document', 'location', 'localStorage', 'tClick', 'complete', `
      const sleep = async () => {};
      const visible = el => !el.hidden && !el.closest('[hidden]');
      const pickEditor = () => document.querySelector('textarea');
      const tMove = async () => {};
      const tTypeInto = async (el, text) => el.value = text;
      const tKey = async () => {};
      ${buildDailySessionRuntime('yuanbao')}
      return { prepare: prepareDailySession };
    `)({ siteId: 'yuanbao', dailyName: name, dailyAccount: 'profile-2', dailyPage: { action: 'open', url: home + 'chat/naQivTmsDa/cid-1' }, prompt },
      fYb.document, fYb.location,
      { getItem: (k: string) => fYb.stored.get(k), setItem: (k: string, v: string) => fYb.stored.set(k, v), removeItem: (k: string) => fYb.stored.delete(k) },
      async (el: HTMLElement) => el.click(), vi.fn())
    expect(await rtYb.prepare()).toBeNull()
    expect(fYb.document.querySelector('.yb-recent-conv-list__item-name')!.textContent).toBe(name)

    const gemHtml = `
      <aside>
        <gem-nav-list-item>
          <a href="/app/gem-1">亚洲女性短发写真生成</a>
          <button id="gem-more" aria-label="“亚洲女性短发写真生成”的更多选项"></button>
        </gem-nav-list-item>
      </aside><main><textarea></textarea></main>`
    const fGem = fixture('gemini', gemHtml, new Map([[key('gemini'), JSON.stringify({ name, before: [], path: '/app/gem-1', newSession: true, promptHash: 'h' })]]))
    fGem.location.pathname = '/app/gem-1'
    fGem.document.addEventListener('click', (e) => {
      const el = e.target as unknown as HTMLElement
      if (el.id === 'gem-more') {
        fGem.document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button role="menuitem">重命名</button></div>')
      } else if (el.textContent === '重命名') {
        fGem.document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><input value="亚洲女性短发写真生成"><button>保存</button></div>')
        fGem.document.querySelector('[role="dialog"] button')!.addEventListener('click', () => {
          fGem.document.querySelector('a[href="/app/gem-1"]')!.textContent = (fGem.document.querySelector('[role="dialog"] input') as HTMLInputElement).value
          fGem.document.querySelector('[role="dialog"]')!.remove()
        })
      }
    })
    const rtGem = new Function('cfg', 'document', 'location', 'localStorage', 'tClick', 'complete', `
      const sleep = async () => {};
      const visible = el => !el.hidden && !el.closest('[hidden]');
      const pickEditor = () => document.querySelector('textarea');
      const tMove = async () => {};
      const tTypeInto = async (el, text) => el.value = text;
      const tKey = async () => {};
      ${buildDailySessionRuntime('gemini')}
      return { prepare: prepareDailySession };
    `)({ siteId: 'gemini', dailyName: name, dailyAccount: 'profile-2', dailyPage: { action: 'open', url: home + 'app/gem-1' }, prompt },
      fGem.document, fGem.location,
      { getItem: (k: string) => fGem.stored.get(k), setItem: (k: string, v: string) => fGem.stored.set(k, v), removeItem: (k: string) => fGem.stored.delete(k) },
      async (el: HTMLElement) => el.click(), vi.fn())
    expect(await rtGem.prepare()).toBeNull()
    expect(fGem.document.querySelector('a[href="/app/gem-1"]')!.textContent).toBe(name)
  })

  it('元宝真实 .yb-nav + .yb-dropdown li.编辑名称 + .t-dialog textarea 与 Gemini 多 mat-nav-list + .chat-history-list 完成重命名', async () => {
    const ybHtml = `
      <div class="yb-nav yb-nav-common">
        <div class="yb-new-chat-entry"><div>新建对话</div></div>
        <div class="yb-recent-conv-list">
          <div data-conversation-id="cid-yb" class="yb-recent-conv-list__item active">
            <div class="yb-recent-conv-list__item-name">生成短发美女图片</div>
            <div class="yb-recent-conv-list__dropdown-trigger" aria-label="更多" role="button"></div>
          </div>
        </div>
      </div><main><textarea></textarea></main>`
    const fYb = fixture('yuanbao', ybHtml, new Map([[key('yuanbao'), JSON.stringify({ name, before: [], path: '/chat/naQivTmsDa/cid-yb', newSession: true, promptHash: 'h' })]]))
    fYb.location.pathname = '/chat/naQivTmsDa/cid-yb'
    fYb.document.addEventListener('click', (e) => {
      const el = e.target as unknown as HTMLElement
      if (el.getAttribute('aria-label') === '更多') {
        fYb.document.body.insertAdjacentHTML('beforeend', '<div class="t-popup__content yb-dropdown"><div class="yb-dropdown__menu"><li class="yb-dropdown__item"><span class="yb-dropdown__item-text">编辑名称</span></li></div></div>')
      } else if (el.closest('.yb-dropdown__item')) {
        fYb.document.body.insertAdjacentHTML('beforeend', '<div class="t-dialog"><textarea class="t-textarea__inner edit-session-title">生成短发美女图片</textarea><button class="t-btn">确认</button></div>')
        fYb.document.querySelector('.t-dialog .t-btn')!.addEventListener('click', () => {
          fYb.document.querySelector('.yb-recent-conv-list__item-name')!.textContent = (fYb.document.querySelector('.edit-session-title') as HTMLTextAreaElement).value
          fYb.document.querySelector('.t-dialog')!.remove()
        })
      }
    })
    const rtYb = new Function('cfg', 'document', 'location', 'localStorage', 'tClick', 'complete', `
      const sleep = async () => {};
      const visible = el => !el.hidden && !el.closest('[hidden]');
      const pickEditor = () => document.querySelector('main textarea');
      const tMove = async () => {};
      const tTypeInto = async (el, text) => el.value = text;
      const tKey = async () => {};
      ${buildDailySessionRuntime('yuanbao')}
      return { prepare: prepareDailySession };
    `)({ siteId: 'yuanbao', dailyName: name, dailyAccount: 'profile-2', dailyPage: { action: 'open', url: home + 'chat/naQivTmsDa/cid-yb' }, prompt },
      fYb.document, fYb.location,
      { getItem: (k: string) => fYb.stored.get(k), setItem: (k: string, v: string) => fYb.stored.set(k, v), removeItem: (k: string) => fYb.stored.delete(k) },
      async (el: HTMLElement) => el.click(), vi.fn())
    expect(await rtYb.prepare()).toBeNull()
    expect(fYb.document.querySelector('.yb-recent-conv-list__item-name')!.textContent).toBe(name)

    const gemHtml = `
      <nav role="navigation"><button>发起新对话</button></nav>
      <div class="chat-history-list">
        <gem-nav-list-item data-test-id="conversation" data-conversation-id="c_gem2">
          <a class="is-active">东亚女性短发形象生成</a>
          <button id="gem-more" aria-label="“东亚女性短发形象生成”的更多选项"></button>
        </gem-nav-list-item>
      </div><main><textarea></textarea></main>`
    const fGem = fixture('gemini', gemHtml, new Map([[key('gemini'), JSON.stringify({ name, before: [], path: '/app/gem2', newSession: true, promptHash: 'h' })]]))
    fGem.location.pathname = '/app/gem2'
    fGem.document.addEventListener('click', (e) => {
      const el = e.target as unknown as HTMLElement
      if (el.id === 'gem-more') {
        fGem.document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button role="menuitem">重命名</button></div>')
      } else if (el.textContent === '重命名') {
        fGem.document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><input value="东亚女性短发形象生成"><button>保存</button></div>')
        fGem.document.querySelector('[role="dialog"] button')!.addEventListener('click', () => {
          fGem.document.querySelector('gem-nav-list-item a')!.textContent = (fGem.document.querySelector('[role="dialog"] input') as HTMLInputElement).value
          fGem.document.querySelector('[role="dialog"]')!.remove()
        })
      }
    })
    const rtGem = new Function('cfg', 'document', 'location', 'localStorage', 'tClick', 'complete', `
      const sleep = async () => {};
      const visible = el => !el.hidden && !el.closest('[hidden]');
      const pickEditor = () => document.querySelector('main textarea');
      const tMove = async () => {};
      const tTypeInto = async (el, text) => el.value = text;
      const tKey = async () => {};
      ${buildDailySessionRuntime('gemini')}
      return { prepare: prepareDailySession };
    `)({ siteId: 'gemini', dailyName: name, dailyAccount: 'profile-2', dailyPage: { action: 'open', url: home + 'app/gem2' }, prompt },
      fGem.document, fGem.location,
      { getItem: (k: string) => fGem.stored.get(k), setItem: (k: string, v: string) => fGem.stored.set(k, v), removeItem: (k: string) => fGem.stored.delete(k) },
      async (el: HTMLElement) => el.click(), vi.fn())
    expect(await rtGem.prepare()).toBeNull()
    expect(fGem.document.querySelector('gem-nav-list-item a')!.textContent).toBe(name)
  })

  it('ChatGPT 升级 /c/local-chatgpt 临时路径并跳过置顶旧会话，命中 4 层外框的「聊天操作」完成重命名', async () => {
    const cgHtml = `
      <nav>
        <button>新聊天</button>
        <div class="group"><a href="/c/pinned-1">置顶旧对话</a><button aria-label="聊天操作"></button></div>
      </nav><main><textarea></textarea></main>`
    const writes: string[] = []
    const f = fixture('chatgpt', cgHtml)
    const rt = new Function('cfg', 'document', 'location', 'localStorage', 'tClick', 'complete', `
      const sleep = async () => {};
      const visible = el => !el.hidden && !el.closest('[hidden]');
      const pickEditor = () => document.querySelector('main textarea');
      const tMove = async () => {};
      const tTypeInto = async (el, text) => el.value = text;
      const tKey = async () => {};
      ${buildDailySessionRuntime('chatgpt')}
      return { prepare: prepareDailySession, arm: armDailySession, finish: finishDailySession };
    `)({ siteId: 'chatgpt', dailyName: name, dailyAccount: 'profile-2', dailyPage: { action: 'index', url: home }, prompt },
      f.document, f.location,
      {
        getItem: (k: string) => f.stored.get(k),
        setItem: (k: string, v: string) => { writes.push(v); f.stored.set(k, v) },
        removeItem: (k: string) => f.stored.delete(k),
      },
      async (el: HTMLElement) => {
        if (el.getAttribute('aria-label') === '聊天操作' && el.closest('.group')?.querySelector('a[href="/c/server-999"]')) {
          f.document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button role="menuitem">重命名</button></div>')
        } else if (el.textContent === '重命名') {
          f.document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><input value="临时"><button>保存</button></div>')
          f.document.querySelector('[role="dialog"] button')!.addEventListener('click', () => {
            f.document.querySelector('a[href="/c/server-999"]')!.textContent = (f.document.querySelector('[role="dialog"] input') as HTMLInputElement).value
            f.document.querySelector('[role="dialog"]')!.remove()
          })
        } else {
          el.click()
        }
      }, vi.fn())
    await rt.prepare()
    f.location.pathname = '/c/local-chatgpt%3A123'
    rt.arm()
    f.location.pathname = '/c/server-999'
    f.document.querySelector('nav')!.insertAdjacentHTML(
      'beforeend',
      '<div class="group"><div><div><div><a href="/c/server-999">临时</a></div></div></div><button aria-label="聊天操作"></button></div>',
    )
    await rt.finish()
    expect(writes.map((raw) => JSON.parse(raw).path)).toEqual(['/c/local-chatgpt%3A123', '/c/server-999'])
    expect(f.document.querySelector('a[href="/c/server-999"]')!.textContent).toBe(name)
    expect(f.document.querySelector('a[href="/c/pinned-1"]')!.textContent).toBe('置顶旧对话')
  })

  it('Grok 复用当日会话时绝不误点「的操作」按钮，只打开真实会话行', async () => {
    const html = `
      <aside id="app-sidebar">
        <button>新建聊天</button>
        <ul><li><span class="title">${name}</span><button id="grok-opts" aria-label="${name} 的操作">...</button></li></ul>
      </aside><main><div class="ProseMirror" contenteditable="true"></div></main>`
    const clicks: string[] = []
    const f = fixture('grok', html)
    const rt = new Function('cfg', 'document', 'location', 'localStorage', 'tClick', 'complete', `
      const sleep = async () => {};
      const visible = el => !el.hidden && !el.closest('[hidden]');
      const pickEditor = () => document.querySelector('.ProseMirror');
      const tMove = async () => {};
      const tTypeInto = async () => {};
      const tKey = async () => {};
      ${buildDailySessionRuntime('grok')}
      return { prepare: prepareDailySession };
    `)({ siteId: 'grok', dailyName: name, dailyAccount: 'profile-2', dailyPage: { action: 'index', url: home }, prompt },
      f.document, f.location,
      { getItem: (k: string) => f.stored.get(k), setItem: (k: string, v: string) => f.stored.set(k, v), removeItem: (k: string) => f.stored.delete(k) },
      async (el: HTMLElement) => {
        clicks.push(el.id || el.textContent?.trim() || '')
        if (el.className === 'title') f.location.pathname = '/c/today-grok'
      }, vi.fn())
    expect(await rt.prepare()).toBeNull()
    expect(clicks).toEqual([name])
    expect(clicks).not.toContain('grok-opts')
    expect(f.location.pathname).toBe('/c/today-grok')
  })

  it('Flow 顶栏菜单含零空格「edit重命名」图标前缀时仍准确点中重命名', async () => {
    const html = '<main><header><button id="flow-more" aria-label="more_vert"></button></header><textarea></textarea></main>'
    const f = fixture('flow', html, new Map([[key('flow'), JSON.stringify({ name, before: [], path: '/project/p-edit', newSession: true, promptHash: 'h' })]]))
    f.location.pathname = '/project/p-edit'
    ;(f.document.querySelector('#flow-more') as HTMLElement).getBoundingClientRect = () => ({ left: 260, top: 20, right: 292, bottom: 52, width: 32, height: 32, x: 260, y: 20, toJSON: () => ({}) })
    f.document.addEventListener('click', (e) => {
      const el = e.target as unknown as HTMLElement
      if (el.id === 'flow-more') {
        f.document.body.insertAdjacentHTML('beforeend', '<div class="cdk-overlay-pane"><button role="menuitem"><i>edit</i><span>重命名</span></button><button role="menuitem">删除</button></div>')
      } else if (el.closest('.cdk-overlay-pane') && (el.textContent || '').includes('重命名')) {
        f.document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><input value="12月 02"><button>保存</button></div>')
        f.document.querySelector('[role="dialog"] button')!.addEventListener('click', () => {
          f.document.title = `${(f.document.querySelector('[role="dialog"] input') as HTMLInputElement).value} - Google Flow`
          f.document.querySelector('[role="dialog"]')!.remove()
        })
      }
    })
    const rt = new Function('cfg', 'document', 'location', 'localStorage', 'tClick', 'complete', `
      const sleep = async () => {};
      const visible = el => !el.hidden && !el.closest('[hidden]');
      const pickEditor = () => document.querySelector('textarea');
      const tMove = async () => {};
      const tTypeInto = async (el, text) => el.value = text;
      const tKey = async () => {};
      ${buildDailySessionRuntime('flow')}
      return { prepare: prepareDailySession };
    `)({ siteId: 'flow', dailyName: name, dailyAccount: 'profile-2', dailyPage: { action: 'open', url: home + 'project/p-edit' }, prompt },
      f.document, f.location,
      { getItem: (k: string) => f.stored.get(k), setItem: (k: string, v: string) => f.stored.set(k, v), removeItem: (k: string) => f.stored.delete(k) },
      async (el: HTMLElement) => el.click(), vi.fn())
    expect(await rt.prepare()).toBeNull()
    expect(f.document.title).toContain(name)
  })

  it('豆包冷启动时先等待异步加载的历史条目，命中当日会话时不误点「新对话」', async () => {
    const f = fixture('doubao', '<nav><button id="new-db">新对话</button></nav><main><textarea></textarea></main>')
    let ticks = 0
    let clickedNew = false
    const rt = new Function('cfg', 'document', 'location', 'localStorage', 'tClick', 'complete', 'tick', `
      const sleep = async () => tick();
      const visible = el => !el.hidden && !el.closest('[hidden]');
      const pickEditor = () => document.querySelector('main textarea');
      const tMove = async () => {};
      const tTypeInto = async () => {};
      const tKey = async () => {};
      ${buildDailySessionRuntime('doubao')}
      return { prepare: prepareDailySession };
    `)({ siteId: 'doubao', dailyName: name, dailyAccount: 'profile-2', dailyPage: { action: 'index', url: home }, prompt },
      f.document, f.location,
      { getItem: (k: string) => f.stored.get(k), setItem: (k: string, v: string) => f.stored.set(k, v), removeItem: (k: string) => f.stored.delete(k) },
      async (el: HTMLElement) => { if (el.id === 'new-db') clickedNew = true }, vi.fn(),
      () => {
        ticks += 1
        if (ticks === 4) f.document.querySelector('nav')!.insertAdjacentHTML('beforeend', `<a href="/chat/today-db">${name}</a>`)
      })
    const transition = await rt.prepare()
    expect(clickedNew).toBe(false)
    expect(transition).toEqual({ status: 'daily-navigation', action: 'open', url: 'https://example.com/chat/today-db' })
  })

  it('Grok 操作按钮嵌套在无 <a> 的行容器或当前已在当日会话时，也能准确打开或直接复用', async () => {
    const htmlNested = `
      <aside id="app-sidebar">
        <button>新建聊天</button>
        <div class="sidebar-row">
          <div class="row-title"><button id="grok-row-btn">${name}</button></div>
          <div class="row-actions"><button id="grok-opts-nested" aria-label="${name}的操作">...</button></div>
        </div>
      </aside><main><div class="ProseMirror" contenteditable="true"></div></main>`
    const clicks: string[] = []
    const f1 = fixture('grok', htmlNested)
    const runPrep = (f: ReturnType<typeof fixture>, onClick: (el: HTMLElement) => Promise<void>) => new Function('cfg', 'document', 'location', 'localStorage', 'tClick', 'complete', `
      const sleep = async () => {};
      const visible = el => !el.hidden && !el.closest('[hidden]');
      const pickEditor = () => document.querySelector('.ProseMirror');
      const tMove = async () => {};
      const tTypeInto = async () => {};
      const tKey = async () => {};
      ${buildDailySessionRuntime('grok')}
      return { prepare: prepareDailySession };
    `)({ siteId: 'grok', dailyName: name, dailyAccount: 'profile-2', dailyPage: { action: 'index', url: home }, prompt },
      f.document, f.location,
      { getItem: (k: string) => f.stored.get(k), setItem: (k: string, v: string) => f.stored.set(k, v), removeItem: (k: string) => f.stored.delete(k) },
      onClick, vi.fn())
    const rt1 = runPrep(f1, async (el) => {
      clicks.push(el.id || el.textContent?.trim() || '')
      if (el.id === 'grok-row-btn') f1.location.pathname = '/c/today-grok'
    })
    expect(await rt1.prepare()).toBeNull()
    expect(clicks).toEqual(['grok-row-btn'])
    expect(f1.location.pathname).toBe('/c/today-grok')

    const htmlActive = `
      <aside id="app-sidebar">
        <button>新建聊天</button>
        <div class="sidebar-row selected">
          <button id="grok-cur-btn">${name}</button>
          <div class="row-actions"><button id="grok-opts-active" aria-label="${name}的操作">...</button></div>
        </div>
      </aside><main><div class="ProseMirror" contenteditable="true"></div></main>`
    const clicks2: string[] = []
    const f2 = fixture('grok', htmlActive)
    f2.location.pathname = '/c/today-grok'
    const rt2 = runPrep(f2, async (el) => { clicks2.push(el.id || '') })
    expect(await rt2.prepare()).toBeNull()
    expect(clicks2).toEqual([])
  })
})
