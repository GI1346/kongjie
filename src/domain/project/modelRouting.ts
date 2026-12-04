/**
 * 模型路由：一个**逻辑模型名** → 从多个渠道候选里按策略挑一个（产品文档 §7.4.1，M7）。
 *
 * 而「同一个逻辑模型在多个渠道都能出图时该用哪个」是**选路**问题。
 * 参考 `new-api` 的 `Ability`（group × model × channel × priority × weight），
 * 候选由**渠道派生**而非另建表 —— 渠道自己就带着「提供哪些模型」与「优先度 / 权重」。
 *
* 纯函数、不依赖 platform / state / React，可在 node 下单测。
*/


/**
 * 选路策略。
 *
 * 只有**有数据支撑**的三档，不做需要数据的档位：
 *  - `priority`：用户手工排的优先度（渠道上的 `priority`）；
 *  - `performance`：渠道实测延迟（`lastTestLatency`，已在存）；
 *  - `balanced`：忽略优先度，按 `weight` 加权随机分摊（多站均摊成本 / 限额）。
 *
 * 「价格优先 / 质量优先」需要价格表与质量评分，本项目目前**没有这两类数据**，
 * 故不进枚举 —— 进了也只能假排序（那是本项目反复踩过的「假功能」）。
 * 等有了数据再把它们加进来，解析函数无需改结构。
 */
export type RouteStrategy = 'priority' | 'performance' | 'balanced'

export const ROUTE_STRATEGIES: { value: RouteStrategy; label: string; hint: string }[] = [
  { value: 'priority', label: '优先度', hint: '按后台设的优先度，高的先跑' },
  { value: 'performance', label: '性能优先', hint: '按实测延迟，快的先跑' },
  { value: 'balanced', label: '均衡分摊', hint: '按权重随机，多站分摊' },
]

/**
 * 一个候选项 = 「某渠道 × 某逻辑模型」。
 *
 * `upstreamModel` 是**已经按该渠道映射表解析过**的上游 ID（恒等映射即原名）。
 * 解析不出来（`null`）的渠道不参与选路 —— 该渠道没配这个模型。
 */
export interface RouteCandidate {
  channelId: string
  credentialGroupId?: string
  /** 同一渠道内可继续尝试的分组，已按优先级排序。 */
  credentialGroupIds?: string[]
  groupPriority?: number
  enabled: boolean
  /**
   * 该渠道**此刻能不能真发请求**：令牌是否已存（离线协议由调用方传 true）。
   *
   * 为什么选路要看它：只按「已启用 + 提供该模型」筛，会把一条**没存令牌**的
   * 渠道也选进来，请求发出去必然失败；而旁边明明有一条配好的站。
   * 选路的意义正是避开这种站。
   */
  hasToken: boolean
  /** 数值越大越优先（与 new-api 的 `priority DESC` 同向） */
  priority: number
  /** 权重，>=0；`balanced` 时按 weight+10 加权随机（+10 保证 0 权重也有机会） */
  weight: number
  /** 实测往返延迟（ms）；`null` = 从未验证过，排在有实测值的后面 */
  latencyMs: number | null
  /** 该渠道映射出来的上游 ID；`null` = 该渠道未提供此模型 */
  upstreamModel: string | null
}

export interface RouteSelection {
  channelId: string
  upstreamModel: string
  credentialGroupId?: string
  credentialGroupIds?: string[]
}

export type ChannelRouteResult =
  | { ok: true; selection: RouteSelection }
  | {
      ok: false
      reason: 'channel_missing' | 'channel_disabled' | 'channel_no_token' | 'model_missing'
    }

export type NodeRouteResult =
  | {
      ok: true
      selection: RouteSelection
    }
  | {
      ok: false
      reason:
        | 'channel_missing'
        | 'channel_disabled'
        | 'channel_no_token'
        | 'model_missing'
        | 'no_provider'
    }

/**
 * 退化用的「缺省权重」：weight=0 的候选也必须有机会被选中，
 * 否则「均衡分摊」会退化成只有配过权重的渠道能出图（new-api 的 `weight+10` 同款理由）。
 */
const WEIGHT_FLOOR = 10

function weightedPick<T extends { weight: number }>(pool: readonly T[], random: number): T | null {
  if (pool.length === 0) return null
  const total = pool.reduce((sum, c) => sum + Math.max(0, c.weight) + WEIGHT_FLOOR, 0)
  // random 可能来自 Math.random()（含 1 的边界风险），夹回 [0,1)
  const r = Math.min(Math.max(random, 0), 0.999999)
  let acc = r * total
  for (const c of pool) {
    acc -= Math.max(0, c.weight) + WEIGHT_FLOOR
    if (acc <= 0) return c
  }
  return pool[pool.length - 1]!
}

/**
 * 分层：返回按「优 → 劣」排好的档位数组，每档是同分的候选列表。
 *
 * 为什么要分档而不是直接排序取第一个：new-api 的容错正是靠这个 ——
 * `retry` 时降到**下一档**，而不是原地重试同一渠道。
 */
