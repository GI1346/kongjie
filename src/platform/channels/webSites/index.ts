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

const manualSite = (id: 'jimeng' | 'muse'): WebSiteDriver => ({
  id, strictTrusted: true,
  probe: "return { loggedIn: false, status: 'unknown', reason: '请在网页中手动确认登录状态' }",
  runtime: "throw new Error('请在网页中手动操作')",
})

const DRIVERS: Record<WebChannelId, WebSiteDriver> = {
  jimeng: manualSite('jimeng'), muse: manualSite('muse'),
  flow: FLOW_DRIVER,
  doubao: DOUBAO_DRIVER,
  gemini: GEMINI_DRIVER,
  deepseek: DEEPSEEK_DRIVER,
  grok: GROK_DRIVER,
  chatgpt: CHATGPT_DRIVER,
  yuanbao: YUANBAO_DRIVER,
}

/** 按站点取驱动（每个站点一个文件，见 `webSites/*.ts`）。 */
export function getWebSiteDriver(siteId: WebChannelId): WebSiteDriver {
  return DRIVERS[siteId]
}
