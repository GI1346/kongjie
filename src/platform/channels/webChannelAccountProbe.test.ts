import { parseHTML } from 'linkedom'
import { describe, expect, it } from 'vitest'
import type { WebChannelId } from '../../domain/shared/webChannels'
import { parseWebAccountIdentity, webAccountIdentityExpression } from './webChannelAccountProbe'
import { parseWebChannelProbe, webChannelProbeScript } from './webChannelScripts'

const context = (html: string) => parseHTML('<html><body>' + html + '</body></html>')
function readIdentity(site: WebChannelId, html: string) {
  const { document } = context('<article><img alt="Other (other@example.com)"></article>' + html)
  return parseWebAccountIdentity(new Function('document', 'return ' + webAccountIdentityExpression(site))(document))
}

describe('webChannelAccountProbe', () => {
  it.each([
    ['flow', '<header><button aria-label="Google Account: 小明 (a@b.com)"></button></header>', '小明'],
    ['gemini', '<a aria-label="Google 帐号：大泽 (abc@example.com)"></a>', '大泽'],
    ['doubao', '<button title="打开个人主页"><img data-testid="chat_header_avatar_button"><span>画画的人</span></button>', '画画的人'],
    ['deepseek', '<nav><div class="user-info"><span class="username">小谷</span></div></nav>', '小谷'],
    ['chatgpt', '<button data-testid="accounts-profile-button"><span aria-hidden="true">AL</span><span>Alice</span><span>Plus</span></button>', 'Alice'],
    ['grok', '<button data-testid="user-menu-button" aria-label="Account menu"><span>grok-user@sample.dev</span></button>', 'grok-user@sample.dev'],
    ['yuanbao', '<div class="yb-common-nav__ft__avatar"><p class="nick-info-name">138****8888</p></div>', '138****8888'],
  ] as const)('%s 只从当前账号控件提取名称或联系方式', (site, html, expected) => {
    expect(readIdentity(site, html)).toBe(expected)
  })
  it('优先昵称、邮箱、手机号；不接受正文头像和未登录占位', () => {
    expect(parseWebAccountIdentity({ email: 'a@b.com', name: ' 小明 ', phone: '1234567890' })).toBe('小明')
    expect(parseWebAccountIdentity({ name: '  ', email: 'a@b.com' })).toBe('a@b.com')
    expect(parseWebAccountIdentity(null)).toBeUndefined()
    expect(readIdentity('doubao', '<aside><img class="avatar" alt="other@example.com"></aside>')).toBeUndefined()
    expect(readIdentity('yuanbao', '<div class="yb-common-nav__ft__avatar"><p class="nick-info-name">未登录</p></div>')).toBeUndefined()
  })
  it('渠道之外的页面不读取账号标识；登录域与未知页面分开', () => {
    const { document } = context('<textarea></textarea>')
    const script = new Function('document', 'location', 'return ' + webChannelProbeScript('gemini', 'https://gemini.google.com/app'))
    expect(parseWebChannelProbe(script(document, { hostname: 'evilgemini.google.com', pathname: '/' }))).toMatchObject({ status: 'unknown', loggedIn: false })
    expect(parseWebChannelProbe(script(document, { hostname: 'accounts.google.com', pathname: '/' }))).toMatchObject({ status: 'logged-out' })
  })

  it('Google Flow 跳转到 flow.google.com 且主页仅展示「add_2 新项目」或项目卡时仍识别为已登录', () => {
    const { document } = context('<button id="new-flow">add_2 新项目</button><flow-project-card></flow-project-card>')
    for (const el of document.querySelectorAll('#new-flow, flow-project-card')) {
      el.getBoundingClientRect = () => ({ width: 120, height: 36, top: 20, left: 20, right: 140, bottom: 56 }) as DOMRect
    }
    const script = new Function('document', 'location', 'return ' + webChannelProbeScript('flow', 'https://labs.google/fx/tools/flow'))
    expect(parseWebChannelProbe(script(document, { hostname: 'flow.google.com', pathname: '/' }))).toMatchObject({
      loggedIn: true,
      status: 'logged-in',
    })
  })

  it('LibTV 页面可见「会员中心」与算力且无登录按钮时识别为已登录；出现「登录/注册」按钮时识别为未登录', () => {
    const loggedInDoc = context('<header><div class="member-center">会员中心</div><span class="credit">1280</span></header>').document
    for (const el of loggedInDoc.querySelectorAll('div, span')) {
      el.getBoundingClientRect = () => ({ width: 80, height: 28, top: 10, left: 10, right: 90, bottom: 38 }) as DOMRect
    }
    const script = new Function('document', 'location', 'return ' + webChannelProbeScript('libtv', 'https://www.liblib.tv/LibTV'))
    expect(parseWebChannelProbe(script(loggedInDoc, { hostname: 'www.liblib.tv', pathname: '/LibTV' }))).toMatchObject({
      loggedIn: true,
      status: 'logged-in',
    })

    const loggedOutDoc = context('<header><button id="login">登录/注册</button></header>').document
    for (const el of loggedOutDoc.querySelectorAll('#login')) {
      el.getBoundingClientRect = () => ({ width: 80, height: 28, top: 10, left: 10, right: 90, bottom: 38 }) as DOMRect
    }
    expect(parseWebChannelProbe(script(loggedOutDoc, { hostname: 'www.liblib.tv', pathname: '/LibTV' }))).toMatchObject({
      loggedIn: false,
      status: 'logged-out',
    })
  })
})