function tiers(
  candidates: readonly RouteCandidate[],
  strategy: RouteStrategy,
): RouteCandidate[][] {
  if (strategy === 'balanced') return [candidates.slice()]

  if (strategy === 'performance') {
    // 未测过延迟（null）单独排在最后，不与「测过 = 慢」混为一档
    const measured = candidates.filter((c) => typeof c.latencyMs === 'number')
    const unknown = candidates.filter((c) => typeof c.latencyMs !== 'number')
    const groups = new Map<number, RouteCandidate[]>()
    for (const c of measured) {
      const key = c.latencyMs as number
      const list = groups.get(key)
      if (list) list.push(c)
      else groups.set(key, [c])
    }
    const ordered = [...groups.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, list]) => list)
    return unknown.length > 0 ? [...ordered, unknown] : ordered
  }

  // priority：数值降序
  const groups = new Map<
    string,
    { priority: number; groupPriority: number; list: RouteCandidate[] }
  >()
  for (const c of candidates) {
    const groupPriority = c.groupPriority ?? 0
    const key = `${c.priority}\u0000${groupPriority}`
    const group = groups.get(key)
    if (group) group.list.push(c)
    else groups.set(key, { priority: c.priority, groupPriority, list: [c] })
  }
  return [...groups.values()]
    .sort(
      (a, b) =>
        b.priority - a.priority || b.groupPriority - a.groupPriority,
    )
    .map((group) => group.list)
}

/**
 * 选路：返回应选的渠道与它对应的上游模型 ID；没有可用候选时返回 null。
 *
 * 三条口径：
 *  ① **只从「能用」的候选里选**：渠道必须启用、且该渠道确实提供了这个逻辑模型。
 *  ② **档内按权重随机**（不是固定取第一个）：同档多站时均摊，也避免所有流量压一个站。
 *  ③ **`attempt` 是降级不是重试**：attempt>0 时降到下一档（new-api 的 retry 语义）。
 *     用尽档位后停在最差一档 —— 有候选就用，总比直接失败好；是否失败由调用方决定。
 *
 * `random` 由调用方传入以保证可测（生产传 `Math.random()`）。
 */
export function selectRoute(
  candidates: readonly RouteCandidate[],
  strategy: RouteStrategy,
  options: { attempt?: number; random?: number } = {},
): RouteSelection | null {
  /**
   * 三个条件缺一不可：已启用、**有令牌**、且该渠道确实提供这个模型。
   *
   * 令牌这一条是补上的：少了它，一条没存令牌的渠道也会被选中 ——
   * 请求发出去必然失败，而旁边明明有一条配好的站。选路本就该避开这种站。
   */
  const usable = candidates.filter((c) => c.enabled && c.hasToken && c.upstreamModel)
  if (usable.length === 0) return null

  const attempt = Math.max(0, Math.floor(options.attempt ?? 0))
  const random = options.random ?? 0.5
  const tiersList = tiers(usable, strategy)
  if (tiersList.length === 0) return null

  // balanced 不分层：每次都是全池随机，attempt 只影响不到它
  const pool = tiersList[Math.min(attempt, tiersList.length - 1)]!
  const picked = weightedPick(pool, random)
  if (!picked) return null
  return {
    channelId: picked.channelId,
    upstreamModel: picked.upstreamModel as string,
    ...(picked.credentialGroupId
      ? {
          credentialGroupId: picked.credentialGroupId,
          credentialGroupIds: picked.credentialGroupIds,
        }
      : {}),
  }
}

/**
 * 候选的**最小渠道视图**：只取选路需要的字段。
 *
 * 之所以不直接 import `Channel`：让本模块保持「给什么就选什么」的纯函数形态，
 * 单测不必造一整条渠道（也避免 domain 层为选路反向依赖渠道实体）。
 */
export interface RouteChannelSource {
  id: string
  enabled: boolean
  /** 是否已存令牌；离线协议（不发真实请求）由调用方传 true */
  hasToken: boolean
  priority: number
  weight: number
  lastTestLatency: number | null
  /** 该渠道提供的模型（已选 `models` 即画布可见的那些） */
  modelIds: readonly string[]
  /** 多 Key 分组；为空时沿用渠道级 `modelIds / hasToken` 的老路径。 */
  credentialGroups?: readonly {
    id: string
    hasToken: boolean
    priority: number
    modelIds: readonly string[]
  }[]
}

/** 候选只认可该渠道或凭据分组明确勾选的真实 ID。 */
export function routeCandidatesFor(channels: readonly RouteChannelSource[], modelId: string): RouteCandidate[] {
  const id = modelId.trim()
  if (!id) return []
  return channels.flatMap((channel) => {
    const base = { channelId: channel.id, enabled: channel.enabled, priority: channel.priority, weight: channel.weight, latencyMs: channel.lastTestLatency, upstreamModel: id }
    if (!channel.credentialGroups?.length) {
      return channel.modelIds.includes(id) ? [{ ...base, hasToken: channel.hasToken }] : []
    }
    return channel.credentialGroups.filter((group) => group.modelIds.includes(id))
      .sort((a, b) => b.priority - a.priority)
      .map((group) => ({ ...base, credentialGroupId: group.id, credentialGroupIds: [group.id], groupPriority: group.priority, hasToken: group.hasToken }))
  })
}

