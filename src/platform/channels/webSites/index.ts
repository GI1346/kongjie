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
  probe: `return { loggedIn: hasEditor && !hasPw, reason: hasPw ? '尚未登录 LibTV' : '' };`,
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
