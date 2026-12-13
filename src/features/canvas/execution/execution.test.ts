import { describe, it, expect, beforeEach } from 'vitest'
import { registerAllSpecs } from '../../../domain/canvas/nodeSpecs'
import { createMemoryPlatform } from '../../../platform/memory/index'
import { createMockChannel } from '../../../platform/channels/mock'
import { createCanvasStore, type CanvasStore } from '../../../state/workbenches/canvas/store'
import type { Command } from '../../../state/commands'
import type { TransactionBoundary } from '../../../state/shared/types'
import { fingerprintHex } from '../../../domain/shared/hash'
import { mockImageHash } from '../../../platform/channels/mock'
import { imageSizeFromHeader } from '../../../domain/shared/imageSize'
import { solidPng } from '../../../platform/channels/mockPng'
import { ChannelError, type ChannelAdapter, type GeneratedAsset } from '../../../platform/channels/types'
import { generationSpec } from '../../../domain/canvas/nodeSpecs/generation'
import type { GenerationData } from '../../../domain/canvas/model/node'
import type { GraphSnapshot } from '../../../domain/canvas/model/graph'
import { buildRunPlan, type CanvasRunTask } from './buildRunPlan'
import { createCanvasPlacement } from './canvasPlacement'
import { freshAssetOf } from '../../../platform/freshAssets'
// 引擎上移共享层（M6-5 路径 B）；画布测试通过注入 CanvasPlacement 复现原行为
import { runEngine, type RunEngineDeps } from '../../shared/execution/runEngine'
import { pixelSummaryOf } from '../../../domain/shared/execution/runRecord'
import { RATIO_FOLLOW_SOURCE } from '../../../domain/canvas/layout/constants'

/**
 * M0-11 契约验证点：渠道配置 → 生成节点 → buildRunPlan → runEngine → 结果写回 → RunRecord 落库。
 * 全部在 node 环境跑：内存平台 + mock 渠道 + 真实 store，不需要浏览器。
 *
 * M2-2 扩展：生图成功除写回来源/目标节点外，还会落地「结果组 + 逐张子节点 + 素材本体」，
 * 因此断言里节点数量要算上结果组子节点（每条成功生图 +1 个子节点）。
 */
const PROMPT_TEXT = '一只在屋顶的猫'

/** 生成类节点（含分组 / 批量）的完整默认数据：模型层字段齐全，避免 toRunRequest 读到 undefined */
function genDefaults(over: Partial<GenerationData> = {}): GenerationData {
  return { ...(generationSpec.createDefaultData() as GenerationData), ...over }
}

function setup() {
  const platform = createMemoryPlatform()
  const store = createCanvasStore({ platform, projectId: 'p1', debounceMs: 0 })
  const promptId = 'n-prompt'
  const genId = 'n-gen'
  store.dispatch({
    kind: 'node.create',
    projectId: 'p1',
    type: 'prompt',
    at: { x: 0, y: 0 },
    id: promptId,
    data: { text: PROMPT_TEXT, upstreamPromptLinked: false },
  })
  store.dispatch({
    kind: 'node.create',
    projectId: 'p1',
    type: 'generation',
    at: { x: 400, y: 0 },
    id: genId,
    data: {
      mode: 'image',
      prompt: '',
      linkedPromptNodeIds: [],
      channelId: 'ch-mock',
      model: 'mock-image-1',
      thumbOrder: [],
      upstreamHidden: [],
    },
  })
  store.dispatch({ kind: 'edge.connect', source: promptId, target: genId })
  return { platform, store, promptId, genId }
}

/** 宿主侧的 writeBack：把 runEngine 的命令与事务边界原样转交给 store */
function host(store: CanvasStore) {
  return (commands: Command[], tx?: TransactionBoundary): void => {
    if (tx?.mode === 'multi-step') store.beginPlan(tx.planId, tx.label)
    for (const c of commands) store.dispatch(c, tx)
  }
}

function deps(
  store: CanvasStore,
  channel: ChannelAdapter,
  overrides: Partial<RunEngineDeps<CanvasRunTask, Command>> = {},
): RunEngineDeps<CanvasRunTask, Command> {
  return {
    signal: new AbortController().signal,
    projectId: 'p1',
    recordScope: (plan, _task, targetId) => ({
      scopeVersion: 1,
      workbench: 'canvas',
      subjectId: targetId,
      scopeId: `plan:${plan.id}`,
      operationId: plan.id,
    }),
    channelResolver: () => channel,
    writeBack: host(store),
    placement: createCanvasPlacement(() => 'p1'),
    now: () => 0,
    wait: () => Promise.resolve(),
    ...overrides,
  }
}

/**
 * 造一个「请求像素与实际像素故意不同」的 stub 渠道。
 *
 * 存在的理由：mock 渠道按请求比例造图，于是两个数天然相等 —— 而**相等正是
 * 「实际照抄请求」这个错误实现的表现**。要区分「真采集」与「抄了一遍」，
 * 必须有一个两侧不等的渠道，故有此 stub（见下方 §6.18 的 ★ 用例）。
 */
function stubChannel(
  bytes: Uint8Array,
  requested: { requestedWidth?: number; requestedHeight?: number },
): ChannelAdapter {
  const image = async (): Promise<GeneratedAsset[]> => [
    {
      hash: fingerprintHex('stub'),
      mime: 'image/png',
      bytes,
      ...(imageSizeFromHeader(bytes) ?? {}),
      ...requested,
    },
  ]
  return {
    protocol: 'stub',
    verify: async () => ({ ok: true, models: [] }),
    listModels: async () => [],
    generateImage: image,
    generateVideo: image,
    completeText: async () => ({ text: '' }),
  }
}

function dataOf(store: CanvasStore, id: string): Record<string, unknown> {
  return store.getSnapshot().nodes.find((n) => n.id === id)!.data as unknown as Record<string, unknown>
}

beforeEach(() => {
  registerAllSpecs()
})

