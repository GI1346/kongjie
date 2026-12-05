import type { GenerationData, PromptData } from '../model/node'
import { GENERATION_ASSET_MIME } from '../model/node'
import type { NodeInput } from '../model/runRecord'
import type { InputContext, NodeSpec, RunContext, RunRequest } from './types'
import { NODE_MINIMUMS } from '../layout/constants'
import { directUpstream } from '../graph/upstreamOf'
import { indexNodes } from '../model/graph'
import { generationParams } from './params'
import { presetPromptSuffix } from '../layout/presets'
import { nodeContentUsable } from '../execution/disabledNode'
import { contextAssetRolePrompt, usableContextAssets } from './contextAssetRoles'

function contextAssetInputs(data: GenerationData): NodeInput[] {
  return usableContextAssets(data.contextAssets).map((asset) => ({
    kind: 'asset' as const,
    nodeId: `context-kit:${asset.hash.trim()}`,
    assetHash: asset.hash.trim(),
    mime: asset.mime,
  }))
}

/**
 * 生成节点规格。
 *
 * M0-11 补齐 `collectInputs` 与 `toRunRequest`：把「上游提示词 → 本节点请求」这段
 * 链路放进规格，执行引擎因此不需要认识任何具体节点类型（架构 §4.5 / §5.5）。
 */
