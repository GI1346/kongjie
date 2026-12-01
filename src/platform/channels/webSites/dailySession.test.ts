import { parseHTML } from 'linkedom'
import { describe, expect, it, vi } from 'vitest'
import type { WebChannelId } from '../../../domain/shared/webChannels'
import { dailyWebSessionName, runDailyWebPages, type DailyPage } from '../webChannelDailyRun'
import { buildDailySessionRuntime } from './dailySession'

const name = '2026-12-01-轻画'
const prompt = '画小猫\n画面比例：3:4'
const home = 'https://example.com/'
const channelPaths: Record<WebChannelId, string> = {
  flow: '/project/example', gemini: '/app/example', deepseek: '/a/chat/s/example', grok: '/c/example',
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
    expect(dailyWebSessionName(new Date(2027,0,2,23,59))).toBe('2027-01-02-轻画')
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
})
