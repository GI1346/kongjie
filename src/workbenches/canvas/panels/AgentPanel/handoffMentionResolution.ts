import {
  MENTION_SPLIT_RE,
  isAssetNodeMentionKind,
  mentionKindForMime,
  mentionToken,
  parseMentions,
  replaceMentionTargets,
  type AssetNodeMentionKind,
} from '../../../../shared/mentionTokens'

export interface HandoffOrderedNode {
  id: string
  label: string
  kind: AssetNodeMentionKind
}

/** 按创建后的画布节点映射首页附件草稿并原位替换正文里的 `@` 芯片。 */
export function resolveHandoffNodesAndText(
  addedNodes: readonly { id: string; data?: unknown }[],
  labelOf: (id: string) => string,
  text: string,
  attachments?: readonly { draftId: string; file: { type?: string } }[],
  files?: readonly { type?: string }[],
): { orderedNodes: HandoffOrderedNode[]; resolvedText: string } {
  const kindOf = (idx: number, fallbackMime?: string) => {
    const data = addedNodes[idx]?.data as { assetMime?: string } | undefined
    return mentionKindForMime(data?.assetMime ?? fallbackMime)
  }
  if (attachments?.length) {
    const mapByDraft = new Map<string, HandoffOrderedNode>()
    const orderedNodes: HandoffOrderedNode[] = []
    attachments.forEach((item, idx) => {
      const realNode = addedNodes[idx]
      if (!realNode) return
      const entry = {
        id: realNode.id,
        label: labelOf(realNode.id),
        kind: kindOf(idx, item.file.type),
      }
      mapByDraft.set(item.draftId, entry)
      orderedNodes.push(entry)
    })
    return {
      orderedNodes,
      resolvedText: replaceMentionTargets(text, (ref) =>
        isAssetNodeMentionKind(ref.kind) ? mapByDraft.get(ref.id) : null,
      ),
    }
  }
  return {
    orderedNodes: addedNodes.map((n, idx) => ({
      id: n.id,
      label: labelOf(n.id),
      kind: kindOf(idx, files?.[idx]?.type),
    })),
    resolvedText: text,
  }
}

const CN_DIGITS: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
}

/** 解析中文或阿拉伯数字序数（1–99），非法则返回 null。 */
export function parseOrdinalNumber(raw: string): number | null {
  const s = raw.trim()
  if (!s) return null
  if (/^\d+$/.test(s)) {
    const n = Number.parseInt(s, 10)
    return n >= 1 && n <= 99 ? n : null
  }
  if (s === '十') return 10
  if (s.startsWith('十') && s.length === 2) {
    const ones = CN_DIGITS[s[1]!]
    return ones !== undefined ? 10 + ones : null
  }
  if (s.endsWith('十') && s.length === 2) {
    const tens = CN_DIGITS[s[0]!]
    return tens !== undefined && tens >= 1 ? tens * 10 : null
  }
  if (s.includes('十') && s.length === 3 && s[1] === '十') {
    const tens = CN_DIGITS[s[0]!]
    const ones = CN_DIGITS[s[2]!]
    return tens !== undefined && ones !== undefined ? tens * 10 + ones : null
  }
  if (s.length === 1 && s in CN_DIGITS) {
    const v = CN_DIGITS[s]!
    return v >= 1 ? v : null
  }
  return null
}

const ORDINAL_REF_RE =
  /(?:第\s*([1-9][0-9]?|[一二两三四五六七八九十]+)\s*(?:张|个|段|条|首|轨|份|幅|枚)?|(?:图片|参考图|视频|影片|片段|音频|音乐|配乐|音效|照片|画面|素材|图)\s*([1-9][0-9]?|[一二两三四五六七八九十]+))/g

/**
 * 剥离已有 `@[...](...)` 芯片后，提取口头序号（如 `图一 / 图1 / 第一张 / 视频2 / 音频三`）
 * 对应的 0-based 索引列表（去重并按在原文出现顺序返回）。
 */
export function extractOralAssetIndices(
  textWithMentions: string,
  totalCount: number,
): number[] {
  if (totalCount <= 0) return []
  const plainOnly = String(textWithMentions ?? '')
    .split(MENTION_SPLIT_RE)
    .filter((part) => !part.startsWith('@['))
    .join(' ')

  const seen = new Set<number>()
  const out: number[] = []
  for (const m of plainOnly.matchAll(ORDINAL_REF_RE)) {
    const numStr = (m[1] ?? m[2] ?? '').trim()
    const ord = parseOrdinalNumber(numStr)
    if (!ord || ord < 1 || ord > totalCount) continue
    const idx = ord - 1
    if (!seen.has(idx)) {
      seen.add(idx)
      out.push(idx)
    }
  }
  return out
}

/**
 * 完善版方案 A：首页 → 画布交接「按意图智能补芯片」。
 * ① 正文已有 `@` 且无口头序号 → 不额外补；
 * ② 既有 `@` 又有口头序号 → 只补口头指代到但尚未 `@` 的；
 * ③ 无 `@` 但有口头序号 → 只补口头点到的；
 * ④ 无 `@` 也无口头序号（或纯空文本） → 全量按序补在开头。
 */
export function buildHandoffAutoSendBody(
  resolvedText: string,
  orderedNodes: readonly HandoffOrderedNode[],
): string {
  const trimmed = resolvedText.trim()
  if (orderedNodes.length === 0) return trimmed
  if (!trimmed) {
    return orderedNodes.map((n) => mentionToken(n.kind, n.id, n.label)).join(' ')
  }

  const alreadyMentionedIds = new Set(
    parseMentions(trimmed)
      .filter((ref) => isAssetNodeMentionKind(ref.kind))
      .map((ref) => ref.id),
  )
  const oralIndices = extractOralAssetIndices(trimmed, orderedNodes.length)

  let toPrepend: HandoffOrderedNode[] = []
  if (alreadyMentionedIds.size > 0) {
    if (oralIndices.length > 0) {
      toPrepend = oralIndices
        .map((idx) => orderedNodes[idx]!)
        .filter((node) => !alreadyMentionedIds.has(node.id))
    }
  } else if (oralIndices.length > 0) {
    toPrepend = oralIndices.map((idx) => orderedNodes[idx]!)
  } else {
    toPrepend = [...orderedNodes]
  }

  if (toPrepend.length === 0) return trimmed
  const prefix = toPrepend.map((n) => mentionToken(n.kind, n.id, n.label)).join(' ')
  return `${prefix} ${trimmed}`
}

export function handoffNeedsWebChannels(handoff: {
  model?: string
  imageModel?: string
  videoModel?: string
  text: string
}): boolean {
  return (
    Boolean(handoff.model?.startsWith('web:')) ||
    Boolean(handoff.imageModel?.startsWith('web:')) ||
    Boolean(handoff.videoModel?.startsWith('web:')) ||
    handoff.text.includes('(model:web:')
  )
}
