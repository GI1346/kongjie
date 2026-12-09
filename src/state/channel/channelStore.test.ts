import { afterEach, describe, it, expect, vi } from 'vitest'
import { createMemoryPlatform } from '../../platform/memory'
import type { NetworkRequest, NetworkResponse } from '../../platform/ports'
import { createChannelStore } from './channelStore'
import { directTextTrace } from '../shared/directRun'
import type { RunRecord } from '../../domain/shared/execution/runRecord'
import { createContextRepository } from '../shared/contextRepository'
import { ECOMMERCE_INTENT_MARKER } from '../../domain/ecommerce/chatParse'
import {
  clearGuardedChannelRuns,
  interruptGuardedRunsForRemovedChannels,
  registerGuardedChannelRun,
} from '../shared/runChannelGuard'
import type { ModelCapability } from '../../domain/shared/capability'

afterEach(() => clearGuardedChannelRuns())

/** 可编程网络响应：探测用例要能分别构造「这台机器支持该协议 / 不支持」两种现实 */
function jsonResponse(status: number, body: unknown): NetworkResponse {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  return {
    status,
    headers: {},
    async text() {
      return text
    },
    async json<T = unknown>() {
      return JSON.parse(text) as T
    },
    async arrayBuffer() {
      return new TextEncoder().encode(text).buffer as ArrayBuffer
    },
  }
}

function storageWithPut(
  base: ReturnType<typeof createMemoryPlatform>['storage'],
  put: ReturnType<typeof createMemoryPlatform>['storage']['put'],
) {
  return { ...base, put }
}

