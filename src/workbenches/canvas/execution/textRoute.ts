import { parseWebModelId } from '../../../domain/shared/webChannels'
import {
  channelIdForLogical,
  type CatalogChannelLike,
} from '../../../domain/project/modelCatalog'

export interface TextRoute {
  channelId: string
  /** 请求使用勾选列表中同一个真实模型 ID。 */
  model: string
}

/**
 * 文本工具的真实选路。
 *
 * 创作面板和提示词节点都只把模型当作“用户的选择”，节点上的 `channelId`
 * 可能是旧版本留下的内部值。这里从**当前启用渠道**
 * 中找能提供它的那一条；首选渠道只在确实支持该模型时保留。
 *
 * 找不到时必须返回 `null`，不能回退到旧渠道再让上游以 400 拒绝。那样既
 * 浪费一次请求，也会把“本该在本地解释的配置问题”伪装成渠道故障。
 */
export function resolveTextRoute(
  channels: readonly CatalogChannelLike[],
  preferredChannelId: string | undefined,
  model: string | undefined,
): TextRoute | null {
  const requested = (model ?? '').trim()
  if (!requested) return null
  const web = parseWebModelId(requested)
  if (web) return { channelId: 'web:' + web.siteId, model: requested }
  const channelId = channelIdForLogical(
    channels.filter((channel) => channel.enabled),
    requested,
    preferredChannelId,
  )
  return channelId ? { channelId, model: requested } : null
}