/**
 * 「这次该发给谁」：按逻辑模型名解析出**最终渠道 + 该渠道的上游 ID**。
 *
 * 选路策略是**全局**的（用户 2026-09-29 第 12 轮）：它决定所有渠道之间共用的
 * 那把尺子，由调用方从设置里读出来显式传入；不传时回落 `priority`
 * （手工排的优先度，不需要任何实测数据，行为最可预测）。
 *
 * 为什么不再看渠道自己的 `routeStrategy`：候选可能各自声明不同策略，而选路
 * 是**跨渠道**比较，必须有唯一一把尺子；旧字段仅为老数据兼容保留，不参与选路。
 *
 * 返回 `null` = **没有任何渠道提供这个逻辑模型** —— 调用方必须如实报错，
 * 不要退回「照原样发出去」（那会拿一个已下线的模型名去请求，失败原因难查）。
 */
export function resolveRouteFor(
  channels: readonly RouteChannelSource[],
  logicalModel: string,
  options: {
    /** 全局选路策略；不传回落 `priority` */
    strategy?: RouteStrategy
    attempt?: number
    random?: number
  } = {},
): RouteSelection | null {
  const name = logicalModel.trim()
  if (!name) return null
  const candidates = routeCandidatesFor(channels, name)
  if (candidates.length === 0) return null

  const strategy: RouteStrategy = options.strategy ?? 'priority'

  return selectRoute(candidates, strategy, {
    attempt: options.attempt,
    random: options.random,
  })
}

/**
 * 节点已经选好渠道时，只允许在这条渠道里解析模型。
 *
 * 生成节点的 `channelId` 是用户设置链路的既成事实，不能拿全局策略重新猜测。
 * 尤其是另一条渠道声明过同名映射时，`resolveRouteFor()` 会按优先度选走它；
 * 用户看到的就是“明明选了 soon图，却发到内置 SoonStudio”。
 */
export function resolveRouteForChannel(
  channels: readonly RouteChannelSource[],
  logicalModel: string,
  channelId: string,
): ChannelRouteResult {
  const source = channels.find((channel) => channel.id === channelId)
  if (!source) return { ok: false, reason: 'channel_missing' }
  if (!source.enabled) return { ok: false, reason: 'channel_disabled' }
  const candidates = routeCandidatesFor([source], logicalModel)
  if (candidates.length === 0) {
    return { ok: false, reason: source.hasToken ? 'model_missing' : 'channel_no_token' }
  }
  const candidate = selectRoute(candidates, 'priority')
  if (!candidate) {
    return { ok: false, reason: 'channel_no_token' }
  }
  if (!candidate.upstreamModel) return { ok: false, reason: 'model_missing' }
  return {
    ok: true,
    selection: {
      channelId: source.id,
      upstreamModel: candidate.upstreamModel,
      ...(candidate.credentialGroupId
        ? {
            credentialGroupId: candidate.credentialGroupId,
            credentialGroupIds: candidate.credentialGroupIds,
          }
        : {}),
    },
  }
}

/**
 * 生成节点最终走哪条渠道。
 *
 * - 原渠道**确实提供**该模型：严格用它，不参与全局竞争；
 * - 原渠道不存在 / 不提供该模型 / 停用 / 缺令牌：全部如实失败，不偷偷换站；
 * - 没有原渠道：沿用全局策略。
 */
export function resolveNodeRoute(
  channels: readonly RouteChannelSource[],
  logicalModel: string,
  explicitChannelId: string,
  options: {
    strategy?: RouteStrategy
    attempt?: number
    random?: number
    /**
     * 画布不再向用户暴露渠道选择：节点上的 `channelId` 只是历史内部值。
     * 显式渠道不可用时，允许调用方在 **确有其他可用提供者** 时改走全局路由。
     *
     * 默认关闭，保留状态层 / 其他调用方“显式渠道硬失败”的旧契约。
     */
    fallbackFromExplicit?: boolean
  } = {},
): NodeRouteResult {
  if (explicitChannelId.trim()) {
    const direct = resolveRouteForChannel(channels, logicalModel, explicitChannelId)
    if (direct.ok) return { ok: true, selection: direct.selection }
    if (options.fallbackFromExplicit !== true) {
      return { ok: false, reason: direct.reason }
    }
    const fallback = resolveRouteFor(channels, logicalModel, {
      strategy: options.strategy,
      attempt: options.attempt,
      random: options.random,
    })
    return fallback
      ? { ok: true, selection: fallback }
      : { ok: false, reason: direct.reason }
  }
  const routed = resolveRouteFor(channels, logicalModel, {
    strategy: options.strategy,
    attempt: options.attempt,
    random: options.random,
  })
  return routed
    ? { ok: true, selection: routed }
    : { ok: false, reason: 'no_provider' }
}