describe('channelStore', () => {
  it('persists display names without using them for model lookup, routing or outbound requests', async () => {
    const p = createMemoryPlatform()
    const req = vi.fn(async (_req: Parameters<typeof p.network.request>[0]) => jsonResponse(200, { choices: [{ message: { content: 'ok' } }] }))
    p.network.request = req
    const store = createChannelStore(p, { seedBuiltins: false })
    const channel = await store.create({ name: 'Relay', protocol: 'openai-compatible', baseUrl: 'https://relay.example.test' })
    const real = 'gemini-4-example'
    const alias = '分镜助手'
    await store.saveToken(channel.id, 'fixture-key')
    await store.setModels(channel.id, [{ id: real, category: 'chat', inputTypes: ['text'] }])
    await Promise.all([store.setModelDisplayName(real, '  分镜助手  '), store.setModelDisplayName('other', '第二个')])
    const fresh = createChannelStore(p, { seedBuiltins: false })
    await fresh.load()
    expect(fresh.modelDisplayName(real)).toBe(alias)
    expect(fresh.modelDisplayName('other')).toBe('第二个')
    expect(fresh.globalModelsOf('chat').map((model) => model.id)).toEqual([real])
    const route = await fresh.planGenerationRoute({ category: 'chat', logicalModel: real })
    expect(route).toMatchObject({ ok: true, plan: { candidates: [{ upstreamModel: real }] } })
    expect(await fresh.planGenerationRoute({ category: 'chat', logicalModel: alias })).toEqual({ ok: false, reason: 'model_missing' })
    await fresh.completeWithTools({
      channelId: channel.id, model: real, tools: [], messages: [{ role: 'user', content: 'hello' }],
      signal: new AbortController().signal,
      trace: directTextTrace({ projectId: 'alias-test', workbench: 'canvas', subjectId: 'session', scopeId: 'scope',
        operationId: 'operation', purpose: 'agent', channelId: channel.id, model: real, prompt: 'hello' }),
    })
    expect(req.mock.calls[0]?.[0].body).toMatchObject({ model: real })
    await fresh.setModelDisplayName(real, '  ')
    expect(fresh.modelDisplayName(real)).toBe(real)
    await fresh.setModelDisplayName('other', ' other ')
    expect(fresh.getState().modelDisplayNames).toEqual({})
  })
  it('fresh built-in RunningHub cannot become the default without saved credentials', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    await store.load()
    const runningHub = store.getState().channels.find((c) => c.protocol === 'runninghub-api')

    expect(runningHub?.enabled).toBe(true)
    expect(runningHub?.hasToken).toBe(false)
    expect(runningHub?.hasAltToken).toBe(false)
    expect((await store.defaultForNewNode({}, 'image'))?.channelId).not.toBe(runningHub?.id)
  })

  it('RunningHub 没有主 Key 时不拉取模型，也不写缓存', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    await store.load()
    const runningHub = store.getState().channels.find((c) => c.protocol === 'runninghub-api')!

    await store.setModels(runningHub.id, [
      { id: 'stale-runninghub-model', category: 'image', inputTypes: ['text'] },
    ])
    expect(store.getState().channels.find((c) => c.id === runningHub.id)!.models).toHaveLength(1)

    const reloaded = createChannelStore(p)
    await reloaded.load()
    const afterLoad = reloaded.getState().channels.find((c) => c.id === runningHub.id)!
    expect(afterLoad.modelCache).toEqual([])
    expect(afterLoad.models).toEqual([])

    await reloaded.refreshModels(runningHub.id)

    const updated = reloaded.getState().channels.find((c) => c.id === runningHub.id)!
    expect(reloaded.getState().models.status).toBe('error')
    expect(reloaded.getState().models.message).toContain('还没填令牌')
    expect(updated.modelCache).toEqual([])
    expect(updated.models).toEqual([])
  })

  it('create / saveToken / verify 只测通不通，不顺手刷模型缓存', async () => {
    const p = createMemoryPlatform()
    /** 这条用例数的是"自己建的渠道"的条数 ⇒ 不补内置渠道（第 20 批的三条常驻渠道） */
    const store = createChannelStore(p, { seedBuiltins: false })

    await store.load()
    expect(store.getState().channels).toHaveLength(0)

    const ch = await store.create({ name: 'Mock', protocol: 'mock', baseUrl: '' })
    expect(store.getState().channels).toHaveLength(1)

    await store.saveToken(ch.id, 'sk')
    expect(await store.hasToken(ch.id)).toBe(true)

    await store.verify(ch.id)
    const updated = store.getState().channels.find((c) => c.id === ch.id)!
    // §7.3：验证只回答「地址通不通」。地址通不通与「这台机器上有些什么模型」是两件事，
    // 把后者塞进前者，会让用户按一次验证就收到一份他没要的缓存。
    expect(updated.modelCache).toEqual([])
    expect(updated.lastTestAt).toBeGreaterThan(0)
    expect(store.getState().verify.status).toBe('ok')
  })

  it('enabledChannels 只返回启用的', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    const a = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    const b = await store.create({ name: 'B', protocol: 'mock', baseUrl: '' })
    /**
     * 新建即启用（用户第 19 批 #3）⇒ 要测"只返回启用的"，得**显式关掉一条**，
     * 不能再靠"新建默认是关的"。
     */
    await store.setEnabled(b.id, false)
    expect(store.enabledChannels().map((c) => c.id)).toEqual([a.id])
  })

  it('keeps retired provider rows in storage without exposing their models or routing to them', async () => {
    const p = createMemoryPlatform()
    await p.storage.put('channels', { id: 'old-provider', protocol: 'retired-provider', enabled: true, models: [{ id: 'old-image', category: 'image', inputTypes: ['text'] }] })
    const store = createChannelStore(p, { seedBuiltins: false })
    await store.load()
    expect(store.getState().channels).toEqual([])
    expect(store.globalModelsOf('image')).toEqual([])
    expect(await p.storage.query('channels', { id: 'old-provider' })).toHaveLength(1)
  })

  it('★ 启用开关是乐观更新：await 之前 store 就已是新值，且最终真的落库', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p, { seedBuiltins: false })
    const a = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    const enabledOf = (s: typeof store) => s.getState().channels.find((c) => c.id === a.id)?.enabled

    const pending = store.setEnabled(a.id, false)
    /**
     * **同步**读：此刻索引写还没完成。这一条是本次修复的全部意义 ——
     * 开关是受控的，若等到写库才 setState，中间任何一次重渲染都会把
     * 旧值写回 DOM（开关先弹回去再弹过来）。G69 实测因此卡死。
     */
    expect(enabledOf(store)).toBe(false)
    await pending
    expect(enabledOf(store)).toBe(false)

    /** 落库也是真的：换一个 store 重新 load，读回来的仍是不启用 */
    const other = createChannelStore(p, { seedBuiltins: false })
    await other.load()
    expect(other.getState().channels.find((c) => c.id === a.id)?.enabled).toBe(false)
  })

  it('★ 乐观更新不吞失败：落库报错时抛出去（并回滚显示）', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p, { seedBuiltins: false })
    await expect(store.setEnabled('ch-not-in-db', true)).rejects.toThrow()
  })

  it('remove 后列表更新', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    const a = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    expect(store.getState().channels).toHaveLength(1)
    await store.remove(a.id)
    expect(store.getState().channels).toHaveLength(0)
  })




  it('★ setRouteTuning：优先度取整、权重取整且不为负（档位靠相等比较，小数会分出无数档）', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    const ch = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })

    await store.setRouteTuning(ch.id, { priority: 7.9, weight: 3 })
    let cur = store.getState().channels.find((c) => c.id === ch.id)!
    expect(cur.priority).toBe(7)
    expect(cur.weight).toBe(3)

    await store.setRouteTuning(ch.id, { weight: -5 })
    cur = store.getState().channels.find((c) => c.id === ch.id)!
    expect(cur.weight).toBe(0)
    // 没传的字段保持不动（patch 语义，不该被默认值抹掉）
    expect(cur.priority).toBe(7)
  })

  it('★ 全局选路策略默认 priority；setRouteStrategy 落库后新 store 也能读回（用户 2026-09-29 第 12 轮）', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    await store.load()
    expect(store.getState().routeStrategy).toBe('priority')

    await store.setRouteStrategy('performance')
    expect(store.getState().routeStrategy).toBe('performance')

    // 换一个 store（同底层存储）读回 —— 证明真的落库，不是内存态。
    const fresh = createChannelStore(p)
    await fresh.load()
    expect(fresh.getState().routeStrategy).toBe('performance')
  })

  it('★ 新路由策略持久化允许候选，并按模型和能力推进 round_robin 游标', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p, { seedBuiltins: false })
    const a = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    const b = await store.create({ name: 'B', protocol: 'mock', baseUrl: '' })
    const model: ModelCapability = {
      id: 'image-shared',
      category: 'image',
      inputTypes: ['text'],
    }
    await store.setModels(a.id, [model])
    await store.setModels(b.id, [model])
    const aGroupId = store.getState().channels.find((channel) => channel.id === a.id)!
      .credentialGroups[0]!.id
    const bGroupId = store.getState().channels.find((channel) => channel.id === b.id)!
      .credentialGroups[0]!.id
    await store.setRoutingPolicy({
      strategy: 'round_robin',
      maxAttempts: 2,
      allowedCandidates: [
        { channelId: a.id, credentialGroupId: aGroupId },
        { channelId: b.id, credentialGroupId: bGroupId },
      ],
    })

    const first = await store.planGenerationRoute({
      category: 'image',
      logicalModel: model.id,
    })
    const second = await store.planGenerationRoute({
      category: 'image',
      logicalModel: model.id,
    })
    expect(first.ok && second.ok).toBe(true)
    if (!first.ok || !second.ok) return
    expect(first.plan.cursor).toBe(0)
    expect(second.plan.cursor).toBe(1)

    const fresh = createChannelStore(p, { seedBuiltins: false })
    await fresh.load()
    expect(fresh.getState().routingPolicy).toEqual({
      strategy: 'round_robin',
      maxAttempts: 2,
      allowedCandidates: [
        { channelId: a.id, credentialGroupId: aGroupId },
        { channelId: b.id, credentialGroupId: bGroupId },
      ],
    })
  })

  it('★ 路由白名单决定候选，节点旧 channelId 不再额外收窄范围', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p, { seedBuiltins: false })
    const a = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    const b = await store.create({ name: 'B', protocol: 'mock', baseUrl: '' })
    const model: ModelCapability = {
      id: 'image-explicit',
      category: 'image',
      inputTypes: ['text'],
    }
    await store.setModels(a.id, [model])
    await store.setModels(b.id, [model])
    const aGroupId = store.getState().channels.find((channel) => channel.id === a.id)!
      .credentialGroups[0]!.id
    await store.setRoutingPolicy({
      strategy: 'priority',
      maxAttempts: 3,
      allowedCandidates: [{ channelId: a.id, credentialGroupId: aGroupId }],
    })

    const explicit = await store.planGenerationRoute({
      category: 'image',
      logicalModel: model.id,
      explicitChannelId: a.id,
    })
    expect(explicit.ok).toBe(true)
    if (!explicit.ok) return
    expect(explicit.plan.candidates.map((candidate) => candidate.channelId)).toEqual([a.id])

    const fromOtherChannel = await store.planGenerationRoute({
      category: 'image',
      logicalModel: model.id,
      explicitChannelId: b.id,
    })
    expect(fromOtherChannel).toEqual({ ok: false, reason: 'policy_excluded' })

    const globalRoute = await store.planGenerationRoute({
      category: 'image',
      logicalModel: model.id,
    })
    expect(globalRoute.ok).toBe(true)
    if (globalRoute.ok) {
      expect(globalRoute.plan.candidates.map((candidate) => candidate.channelId)).toEqual([a.id])
    }
  })

  it('★★ 节点明确指定低优先渠道时，生成路由严格锁定该中转站绝不串台', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p, { seedBuiltins: false })
    const soon = await store.create({ name: 'SoonStudio', protocol: 'mock', baseUrl: '' })
    const task65536 = await store.create({ name: '65536 · 任务', protocol: 'mock', baseUrl: '' })
    const model: ModelCapability = {
      id: 'gpt-image-shared',
      category: 'image',
      inputTypes: ['text'],
    }
    await store.setModels(soon.id, [model])
    await store.setModels(task65536.id, [model])
    await store.setRouteTuning(task65536.id, { priority: 0 })
    await store.setRouteTuning(soon.id, { priority: 10 })

    const toTask = await store.planGenerationRoute({
      category: 'image',
      logicalModel: model.id,
      explicitChannelId: task65536.id,
    })
    expect(toTask.ok).toBe(true)
    if (!toTask.ok) return
    expect(toTask.plan.candidates.map((c) => c.channelId)).toEqual([task65536.id])

    const toSoon = await store.planGenerationRoute({
      category: 'image',
      logicalModel: model.id,
      explicitChannelId: soon.id,
    })
    expect(toSoon.ok).toBe(true)
    if (!toSoon.ok) return
    expect(toSoon.plan.candidates.map((c) => c.channelId)).toEqual([soon.id])
  })

  it('★★ 同名模型在两个中转站按 providerId::modelId 完全隔离显示名、恢复原名与单站批量重置', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p, { seedBuiltins: false })
    const soon = await store.create({ name: 'SoonStudio', protocol: 'mock', baseUrl: '' })
    const task65536 = await store.create({ name: '65536 · 任务', protocol: 'mock', baseUrl: '' })
    const shared: ModelCapability = { id: 'gpt-image-2.6-sunburst', category: 'image', inputTypes: ['text'] }
    const other: ModelCapability = { id: 'gemini-3-pro', category: 'chat', inputTypes: ['text'] }
    await store.setModels(soon.id, [shared, other])
    await store.setModels(task65536.id, [shared, other])

    await store.setModelDisplayName(shared.id, 'Soon 专属生图', soon.id)
    expect(store.modelDisplayName(shared.id, soon.id)).toBe('Soon 专属生图')
    expect(store.modelDisplayName(shared.id, task65536.id)).toBe(shared.id)

    await store.setModelDisplayName(shared.id, '65536 专属生图', task65536.id)
    await store.setModelDisplayName(other.id, 'Soon 专属对话', soon.id)
    expect(store.modelDisplayName(shared.id, soon.id)).toBe('Soon 专属生图')
    expect(store.modelDisplayName(shared.id, task65536.id)).toBe('65536 专属生图')

    // 单模型还原 Soon 站不影响 65536
    await store.setModelDisplayName(shared.id, '', soon.id)
    expect(store.modelDisplayName(shared.id, soon.id)).toBe(shared.id)
    expect(store.modelDisplayName(shared.id, task65536.id)).toBe('65536 专属生图')

    // 单站批量重置 Soon 站不影响 65536
    await store.setModelDisplayName(shared.id, 'Soon 临时名', soon.id)
    await store.resetChannelModelDisplayNames(soon.id)
    expect(store.modelDisplayName(shared.id, soon.id)).toBe(shared.id)
    expect(store.modelDisplayName(other.id, soon.id)).toBe(other.id)
    expect(store.modelDisplayName(shared.id, task65536.id)).toBe('65536 专属生图')

    // 停用/改分类 Soon 站模型也不影响 65536
    await store.setModelCategory(soon.id, shared.id, 'video')
    expect(store.getState().channels.find((c) => c.id === soon.id)?.models.find((m) => m.id === shared.id)?.category).toBe('video')
    expect(store.getState().channels.find((c) => c.id === task65536.id)?.models.find((m) => m.id === shared.id)?.category).toBe('image')
  })


  it('★ 文本 Agent 使用同一 RoutePlan，并按同一 round_robin 游标轮换', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p, { seedBuiltins: false })
    const a = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    const b = await store.create({ name: 'B', protocol: 'mock', baseUrl: '' })
    const model: ModelCapability = {
      id: 'chat-shared',
      category: 'chat',
      inputTypes: ['text'],
    }
    await store.setModels(a.id, [model])
    await store.setModels(b.id, [model])
    await store.setRoutingPolicy({
      strategy: 'round_robin',
      maxAttempts: 2,
      allowedCandidates: [],
    })

    const first = await store.planGenerationRoute({
      category: 'chat',
      logicalModel: model.id,
    })
    const second = await store.planGenerationRoute({
      category: 'chat',
      logicalModel: model.id,
    })
    expect(first.ok && second.ok).toBe(true)
    if (!first.ok || !second.ok) return
    expect(new Set([a.id, b.id])).toEqual(
      new Set([
        first.plan.candidates[0]?.channelId,
        second.plan.candidates[0]?.channelId,
      ]),
    )
    expect(first.plan.candidates[0]?.channelId).not.toBe(
      second.plan.candidates[0]?.channelId,
    )
    expect(first.plan.candidates[0]?.upstreamModel).toBe(model.id)
  })

  it('★ 存储里的策略非法 / 缺字段 → 回落 priority（不把脏数据当成有效策略）', async () => {
    const dirty = createMemoryPlatform({
      rows: { presets: [{ id: 'routing:strategy', strategy: 'telepathy' }] },
    })
    const dirtyStore = createChannelStore(dirty)
    await dirtyStore.load()
    expect(dirtyStore.getState().routeStrategy).toBe('priority')

    const empty = createMemoryPlatform({
      rows: { presets: [{ id: 'routing:strategy' }] },
    })
    const emptyStore = createChannelStore(empty)
    await emptyStore.load()
    expect(emptyStore.getState().routeStrategy).toBe('priority')
  })

  it('verify 不写 modelCache、也不替用户勾选 models（§7.3 只管通不通 / §7.4 默认未勾选）', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    const ch = await store.create({ name: 'Mock', protocol: 'mock', baseUrl: '' })
    await store.verify(ch.id)
    const updated = store.getState().channels.find((c) => c.id === ch.id)!
    expect(updated.modelCache).toEqual([])
    expect(updated.models).toEqual([])
  })

  it('refreshModels 才写 modelCache，并把数量带给状态行', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    const ch = await store.create({ name: 'Mock', protocol: 'mock', baseUrl: '' })
    await store.refreshModels(ch.id)
    const updated = store.getState().channels.find((c) => c.id === ch.id)!
    expect(updated.modelCache.length).toBeGreaterThan(0)
    expect(store.getState().models).toMatchObject({ status: 'ok' })
    // 拉取 ≠ 勾选：缓存回来了，`models` 依旧空着等用户挑。
    expect(updated.models).toEqual([])
  })

  it('refreshModels 同步刷新已勾选模型的能力分类，但不新增勾选', async () => {
    const p = createMemoryPlatform({
      handler: async (req: NetworkRequest) =>
        req.url.endsWith('/v1/models')
          ? jsonResponse(200, { data: [{ id: 'gpt-image-2' }, { id: 'gemini-3.8-flash' }] })
          : jsonResponse(404, ''),
    })
    const store = createChannelStore(p)
    const ch = await store.create({
      name: 'Comfly',
      protocol: 'openai-compatible',
      baseUrl: 'https://relay.test',
    })
    await store.setModels(ch.id, [
      { id: 'gpt-image-2', category: 'chat', inputTypes: ['text'] },
    ])
    await store.refreshModels(ch.id)
    const updated = store.getState().channels.find((item) => item.id === ch.id)!
    expect(updated.models.map((model) => [model.id, model.category])).toEqual([
      ['gpt-image-2', 'image'],
    ])
    expect(updated.modelCache.map((model) => model.id)).toEqual([
      'gpt-image-2',
      'gemini-3.8-flash',
    ])
  })

  it('detectProtocol：命中候选协议并写回 protocol（探测即替用户填对下拉那一格）', async () => {
    const p = createMemoryPlatform({
      handler: async (req: NetworkRequest) =>
        req.url.endsWith('/v1/models')
          ? jsonResponse(200, { data: [{ id: 'gpt-image-2' }] })
          : jsonResponse(404, ''),
    })
    const store = createChannelStore(p)
    const ch = await store.create({ name: '中继', protocol: 'mock', baseUrl: 'https://relay.test' })

    const hit = await store.detectProtocol(ch.id)

    // 未知站点只回落到通用模板：探测事实层面只能说「这是 OpenAI 兼容」，
    // 能力归属（对话 / 生图）由这条协议一次声明、模型按类别分流。
    expect(hit).toBe('openai-compatible')
    const updated = store.getState().channels.find((c) => c.id === ch.id)!
    expect(updated.protocol).toBe('openai-compatible')
    // 与「验证地址」共用同一份「上次往返」记录。
    expect(updated.lastTestAt).toBeGreaterThan(0)
    expect(store.getState().detect).toMatchObject({ status: 'ok', protocol: 'openai-compatible' })
  })

  it('★ detectProtocol：已知站点按 host 反查，探测落回站点协议（不是通用模板）', async () => {
    const p = createMemoryPlatform({
      handler: async (req: NetworkRequest) =>
        req.url.endsWith('/v1/models')
          ? jsonResponse(200, { data: [{ id: 'gpt-image-2' }] })
          : jsonResponse(404, ''),
    })
    const store = createChannelStore(p)
    // 用户填了玉玉的地址：探测事实仍是「OpenAI 兼容」，但身份该是「玉玉」。
    const ch = await store.create({ name: '玉玉', protocol: 'mock', baseUrl: 'https://yuli.host' })

    const hit = await store.detectProtocol(ch.id)

    expect(hit).toBe('yuli')
    expect(store.getState().channels.find((c) => c.id === ch.id)!.protocol).toBe('yuli')
    expect(store.getState().detect).toMatchObject({ status: 'ok', protocol: 'yuli' })
  })

  it('detectProtocol：候选表不含离线协议——探测不会「自己选中自己」', async () => {
    // 请求全部失败（404）。若候选表里混进了恒成功的离线协议，这里会命中它并谎报成功。
    const p = createMemoryPlatform({ handler: async () => jsonResponse(404, '') })
    const store = createChannelStore(p)
    const ch = await store.create({ name: '中继', protocol: 'mock', baseUrl: 'https://relay.test' })

    const hit = await store.detectProtocol(ch.id)

    expect(hit).toBeNull()
    expect(store.getState().channels.find((c) => c.id === ch.id)!.protocol).toBe('mock')
    const detect = store.getState().detect
    expect(detect.status).toBe('error')
    expect(detect.protocol).toBeNull()
    expect(detect.message).toBeTruthy()
  })

  it('detectProtocol 不写模型缓存（探测协议 ≠ 拉模型）', async () => {
    const p = createMemoryPlatform({
      handler: async (req: NetworkRequest) =>
        req.url.endsWith('/v1/models')
          ? jsonResponse(200, { data: [{ id: 'gpt-image-2' }] })
          : jsonResponse(404, ''),
    })
    const store = createChannelStore(p)
    const ch = await store.create({ name: '中继', protocol: 'mock', baseUrl: 'https://relay.test' })
    await store.detectProtocol(ch.id)
    expect(store.getState().channels.find((c) => c.id === ch.id)!.modelCache).toEqual([])
  })

  it('verify：真实协议 + 空地址 → 直接报「请先填写地址」，一个请求都不发', async () => {
    const sent: string[] = []
    const p = createMemoryPlatform({
      handler: async (req: NetworkRequest) => {
        sent.push(req.url)
        return jsonResponse(200, '')
      },
    })
    const store = createChannelStore(p)
    const ch = await store.create({ name: '空地址', protocol: 'openai-images', baseUrl: '' })

    await store.verify(ch.id)

    expect(store.getState().verify.status).toBe('error')
    expect(store.getState().verify.message).toContain('地址')
    // 关键在「不发」：空地址会让 URL 退化成相对当前页的路径，被 SPA 的 200 兜底页判成「通了」。
    expect(sent).toEqual([])
  })

  it('detectProtocol：地址为空 → 报「请先填写地址再验证协议」，一个请求都不发', async () => {
    const sent: string[] = []
    const p = createMemoryPlatform({
      handler: async (req: NetworkRequest) => {
        sent.push(req.url)
        return jsonResponse(200, '')
      },
    })
    const store = createChannelStore(p)
    const ch = await store.create({ name: '空地址', protocol: 'openai-images', baseUrl: '' })

    const hit = await store.detectProtocol(ch.id)

    expect(hit).toBeNull()
    expect(store.getState().detect.status).toBe('error')
    expect(store.getState().detect.message).toContain('地址')
    expect(sent).toEqual([])
  })

  it('verify 记录 lastTestAt / lastTestLatency，并把延迟带给状态行', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    const ch = await store.create({ name: 'Mock', protocol: 'mock', baseUrl: '' })
    await store.verify(ch.id)
    const updated = store.getState().channels.find((c) => c.id === ch.id)!
    expect(updated.lastTestAt).toBeGreaterThan(0)
    expect(updated.lastTestLatency).toBeGreaterThanOrEqual(0)
    expect(store.getState().verify.latency).toBeGreaterThanOrEqual(0)
  })

  it('saveToken 记尾号；removeToken 清尾号且渠道仍在', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    const ch = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    await store.saveToken(ch.id, 'sk-1234567890abcdef3f2a')
    expect(store.getState().channels.find((c) => c.id === ch.id)!.tokenTail).toBe('3f2a')
    expect(store.getState().channels.find((c) => c.id === ch.id)!.hasToken).toBe(true)
    expect(await store.hasToken(ch.id)).toBe(true)

    await store.removeToken(ch.id)
    expect(store.getState().channels.find((c) => c.id === ch.id)!.tokenTail).toBeNull()
    expect(store.getState().channels.find((c) => c.id === ch.id)!.hasToken).toBe(false)
    expect(await store.hasToken(ch.id)).toBe(false)
    expect(store.getState().channels).toHaveLength(1)
  })

  it('太短的令牌不给尾号（不显示半个遮罩）', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    const ch = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    await store.saveToken(ch.id, 'sk-short')
    expect(store.getState().channels.find((c) => c.id === ch.id)!.tokenTail).toBeNull()
    expect(await store.hasToken(ch.id)).toBe(true)
  })

  /**
   * 对账 #517：短令牌**确实存进去了**，但尾号是 null。
   *
   * 此前「已保存」是拿尾号反推的（`saved = !!savedTail`），于是这类令牌在界面上
   * 表现为没保存、显示 / 删除两个按钮还一起置灰 —— 用户读到的就是"填不进去"。
   * 这条钉住：尾号只管显示，**存过与否必须另有判据**。
   */
  it('★★ 9 位短令牌存了以后：hasToken 为 true，而尾号仍是 null', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    const ch = await store.create({ name: '短令牌站', protocol: 'mock', baseUrl: '' })
    await store.saveToken(ch.id, '431959*Sh')
    const row = store.getState().channels.find((c) => c.id === ch.id)!
    expect(row.tokenTail).toBeNull()
    expect(row.hasToken).toBe(true)
    /* 加密 / 解密这一侧也必须原样保住那个特殊字符 */
    expect(await store.loadToken(ch.id)).toBe('431959*Sh')

    await store.removeToken(ch.id)
    expect(store.getState().channels.find((c) => c.id === ch.id)!.hasToken).toBe(false)
  })

  it('★ 备用槽同样是「存过」与「尾号」分开记', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    const ch = await store.create({ name: '双钥匙', protocol: 'mock', baseUrl: '' })
    await store.saveToken(ch.id, 'short-alt', 'alt')
    const row = store.getState().channels.find((c) => c.id === ch.id)!
    expect(row.altTokenTail).toBeNull()
    expect(row.hasAltToken).toBe(true)
    await store.removeToken(ch.id, 'alt')
    expect(store.getState().channels.find((c) => c.id === ch.id)!.hasAltToken).toBe(false)
  })

  it('★ 一个渠道可新增多个 Key 分组；各组独立保存、改名、调优先级并级联删除', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p, { seedBuiltins: false })
    const ch = await store.create({ name: '分组站', protocol: 'mock', baseUrl: '' })
    const second = await store.addCredentialGroup(ch.id, 'OpenAi - Pro')
    const third = await store.addCredentialGroup(ch.id, '任务专用分组')

    await store.saveCredentialGroupToken(ch.id, second.id, 'sk-second-123456')
    await store.saveCredentialGroupToken(ch.id, third.id, 'sk-third-abcdef')
    await store.renameCredentialGroup(ch.id, second.id, '对话主分组')
    await store.setCredentialGroupPriority(ch.id, second.id, 20)

    const saved = store.getState().channels.find((item) => item.id === ch.id)!
    const savedSecond = saved.credentialGroups.find((group) => group.id === second.id)!
    expect(savedSecond.name).toBe('对话主分组')
    expect(savedSecond.priority).toBe(20)
    expect(savedSecond.tokenTail).toBe('3456')
    expect(await store.loadCredentialGroupToken(ch.id, third.id)).toBe('sk-third-abcdef')

    await store.removeCredentialGroup(ch.id, third.id)
    expect(await store.loadCredentialGroupToken(ch.id, third.id)).toBeNull()
    expect(
      store.getState().channels.find((item) => item.id === ch.id)!.credentialGroups,
    ).toHaveLength(2)
  })

  it('保存 Key 先落密文再落元数据；元数据失败时不掩盖真实存储状态', async () => {
    const base = createMemoryPlatform()
    const events: string[] = []
    const put = async (...args: Parameters<typeof base.storage.put>) => {
      const [table, row] = args
      if (table === 'channels' && (row as { hasToken?: boolean }).hasToken) {
        events.push('metadata-failed')
        throw new Error('metadata unavailable')
      }
      await base.storage.put(...args)
    }
    const platform = {
      ...base,
      credentials: {
        ...base.credentials,
        async save(ref: string, secret: string) {
          events.push('secret')
          await base.credentials.save(ref, secret)
        },
      },
      storage: storageWithPut(base.storage, put),
    }
    const store = createChannelStore(platform, { seedBuiltins: false })
    const ch = await store.create({ name: '顺序', protocol: 'mock', baseUrl: '' })

    await expect(store.saveToken(ch.id, 'sk-before-metadata')).rejects.toThrow('metadata unavailable')
    expect(events).toEqual(['secret', 'metadata-failed'])
    expect(await base.credentials.load(ch.credentialRef!)).toBe('sk-before-metadata')
    expect(store.getState().channels.find((item) => item.id === ch.id)?.hasToken).toBe(false)
  })

  it('删除分组先移出渠道行再删除密文；密文失败时旧 Key 不复活分组', async () => {
    const base = createMemoryPlatform()
    const events: string[] = []
    const platform = {
      ...base,
      credentials: {
        ...base.credentials,
        async remove(_ref: string) {
          events.push('secret-remove')
          throw new Error('credential unavailable')
        },
      },
    }
    const store = createChannelStore(platform, { seedBuiltins: false })
    const ch = await store.create({ name: '分组顺序', protocol: 'mock', baseUrl: '' })
    const extra = await store.addCredentialGroup(ch.id, '备用')
    await store.saveCredentialGroupToken(ch.id, extra.id, 'sk-extra')
    const remove = store.removeCredentialGroup(ch.id, extra.id)
    const rejected = expect(remove).rejects.toThrow('credential unavailable')
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(store.getState().channels[0]?.credentialGroups.map((group) => group.id)).not.toContain(extra.id)
    await rejected
    expect(events).toEqual(['secret-remove'])
    expect(store.getState().channels[0]?.credentialGroups.map((group) => group.id)).not.toContain(extra.id)
    expect(await store.loadCredentialGroupToken(ch.id, extra.id)).toBeNull()
  })




  it('★ 手动改模型分类会保留站点原始分类，重新覆盖后仍可由设置页读取', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p, { seedBuiltins: false })
    const ch = await store.create({ name: '分类站', protocol: 'mock', baseUrl: '' })
    const group = ch.credentialGroups[0]!
    await store.update(ch.id, {
      credentialGroups: [
        {
          ...group,
          modelCache: [
            { id: 'nano-banana-pro', category: 'unknown', inputTypes: ['text', 'image'] },
          ],
        },
      ],
    })
    await store.setModelCategory(ch.id, 'nano-banana-pro', 'image', group.id)
    const model = store
      .getState()
      .channels.find((item) => item.id === ch.id)!
      .credentialGroups[0]!.modelCache.find((item) => item.id === 'nano-banana-pro')!
    expect(model.category).toBe('image')
    expect(model.upstreamCategory).toBeUndefined()
    expect(model.categoryManual).toBe(true)
  })

  it('setModels 落库并更新列表；reorder 重编号', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    const a = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    const b = await store.create({ name: 'B', protocol: 'mock', baseUrl: '' })
    const pick = [{ id: 'mock-image-1', category: 'image' as const, inputTypes: ['text' as const] }]
    await store.setModels(a.id, pick)
    expect(store.getState().channels.find((c) => c.id === a.id)!.models).toEqual(pick)

    await store.reorder([b.id, a.id])
    expect(store.getState().channels.map((c) => c.name)).toEqual(['B', 'A'])
  })

  it('generateVideo 直连当前启用渠道并返回视频素材（数字人口播不走画布节点也能提交）', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p, { seedBuiltins: false })
    const ch = await store.create({ name: 'Mock', protocol: 'mock', baseUrl: '' })
    const outputs = await store.generateVideo({
      kind: 'video',
      channelId: ch.id,
      model: 'Kling V2 数字人口播 Std',
      prompt: '保持人物一致，口型自然同步',
      inputs: [],
      params: {},
      signal: new AbortController().signal,
    })

    expect(outputs).toHaveLength(1)
    expect(outputs[0]?.mime).toBe('video/mp4')
    expect(outputs[0]?.hash).toBeTruthy()
  })

  it('直连视频带 trace 时写公共 RunRecord，不影响返回产物', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p, { seedBuiltins: false })
    const ch = await store.create({ name: 'Mock', protocol: 'mock', baseUrl: '' })

    const outputs = await store.generateVideo({
      kind: 'video',
      channelId: ch.id,
      model: 'Kling V2 数字人口播 Std',
      prompt: '留痕测试',
      inputs: [],
      params: {},
      signal: new AbortController().signal,
      trace: {
        projectId: 'proj_storyboard',
        scopeVersion: 1,
        workbench: 'storyboard',
        subjectId: 'shot:1:digital-human',
        scopeId: 'episode:1',
        operationId: 'op-video-1',
        params: { kind: 'video' },
        fingerprint: 'fp-video-1',
      },
    })

    expect(outputs).toHaveLength(1)
    const records = await p.storage.query('runRecords', {
      projectId: 'proj_storyboard',
    })
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      workbench: 'storyboard',
      subjectId: 'shot:1:digital-human',
      status: 'succeeded',
      outputHashes: [outputs[0]!.hash],
    })
  })

  it('Agent 文字调用带 trace 时写一条终态 RunRecord，并透传实际渠道 / 模型', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p, { seedBuiltins: false })
    const ch = await store.create({ name: 'Mock', protocol: 'mock', baseUrl: '' })
    const succeeded: { channelId: string; model: string }[] = []

    const result = await store.completeWithTools({
      channelId: ch.id,
      model: 'mock-chat-1',
      tools: [],
      messages: [{ role: 'user', content: '给这张图加一盏暖灯' }],
      signal: new AbortController().signal,
      routeCandidates: [{ channelId: ch.id, model: 'mock-chat-1' }],
      routePlanId: 'mock-chat-1:chat:priority',
      onRouteSucceeded: (route) => succeeded.push(route),
      trace: directTextTrace({
        projectId: 'proj_canvas',
        workbench: 'canvas',
        subjectId: 'chat_session',
        scopeId: 'session:chat_session',
        operationId: 'op-agent-1',
        purpose: 'agent',
        channelId: ch.id,
        model: 'mock-chat-1',
        prompt: '给这张图加一盏暖灯',
        params: { messageCount: 1 },
      }),
    })

    expect(result.text).toBeTruthy()
    expect(succeeded).toEqual([{ channelId: ch.id, model: 'mock-chat-1' }])
    const records = await p.storage.query('runRecords', { projectId: 'proj_canvas' })
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      scopeVersion: 1,
      workbench: 'canvas',
      subjectId: 'chat_session',
      scopeId: 'session:chat_session',
      operationId: 'op-agent-1',
      sentChannelId: ch.id,
      sentModel: 'mock-chat-1',
      routePlanId: 'mock-chat-1:chat:priority',
      status: 'succeeded',
      outputHashes: [],
      routeAttempts: [
        {
          attempt: 1,
          channelId: ch.id,
          sentModel: 'mock-chat-1',
          status: 'succeeded',
        },
      ],
    })
  })

  it('★★ 没有冻结上下文摘要时，公共文本调用会注入个人记忆并写回 contextDigest', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p, { seedBuiltins: false })
    const ch = await store.create({ name: 'Mock', protocol: 'mock', baseUrl: '' })
    await store.setModels(ch.id, [
      { id: 'mock-chat-1', category: 'chat', inputTypes: ['text'] },
    ])
    await createContextRepository(p.storage).createMemory({
      kind: 'constraint',
      text: ECOMMERCE_INTENT_MARKER,
      workbench: 'ecommerce',
    })

    const result = await store.completeWithTools({
      channelId: ch.id,
      model: 'mock-chat-1',
      tools: [],
      messages: [{ role: 'user', content: '做一张亚马逊主图' }],
      signal: new AbortController().signal,
      trace: directTextTrace({
        projectId: 'proj_context',
        workbench: 'ecommerce',
        subjectId: 'product:1',
        scopeId: 'session:ec',
        operationId: 'op-context',
        purpose: 'ecommerce-intent',
        channelId: ch.id,
        model: 'mock-chat-1',
        prompt: '做一张亚马逊主图',
      }),
    })

    expect(result.text).toContain('amazon')
    const [record] = await p.storage.query('runRecords', { projectId: 'proj_context' })
    expect(record?.params).toMatchObject({
      contextDigest: expect.any(String),
      memoryRefs: [expect.objectContaining({ revision: 1 })],
      kitVersionRefs: [],
    })
  })

  it('★★ 项目绑定的套件版本会进入公共文本上下文，且记录精确版本', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p, { seedBuiltins: false })
    const ch = await store.create({ name: 'Mock', protocol: 'mock', baseUrl: '' })
    await store.setModels(ch.id, [
      { id: 'mock-chat-1', category: 'chat', inputTypes: ['text'] },
    ])
    const contextRepo = createContextRepository(p.storage)
    await p.storage.put('assets', {
      id: 'brand-logo',
      mime: 'image/png',
      bytes: new Uint8Array([1, 2, 3]),
    })
    const created = await contextRepo.createKit({
      kind: 'brand',
      name: '品牌 A',
      guide: ECOMMERCE_INTENT_MARKER,
      facts: [{ key: '主色', value: '#14532D' }],
      assetHashes: ['brand-logo'],
    })
    await contextRepo.bindProject({
      projectId: 'proj_brand_context',
      kitId: created.kit.id,
      kitVersion: 1,
    })

    const result = await store.completeWithTools({
      channelId: ch.id,
      model: 'mock-chat-1',
      tools: [],
      messages: [{ role: 'user', content: '做一张亚马逊主图' }],
      signal: new AbortController().signal,
      trace: directTextTrace({
        projectId: 'proj_brand_context',
        workbench: 'ecommerce',
        subjectId: 'product:2',
        scopeId: 'session:ec-2',
        operationId: 'op-brand-context',
        purpose: 'ecommerce-intent',
        channelId: ch.id,
        model: 'mock-chat-1',
        prompt: '做一张亚马逊主图',
      }),
    })

    expect(result.text).toContain('amazon')
    const [record] = await p.storage.query('runRecords', {
      projectId: 'proj_brand_context',
    })
    expect(record?.params).toMatchObject({
      kitVersionRefs: [{ kitId: created.kit.id, version: 1 }],
    })
    expect(record?.inputs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'asset',
          assetHash: 'brand-logo',
          mime: 'image/png',
        }),
      ]),
    )
  })

  it('文字调用成功但日志写入失败时不重发模型，警告通过回调返回', async () => {
    const base = createMemoryPlatform()
    let logAttempts = 0
    const storage = storageWithPut(base.storage, async (table, row) => {
      if (table === 'runRecords') {
        logAttempts += 1
        throw new Error('disk busy')
      }
      return base.storage.put(table, row)
    })
    const platform = { ...base, storage }
    const store = createChannelStore(platform, { seedBuiltins: false })
    const ch = await store.create({ name: 'Mock', protocol: 'mock', baseUrl: '' })
    const warnings: string[] = []

    const result = await store.completeWithTools({
      channelId: ch.id,
      model: 'mock-chat-1',
      tools: [],
      messages: [{ role: 'user', content: '只调用一次' }],
      signal: new AbortController().signal,
      trace: directTextTrace({
        projectId: 'proj_canvas',
        workbench: 'canvas',
        subjectId: 'chat_session',
        scopeId: 'session:chat_session',
        operationId: 'op-agent-warning',
        purpose: 'agent',
        channelId: ch.id,
        model: 'mock-chat-1',
        prompt: '只调用一次',
      }),
      onRecordWarning: (warning) => warnings.push(warning),
    })

    expect(result.text).toBeTruthy()
    expect(logAttempts).toBe(2)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('disk busy')
  })

  it('上下文冲突时先拒绝请求，不创建 RunRecord、不读模型', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p, { seedBuiltins: false })
    const ch = await store.create({ name: 'Mock', protocol: 'mock', baseUrl: '' })
    await store.setModels(ch.id, [
      { id: 'mock-chat-1', category: 'chat', inputTypes: ['text'] },
    ])
    const memoryRow = (id: string, text: string) => ({
      id,
      kind: 'fact',
      text,
      scope: 'project',
      projectId: 'proj_conflict',
      key: 'brand.primaryColor',
      source: 'user',
      confidence: 1,
      enabled: true,
      currentRevision: 1,
      createdAt: 1,
      updatedAt: 1,
    })
    await p.storage.put('contextMemories', memoryRow('memory-a', '主色 #14532D') as never)
    await p.storage.put('contextMemories', memoryRow('memory-b', '主色 #000000') as never)
    let requests = 0
    const network = { ...p.network }
    Object.defineProperty(network, 'request', {
      value: async () => {
        requests += 1
        throw new Error('conflict must not reach the model')
      },
    })
    const guarded = { ...p, network }
    const guardedStore = createChannelStore(guarded, { seedBuiltins: false })
    await guardedStore.create({ name: 'Mock', protocol: 'mock', baseUrl: '' })
    await guardedStore.setModels(ch.id, [
      { id: 'mock-chat-1', category: 'chat', inputTypes: ['text'] },
    ])

    await expect(guardedStore.completeWithTools({
      channelId: ch.id,
      model: 'mock-chat-1',
      tools: [],
      messages: [{ role: 'user', content: '做一张亚马逊主图' }],
      signal: new AbortController().signal,
      trace: directTextTrace({
        projectId: 'proj_conflict',
        workbench: 'ecommerce',
        subjectId: 'product:conflict',
        scopeId: 'session:conflict',
        operationId: 'op-context-conflict',
        purpose: 'ecommerce-intent',
        channelId: ch.id,
        model: 'mock-chat-1',
        prompt: '做一张亚马逊主图',
      }),
    })).rejects.toMatchObject({ appError: { kind: 'parse' } })
    expect(requests).toBe(0)
    expect(await p.storage.query('runRecords', { projectId: 'proj_conflict' })).toHaveLength(0)
  })

  it('上下文素材只按原始顺序追加一次，不覆盖调用方已有输入', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p, { seedBuiltins: false })
    const ch = await store.create({ name: 'Mock', protocol: 'mock', baseUrl: '' })
    await store.setModels(ch.id, [
      { id: 'mock-chat-1', category: 'chat', inputTypes: ['text'] },
    ])
    for (const hash of ['kit-a', 'kit-b']) {
      await p.storage.put('assets', {
        id: hash,
        mime: 'image/png',
        bytes: new Uint8Array([hash.length]),
      })
    }
    const contextRepo = createContextRepository(p.storage)
    const created = await contextRepo.createKit({
      kind: 'brand',
      name: '素材顺序',
      assetHashes: ['kit-a', 'kit-b'],
    })
    await contextRepo.bindProject({
      projectId: 'proj_asset_order',
      kitId: created.kit.id,
      kitVersion: 1,
    })
    let requests: unknown[] = []
    const original = p.network.request.bind(p.network)
    const network = {
      ...p.network,
      async request(req: Parameters<typeof p.network.request>[0]) {
        requests = [...requests, req]
        return original(req, new AbortController().signal)
      },
    }
    const ordered = { ...p, network }
    const orderedStore = createChannelStore(ordered, { seedBuiltins: false })
    await orderedStore.create({ name: 'Mock', protocol: 'mock', baseUrl: '' })
    await orderedStore.setModels(ch.id, [
      { id: 'mock-chat-1', category: 'chat', inputTypes: ['text'] },
    ])

    await orderedStore.completeWithTools({
      channelId: ch.id,
      model: 'mock-chat-1',
      tools: [],
      inputs: [
        { kind: 'asset', nodeId: 'first', assetHash: 'kit-a', mime: 'image/png' },
      ],
      messages: [{ role: 'user', content: '做一张亚马逊主图' }],
      signal: new AbortController().signal,
      trace: directTextTrace({
        projectId: 'proj_asset_order',
        workbench: 'ecommerce',
        subjectId: 'product:order',
        scopeId: 'session:order',
        operationId: 'op-asset-order',
        purpose: 'ecommerce-intent',
        channelId: ch.id,
        model: 'mock-chat-1',
        prompt: '做一张亚马逊主图',
      }),
    })

    const [record] = await p.storage.query('runRecords', { projectId: 'proj_asset_order' })
    const inputs = (record as Partial<RunRecord> | undefined)?.inputs as
      | RunRecord['inputs']
      | undefined
    const assetInputs = (inputs ?? []).flatMap((input) =>
      input.kind === 'asset' ? [input.assetHash] : [],
    )
    expect(assetInputs).toEqual(['kit-a', 'kit-b'])
    expect(assetInputs).toHaveLength(2)
  })

  it('语音直连无 trace 时不写 RunRecord，返回产物形状不变', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p, { seedBuiltins: false })
    const ch = await store.create({ name: 'Mock', protocol: 'mock', baseUrl: '' })

    const asset = await store.generateSpeech({
      channelId: ch.id,
      model: 'mock-tts',
      text: '留痕边界',
      voice: 'nova',
      signal: new AbortController().signal,
    })
    expect(asset.mime).toBe('audio/wav')
    expect(asset.hash).toBeTruthy()
    expect(await p.storage.query('runRecords', {})).toHaveLength(0)
  })

  /**
   * 生成配方（新建节点默认渠道 + 模型 + 参数，2026-09-18 定稿为**按渠道记忆**）。
   *
   * 两条规则：
   * - 该渠道**没记过** → 第一个可用渠道的第一个模型
   * - 该渠道**记过** → 上一次生成用的那套（模型 + 参数）
   */
  it('★ 没记过 → 取第一个渠道的第一个模型（而不是留空）', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    await store.load()
    const ch = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    await store.setEnabled(ch.id, true)
    await store.setModels(ch.id, [{ id: 'model-a', category: 'image', inputTypes: ['text'] }])

    expect(await store.defaultForNewNode({})).toEqual({
      channelId: ch.id,
      model: 'model-a',
      params: {},
      substituted: true,
    })
  })

  it('★ 记过 → 用记录的那套（含参数），并且立刻生效（不等刷新）', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    await store.load()
    const ch = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    await store.setEnabled(ch.id, true)
    await store.setModels(ch.id, [{ id: 'model-a', category: 'image', inputTypes: ['text'] }])

    await store.rememberRecipe(ch.id, 'model-a', { ratio: '16:9', count: 4 })
    expect(await store.defaultForNewNode({})).toEqual({
      channelId: ch.id,
      model: 'model-a',
      params: { ratio: '16:9', count: 4 },
      substituted: false,
    })
  })

  /**
   * ★ 配方按**渠道**隔离（2026-09-18 晚收口）。
   *
   * 本项目统一走渠道，参照项目「按执行模式分桶」的那层在这里等价于渠道层：
   * 两条渠道各记各的，A 渠道选的模型不该跑到 B 渠道去。
   */
  it('★ 配方按渠道隔离：一条渠道的记录不影响另一条', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    await store.load()
    const ch = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    await store.setEnabled(ch.id, true)
    await store.setModels(ch.id, [
      { id: 'model-a', category: 'image', inputTypes: ['text'] },
      { id: 'model-b', category: 'image', inputTypes: ['text'] },
    ])
    const ch2 = await store.create({ name: 'B', protocol: 'mock', baseUrl: '' })
    await store.setEnabled(ch2.id, true)
    await store.setModels(ch2.id, [{ id: 'other-a', category: 'image', inputTypes: ['text'] }])

    await store.rememberRecipe(ch.id, 'model-b', { ratio: '16:9' })

    // A 渠道用记录的那套
    expect((await store.defaultForNewNode({ channelId: ch.id }))?.model).toBe('model-b')
    // B 渠道没记录 → 落回它自己的第一个模型（不是 A 渠道的 model-b）
    expect(await store.defaultForNewNode({ channelId: ch2.id })).toEqual({
      channelId: ch2.id,
      model: 'other-a',
      params: {},
      substituted: true,
    })
  })

  /**
   * ★ 节点自身带齐渠道 + 模型 → 原样保留。
   * 这是面板兜底**不能**抢用户选择的那条边界。
   */
  it('★ 节点自身带渠道 + 模型 → 原样保留（不替换、不覆盖）', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    await store.load()
    const ch = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    await store.setEnabled(ch.id, true)
    await store.setModels(ch.id, [
      { id: 'model-a', category: 'image', inputTypes: ['text'] },
      { id: 'model-b', category: 'image', inputTypes: ['text'] },
    ])

    expect(await store.defaultForNewNode({ channelId: ch.id, model: 'model-b' })).toEqual({
      channelId: ch.id,
      model: 'model-b',
      params: {},
      substituted: false,
    })
  })

  it('配方里的模型已不在该渠道 → 兜底该渠道第一个模型，参数仍沿用', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    await store.load()
    const ch = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    await store.setEnabled(ch.id, true)
    await store.setModels(ch.id, [{ id: 'still-here', category: 'image', inputTypes: ['text'] }])
    await store.rememberRecipe(ch.id, 'gone-away', { quality: 'high' })
    expect(await store.defaultForNewNode({ channelId: ch.id })).toEqual({
      channelId: ch.id,
      model: 'still-here',
      params: { quality: 'high' },
      substituted: true,
    })
  })

  it('只选了渠道、还没选模型 → 不记配方；渠道又没勾模型时确实没有默认值', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    await store.load()
    const ch = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    await store.setEnabled(ch.id, true)
    await store.rememberRecipe(ch.id, '', {})
    expect(await store.defaultForNewNode({ channelId: ch.id })).toBeNull()
  })

  it('渠道**未启用**时不参与默认（否则一点生成就报「平台未启用」）', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    await store.load()
    const ch = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    await store.setModels(ch.id, [{ id: 'm', category: 'image', inputTypes: ['text'] }])
    // 新建默认是启用的（第 19 批 #3），所以这里要**显式关掉**才是"未启用"这一档
    await store.setEnabled(ch.id, false)
    expect(await store.defaultForNewNode({})).toBeNull()
  })

  it('★★ 远端渠道已启用但没令牌时不能抢默认模型', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    await store.load()
    const ch = await store.create({
      name: 'Remote without token',
      protocol: 'openai-compatible',
      baseUrl: 'https://example.com/v1',
    })
    await store.setEnabled(ch.id, true)
    await store.setModels(ch.id, [{ id: 'image-a', category: 'image', inputTypes: ['text'] }])

    expect(await store.defaultForNewNode({}, 'image')).toBeNull()
  })

  it('★★ localhost 无令牌端点仍可作为默认（本地模型不是未配置）', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    await store.load()
    const ch = await store.create({
      name: 'Local',
      protocol: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:11434/v1',
    })
    await store.setEnabled(ch.id, true)
    await store.setModels(ch.id, [{ id: 'image-a', category: 'image', inputTypes: ['text'] }])

    expect((await store.defaultForNewNode({}, 'image'))?.channelId).toBe(ch.id)
  })

  /**
   * 提示词节点要的是**文本模型**（用户 2026-09-18：「提示词节点也一样」）。
   * 生成配方里存的是图片模型，对文本节点不适用，故按类别重新挑。
   */
  /**
   * 用户 2026-09-27 第 8 轮：提示词节点默认显示**固定清单的第一个对话名**
   * （`GPT-6 Astra`），不再是渠道里排第一的那个文本模型
   * （实测那个是 `advanced-voice`，与创作无关）。
   *
   * 条件是**这个渠道确实有对话模型** —— 否则不该硬塞一个固定名进去。
   */
  it('★ 传 category=chat 时默认取已勾选的对话模型，且要求渠道真有对话模型', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    await store.load()
    const ch = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    await store.setEnabled(ch.id, true)
    await store.setModels(ch.id, [
      { id: 'img-1', category: 'image', inputTypes: ['text'] },
      { id: 'chat-1', category: 'chat', inputTypes: ['text'] },
    ])
    const picked = await store.defaultForNewNode({}, 'chat')
    // （清单里「渠道真有的那个优先」那条由 generationPreset.test 专门覆盖）
    expect(picked?.model).toBe('chat-1')
  })
})