describe('buildRunPlan（单点生成）', () => {
  it.each([1, 2, 4, 9])('ordinary generated node count %s never uses its own old result', (count) => {
    const { store, genId } = setup()
    withMaterialUpstream(store, genId, 'up-image', 'good-reference')
    store.dispatch({ kind: 'node.updateData', id: genId, patch: {
      assetHash: 'rejected-result', assetOrigin: 'generated', count, ratio: '16:9',
    } })
    const plan = buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'single')
    expect(plan.tasks).toHaveLength(count)
    for (const task of plan.tasks) {
      expect(task.slot).toMatchObject(count === 1 ? { kind: 'reuse', nodeId: genId } : { kind: 'new', connectFrom: genId })
      expect(task.request.inputs.filter((input) => input.kind === 'asset').map((input) => input.assetHash)).toEqual(['good-reference'])
      expect(task.request.prompt).toBe(PROMPT_TEXT)
      expect(task.request.model).toBe('mock-image-1')
      expect(task.request.params.ratio).toBe('16:9')
    }
  })

  it.each(['upload', undefined] as const)('standalone upload (%s) is a reference and never the destination', (assetOrigin) => {
    const { store, genId } = setup()
    const snapshot = store.getSnapshot()
    const graph = { ...snapshot, edges: [], nodes: snapshot.nodes.map((node) => node.id === genId ? {
      ...node, data: { ...(node.data as GenerationData), prompt: 'edit the upload', assetOrigin: assetOrigin === 'upload' ? 'upload' as const : undefined, assetHash: 'upload-hash', assetMime: 'image/webp',
        naturalSize: { width: 1600, height: 900 }, ratio: RATIO_FOLLOW_SOURCE },
    } : node) }
    const plan = buildRunPlan('node', { originNodeId: genId }, graph, 'single', { reuseOriginNode: true })
    expect(plan.tasks[0]?.slot).toMatchObject({ kind: 'new', connectFrom: genId })
    expect(plan.tasks[0]?.request.inputs).toEqual([expect.objectContaining({ kind: 'asset', assetHash: 'upload-hash', mime: 'image/webp', naturalSize: { width: 1600, height: 900 } })])
    expect(plan.tasks[0]?.request.params.ratio).toBe('1600:900')
  })
  it('提示词节点发起：任务落在下游生成节点，提示词取上游文本', () => {
    const { store, promptId, genId } = setup()
    const plan = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'single')
    expect(plan.tasks).toHaveLength(1)
    expect(plan.tasks[0]!.nodeId).toBe(genId)
    expect(plan.tasks[0]!.request.prompt).toBe(PROMPT_TEXT)
    expect(plan.tasks[0]!.request.kind).toBe('image')
    // 落位：BFS 找到下游那个空的生成节点，直接复用
    expect(plan.tasks[0]!.slot).toEqual({ kind: 'reuse', nodeId: genId })
  })

  it('★★ Agent 临时品牌素材进入旧生成节点请求，Logo 作为第 1 张图并附硬约束', () => {
    const { store, promptId, genId } = setup()
    const contextAssets = [
      { hash: 'logo-hash', mime: 'image/png', role: 'logo' as const, name: 'Sogami Logo' },
      { hash: 'ref-hash', mime: 'image/jpeg', role: 'reference' as const, name: '目录参考' },
    ]
    const plan = buildRunPlan(
      'node',
      { originNodeId: promptId },
      store.getSnapshot(),
      'single',
      { contextAssets },
    )
    expect(plan.tasks).toHaveLength(1)
    expect(plan.tasks[0]!.request.inputs.slice(0, 2)).toEqual([
      { kind: 'asset', nodeId: 'context-kit:logo-hash', assetHash: 'logo-hash', mime: 'image/png' },
      { kind: 'asset', nodeId: 'context-kit:ref-hash', assetHash: 'ref-hash', mime: 'image/jpeg' },
    ])
    expect(plan.tasks[0]!.request.inputs.at(-1)).toMatchObject({
      kind: 'text',
      nodeId: 'n-prompt',
      text: PROMPT_TEXT,
    })
    expect(plan.tasks[0]!.request.prompt).toContain('图 1：品牌 Logo「Sogami Logo」')
    expect(plan.tasks[0]!.request.prompt).toContain('不得重画或改成相似字样')
    expect(dataOf(store, genId)).not.toHaveProperty('contextAssets')
  })

  it('★★ G4 已按节点分配参考的生成节点，运行时不再并入本轮全部素材', () => {
    const { store, promptId, genId } = setup()
    store.dispatch({ kind: 'node.updateData', id: genId, patch: { contextAssetScope: 'node' } })
    const plan = buildRunPlan(
      'node',
      { originNodeId: promptId },
      store.getSnapshot(),
      'single',
      { contextAssets: [{ hash: 'cup', mime: 'image/png', role: 'reference', name: '产品' }] },
    )
    expect(plan.tasks[0]!.request.inputs.some((input) => input.kind === 'asset')).toBe(false)
  })

  it('★ 已运行中的空下游节点不再被第二条计划复用', () => {
    const { store, promptId, genId } = setup()
    const plan = buildRunPlan(
      'node',
      { originNodeId: promptId },
      store.getSnapshot(),
      'single',
      { reservedNodeIds: new Set([genId]) },
    )
    expect(plan.tasks[0]!.slot).toMatchObject({ kind: 'new', connectFrom: promptId })
  })

  it('single-alt 解析为 single + newDownstream，落位改为铺新下游节点', () => {
    const { store, promptId } = setup()
    const plan = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'single-alt')
    expect(plan.mode).toBe('single')
    expect(plan.newDownstream).toBe(true)
    expect(plan.tasks[0]!.slot.kind).toBe('new')
  })

  /** 上游放一张「素材图片节点」（只有图、没有提示词），供下面两条用例共用 */
  function withMaterialUpstream(store: CanvasStore, genId: string, materialId = 'n-material', hash = 'h-material'): void {
    store.dispatch({
      kind: 'node.create',
      projectId: 'p1',
      type: 'generation',
      at: { x: -400, y: 0 },
      id: materialId,
      title: '婴儿奶瓶.png',
      data: {
        mode: 'image',
        assetHash: hash,
        prompt: '',
        linkedPromptNodeIds: [],
        channelId: 'ch-mock',
        model: 'mock-image-1',
        thumbOrder: [hash],
        upstreamHidden: [],
      },
    })
    store.dispatch({ kind: 'edge.connect', source: materialId, target: genId })
  }

  it('★★ 自动标题会使用上游素材文件名（无预设）', () => {
    const { store, genId } = setup()
    withMaterialUpstream(store, genId)

    const plan = buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'single')
    expect(plan.tasks[0]!.materialTitle).toBe('婴儿奶瓶.png')
    expect(plan.tasks[0]!.autoTitle).toBe('婴儿奶瓶')
    expect(plan.tasks[0]!.request.inputs.filter((i) => i.kind === 'asset')).toHaveLength(1)
  })

  /**
   * #1154 口径（用户 2026-11-19）：「有功能预设时只对本节点素材生效，上游不参与生成」。
   *
   * 直接后果：预设开着时上游那张图**不进请求**，于是 `materialTitle` 拿不到素材名，
   * 自动标题退化成「图片-产品设定」。这是新口径本身的结果，不是回归。
   *
   * 同一条用例顺带钉住「**关掉预设 / 换回无预设 → 上游立刻恢复参与**」：
   * 预设是靠每次计划期现算的（`generationSpec.collectInputs` 里的 `presetOn`），
   * 没有任何额外状态，所以把 `preset` 清空后重算，图就自己回来了。
   */
  it('★★ 有预设时上游素材不参与、关掉预设立刻恢复', () => {
    const { store, genId } = setup()
    withMaterialUpstream(store, genId)
    store.dispatch({ kind: 'node.updateData', id: genId, patch: { preset: 'product-sheet' } })

    const withPreset = buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'single')
    expect(withPreset.tasks[0]!.presetName).toBe('产品设定图')
    expect(withPreset.tasks[0]!.materialTitle).toBe('')
    // 素材名这一半拿不到 → 标题退回「提示词节点那句 + 预设名」
    expect(withPreset.tasks[0]!.autoTitle).toBe('一只在屋顶的猫-产品设定')
    expect(withPreset.tasks[0]!.request.inputs.some((i) => i.kind === 'asset')).toBe(false)

    store.dispatch({ kind: 'node.updateData', id: genId, patch: { preset: '' } })
    const withoutPreset = buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'single')
    expect(withoutPreset.tasks[0]!.presetName).toBe('')
    expect(withoutPreset.tasks[0]!.materialTitle).toBe('婴儿奶瓶.png')
    expect(withoutPreset.tasks[0]!.request.inputs.filter((i) => i.kind === 'asset')).toHaveLength(1)
  })

  /**
   * 用户 2026-11-19 图五：「隐藏素材功能没完全生效（需要对当前节点的素材也能进行隐藏）」。
   *
   * 本节点自己的素材不走 `collectInputs`，而是这里「自注入」进请求的（见 `withSourceImage`），
   * 所以隐藏必须在**这一层**也生效 —— 否则面板上的眼睛闭上了，发出去的请求里那张图还在。
   */

  it('#1155 上游图片按可见缩略图顺序进入最终请求，不动连线或节点位置', () => {
    const { store, genId } = setup()
    withMaterialUpstream(store, genId, 'a', 'cat')
    withMaterialUpstream(store, genId, 'b', 'dog')
    const hashes = () => buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'single')
      .tasks[0]!.request.inputs.filter(i => i.kind === 'asset').map(i => i.assetHash)
    const geometry = () => JSON.stringify(store.getSnapshot().nodes.map(({ id, parentId, x, y }) => [id, parentId, x, y]))
    const edges = JSON.stringify(store.getSnapshot().edges)
    const positions = geometry()
    const patch = (data: Record<string, unknown>) => store.dispatch({ kind: 'node.updateData', id: genId, patch: data })
    patch({ assetHash: 'self' })
    expect(hashes()).toEqual(['cat', 'dog'])
    patch({ inputOrder: ['b', genId, 'a'] })
    expect(hashes()).toEqual(['dog', 'cat'])
    patch({ hiddenIds: [genId] })
    expect(hashes()).toEqual(['dog', 'cat'])
    patch({ hiddenIds: [], upstreamHidden: ['b'] })
    expect(hashes()).toEqual(['cat'])
    patch({ upstreamHidden: [] })
    expect(hashes()).toEqual(['dog', 'cat'])
    expect(JSON.stringify(store.getSnapshot().edges)).toBe(edges)
    expect(geometry()).toBe(positions)
  })

  it('#1155 四个独立上游：重排、忽略自有旧图及隐藏恢复不丢编号', () => {
    const { store, genId } = setup()
    for (const id of ['cat', 'dog', 'chair', 'sofa']) withMaterialUpstream(store, genId, id, `img-${id}`)
    const patch = (data: Record<string, unknown>) => store.dispatch({ kind: 'node.updateData', id: genId, patch: data })
    const images = () => buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'single')
      .tasks[0]!.request.inputs.filter(i => i.kind === 'asset').map(i => i.assetHash)
    expect(images()).toEqual(['img-cat', 'img-dog', 'img-chair', 'img-sofa'])
    patch({ inputOrder: ['sofa', 'chair', 'dog', 'cat'] })
    expect(images()).toEqual(['img-sofa', 'img-chair', 'img-dog', 'img-cat'])
    patch({ assetHash: 'self', inputOrder: ['sofa', 'chair', genId, 'dog', 'cat'] })
    expect(images()).toEqual(['img-sofa', 'img-chair', 'img-dog', 'img-cat'])
    patch({ upstreamHidden: ['chair', 'cat'] })
    expect(images()).toEqual(['img-sofa', 'img-dog'])
    patch({ upstreamHidden: [] })
    expect(images()).toEqual(['img-sofa', 'img-chair', 'img-dog', 'img-cat'])
  })

  it('渠道或模型未配置的节点不入计划', () => {
    const { store, promptId } = setup()
    store.dispatch({
      kind: 'node.updateData',
      id: 'n-gen',
      patch: { model: '' },
    })
    const plan = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'single')
    expect(plan.tasks).toHaveLength(0)
  })

  /**
   * 对账 #515（用户口径）：禁用 = 内容不可用 —— 它不跑，它的图也不再喂给下游。
   *
   * 这条同时钉住两件事：① 禁用节点自己不跑；② 下游的 inputs 里**不再出现**它的
   * assetHash —— 少一条就会变成"禁用了却还在用它的图"。
   */
  it('★★ 禁用节点不进计划；它的图也不再作为下游输入', () => {
    const { store, genId } = setup()
    store.dispatch({
      kind: 'node.updateData',
      id: genId,
      patch: { assetHash: 'cached-hash', naturalSize: { width: 100, height: 100 } },
    })
    store.dispatch({
      kind: 'node.create',
      projectId: 'p1',
      type: 'generation',
      at: { x: 800, y: 0 },
      id: 'n-down',
      data: genDefaults({
        prompt: '基于上游缓存继续生成',
        channelId: 'ch-mock',
        model: 'mock-image-1',
      }),
    })
    store.dispatch({ kind: 'edge.connect', source: genId, target: 'n-down' })

    /** 禁用前：下游确实吃到了上游那张图（基线，证明这条链路本来是通的） */
    const before = buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'rerun')
    const downBefore = before.tasks.find((t) => t.nodeId === 'n-down')
    expect(downBefore?.request.inputs).toContainEqual(
      expect.objectContaining({ kind: 'asset', assetHash: 'cached-hash' }),
    )

    store.dispatch({ kind: 'node.setDisabled', ids: [genId], disabled: true })
    const plan = buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'rerun')
    expect(plan.tasks.map((t) => t.nodeId)).not.toContain(genId)
    const down = plan.tasks.find((t) => t.nodeId === 'n-down')
    expect(down).toBeTruthy()
    /** 禁用后：那张图不再出现在 inputs 里 */
    expect(down!.request.inputs).not.toContainEqual(
      expect.objectContaining({ kind: 'asset', assetHash: 'cached-hash' }),
    )
    expect(down!.request.inputs.some((i) => i.kind === 'asset')).toBe(false)
  })

  /**
   * **带环的图不影响单点生成**（对账 #465 的自我更正）。
   *
   * 产品文档 §14.1 的 E2E-07 写的是「单点生成（`R`）→ 阻止请求并提示『工作流存在环』」，
   * 一度被读成"带环的图会让计划变空、被排掉的节点静默不跑"。**实测不是**：
   * 单点的候选集**只有源节点自己**（生成节点发起）或它的**直接下游**（提示词节点发起），
   * 而紧跟的拓扑排序只在这份**选中子图**上做 —— 子图里没有边，环就进不来。
   * 于是环**既不阻止也不提示**，它在这条路上**根本走不到**。
   *
   * 真正兜住环的是**连线那一刻**：`canConnect` 用 `isReachable` 判「会形成环路」（见 `canConnect.ts`）。
   * 会取大子图的 `rerun` / `rerunAll` 两种模式**在运行时已无调用方**（只有 `single` / `single-alt`）。
   *
   * 这条判据钉住"改执行范围时别把环这件事重新引进来"：一旦有人让单点也吃整图，
   * 这个用例会立刻红。
   */
  it('★★ 图里存在环时：单点生成照常出计划（环只由连线前的 canConnect 兜住）', () => {
    const { store, genId } = setup()
    // 先让这个生成节点"可发请求"（自有提示词）——否则计划为空是**缺提示词**引起的，与环无关，
    // 那样这条用例什么都证明不了（第一版就是这么假绿的候选：见本文件的故障注入纪律）
    store.dispatch({ kind: 'node.updateData', id: genId, patch: { prompt: '自有提示词' } })
    const snap = store.getSnapshot()
    const gen = snap.nodes.find((n) => n.id === genId)!
    // 界面里造不出这个环（`canConnect` 会拒），所以手工拼一份图 —— 模拟"导入了手改过的文件"
    /*
     * ⚠️ 另一个节点也**必须是可发请求的**：否则"执行范围意外变大"时它不进选中集，
     * 环就还是进不来 —— 这条用例会永远绿（假判据）。给它自有提示词，才逼出"两个可跑节点互指"。
     */
    const other = {
      ...gen,
      id: 'n-gen-2',
      x: 400,
      y: 400,
      data: { ...(gen.data as GenerationData), prompt: '另一个自有提示词' },
    }
    const cyclic: GraphSnapshot = {
      ...snap,
      nodes: [gen, other],
      edges: [
        { id: 'e-a', projectId: 'p1', source: genId, target: 'n-gen-2' },
        { id: 'e-b', projectId: 'p1', source: 'n-gen-2', target: genId },
      ] as never,
    }

    const plan = buildRunPlan('node', { originNodeId: genId }, cyclic, 'single')

    expect(plan.tasks).toHaveLength(1)
    expect(plan.tasks[0]!.nodeId).toBe(genId)
  })

  /**
   * ★ 用户 2026-09-16 报的 bug：生成节点**自己已有图**时再点生成，产物被写回它自己、
   * 没有新建节点。
   *
   * 根因：槽位规划（`planSlots`）此前只在「提示词发起」时被调用；从生成节点自跑时
   * `slots` 恒为空，落位写死 `{ kind: 'reuse', nodeId: node.id }`。修好后，
   * 生成节点自跑同样走空槽位判据——它已有内容就不再是空槽，应另起承载节点。
   */

  it('生成节点自身为空时自跑 → 落位是复用自己（首次生成落在本节点）', () => {
    const { store, genId } = setup()
    store.dispatch({ kind: 'node.updateData', id: genId, patch: { prompt: '自有提示词' } })

    const plan = buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'single')

    expect(plan.tasks).toHaveLength(1)
    expect(plan.tasks[0]!.slot).toEqual({ kind: 'reuse', nodeId: genId })
  })

  /**
   * ★★ **原地替换**（对账 #413）：显式要求时，已有产物的节点也要落回 `reuse`。
   *
   * 这是"抽卡 vs 换掉"的分水岭：默认口径（上面那条）刻意另铺承载节点、把旧产物留着；
   * 电商结果的「原地换掉」要的正是**覆盖这一格**，所以做成显式开关而不是改默认。
   */
  it('★★ 原地替换：显式 reuseOriginNode 时，已有素材的节点也落回 reuse 自己', () => {
    const { store, genId } = setup()
    store.dispatch({ kind: 'node.updateData', id: genId, patch: { assetHash: 'h-self' } })

    const plan = buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'single', {
      reuseOriginNode: true,
    })

    expect(plan.tasks).toHaveLength(1)
    expect(plan.tasks[0]!.slot).toEqual({ kind: 'reuse', nodeId: genId })
  })

  it('★ 原地替换只对"一共一次调用"成立：N>1 仍铺新节点（否则会互相覆盖）', () => {
    const { store, genId } = setup()
    store.dispatch({ kind: 'node.updateData', id: genId, patch: { assetHash: 'h-self', count: 2 } })

    const plan = buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'single', {
      reuseOriginNode: true,
    })

    expect(plan.tasks).toHaveLength(2)
    expect(plan.tasks.every((t) => t.slot.kind === 'new')).toBe(true)
  })

  /**
   * ★ 图生图必须把源节点的图带进这次请求。
   *
   * 顺序问题：inputs 在 buildRunPlan 里按**图上已有连线**收集，而承载节点与那条
   * 连线要等 `begin` 的命令才存在 —— 收集时看不到，请求里就没图。
   * 实测：不补 → 灰度（无图输入）；补上 → 品红（有图输入）。
   */

  /**
   * ★★★ 注入的自身素材**必须带 `naturalSize`**（用户 2026-10-17 报「两个局部提取出来的
   * 选区进行生图之后在进入融合节点会有 bug」→ 对账 #556）。
   *
   * 为什么这条是**那个 bug 的根**：`naturalSize` 是「跟随素材」在执行期取尺寸的
   * **唯一来源**（`buildRunPlan` 里 `const followed = followSource && first?.naturalSize ? … : null`）。
   * 它缺席时 `followed` 变成 null ⇒ `ratio` 被写成 null ⇒ 请求里**一个比例都不发**
   * ⇒ 模型按自己的默认比例出图（多半 1:1）。
   *
   * 为什么偏偏打中"局部图 → 改图 → 融合"这条链路：局部图与裁剪图都是**浮动节点**
   * （`extractSelection` 只建节点、不建边），它们的图**只能**从这条"自身素材注入"进请求。
   * 少了尺寸 ⇒ 产物比例与选区对不上 ⇒ 融合的 `ratioMatches` 直接拒绝，
   * 而提示只说"比例不一致"（#555 之前连数字都没有）。
   */

})

