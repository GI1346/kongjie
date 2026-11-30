import type { WebChannelId } from '../../../domain/shared/webChannels'
import { DOUBAO_DRIVER } from './doubao'
import { FLOW_DRIVER } from './flow'
import type { WebSiteDriver } from './types'

export type { WebSiteDriver } from './types'
export { FLOW_UNUSUAL_ACTIVITY_CODE } from './types'

const DRIVERS: Partial<Record<WebChannelId, WebSiteDriver>> = {
  flow: FLOW_DRIVER,
  doubao: DOUBAO_DRIVER,
}

/** 按站点取驱动（每个站点一个文件，见 `webSites/*.ts`）。尚未接入的站点沿用旧逻辑（与豆包同一套）。 */
export function getWebSiteDriver(siteId: WebChannelId): WebSiteDriver {
  return DRIVERS[siteId] ?? DOUBAO_DRIVER
}
