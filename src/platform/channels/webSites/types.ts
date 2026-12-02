import type { WebChannelId } from '../../../domain/shared/webChannels'

/**
 * 每个网页站点一个「驱动」：登录探测、配置应用、输入框 / 发送按钮定位、结果提取、失败 / 校验识别。
 *
 * 驱动以「注入页面的 JS 片段」形式提供（站点 DOM 只能在页面里读），由 `webChannelScripts` 统一拼装：
 * - `probe`：同步片段，可用 `host / path / text / hasPw / hasEditor / discover / visibleEl`，必须 `return` 一个对象；
 * - `runtime`：必须定义 `const site = { prepare, findEditor, applyConfig, attachInputs, snapshot, submit, failure, collect, onTimeout }`，
 *   可用通用 DOM 辅助、结果收集辅助与原生可信输入桥（`tClick / tKey / tTypeInto / tSetFiles ...`）。
 */
export interface WebSiteDriver {
  id: WebChannelId
  /** true：只用原生可信输入（CDP），原生失败直接报错，绝不退回合成事件 */
  strictTrusted: boolean
  probe: string
  runtime: string
  /** 是否拼入旧版合成事件片段（`webChannelLegacyHelpers`）；只有豆包需要，严格站点绝不能开 */
  legacyHelpers?: boolean
}

/** 结果状态里带 code 时，适配器据此决定是否自动恢复。 */
export const FLOW_UNUSUAL_ACTIVITY_CODE = 'flow-unusual-activity'
export const YUANBAO_STALE_BUNDLE_CODE = 'yuanbao-stale-bundle'
