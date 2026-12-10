import type { WebChannelId } from '../../../domain/shared/webChannels'
import { CHATGPT_DRIVER } from './chatgpt'
import { DEEPSEEK_DRIVER } from './deepseek'
import { DOUBAO_DRIVER } from './doubao'
import { FLOW_DRIVER } from './flow'
import { GEMINI_DRIVER } from './gemini'
import { GROK_DRIVER } from './grok'
import { YUANBAO_DRIVER } from './yuanbao'
import type { WebSiteDriver } from './types'

export type { WebSiteDriver } from './types'
export { FLOW_UNUSUAL_ACTIVITY_CODE, YUANBAO_STALE_BUNDLE_CODE } from './types'

const LIBTV_DRIVER: WebSiteDriver = {
  id: 'libtv',
  strictTrusted: false,
  probe: `if (hasPw || path.includes('/login')) return { loggedIn: false, status: 'logged-out', reason: '尚未登录 LibTV' }; const loginBtn = [...document.querySelectorAll('button,[role="button"],a,span,div')].find((el) => visibleEl(el) && el.children.length === 0 && /^(登录|注册|登录\\/注册|注册\\/登录|立即登录|立即注册)$/.test((el.textContent || '').trim())); if (loginBtn) return { loggedIn: false, status: 'logged-out', reason: '尚未登录 LibTV' }; const bodyText = (document.body ? document.body.innerText : '') || ''; const hasUserWidget = [...document.querySelectorAll('header img[src*="avatar" i],header [class*="avatar" i],[class*="user-info" i],[class*="userAvatar" i],[class*="vip" i],[class*="member" i],[class*="credit" i],[class*="coin" i],[class*="power" i]')].some(visibleEl); const hasAuthCookie = /(?:^|;\\s*)(?:token|web_token|user_token|access_token|satoken|session|lib_token|liblib_token|uid|userId)=[^;\\s]+/i.test(document.cookie || ''); return (/会员中心|我的作品|个人中心|退出登录/.test(bodyText) || hasUserWidget || hasAuthCookie || hasEditor) ? { loggedIn: true } : { loggedIn: false, status: 'unknown', reason: '' };`,
  runtime: `const site = { prepare: async () => {}, findEditor: () => null, applyConfig: async () => {}, attachInputs: async () => {}, snapshot: () => null, submit: async () => { throw new Error('LibTV 请直接在右侧网页渠道中操作'); }, failure: () => null, collect: () => null, onTimeout: () => null };`,
}

const DRIVERS: Record<WebChannelId, WebSiteDriver> = {
  flow: FLOW_DRIVER,
  doubao: DOUBAO_DRIVER,
  gemini: GEMINI_DRIVER,
  libtv: LIBTV_DRIVER,
  deepseek: DEEPSEEK_DRIVER,
  grok: GROK_DRIVER,
  chatgpt: CHATGPT_DRIVER,
  yuanbao: YUANBAO_DRIVER,
}

/** 按站点取驱动（每个站点一个文件，见 `webSites/*.ts`）。 */
export function getWebSiteDriver(siteId: WebChannelId): WebSiteDriver {
  return DRIVERS[siteId]
}