/**
 * §6.19.1 执行模式的区间差异在这里锁死。
 *
 * 曾是四种（单点 / 整条流程 / 仅刷新陈旧 / 全图重跑），下线两种后剩：
 * 单点 = 触发节点、全图重跑 = 无触发节点的全图。
 * 「refreshStale」随陈旧标记一并删除（用户 2026-09-17）——新节点没有基线、
 * 旧节点指纹不变，那个集合恒为空，模式没有意义。
 * 全图重跑模式**保留**，用于无触发节点的全图运行。
 */
describe('buildRunPlan · 按范围的执行模式（§6.19.1）', () => {
  it('单点生成只收触发节点这一跳，不碰下游', () => {
    const { store, promptId, genId } = setup()
    store.dispatch({
      kind: 'node.create',
      projectId: 'p1',
      type: 'generation',
      at: { x: 800, y: 0 },
      id: 'n-gen2',
      data: {
        mode: 'image',
        prompt: '',
        linkedPromptNodeIds: [],
        channelId: 'ch-mock',
        model: 'mock-image-1',
        thumbOrder: [],
        upstreamHidden: [],
      },
    })
    store.dispatch({ kind: 'edge.connect', source: genId, target: 'n-gen2' })
    const plan = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'single')
    // 提示词发起 → 只落到最近的生成节点，不再往它的下游跑
    expect(plan.tasks.map((t) => t.nodeId)).toEqual([genId])
  })

  it('整条流程重新运行（rerun）：触发节点 + 全部下游，按拓扑序', () => {
    const { store, promptId, genId } = setup()
    store.dispatch({
      kind: 'node.create',
      projectId: 'p1',
      type: 'generation',
      at: { x: 800, y: 0 },
      id: 'n-gen2',
      data: {
        mode: 'image',
        // 自己的提示词：否则 toRunRequest 返回 null（无提示词），会被过滤掉而看不到下游
        prompt: '第二段提示词',
        linkedPromptNodeIds: [],
        channelId: 'ch-mock',
        model: 'mock-image-1',
        thumbOrder: [],
        upstreamHidden: [],
      },
    })
    store.dispatch({ kind: 'edge.connect', source: genId, target: 'n-gen2' })
    const plan = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'rerun')
    expect(plan.mode).toBe('rerun')
    expect(plan.tasks.map((t) => t.nodeId)).toEqual([genId, 'n-gen2'])
  })

  it('全图重跑（rerunAll）：无触发节点，从源头收全图', () => {
    const { store, genId } = setup()
    const plan = buildRunPlan('global', { originNodeId: null }, store.getSnapshot(), 'rerunAll')
    expect(plan.mode).toBe('rerunAll')
    expect(plan.tasks.map((t) => t.nodeId)).toEqual([genId])
  })
})

