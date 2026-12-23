import { useRef } from 'react'
import type { GraphSnapshot } from '../../domain/canvas/model/graph'
import type { FusionData, NodeSnapshot, PromptData } from '../../domain/canvas/model/node'
import { indexNodes } from '../../domain/canvas/model/graph'
import { indexEdgesByTarget, upstreamsFrom } from '../../domain/canvas/graph/upstreamOf'
import { upstreamImagesOf } from '../../domain/canvas/graph/resultImages'
import { resultImagesOf } from '../../domain/canvas/graph/resultImages'
import { targetPortOf } from '../../domain/canvas/model/edge'
import { excludedNodeIds } from '../../domain/canvas/graph/excludedNodes'
import { FUSION_PATCH_PORT, fusionInputsOf } from '../../domain/canvas/nodeSpecs/fusion'
import { promptSpec } from '../../domain/canvas/nodeSpecs/prompt'
import { portDeclsOf } from '../../domain/canvas/nodeSpecs/ports'
import { getSpec, portsOf } from '../../domain/canvas/nodeSpecs/registry'
import {
  conflictReason,
  missingContextKind,
  missingContextReason,
  resolveCropContext, resolveFusionPatch,
  type CropResolution,
} from '../../domain/canvas/fusion/cropContext'
import { imageAssetInputsOf } from '../../domain/shared/execution/inputs'
import type { NodeInput } from '../../domain/shared/execution/types'
import type { InputPortAsset, PromptUpstreamRef } from './nodes/registry'

/**
 * 节点视图需要的**图级派生数据**（整图算一次、按内容 memo）。
 *
 * 这段逻辑原先长在图层里（老画布的 `画布表面`，P5 收口时随之删除；见方案 §8.11）。
 * 抽出来的原因：换引擎期间**两个表面都要喂同一批派生值**，各算一遍迟早漂移 ——
 * 现在只剩画布表面（`FlowSurface`）一个消费者，但这层"整图算一次、按内容 memo"的边界照旧成立：
 * 它让节点视图**不读图**（架构 §4.7），也让拖动帧不必重算。
 *
 * 五个派生值分别是：上游素材（对比节点要展开口径）、上游提示词数、循环/批量的可运行判定、
 * 提示词节点的图像输入、按输入口分组的素材（多端口）。
 */

/** 「内容」是否等价：端点 / id / 类型 / 父级 / `data` 一致，**刻意不含坐标**（拖动每帧都换 graph 引用） */
export function sameGraphContent(a: GraphSnapshot, b: GraphSnapshot): boolean {
  if (a === b) return true
  if (a.edges !== b.edges) return false
  if (a.nodes.length !== b.nodes.length) return false
  for (let i = 0; i < a.nodes.length; i += 1) {
    const x = a.nodes[i]
    const y = b.nodes[i]
    if (x === y) continue
    if (x.id !== y.id || x.type !== y.type || x.parentId !== y.parentId || x.data !== y.data) {
      return false
    }
  }
  return true
}

/** 按**内容**而非引用缓存派生值（理由见 `sameGraphContent`；用 ref 是为了不受 exhaustive-deps 约束） */
export function useStableGraphMemo<T>(graph: GraphSnapshot, compute: (g: GraphSnapshot) => T): T {
  const cache = useRef<{ g: GraphSnapshot; v: T } | null>(null)
  const c = cache.current
  if (!c || !sameGraphContent(c.g, graph)) {
    const v = compute(graph)
    cache.current = { g: graph, v }
    return v
  }
  return c.v
}

export interface NodeDerivedMaps {
  upstreamHashes: Map<string, string[]>
  upstreamPromptCounts: Map<string, number>
  upstreamPromptRefs?: Map<string, PromptUpstreamRef[]>
  runnableDownstream: Map<string, boolean>
  upstreamImageInputs: Map<string, NodeInput[]>
  inputPortAssets: Map<string, Record<string, InputPortAsset[]>>
  /** 被某个消费者排除在本次输入之外的节点（对账 #1160；画布上按「未参与」置灰） */
  excluded: Set<string>
}