/**
 * 用户自建协议（用户 2026-09-28「一站一协议」）：只开放 OpenAI 兼容族的声明式配置，
 * 私有形态（CLI 网关 / 异步轮询）必须内置——所以这一组测的是「能加、能删、加了就能用」。
 */
describe('channelStore · 自建协议', () => {
  it('创建后立即进入协议目录，且可被新渠道选用', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    await store.load()

    const res = await store.createCustomProtocol({
      id: 'my-relay',
      name: '我的中转',
      short: 'MINE',
      capabilities: ['chat', 'image'],
      baseUrl: 'https://relay.mine',
      versionPath: '/v1',
    })
    expect(res.ok).toBe(true)

    // 目录里出现该协议，且是 ready（下拉里可选）
    const def = store.protocolCatalog().all.find((d) => d.id === 'my-relay')
    expect(def).toMatchObject({ name: '我的中转', short: 'MINE', family: 'openai-compatible', status: 'ready' })
    expect(store.protocolCatalog().ready.some((d) => d.id === 'my-relay')).toBe(true)

    // 新建渠道选它，落库后读回仍是它
    const ch = await store.create({ name: 'R', protocol: 'my-relay', baseUrl: 'https://relay.mine' })
    expect(store.getState().channels.find((c) => c.id === ch.id)!.protocol).toBe('my-relay')
  })

  it('导入 recipe 后 reload 仍保留 declarative-http 执行力', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    await store.load()
    const result = await store.createCustomProtocol({
      id: 'imported-relay',
      name: '导入中转',
      short: 'IMP',
      capabilities: [],
      recipe: {
        version: 1,
        auth: { type: 'bearer' },
        models: {
          request: { method: 'GET', path: '/catalog' },
          items: '$.models[*]',
          id: '$.name',
          category: 'chat',
        },
        chat: {
          request: {
            method: 'POST',
            path: '/talk',
            body: { model: '{{model}}', messages: { $var: 'messages' } },
          },
          response: { text: '$.answer' },
        },
      },
    })
    expect(result.ok).toBe(true)
    await store.load()
    expect(
      store.protocolCatalog().all.find((protocol) => protocol.id === 'imported-relay'),
    ).toMatchObject({
      family: 'declarative-http',
      capabilities: ['chat'],
      recipe: { auth: { type: 'bearer' } },
    })
  })

  it('拒绝与内置协议撞名（撞名会把老渠道悄悄改指到另一份定义）', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    await store.load()

    const res = await store.createCustomProtocol({
      id: 'yuli',
      name: '冒名',
      short: 'X',
      capabilities: ['chat'],
    })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.field).toBe('id')
  })

  it('非法 id / 空能力被拦下（不会拼出一条跑不通的协议）', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    await store.load()

    const badId = await store.createCustomProtocol({ id: 'Bad ID', name: 'x', short: 'X', capabilities: ['chat'] })
    expect(badId.ok).toBe(false)

    const noCap = await store.createCustomProtocol({ id: 'ok-id', name: 'x', short: 'X', capabilities: [] })
    expect(noCap.ok).toBe(false)
    if (!noCap.ok) expect(noCap.field).toBe('capabilities')
  })

  it('删除自建协议：没被引用直接删；被渠道引用时抛错且保留（不静默改指）', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p)
    await store.load()

    await store.createCustomProtocol({ id: 'unused', name: '闲置', short: 'U', capabilities: ['chat'] })
    await store.removeCustomProtocol('unused')
    expect(store.protocolCatalog().all.some((d) => d.id === 'unused')).toBe(false)

    await store.createCustomProtocol({ id: 'in-use', name: '在用', short: 'I', capabilities: ['image'] })
    await store.create({ name: 'R', protocol: 'in-use', baseUrl: 'https://relay.mine' })
    await expect(store.removeCustomProtocol('in-use')).rejects.toThrow()
    expect(store.protocolCatalog().all.some((d) => d.id === 'in-use')).toBe(true)
  })

  it('hides unused station protocols, keeps runtime definitions, and restores', async () => {
    const p = createMemoryPlatform()
    const store = createChannelStore(p, { seedBuiltins: false })
    await store.load()

    await store.removeBuiltinProtocol('yuli')
    expect(store.getState().hiddenBuiltinProtocolIds).toEqual(['yuli'])
    expect(store.protocolCatalog().all.some((protocol) => protocol.id === 'yuli')).toBe(true)

    const reloaded = createChannelStore(p, { seedBuiltins: false })
    await reloaded.load()
    expect(reloaded.getState().hiddenBuiltinProtocolIds).toEqual(['yuli'])

    await expect(reloaded.removeBuiltinProtocol('mock')).rejects.toThrow()
    expect(reloaded.getState().hiddenBuiltinProtocolIds).toEqual(['yuli'])
    await reloaded.restoreBuiltinProtocols()
    expect(reloaded.getState().hiddenBuiltinProtocolIds).toEqual([])

    await reloaded.create({
      name: 'Yuli in use',
      protocol: 'yuli',
      baseUrl: 'https://yuli.host',
    })
    await expect(reloaded.removeBuiltinProtocol('yuli')).rejects.toThrow()
  })

  it('remove synchronously leaves the routing table before credential cleanup', async () => {
    const base = createMemoryPlatform()
    const events: string[] = []
    const platform = {
      ...base,
      credentials: {
        ...base.credentials,
        async remove(ref: string) {
          events.push('credential')
          await base.credentials.remove(ref)
        },
      },
    }
    const store = createChannelStore(platform, { seedBuiltins: false })
    const channel = await store.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    await store.saveToken(channel.id, 'old-key')

    const cancel = vi.fn()
    registerGuardedChannelRun('plan-before-remove', {
      taskChannels: new Map([['task-1', channel.id]]),
      cancel,
      onInterrupted: vi.fn(),
    })
    let previous = new Set(store.getState().channels.map((item) => item.id))
    const unsubscribe = store.subscribe(() => {
      const next = new Set(store.getState().channels.map((item) => item.id))
      const removed = new Set([...previous].filter((id) => !next.has(id)))
      previous = next
      if (removed.size === 0) return
      events.push('store-removed')
      interruptGuardedRunsForRemovedChannels(removed)
    })

    const removal = store.remove(channel.id)

    expect(store.getState().channels.some((item) => item.id === channel.id)).toBe(false)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(events).toEqual(['store-removed'])

    await removal
    expect(events[0]).toBe('store-removed')
    expect(events).toContain('credential')
    unsubscribe()
  })

  it('渠道删除失败时保持撤路由与停用行，不删渠道记录，也不伪装恢复启用', async () => {
    const base = createMemoryPlatform()
    const events: string[] = []
    const platform = {
      ...base,
      credentials: {
        ...base.credentials,
        async remove(ref: string) {
          if (ref === 'cred-alt') {
            events.push('credential-alt-failed')
            throw new Error('alt credential unavailable')
          }
          events.push('credential-primary')
          await base.credentials.remove(ref)
        },
      },
    }
    const store = createChannelStore(platform, { seedBuiltins: false })
    const channel = await store.create({ name: '删除失败', protocol: 'mock', baseUrl: '' })
    await store.update(channel.id, { altCredentialRef: 'cred-alt' })
    await store.saveToken(channel.id, 'old-key')
    const cancel = vi.fn()
    registerGuardedChannelRun('plan-remove-fails', {
      taskChannels: new Map([['task-1', channel.id]]),
      cancel,
      onInterrupted: vi.fn(),
    })
    const unsubscribe = store.subscribe(() => {
      if (!store.getState().channels.some((item) => item.id === channel.id)) {
        interruptGuardedRunsForRemovedChannels(new Set([channel.id]))
        events.push('store-removed')
      }
    })

    await expect(store.remove(channel.id)).rejects.toThrow('alt credential unavailable')
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(events).toEqual(['store-removed', 'credential-primary', 'credential-alt-failed'])
    const row = store.getState().channels.find((item) => item.id === channel.id)
    expect(row?.enabled).toBe(false)
    expect(await base.credentials.load(channel.credentialRef!)).toBeNull()
    unsubscribe()
  })

  it('aborts an in-flight direct call and never reaches the old key again', async () => {
    const base = createMemoryPlatform()
    let requests = 0
    let tokenLoads = 0
    let releaseToken!: (token: string | null) => void
    let tokenLoadStarted!: () => void
    const tokenLoadStartedPromise = new Promise<void>((resolve) => {
      tokenLoadStarted = resolve
    })
    const heldToken = new Promise<string | null>((resolve) => {
      releaseToken = resolve
    })
    const platform = {
      ...base,
      credentials: {
        ...base.credentials,
        async load(ref: string) {
          tokenLoads += 1
          void ref
          tokenLoadStarted()
          return await heldToken
        },
      },
      network: {
        ...base.network,
        async request(_req: NetworkRequest): Promise<NetworkResponse> {
          requests += 1
          throw new Error('removed channel must not reach the network')
        },
      },
    }
    const store = createChannelStore(platform, { seedBuiltins: false })
    const channel = await store.create({
      name: 'Direct',
      protocol: 'openai-chat',
      baseUrl: 'https://example.test',
    })
    await store.saveToken(channel.id, 'old-key')
    await store.setModels(channel.id, [
      { id: 'mock-chat-1', category: 'chat', inputTypes: ['text'] },
    ])

    const pending = store.completeWithTools({
      channelId: channel.id,
      model: 'mock-chat-1',
      tools: [],
      messages: [{ role: 'user', content: 'wait' }],
      signal: new AbortController().signal,
      trace: directTextTrace({
        projectId: 'proj_direct_guard',
        workbench: 'storyboard',
        subjectId: 'shot:1',
        scopeId: 'episode:1',
        operationId: 'op-direct-guard',
        purpose: 'storyboard',
        channelId: channel.id,
        model: 'mock-chat-1',
        prompt: 'wait',
      }),
    })
    await tokenLoadStartedPromise
    let previous = new Set(store.getState().channels.map((item) => item.id))
    const unsubscribe = store.subscribe(() => {
      const next = new Set(store.getState().channels.map((item) => item.id))
      const removed = new Set([...previous].filter((id) => !next.has(id)))
      previous = next
      if (removed.size > 0) interruptGuardedRunsForRemovedChannels(removed)
    })

    const removal = store.remove(channel.id)
    releaseToken('old-key')
    await expect(pending).rejects.toMatchObject({
      appError: { kind: 'channel', detail: 'missingChannel' },
    })
    await removal
    expect(tokenLoads).toBeGreaterThan(0)
    expect(requests).toBe(0)
    unsubscribe()

    await expect(
      store.completeWithTools({
        channelId: channel.id,
        model: 'mock-chat-1',
        tools: [],
        messages: [{ role: 'user', content: 'must not run' }],
        signal: new AbortController().signal,
        trace: directTextTrace({
          projectId: 'proj_direct_guard',
          workbench: 'storyboard',
          subjectId: 'shot:1',
          scopeId: 'episode:1',
          operationId: 'op-after-remove',
          purpose: 'storyboard',
          channelId: channel.id,
          model: 'mock-chat-1',
          prompt: 'must not run',
        }),
      }),
    ).rejects.toMatchObject({
      appError: { kind: 'channel', detail: 'missingChannel' },
    })
    expect(requests).toBe(0)
  })
})
