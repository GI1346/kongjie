import type { NodeSnapshot, GenerationData, GroupData, PromptData } from '../../../domain/canvas/model/node'
import { directUpstream } from '../../../domain/canvas/graph/upstreamOf'
import { indexNodes } from '../../../domain/canvas/model/graph'
import { excludedNodeIds } from '../../../domain/canvas/graph/excludedNodes'
import { childIdsOf } from '../../../domain/canvas/nodeSpecs/group'
import { promptReferenceThumb, type PanelModel, type PanelThumb } from './panelModel'
import type { MentionCandidate } from '../text/mentionValue'
import type { useGraph, useCanvasStore } from '../storeContext'

/**
 * 创作面板里 `@` 能引用谁（用户 2026-10-05 第 15 条）：**本节点上游里带素材的节点**。
 *
 * 只收有 `assetHash` 的：提示词节点没有画面、批量节点是集合卡 —— 引用它们，
 * chip 上只能是个空框，用户点出来也认不出是哪个。名字取节点的标题，空标题的不进候选
 * （正文里存的是纯文本 `@名字`，没有名字就没法还原成引用框）。
 */
function upstreamMentionCandidates(
  node: NodeSnapshot,
  graph: ReturnType<typeof useGraph>,
): MentionCandidate[] {
  const index = indexNodes(graph.nodes)
  const out: MentionCandidate[] = []
  for (const id of directUpstream(node.id, graph.edges)) {
    const up = index.get(id)
    if (!up) continue
    if (!(up.data as Partial<GenerationData>).assetHash) continue
    const label = (up.title ?? '').trim()
    if (!label) continue
    if (out.some((c) => c.id === up.id)) continue
    out.push({ id: up.id, label })
  }
  return out
}
/** 组装面板数据：缩略图来源按节点类型分流（§6.8 / §6.11 / §6.12） */
export function buildPanelModel(node: NodeSnapshot, graph: ReturnType<typeof useGraph>): PanelModel {
  const index = indexNodes(graph.nodes)
  const data = node.data as GenerationData
  /**
   * ⚠️ 组**没有创作面板**（用户 2026-10-06 第 13 批第 5 条：「就不是把他当成生成节点了」）。
   * 面板的意义是"配参数然后生成"，而组不生成 —— 它的操作全在功能栏上
   *（背景色 / 整理节点 / 整组执行 / 解组 / 下载）。
   * 老工程里组的 data 字段（channelId / model / hiddenIds…）原样留着不动：
   * 认识旧数据，但不给它们任何入口。
   */
  // 生成 / 提示词节点：上游素材。批量上游折叠为集合卡（§6.12「作为上游：集合卡」）
  const upstreamHidden = new Set(data.upstreamHidden ?? [])
  const thumbs: PanelThumb[] = []
  const collections: PanelModel['collections'] = []
  for (const id of directUpstream(node.id, graph.edges)) {
    const up = index.get(id)
    if (!up) continue
    if (up.type === 'prompt') {
      thumbs.push(
        promptReferenceThumb({
          id: up.id,
          text: String((up.data as PromptData).text ?? ''),
          edgeId: graph.edges.find((e) => e.source === up.id && e.target === node.id)?.id,
          visible: !upstreamHidden.has(up.id),
        }),
      )
      continue
    }
    const hash = (up.data as Partial<GenerationData>).assetHash
    if (hash) {
      /*
       * 上游缩略图现在**可删**（用户 2026-09-21）：删除动作是「删掉那条连线」，
       * 上游节点本身不动。故这里必须把连线 id 一起带给面板——
       * 视图层不读图（架构 §4.7），查边的活由模型层做。
       */
      thumbs.push({
        owner: 'upstream',
        id: up.id,
        assetHash: hash,
        title: (up.title ?? '').trim() || undefined,
        visible: !upstreamHidden.has(up.id),
        removable: true,
        edgeId: graph.edges.find((e) => e.source === up.id && e.target === node.id)?.id,
      })
    }
  }
  if (data.assetHash) {
    /* 节点自身内容：删除 = 清空本节点素材（提示词节点不给删除入口，正文才是内容）；
       隐藏走 `hiddenIds`（用户 2026-11-19），`buildRunPlan` 据此跳过自注入 */
    const selfHidden = new Set((data as { hiddenIds?: string[] }).hiddenIds ?? [])
    thumbs.unshift({
      owner: 'self',
      id: node.id,
      assetHash: data.assetHash,
      title: (node.title ?? '').trim() || undefined,
      visible: !selfHidden.has(node.id),
      removable: node.type === 'generation',
    })
  }
  /* 缩略图顺序 = 喂给模型的图片顺序（用户 2026-11-19）；`inputOrder` 没列到的按原相对顺序排末尾，不丢项 */
  const inputOrder = (data as { inputOrder?: string[] }).inputOrder ?? []
  if (inputOrder.length > 0 && thumbs.length > 1) {
    const rank = new Map(inputOrder.map((id, index) => [id, index]))
    thumbs.sort((a, b) => (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER))
  }
  const thumbRank = new Map(thumbs.map((thumb, index) => [thumb.id, index]))
  const mentionCandidates = upstreamMentionCandidates(node, graph).sort(
    (a, b) => (thumbRank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (thumbRank.get(b.id) ?? Number.MAX_SAFE_INTEGER),
  )
  return {
    thumbs,
    collections,
    offNodeIds: excludedNodeIds(graph),
    emptyHint: '连线上游节点，或拖入素材',
    /**
     * 提示词节点：面板只绑定**输入草稿**（`draft`），节点正文是结果（`text`）。
     * 不回退读取正文 —— 否则在节点里手写结果会反向同步到面板（对账 #729）。
     */
    prompt:
      node.type === 'prompt'
        ? ((node.data as PromptData).draft ?? '')
        : data.prompt,
    promptToggle: null,
    /**
     * 已选技能（用户 2026-09-24）：技能是「设定」，面板要显示**选了哪一条**，
     * 否则用户看不出当前用的是哪个技能。
     */
    selectedSkillId: node.type === 'prompt' ? ((node.data as PromptData).skillId ?? null) : null,
    mentionCandidates,
    ...presetFieldsOf(data),
  }
}

/**
 * 预设 / 情绪那三个字段从节点 data 直接读（用户 2026-10-05 第 14 条）。
 *
 * 抽出来的原因只是**三处 return 都要**（生成 / 分组 / 批量），分散写三遍迟早漏一处 ——
 * 而漏一处的表现是「某种节点上预设选了不生效」，很难从界面上看出来。
 */
function presetFieldsOf(data: GenerationData): Pick<
  PanelModel,
  'preset' | 'presetOptions' | 'emotion'
> {
  return {
    preset: data.preset ?? null,
    presetOptions: data.presetOptions ?? {},
    emotion: data.emotion ?? null,
  }
}

/** 小眼睛：只改隐藏集合（§6.11 / §6.12），隐藏项不参与本次生成 */
export function toggleThumb(
  owner: PanelThumb['owner'],
  id: string,
  node: NodeSnapshot,
  store: ReturnType<typeof useCanvasStore>,
): void {
  const data = node.data as Partial<GroupData & GenerationData>
  const key = owner === 'upstream' ? 'upstreamHidden' : node.type === 'group' ? 'hiddenIds' : 'hiddenIds'
  const current = new Set((data[key as keyof typeof data] as string[] | undefined) ?? [])
  if (current.has(id)) current.delete(id)
  else current.add(id)
  store.dispatch({
    kind: 'node.updateData',
    id: node.id,
    patch: { [key]: [...current] },
    transient: true,
  })
}

/** 组内提示词整体开关（§6.11「用于隐藏该提示词是否参与本次生成」） */
export function toggleGroupPrompt(node: NodeSnapshot, store: ReturnType<typeof useCanvasStore>): void {
  const data = node.data as GroupData
  const all = new Set(childIdsOf(node as NodeSnapshot<GroupData>, store.getSnapshot()))
  const promptIds = [...all].filter((id) => {
    const n = store.getSnapshot().nodes.find((x) => x.id === id)
    return n?.type === 'prompt'
  })
  const hidden = new Set(data.hiddenPromptIds ?? [])
  const anyVisible = promptIds.some((id) => !hidden.has(id))
  store.dispatch({
    kind: 'node.updateData',
    id: node.id,
    patch: { hiddenPromptIds: anyVisible ? promptIds : [] },
    transient: true,
  })
}

/** 面板内拖动缩略图排序（§6.11 / §6.12）：容器改 childIds，生成 / 提示词节点只改 `inputOrder` */
export function reorderThumbs(
  owner: PanelThumb['owner'],
  order: string[],
  node: NodeSnapshot,
  store: ReturnType<typeof useCanvasStore>,
): void {
  if (node.type === 'group') {
    if (owner !== 'self') return
    // order 只含被展示的缩略图；容器 childIds 里可能还有未出现在面板的项，追加在尾部
    const current = childIdsOf(node as NodeSnapshot<GroupData>, store.getSnapshot())
    const ordered = new Set(order)
    const merged = [...order, ...current.filter((id) => !ordered.has(id))]
    store.dispatch({ kind: 'container.reorder', containerId: node.id, orderedChildIds: merged })
    return
  }
  /* 生成 / 提示词节点：只改喂给模型的图片顺序（用户 2026-11-19）；不碰连线、位置、节点顺序 */
  store.dispatch({
    kind: 'node.updateData',
    id: node.id,
    patch: { inputOrder: order },
  })
}