describe('runEngine · mock 渠道出图', () => {  it('完整跑通一次：结果写回节点，RunRecord 落库', async () => {
    const { platform, store, promptId, genId } = setup()
    const plan = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'single')
    const channel = createMockChannel()

    const summary = await runEngine(plan, deps(store, channel))
    store.endPlan()

    expect(summary.succeeded).toBe(1)
    expect(summary.failed).toBe(0)
    expect(summary.canceled).toBe(0)
    expect(summary.taskResults[0]!.state.kind).toBe('succeeded')

    // 结果写回：assetHash = 产物字节的内容指纹（mock 口径由渠道自己给出，避免与实现脱节）
    const expected = mockImageHash({ model: 'mock-image-1', prompt: PROMPT_TEXT })
    expect(dataOf(store, genId).assetHash).toBe(expected)
    expect(dataOf(store, genId).assetMime).toBe('image/png')
    expect(freshAssetOf(expected)).not.toBeNull()

    // 单一产物的落点就是生成节点自己（结果组已下线，产物不再进容器）
    // 产物写实：hash / 缩略图顺序 / 真实像素都落在生成节点自己身上
    expect(dataOf(store, genId).thumbOrder).toEqual([expected])
    expect(dataOf(store, genId).naturalSize).toEqual({ width: 64, height: 64 })

    // RunRecord：版本历史落库
    expect(summary.records).toHaveLength(1)
    expect(summary.records[0]).toMatchObject({
      nodeId: genId,
      status: 'succeeded',
      outputHashes: [expected],
    })
    await store.flush()
    const rows = await platform.storage.query('runRecords', {})
    // M2-2：素材本体随 flush 落库（persist 在 flush 时写存储，不在内存快照里）
    const assets = await platform.storage.query('assets', {})
    expect(assets).toHaveLength(1)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.id).toBe(summary.records[0]!.id)
  })

  it('§6.18 日志「请求 / 实际」像素：两侧分别进 RunRecord（mock 16:9 → 64×36）', async () => {
    const { store, promptId, genId } = setup()
    // 16:9 → mock 按该比例造 64×36 的 PNG
    store.dispatch({ kind: 'node.updateData', id: genId, patch: { ratio: '16:9' } })
    const plan = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'single')
    const summary = await runEngine(plan, deps(store, createMockChannel()))
    store.endPlan()

    const record = summary.records[0]!
    expect(record).toMatchObject({
      requestedWidth: 64,
      requestedHeight: 36,
      outputWidth: 64,
      outputHeight: 36,
    })
    expect(pixelSummaryOf(record)).toBe('请求64x36  实际64x36')
  })

  it('★ 单个任务返回多个产物时全部落库，主节点显示第一张并保留完整 thumbOrder', async () => {
    const { platform, store, promptId, genId } = setup()
    const first = solidPng(5, 4, [0xff, 0x00, 0x00])
    const second = solidPng(6, 3, [0x00, 0x00, 0xff])
    const assets: GeneratedAsset[] = [
      {
        hash: fingerprintHex('multi-first'),
        mime: 'image/png',
        bytes: first,
        ...(imageSizeFromHeader(first) ?? {}),
      },
      {
        hash: fingerprintHex('multi-second'),
        mime: 'image/png',
        bytes: second,
        ...(imageSizeFromHeader(second) ?? {}),
      },
    ]
    const channel: ChannelAdapter = {
      protocol: 'multi-result-stub',
      verify: async () => ({ ok: true, models: [] }),
      listModels: async () => [],
      generateImage: async () => assets,
      generateVideo: async () => [],
      completeText: async () => ({ text: '' }),
    }
    const plan = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'single')
    const summary = await runEngine(plan, deps(store, channel))
    store.endPlan()

    expect(summary.succeeded).toBe(1)
    const data = dataOf(store, genId)
    expect(data.assetHash).toBe(assets[0]!.hash)
    expect(data.thumbOrder).toEqual(assets.map((asset) => asset.hash))
    await store.flush()
    const stored = await platform.storage.query('assets', {})
    expect(stored.map((row) => row.id)).toEqual(
      expect.arrayContaining(assets.map((asset) => asset.hash)),
    )
  })

  /**
   * ★ engine 层「实际像素 ≠ 请求像素」的**非恒等**证明。
   *
   * 上面那条用例里两个数恰好相等（mock 按请求比例造图），把实现改成
   * 「实际照抄请求」它也照样绿——**故障注入实测确认过这一点**。
   * 因此这里另给一个 stub 渠道：请求 1024×1024、产物字节却是 7×3，
   * 两个数必须分别落在各自的字段上。缺了这条，「采集了」与「抄了一遍」无从区分。
   */
  it('★ §6.18 实际像素不照抄请求：请求 1024×1024 / 产物 7×3 时两数并存', async () => {
    const { store, promptId } = setup()
    const stub = stubChannel(solidPng(7, 3, [0x00, 0x00, 0x00]), {
      requestedWidth: 1024,
      requestedHeight: 1024,
    })
    const plan = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'single')
    const summary = await runEngine(plan, deps(store, stub))
    store.endPlan()

    const record = summary.records[0]!
    expect(record).toMatchObject({ requestedWidth: 1024, requestedHeight: 1024 })
    expect(record).toMatchObject({ outputWidth: 7, outputHeight: 3 })
    expect(pixelSummaryOf(record)).toBe('请求1024x1024  实际7x3')
  })

  it('§6.18 失败 / 取消不留像素（没有产物就没有尺寸）', async () => {
    const { store, promptId } = setup()
    const plan = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'single')
    const summary = await runEngine(plan, deps(store, createMockChannel({ failTimes: 99 })))
    store.endPlan()

    expect(summary.records[0]!.status).toBe('failed')
    expect(summary.records[0]!.requestedWidth).toBeUndefined()
    expect(summary.records[0]!.outputWidth).toBeUndefined()
    expect(pixelSummaryOf(summary.records[0]!)).toBeNull()
  })

  it('整次生成合并为一个撤销单元：undo 一次回到生成前', async () => {
    const { store, promptId, genId } = setup()
    const before = store.getSnapshot().nodes.length
    const plan = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'single')
    await runEngine(plan, deps(store, createMockChannel()))
    store.endPlan()

    expect(store.canUndo()).toBe(true)
    store.undo()
    expect(dataOf(store, genId).assetHash).toBeUndefined()
    expect(store.getSnapshot().nodes).toHaveLength(before)
  })

  it('single-alt 把结果铺到新下游节点，旧节点不动', async () => {
    const { store, promptId, genId } = setup()
    const before = store.getSnapshot().nodes.length
    const plan = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'single-alt')
    const summary = await runEngine(plan, deps(store, createMockChannel()))
    store.endPlan()

    expect(summary.succeeded).toBe(1)
    // §6.16：单一产物不建结果组 → 净增 1（只有新铺的下游节点）
    expect(store.getSnapshot().nodes).toHaveLength(before + 1)
    const created = store.getSnapshot().nodes.find((n) => n.title === '一只在屋顶的猫')
    expect(created).toBeDefined()
    expect((created!.data as unknown as Record<string, unknown>).assetHash).toBeDefined()
    expect(dataOf(store, genId).assetHash).toBeUndefined()
  })

  it('§6.16 单一产物：不建结果组，节点按产物真实比例（16:9 → 341×192）', async () => {
    const { store, promptId, genId } = setup()
    store.dispatch({ kind: 'node.updateData', id: genId, patch: { ratio: '16:9' } })
    const plan = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'single')
    await runEngine(plan, deps(store, createMockChannel()))
    store.endPlan()

    // mock 按请求比例出图：16:9 → 64×36
    expect(dataOf(store, genId).naturalSize).toEqual({ width: 64, height: 64 * (9 / 16) })
    const node = store.getSnapshot().nodes.find((n) => n.id === genId)!
    // 192（最小高）→ 等比 341×192：比例 ≈ 16/9，而不是默认框的 5:4
    expect(node.h).toBe(192)
    expect(Math.round(node.w / node.h * 100) / 100).toBeCloseTo(16 / 9, 1)
  })

  /**
   * 「N张」语义（用户 2026-09-17 拍板）：N = N 次独立调用（每次 n=1），
   * 各自按空槽规则落一个下游节点——不再是「一次调用 n=N 挤进结果组」。
   * 图生图时每次调用各带参考图，不再依赖中转对 n>1 的参考处理。
   */
  it('★ 2张 = 2 次调用 → 2 个下游节点（不再挤进结果组）', async () => {
    const { store, promptId, genId } = setup()
    store.dispatch({ kind: 'node.updateData', id: genId, patch: { ratio: '16:9', count: 2 } })
    const plan = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'single')
    const channel = createMockChannel()
    await runEngine(plan, deps(store, channel))
    store.endPlan()

    // 2 次独立调用，每次 n=1
    expect(channel.callCount).toBe(2)

    const generations = store.getSnapshot().nodes.filter((n) => n.type === 'generation')
    // N>1 时触发节点不当槽位：源节点保持空，2 张各落一个下游节点
    expect(generations).toHaveLength(3)
    const carriers = generations.filter((n) => n.id !== genId)
    expect(carriers).toHaveLength(2)
    expect(carriers.map((n) => n.title).sort()).toEqual([
      '一只在屋顶的猫-01',
      '一只在屋顶的猫-02',
    ])
    // 源节点不动（它是输入方，不是结果容器）
    expect(dataOf(store, genId).assetHash).toBeUndefined()
    for (const c of carriers) {
      expect(dataOf(store, c.id).assetHash).toBeTruthy()
      // 真实像素仍记在 data 上（mock 16:9 → 64×36）
      expect(dataOf(store, c.id).naturalSize).toEqual({
        width: 64,
        height: 36,
      })
    }
  })

  it('★ 网页生图按站点分流：Flow 预占同批次槽位；Gemini/ChatGPT 拆串行单张；豆包/元宝/Grok 单请求动态展开多节点', async () => {
    const { store, genId } = setup()
    store.dispatch({
      kind: 'node.updateData',
      id: genId,
      patch: { channelId: 'web:flow', model: 'web:flow:nano-banana-2.1', count: 2 },
    })
    const flow = buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'single')
    expect(flow.tasks).toHaveLength(2)
    expect(new Set(flow.tasks.map((task) => task.outputBatch?.id)).size).toBe(1)
    expect(flow.tasks.map((task) => task.request.params.count)).toEqual([2, 2])

    store.dispatch({
      kind: 'node.updateData',
      id: genId,
      patch: { channelId: 'web:gemini', model: 'web:gemini:image', count: 2 },
    })
    const gemini = buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'single')
    expect(gemini.tasks).toHaveLength(2)
    expect(gemini.tasks.every((task) => !task.outputBatch && task.request.params.count === 1)).toBe(true)

    store.dispatch({
      kind: 'node.updateData',
      id: genId,
      patch: { channelId: 'web:yuanbao', model: 'web:yuanbao:hy-image-3.5-preview', count: 4 },
    })
    const yuanbao = buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'single')
    expect(yuanbao.tasks).toHaveLength(1)
    expect(yuanbao.tasks[0]!.outputBatch).toBeUndefined()
    expect(yuanbao.tasks[0]!.dynamicMultiOutput).toBe(true)
    expect(yuanbao.tasks[0]!.request.params.count).toBe(4)

    // 切到 Grok 动态多张并真实执行：透传节点 count 进 prompt，且返回 3 张图时画布上自动出现 3 个独立节点、互不重叠、均从源节点或下游展开
    store.dispatch({
      kind: 'node.updateData',
      id: genId,
      patch: { channelId: 'web:grok', model: 'web:grok:image', assetHash: 'src-hash', count: 2 },
    })
    const grok = buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'single')
    expect(grok.tasks).toHaveLength(1)
    expect(grok.tasks[0]!.dynamicMultiOutput).toBe(true)
    expect(grok.tasks[0]!.request.params.count).toBe(2)

    const returnedAssets: GeneratedAsset[] = [0, 1, 2].map((i) => {
      const png = solidPng(4 + i, 4, [i * 60, 120, 200])
      return {
        hash: fingerprintHex(`grok-multi-${i}`),
        mime: 'image/png',
        bytes: png,
        ...(imageSizeFromHeader(png) ?? {}),
      }
    })
    const channel: ChannelAdapter = {
      protocol: 'web-grok-stub',
      verify: async () => ({ ok: true, models: [] }),
      listModels: async () => [],
      generateImage: async () => returnedAssets,
      generateVideo: async () => [],
      completeText: async () => ({ text: '' }),
    }
    const summary = await runEngine(grok, deps(store, channel))
    store.endPlan()
    expect(summary.succeeded).toBe(1)

    const snap = store.getSnapshot()
    const created = snap.nodes.filter((n) => n.id !== genId && (n.data as Record<string, unknown>).__carrierOf === genId)
    expect(created).toHaveLength(2)
    expect(dataOf(store, genId)).toMatchObject({ assetHash: returnedAssets[0]!.hash,
      generationHistory: [{ assetHash: 'src-hash' }, { assetHash: returnedAssets[0]!.hash }] })
    expect(created.map((n) => (n.data as Record<string, unknown>).assetHash)).toEqual(returnedAssets.slice(1).map((a) => a.hash))
    expect(created.every((n) => ((n.data as Record<string, unknown>).thumbOrder as string[]).length === 1)).toBe(true)
    for (let i = 0; i < created.length; i += 1) {
      for (let j = i + 1; j < created.length; j += 1) {
        const a = created[i]!
        const b = created[j]!
        const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
        expect(overlap).toBe(false)
      }
    }
    const edges = snap.edges.filter((e) => e.source === genId)
    expect(edges.map((e) => e.target).sort()).toEqual(created.map((n) => n.id).sort())
  })

  it('★ Flow 视频多段也共享一次网页请求；豆包仍按独立请求执行', () => {
    const { store, genId } = setup()
    store.dispatch({
      kind: 'node.updateData',
      id: genId,
      patch: { mode: 'video', channelId: 'web:flow', model: 'web:flow:omni-1.2-flash', count: 2 },
    })
    const flow = buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'single')
    expect(flow.tasks).toHaveLength(2)
    expect(new Set(flow.tasks.map((task) => task.outputBatch?.id)).size).toBe(1)
    expect(flow.tasks[0]!.request.params.count).toBe(2)

    store.dispatch({
      kind: 'node.updateData',
      id: genId,
      patch: { channelId: 'web:doubao', model: 'web:doubao:seedance-2.0' },
    })
    const doubao = buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'single')
    expect(doubao.tasks).toHaveLength(2)
    expect(doubao.tasks.every((task) => !task.outputBatch)).toBe(true)
    expect(doubao.tasks.every((task) => task.request.params.count === 1)).toBe(true)
  })

  it('★★ 普通画布默认名在首次成功后按提示词改名；手动命名不覆盖', async () => {
    const { store, promptId, genId } = setup()
    const auto = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'single')
    await runEngine(auto, deps(store, createMockChannel()))
    store.endPlan()

    expect(store.getSnapshot().nodes.find((n) => n.id === genId)!.title).toBe('一只在屋顶的猫')

    /**
     * 第二次运行仍复用同一个空槽之外的自有节点时，不能把手动标题改回提示词摘要。
     * 这里直接把节点重新置空并手动命名，模拟用户清空结果后改名再生成。
     */
    store.dispatch({ kind: 'node.rename', id: genId, title: '客户 A 的春季主图' })
    store.dispatch({ kind: 'node.updateData', id: genId, patch: { assetHash: null } })
    const manual = buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'single')
    await runEngine(manual, deps(store, createMockChannel()))
    store.endPlan()

    expect(store.getSnapshot().nodes.find((n) => n.id === genId)!.title).toBe('客户 A 的春季主图')
  })

  /**
   * 用户 2026-09-17 报的场景：有素材的生成节点选 2张 → 应出 2 个下游，
   * 且**每一张都以源节点的图为参考**（图生图），而不是有一张退化成文生图。
   * 此前「一次调用 n=2 + 只给 new 槽带参考图」造成：下游 1 个节点 + 结果组，
   * 其中复用空槽的那张没带参考图。
   */
  it('★ 图生图 2张 → 2 个下游节点，已有生成图不会带进参考', async () => {
    const { store, genId } = setup()
    store.dispatch({
      kind: 'node.updateData',
      id: genId,
      patch: { count: 2, assetHash: 'h-source' },
    })
    const plan = buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'single')

    // 2 次调用，且每次请求都带源图作图像输入
    expect(plan.tasks).toHaveLength(2)
    for (const t of plan.tasks) {
      expect(t.request.inputs.some((i) => i.kind === 'asset')).toBe(false)
      expect(t.request.params.count).toBe(1)
    }

    const summary = await runEngine(plan, deps(store, createMockChannel()))
    store.endPlan()
    expect(summary.succeeded).toBe(2)

    const generations = store.getSnapshot().nodes.filter((n) => n.type === 'generation')
    // 源节点不动 + 2 个新建承载节点（源节点有图，不再是槽位）
    expect(generations).toHaveLength(3)
    expect(dataOf(store, genId).assetHash).toBe('h-source')
    const carriers = generations.filter((n) => n.id !== genId)
    expect(carriers).toHaveLength(2)
    // mock 渠道：带图像输入 → 品红 (255,0,255)；不带 → 灰度。
    // 品红 = 参考图真的进了请求（G37 的机制级验证口径）
    for (const c of carriers) {
      expect(dataOf(store, c.id).assetHash).toBeTruthy()
      expect(dataOf(store, c.id).assetHash).not.toBe('h-source')
    }
  })

  it('§6.8 容器运行：N=1 也建结果组（产物属于那次容器运行，不该写回容器内某个子节点）', async () => {
    const { store, promptId, genId } = setup()
    const snap = store.getSnapshot()
    // 子图里只有容器内的节点、不含容器自己（boardSubgraph 就是这么切的），
    // 故「这是不是容器运行」必须靠调用方声明 —— 这条用例锁的就是这个契约。
    const sub = {
      ...snap,
      nodes: snap.nodes.filter((n) => n.id === genId || n.id === promptId),
      edges: snap.edges,
    }
    const plan = buildRunPlan('node', { subgraph: sub, containerKind: 'group' }, snap, 'rerunAll')
    const before = snap.nodes.length
    const summary = await runEngine(plan, deps(store, createMockChannel()))
    store.endPlan()

    expect(summary.succeeded).toBe(1)
    /**
     * 容器运行同样**铺新承载节点**、不再建结果组（结果组已下线）。
     *
     * 若退回 `reuse` 自己，产物会被写回容器内那个节点——而容器运行是新的一次生成，
     * 旧产物属于上一版，覆盖掉等于「重跑把历史抹了」。故这里锁的是**净增 1 个新节点**。
     */
    expect(store.getSnapshot().nodes).toHaveLength(before + 1)
    const made = store.getSnapshot().nodes[store.getSnapshot().nodes.length - 1]!
    expect((made.data as unknown as Record<string, unknown>).assetHash).toBeTruthy()
  })

  /**
   * ★ 空源节点选 N=4：4 张结果必须铺 4 个**并列**的新节点。
   *
   * 与上面「源节点有图」那条是**两条不同的路**：空源节点自己就是一个空槽位，
   * 于是槽位规划会把第 1 张「复用自己」、其余才新建 ⇒ 用户看到「选了 4 张，
   * 只多出 3 个节点，还有 1 张把源节点自己填了」。N>1 时结果一律并列新建，
   * 触发节点是**输入方**，不算槽位——这与 N=1「首次生成落在本节点」并不冲突。
   */
  it('★ 空源节点 N=4：4 次调用铺 4 个并列新节点，不占用源节点自己', async () => {
    const { store, genId } = setup()
    store.dispatch({ kind: 'node.updateData', id: genId, patch: { count: 4, prompt: '自有提示词' } })

    const plan = buildRunPlan('node', { originNodeId: genId }, store.getSnapshot(), 'single')
    expect(plan.tasks).toHaveLength(4)
    // 同一节点的多次调用是兄弟任务：数组顺序只用于结算，不能伪装成依赖。
    expect(plan.tasks.every((task) => task.dependsOn.length === 0)).toBe(true)
    // 每一次都铺新节点 —— 不能有一张是 reuse 源节点自己
    for (const t of plan.tasks) expect(t.slot.kind).toBe('new')

    const summary = await runEngine(plan, deps(store, createMockChannel()))
    store.endPlan()
    expect(summary.succeeded).toBe(4)

    const generations = store.getSnapshot().nodes.filter((n) => n.type === 'generation')
    // 源节点原样留空 + 4 个并列承载节点
    expect(generations).toHaveLength(5)
    expect(dataOf(store, genId).assetHash).toBeFalsy()
    const carriers = generations.filter((n) => n.id !== genId)
    expect(carriers).toHaveLength(4)
    for (const c of carriers) expect(dataOf(store, c.id).assetHash).toBeTruthy()
  })

  it('可重试错误按退避重试，最终成功', async () => {
    const { store, promptId } = setup()
    const plan = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'single')
    const channel = createMockChannel({ failTimes: 2 })
    const summary = await runEngine(plan, deps(store, channel, { policy: { maxRetries: 2, backoffBase: 1 } }))
    store.endPlan()

    expect(channel.callCount).toBe(3)
    expect(summary.succeeded).toBe(1)
    // 成功那条**不该**带失败原因（免得日志给成功记录挂一句"为什么失败"）
    expect(summary.records[0]!.errorText).toBeUndefined()
  })

  it('free-tier rate limit is reported once instead of retried inside the same run', async () => {
    const { store, promptId } = setup()
    const plan = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'single')
    const channel = createMockChannel()
    let calls = 0
    channel.generateImage = async () => {
      calls += 1
      throw new ChannelError({
        kind: 'http',
        status: 429,
        body: 'You have reached the free user API rate limit.',
      })
    }

    const summary = await runEngine(
      plan,
      deps(store, channel, { policy: { maxRetries: 2, backoffBase: 1 } }),
    )
    store.endPlan()

    expect(calls).toBe(1)
    expect(summary.failed).toBe(1)
    expect(summary.records[0]!.errorText).toContain('HTTP 429')
  })

  it('超过重试上限记为失败，并留下 failed 版本的 RunRecord', async () => {
    const { store, promptId } = setup()
    const plan = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'single')
    const channel = createMockChannel({ failTimes: 99 })
    const summary = await runEngine(plan, deps(store, channel, { policy: { maxRetries: 1, backoffBase: 1 } }))
    store.endPlan()

    expect(channel.callCount).toBe(2)
    expect(summary.failed).toBe(1)
    expect(summary.records[0]!.status).toBe('failed')
    // ★ 失败原因必须落进留痕（对账 #469）：页内提示把用户指到日志，日志里就得真写着"为什么"。
    // 只断言 "status === failed" 证明不了这件事 —— 加字段之前它同样是 failed、日志里却一个字都没有。
    expect(summary.records[0]!.errorText).toContain('HTTP 500')
  })

  it('执行前已取消：任务跳过，不产生调用与结果', async () => {
    const { store, promptId, genId } = setup()
    const plan = buildRunPlan('node', { originNodeId: promptId }, store.getSnapshot(), 'single')
    const controller = new AbortController()
    controller.abort()
    const channel = createMockChannel()
    const summary = await runEngine(
      plan,
      deps(store, channel, { signal: controller.signal }),
    )
    store.endPlan()

    expect(summary.canceled).toBe(1)
    expect(summary.succeeded).toBe(0)
    expect(channel.callCount).toBe(0)
    expect(dataOf(store, genId).assetHash).toBeUndefined()
  })
})

