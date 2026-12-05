import { describe, expect, it } from 'vitest'
import { inferModelVendor } from './modelVendor'
import { videoParamsFor } from '../canvas/layout/videoParams'

describe('real model IDs', () => {
  it('recognizes vendor logos without renaming models', () => {
    expect(inferModelVendor('codex-auto-review')).toBe('openai')
    expect(inferModelVendor('seedvr2-7b')).toBe('bytedance')
  })

  it.each(['grok-imagine-video-1.5-preview', 'seedance-2-5-flash-native', 'seedance-2.0-fast-native', 'veo-omni-3-1', 'veo-omni-flash-edit'])('provides canvas video controls for %s', (model) => {
    const spec = videoParamsFor(model)
    expect(spec?.modes).toEqual(expect.arrayContaining(['text', 'first-last-frame', 'all-purpose']))
    expect(spec?.ratios).toContain('16:9')
    expect(spec?.sizes.map((size) => size.toLowerCase())).toContain('720p')
    expect(spec?.seconds?.default).toBeGreaterThan(0)
  })
})