export function useNodeDerivedMaps(graph: GraphSnapshot): NodeDerivedMaps {
  const upstreamHashes = useStableGraphMemo(graph, (g) => {
    const idx = indexNodes(g.nodes)
    const byTarget = indexEdgesByTarget(g.edges)
    const out = new Map<string, string[]>()
    for (const n of g.nodes) {
      const upstreamIds = upstreamsFrom(byTarget, n.id)
      if (upstreamIds.length === 0) continue
      const hashes = upstreamImagesOf(upstreamIds, g, n.type === 'compare', idx).map((i) => i.assetHash)
      if (hashes.length > 0) out.set(n.id, hashes)
    }
    return out
  })

  const upstreamPromptCounts = useStableGraphMemo(graph, (g) => {
    const idx = indexNodes(g.nodes)
    const byTarget = indexEdgesByTarget(g.edges)
    const out = new Map<string, number>()
    for (const n of g.nodes) {
      let c = 0
      for (const id of upstreamsFrom(byTarget, n.id)) {
        if (idx.get(id)?.type === 'prompt') c += 1
      }
      if (c > 0) out.set(n.id, c)
    }
    return out
  })

  const upstreamPromptRefs = useStableGraphMemo(graph, (g) => {
    if (!g.nodes.some((n) => n.type === 'prompt')) return new Map<string, PromptUpstreamRef[]>()
    const idx = indexNodes(g.nodes)
    const byTarget = indexEdgesByTarget(g.edges)
    const out = new Map<string, PromptUpstreamRef[]>()
    for (const n of g.nodes) {
      if (n.type !== 'prompt') continue
      const refs: PromptUpstreamRef[] = []
      const seen = new Set<string>()
      for (const upId of upstreamsFrom(byTarget, n.id)) {
        if (seen.has(upId)) continue
        const up = idx.get(upId)
        if (!up) continue
        if (up.type === 'prompt') {
          seen.add(upId)
          refs.push({
            id: up.id,
            kind: 'prompt',
            title: up.title,
            text: (up.data as PromptData).text,
          })
          continue
        }
        const hash = resultImagesOf(up)[0]
        if (hash) {
          seen.add(upId)
          refs.push({
            id: up.id,
            kind: 'image',
            title: up.title,
            assetHash: hash,
          })
        }
      }
      if (refs.length > 0) out.set(n.id, refs)
    }
    return out
  })

  const runnableDownstream = new Map<string, boolean>()

  const upstreamImageInputs = useStableGraphMemo(graph, (g) => {
    if (!g.nodes.some((n) => n.type === 'prompt')) return new Map<string, NodeInput[]>()
    const out = new Map<string, NodeInput[]>()
    for (const n of g.nodes) {
      if (n.type !== 'prompt') continue
      const images = imageAssetInputsOf(
        promptSpec.collectInputs({ node: n as NodeSnapshot<PromptData>, graph: g }),
      )
      if (images.length > 0) out.set(n.id, images)
    }
    return out
  })

  const inputPortAssets = useStableGraphMemo(graph, (g) => {
    const out = new Map<string, Record<string, InputPortAsset[]>>()
    const idx = indexNodes(g.nodes)
    /**
     * 缓存**解析结果本身**而不是布尔的 `hasContext`：混了多个选区（`conflict`）与
     * 一个都没有（`none`）是两件事，提示也必须不同 —— 只存布尔值会把冲突错报成
     * "没有上游 / 上游接错"（对账 #557/#558）。
     */
    const resolutionCache = new Map<string, CropResolution>()
    const resolutionOf = (id: string): CropResolution => {
      const cached = resolutionCache.get(id)
      if (cached !== undefined) return cached
      const value = resolveCropContext(id, g, idx)
      resolutionCache.set(id, value)
      return value
    }
    for (const n of g.nodes) {
      const spec = getSpec(n.type)
      if (!spec) continue
      // 共用口（both）也算输入口：融合节点右侧那只口就是 both
      const inputs = portDeclsOf(portsOf(n)).filter((p) => p.kind === 'input' || p.kind === 'both')
      // 单口节点：upstreamHashes 已经表达了同一件事
      if (inputs.length < 2) continue
      const originalHash = n.type === 'fusion'
        ? fusionInputsOf(n as NodeSnapshot<FusionData>, g).original?.assetHash : undefined
      const byPort: Record<string, InputPortAsset[]> = {}
      for (const p of inputs) byPort[p.id] = []
      for (const e of g.edges) {
        if (e.target !== n.id) continue
        const bucket = byPort[targetPortOf(e)]
        if (!bucket) continue
        const hash = resultImagesOf(idx.get(e.source))[0]
        if (hash) {
          const inherited = resolutionOf(e.source)
          const res = originalHash && targetPortOf(e) === FUSION_PATCH_PORT
            ? resolveFusionPatch(e.source, g, originalHash, inherited) : inherited
          const ordinal = bucket.length + 1
          bucket.push({
            hash,
            hasContext: res.kind === 'local',
            /** 不能融时**量着图**说清是哪一种（视图层的按钮提示直接用这句话） */
            ...(res.kind === 'local'
              ? {}
              : {
                  missingContextKind:
                    res.kind === 'conflict'
                      ? 'conflict'
                      : missingContextKind(e.source, g),
                  missingContextReason:
                    res.kind === 'conflict'
                      ? conflictReason(res.contexts, g, ordinal)
                      : missingContextReason(e.source, g, ordinal),
                }),
          })
        }
      }
      out.set(n.id, byPort)
    }
    return out
  })

  const excluded = useStableGraphMemo(graph, (g) => excludedNodeIds(g))

  return {
    upstreamHashes,
    upstreamPromptCounts,
    upstreamPromptRefs,
    runnableDownstream,
    upstreamImageInputs,
    inputPortAssets,
    excluded,
  }
}