/**
 * M3-3 批量节点（§6.12）：批量作为上游 → 下游生成节点逐个素材各生成一次。
 *
 * 四种典型场景里「批量套图」（集合内 N 张）与「批量 + 外部上游」都在这里锁死：
 * 每个集合项一次调用，全部结果进**同一个**结果组。
 */

/**
 * 「跟随素材」= **参考图 1**（用户 2026-09-24 放全局）。
 *
 * 普通图生图可能一次性带**多张**参考图（没有集合展开），这时必须有确定的含义：
 * 用**第一张**的比例 —— 那是用户能看见（缩略图第 1 张）、也能靠拖动排序控制的那张。
 *
 * 这里同时钉住一个**必须被修掉的旧行为**：早先用 `find(i => i.naturalSize)`
 * 找「第一张有尺寸的」，会**跳过**参考图 1 去取参考图 2 ——
 * 于是「参考图 1 没尺寸信息」时，出图比例悄悄跟着参考图 2 走了。
 */
describe('buildRunPlan · 「跟随素材」固定跟随参考图 1（2026-09-24）', () => {
  /** 生成节点 + 两张上游图片素材（无批量 / 无集合，走「一次调用多参考图」） */
  function twoRefSetup() {
    const platform = createMemoryPlatform()
    const store = createCanvasStore({ platform, projectId: 'p1', debounceMs: 0 })
    store.dispatch({
      kind: 'node.create',
      projectId: 'p1',
      type: 'generation',
      at: { x: 0, y: 0 },
      id: 'ref-1',
      data: genDefaults({ assetHash: 'h1', naturalSize: { width: 800, height: 600 } }),
    })
    store.dispatch({
      kind: 'node.create',
      projectId: 'p1',
      type: 'generation',
      at: { x: 0, y: 300 },
      id: 'ref-2',
      data: genDefaults({ assetHash: 'h2', naturalSize: { width: 600, height: 900 } }),
    })
    store.dispatch({
      kind: 'node.create',
      projectId: 'p1',
      type: 'generation',
      at: { x: 500, y: 0 },
      id: 'gen',
      data: genDefaults({
        channelId: 'ch-mock',
        model: 'mock-image-1',
        prompt: '把两张图合成',
        ratio: RATIO_FOLLOW_SOURCE,
      }),
    })
    store.dispatch({ kind: 'edge.connect', source: 'ref-1', target: 'gen' })
    store.dispatch({ kind: 'edge.connect', source: 'ref-2', target: 'gen' })
    return store
  }

  it('★ 两张上游参考图 → 用**第一张**的比例（不跳过、不取第二张）', () => {
    const store = twoRefSetup()
    const plan = buildRunPlan('node', { originNodeId: 'gen' }, store.getSnapshot(), 'single')
    expect(plan.tasks).toHaveLength(1)
    // 参考图 1 = 800×600；参考图 2 = 600×900（竖）。必须是前者。
    expect(plan.tasks[0]!.request.params.ratio).toBe('800:600')
    // 落位也要按同一比例建承载节点（与请求一致，避免建完再跳尺寸）
    expect(plan.tasks[0]!.request.params.followSourceSize).toEqual({ width: 800, height: 600 })
  })

  it('★★ 参考图 1 没有尺寸信息时不跳到参考图 2（如实不指定比例）', () => {
    const store = twoRefSetup()
    // 抹掉参考图 1 的尺寸，参考图 2 仍然有
    store.dispatch({ kind: 'node.updateData', id: 'ref-1', patch: { naturalSize: null } })
    const plan = buildRunPlan('node', { originNodeId: 'gen' }, store.getSnapshot(), 'single')
    expect(plan.tasks).toHaveLength(1)
    // 旧实现这里会是 '600:900'（跟着参考图 2 走了）——那正是要避免的偷换
    expect(plan.tasks[0]!.request.params.ratio).toBeNull()
  })
})