export const generationSpec: NodeSpec<GenerationData> = {
  type: 'generation',
  label: '生成',
  sizing: { min: NODE_MINIMUMS.generation },
  ports: { input: true, output: true },
  // M1 模板「图生视频」需要 图片生成 → 视频生成 的连线；故 generation 也接受 generation 上游。
  // 仅扩展 accepts，不引入新节点类型；执行期多模态输入（图→视频）的收集属 M2 范围。
  accepts: { upstream: ['prompt', 'generation', 'fusion', 'concurrent'] },
  createDefaultData(): GenerationData {
    return {
      mode: 'image',
      prompt: '',
      linkedPromptNodeIds: [],
      channelId: '',
      model: '',
      thumbOrder: [],
      upstreamHidden: [],
    }
  },

  /** 上游提示词节点的文本；被「隐藏上游」勾选的不参与 */
  collectInputs({ node, graph }: InputContext<GenerationData>): NodeInput[] {
    const index = indexNodes(graph.nodes)
    const hidden = new Set(node.data.upstreamHidden ?? [])
    /**
     * **有功能预设（或情绪调节）时，上游的「图」不参与本次生成**（用户 2026-11-19）：
     * 「有功能预设的时候只对本节点上的素材生效，当本节点有上游的时候上游不参与生成」
     * 「只对上游的图片节点不参与」。
     *
     * 注意只切**图片输入**，不切文字：上游提示词节点的文字本来就会合并到下游
     * （`collectInputs` 的 `kind: 'text'` 分支），那是全局口径，预设不该动它。
     * 关掉预设 / 换回无预设时这里自动恢复——每次生成都从节点数据现算，没有额外状态。
     */
    const presetOn = presetPromptSuffix(node.data).trim().length > 0
    let inputs: NodeInput[] = []
    const seenAssetHashes = new Set<string>()
    /**
     * 套件素材必须是生图请求的真实图片输入，并排在用户上游素材之前：
     * Logo 正确性不能只靠文字描述，否则模型会照着名字重画一个近似标志。
     */
    for (const input of contextAssetInputs(node.data)) {
      if (input.kind !== 'asset' || seenAssetHashes.has(input.assetHash)) continue
      seenAssetHashes.add(input.assetHash)
      inputs.push(input)
    }
    for (const ref of node.data.concurrentReferences ?? []) {
      if (presetOn || hidden.has(node.id) || seenAssetHashes.has(ref.assetHash)) continue
      seenAssetHashes.add(ref.assetHash)
      inputs.push({ kind: 'asset', nodeId: node.id, ...ref })
    }
    for (const id of directUpstream(node.id, graph.edges)) {
      if (hidden.has(id)) continue
      const upstream = index.get(id)
      if (!upstream) continue
      /** 禁用节点的内容不参与（对账 #515 修订）：连它的图也不喂给下游 */
      if (!nodeContentUsable(upstream)) continue
      if (upstream.type === 'prompt') {
        inputs.push({ kind: 'text', nodeId: upstream.id, text: (upstream.data as PromptData).text })
        continue
      }
      const upData = upstream.data as GenerationData
      const hash = upData.assetHash
      if (hash && !presetOn) {
        if (seenAssetHashes.has(hash)) continue
        seenAssetHashes.add(hash)
        inputs.push({
          kind: 'asset',
          nodeId: upstream.id,
          assetHash: hash,
          mime:
            upData.assetMime ??
            (upData.mode === 'video' ? 'video/mp4' : GENERATION_ASSET_MIME),
          /**
           * 带上素材的**原始像素**（用户 2026-09-24）。
           *
           * 「跟随素材」比例要在执行期按参考图 1 的真实比例定尺寸，而它读的就是
           * 这个字段。此前只给 `batch` 上游带（批量套图是当时唯一的使用场景），
           * 生成节点当上游时**丢掉了它** —— 于是普通图生图选「跟随素材」永远拿不到
           * 比例，只能退化成「不指定」（老数据解不出尺寸时也一样）。
           *
           * 只补 `naturalSize`，**不动 `prompt`**：那是「素材自带描述要不要参与拼
           * 提示词」的另一件事，改它会让既有的图生图请求文案变样，不在本次范围内。
           */
          ...(upData.naturalSize ? { naturalSize: upData.naturalSize } : {}),
        })
      }
    }
    const orderedTexts = inputs.flatMap((input) => input.kind === 'text' ? [input.text.trim()] : [])
    const emittedTexts = new Set<string>()
    inputs = inputs.filter((input) => {
      if (input.kind !== 'text') return true
      const text = input.text.trim()
      if (!text) return false
      if (!orderedTexts.includes(text) || emittedTexts.has(text)) return false
      emittedTexts.add(text)
      return true
    })
    /**
     * 图片顺序 = 面板里缩略图的顺序（用户 2026-11-19：拖动排序后「图一/图二」要跟着换）。
     * 只**在图片之间**换位，文字项的位置不动 —— 提示词是整段合并的，换位没有意义还容易打乱拼接顺序。
     */
    const inputOrder = (node.data as { inputOrder?: string[] }).inputOrder ?? []
    if (inputOrder.length > 0) {
      const rank = new Map(inputOrder.map((id, index) => [id, index]))
      const assetSlots = inputs
        .map((input, index) => ({ input, index }))
        .filter((slot) => slot.input.kind === 'asset')
      if (assetSlots.length > 1) {
        const sorted = [...assetSlots].sort(
          (a, b) =>
            (rank.get(a.input.nodeId) ?? Number.MAX_SAFE_INTEGER) -
            (rank.get(b.input.nodeId) ?? Number.MAX_SAFE_INTEGER),
        )
        const reordered = [...inputs]
        assetSlots.forEach((slot, index) => {
          reordered[slot.index] = sorted[index]!.input
        })
        inputs = reordered
      }
    }
    return inputs
  },

  /** 渠道或模型未配置时返回 null——由 buildRunPlan 过滤掉，不进执行计划 */
  toRunRequest({ node, inputs }: RunContext<GenerationData>): RunRequest | null {
    const data = node.data
    if (!data.channelId || !data.model) return null

    const upstreamBlocks = [
      ...new Set(
        inputs
          .filter((i): i is Extract<NodeInput, { kind: 'text' }> => i.kind === 'text')
          .map((i) => i.text.trim())
          .filter(Boolean),
      ),
    ]
    /**
     * **真合并**（对账 #1156，用户 2026-11-19 拍板）：本节点面板写的正文 + 换行 + 上游提示词。
     *
     * 旧口径是 `data.prompt || upstreamText` —— 本节点一写正文，上游提示词节点那句就**整句作废**，
     * 用户以为"两个都参与"，实际只有一句生效。现在两段都在，顺序是：本节点正文在前
     *（它是对这次生成的直接指令），上游按连线顺序在后。
     *
     * 去重只做**段落级完全相等**：上游几个节点写同一句只留一次，且与本节点正文完全相同的那段
     * 不重复拼进去。不做行级去重 —— 正文里故意重复的词句是用户的表达，不该被"优化"掉。
     */
    const ownBlock = data.prompt.trim()
    const promptBlocks = [...new Set([ownBlock, ...upstreamBlocks].filter(Boolean))]
    /**
     * 「预设 / 情绪」（用户 2026-10-05 第 14 条）拼在提示词**后面**：
     * 先描述画面，再给输出规格 —— 与批量节点「统一要求在尾部」同一条读法。
     * 拼接规则只有 `presets.ts` 一处，三种生成节点类型共用。
     */
    const prompt = [
      promptBlocks.join('\n'),
      presetPromptSuffix(data),
      contextAssetRolePrompt(data.contextAssets, inputs),
    ]
      .filter(Boolean)
      .join('\n')
    /** 工作流 / AI 应用的参数在条目字段里，主提示词可以空着（#1127：上一版空着点生成什么都不发生） */
    if (!prompt && !/^(workflow|app):/.test(data.model)) return null

    return {
      kind: data.mode,
      channelId: data.channelId,
      model: data.model,
      prompt,
      inputs,
      params: generationParams(data),
    }
  },
}
