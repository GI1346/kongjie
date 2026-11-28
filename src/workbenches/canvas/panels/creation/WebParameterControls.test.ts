import { describe, expect, it } from 'vitest'
import { defaultWebChannels, findWebChannelModel } from '../../../../domain/shared/webChannels'
import { buildWebImageSections } from './WebParameterControls'

const noop = () => undefined

describe('WebParameterControls / buildWebImageSections', () => {
  const flow = defaultWebChannels().find((s) => s.id === 'flow')!

  it('Nano Banana 2.1 显示思考等级（低/中/高）与 1K/2K/4K 清晰度', () => {
    const nb21 = findWebChannelModel(flow, 'nano-banana-2.1')!
    const { label, sections } = buildWebImageSections(
      nb21,
      { ratio: '16:9', resolution: '2K', count: 2, quality: 'high' },
      { onSelectRatio: noop, onSelectResolution: noop, onSelectQuality: noop, onSelectCount: noop },
    )
    expect(label).toBe('16:9 · 2K · 2 张 · 高思考')
    expect(sections.map((s) => s.name)).toEqual(['ratio', 'resolution', 'count', 'thinkingLevel'])
    const thinking = sections.find((s) => s.name === 'thinkingLevel')!
    expect(thinking.options.map((o) => o.label)).toEqual(['低', '中', '高'])
  })

  it('Nano Banana Pro 与 2 Lite 不显示思考等级，保留 1K/2K/4K 档位', () => {
    for (const id of ['nano-banana-pro', 'nano-banana-2-lite']) {
      const m = findWebChannelModel(flow, id)!
      const { label, sections } = buildWebImageSections(
        m,
        { ratio: '1:1', resolution: '2K', count: 1 },
        { onSelectRatio: noop, onSelectResolution: noop, onSelectQuality: noop, onSelectCount: noop },
      )
      expect(label).toBe('1:1 · 2K · 1 张')
      expect(sections.map((s) => s.name)).toEqual(['ratio', 'resolution', 'count'])
      expect(sections.find((s) => s.name === 'resolution')?.options.map((o) => o.value)).toEqual(['1K', '2K', '4K'])
    }
  })
})