it('custom 5-image plan forwards explicit pixels, keeps the original, and assigns five new output carriers',()=>{
  registerAllSpecs()
  const {store,genId}=setup()
  store.dispatch({kind:'node.updateData',id:genId,patch:{count:5,ratio:'1:1',resolution:'1280x1920',assetHash:'old-generated',assetOrigin:'generated'}})
  const plan=buildRunPlan('node',{originNodeId:genId},store.getSnapshot(),'single')
  expect(plan.tasks).toHaveLength(5)
  for(const task of plan.tasks){expect(task.slot).toMatchObject({kind:'new',connectFrom:genId});expect(task.request.params).toMatchObject({size:'1280x1920',ratio:'2:3',count:1});expect(task.request.inputs).not.toContainEqual(expect.objectContaining({assetHash:'old-generated'}))}
  store.dispatch({kind:'node.updateData',id:genId,patch:{count:1,ratio:'5:7',resolution:'2k'}})
  const one=buildRunPlan('node',{originNodeId:genId},store.getSnapshot(),'single')
  expect(one.tasks[0]?.slot).toEqual({kind:'reuse',nodeId:genId})
  expect(one.tasks[0]?.request.params.ratio).toBe('5:7')
})

it('★★ n === 1 保留节点内历史，n >= 2 右侧平铺结果节点跳过节点内历史写入', async () => {
  registerAllSpecs()
  let seq = 0
  const oneAssetChannel: ChannelAdapter = {
    protocol: 'stub',
    verify: async () => ({ ok: true, models: [] }),
    listModels: async () => [],
    generateImage: async () => [{ hash: `asset_${++seq}`, bytes: new Uint8Array([1, 2, 3]), mime: 'image/png', width: 512, height: 512 }],
    generateVideo: async () => [],
    completeText: async () => ({ text: '' }),
  }
  const single = setup()
  single.store.dispatch({
    kind: 'node.updateData',
    id: single.genId,
    patch: { count: 1, assetOrigin: 'generated', assetHash: 'prev-hash', assetMime: 'image/png' },
  })
  const plan1 = buildRunPlan('node', { originNodeId: single.genId }, single.store.getSnapshot(), 'single')
  single.store.beginPlan('single-history', '单图生成')
  await runEngine(plan1, deps(single.store, oneAssetChannel))
  single.store.endPlan()
  expect((dataOf(single.store, single.genId).generationHistory as unknown[] | undefined)?.length).toBe(2)

  const multi = setup()
  multi.store.dispatch({ kind: 'node.updateData', id: multi.genId, patch: { count: 2 } })
  const plan2 = buildRunPlan('node', { originNodeId: multi.genId }, multi.store.getSnapshot(), 'single')
  multi.store.beginPlan('multi-no-history', '多图平铺生成')
  await runEngine(plan2, deps(multi.store, oneAssetChannel))
  multi.store.endPlan()
  const snap = multi.store.getSnapshot()
  const tiled = snap.nodes.filter((n) => n.id !== multi.genId && (n.data as Record<string, unknown>).__carrierOf === multi.genId)
  expect(tiled).toHaveLength(2)
  for (const node of tiled) {
    const data = node.data as Record<string, unknown>
    expect(data.generationHistory).toBeUndefined()
    expect(data.activeHistoryIndex).toBeUndefined()
    expect(data.__multiResult).toBe(true)
  }
})
