import { describe, expect, it } from 'vitest'
import {
  isAssetNodeMentionKind,
  mentionKindForMime,
  mentionToken,
  parseMentions,
  removeMentionTarget,
  replaceMentionTargets,
  resolveMentionImageRefs,
  stripMentionMarkup,
} from './mentionTokens'

describe('mentionTokens order & cleanup helpers', () => {
  it('removeMentionTarget 只清理指定 nodeId 的芯片并保持换行结构（兼容 node/video/audio）', () => {
    const t1 = mentionToken('node', 'att-1', '雨夜')
    const t2 = mentionToken('video', 'att-2', '片头')
    const t3 = mentionToken('audio', 'att-3', '配乐')
    const raw = `把 ${t1} 融入 ${t2}\n配乐 ${t3}`
    expect(removeMentionTarget(raw, 'att-1', 'node')).toBe(
      `把 融入 ${t2}\n配乐 ${t3}`,
    )
    expect(removeMentionTarget(raw, 'att-2', 'video')).toBe(
      `把 ${t1} 融入\n配乐 ${t3}`,
    )
    expect(removeMentionTarget(raw, 'att-3', 'audio')).toBe(
      `把 ${t1} 融入 ${t2}\n配乐`,
    )
  })

  it('replaceMentionTargets 原位把首页草稿 id 改写为画布真实节点 id、kind 与标签', () => {
    const raw = `对比 ${mentionToken('node', 'draft-1', 'pic1')} 和 ${mentionToken('video', 'draft-2', 'clip1')} 配 ${mentionToken('audio', 'draft-3', 'bgm')}`
    const map = new Map<string, { id: string; label: string; kind?: 'node' | 'video' | 'audio' }>([
      ['draft-1', { id: 'node-r1', label: '雨夜', kind: 'node' }],
      ['draft-2', { id: 'node-r2', label: '开场', kind: 'video' }],
      ['draft-3', { id: 'node-r3', label: '配乐', kind: 'audio' }],
    ])
    expect(
      replaceMentionTargets(raw, (ref) =>
        isAssetNodeMentionKind(ref.kind) ? map.get(ref.id) : null,
      ),
    ).toBe(`对比 @[雨夜](node:node-r1) 和 @[开场](video:node-r2) 配 @[配乐](audio:node-r3)`)
  })

  it('isAssetNodeMentionKind 与 mentionKindForMime 区分图片/视频/音频与非素材芯片', () => {
    expect(isAssetNodeMentionKind('node')).toBe(true)
    expect(isAssetNodeMentionKind('video')).toBe(true)
    expect(isAssetNodeMentionKind('audio')).toBe(true)
    expect(isAssetNodeMentionKind('model')).toBe(false)
    expect(isAssetNodeMentionKind('kit')).toBe(false)

    expect(mentionKindForMime('image/png')).toBe('node')
    expect(mentionKindForMime('video/mp4')).toBe('video')
    expect(mentionKindForMime('audio/mpeg')).toBe('audio')
    expect(mentionKindForMime(undefined)).toBe('node')

    const mixed = `${mentionToken('video', 'v1', '片头')} ${mentionToken('audio', 'a1', '配乐')}`
    expect(parseMentions(mixed).map((m) => [m.kind, m.id, m.label])).toEqual([
      ['video', 'v1', '片头'],
      ['audio', 'a1', '配乐'],
    ])
    expect(stripMentionMarkup(mixed)).toBe('@片头 @配乐')
  })

  it('resolveMentionImageRefs 将混合 @引用 与 口头「图一」 按最终图片顺序替换为 图k 或纯标题', () => {
    const raw = `@[雨夜](node:n1) 和 图二 对比，参考 @[晴天](node:n2) 以及 @[配乐](audio:aud1)`
    expect(resolveMentionImageRefs(raw, ['n1', 'n2'])).toBe(
      '图1 和 图二 对比，参考 图2 以及 配乐',
    )
    expect(resolveMentionImageRefs(raw, ['n2', 'n1'])).toBe(
      '图2 和 图二 对比，参考 图1 以及 配乐',
    )
  })
})
