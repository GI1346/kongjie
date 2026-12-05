import { expect, it, vi } from 'vitest'
import { generationSpec } from '../../../domain/canvas/nodeSpecs/generation'
import { videoParamsFor } from '../../../domain/canvas/layout/videoParams'
import { deriveCreationQualityParams } from '../panels/creation/creationQualityParams'
import { ConcurrentApiParameters, concurrentVideoSections } from './ConcurrentApiParameters'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

it('uses a single grouped image parameter picker with resolution, quality, background and ratio', () => {
  const data = { ...generationSpec.createDefaultData(), model: 'gpt-image-2' }
  const markup = renderToStaticMarkup(createElement(ConcurrentApiParameters, { data, hasSourceImage: true,
    video: false, picker: 'gen-params', toggle: vi.fn(), close: vi.fn(), disabled: false, set: vi.fn() }))
  expect(markup).toContain('data-param-popup="gen-params"')
  for (const section of ['resolution', 'quality', 'ratio']) expect(markup).toContain('data-param-section="' + section + '"')
  expect((markup.match(/data-param-chip=/g) ?? []).length).toBe(1)
  expect(markup).not.toContain('<select')
})

it('puts video reference mode, quality, duration, audio and ratio in one group and sends the correct patches', () => {
  const model = 'seedance-2.0'
  const data = { ...generationSpec.createDefaultData(), mode: 'video' as const, model }
  const quality = deriveCreationQualityParams({ data, videoSpec: videoParamsFor(model), hasSourceImage: true, customModeOn: false })
  const set = vi.fn()
  const sections = concurrentVideoSections(quality, set)
  expect(sections.map(s => s.name)).toEqual(['videoMode', 'size', 'duration', 'generateAudio', 'ratio'])
  sections.find(s => s.name === 'duration')!.onSelect('6')
  sections.find(s => s.name === 'generateAudio')!.onSelect('false')
  sections.find(s => s.name === 'ratio')!.onSelect('16:9')
  expect(set.mock.calls).toEqual([[{ durationSec: 6 }], [{ generateAudio: false }], [{ ratio: '16:9' }]])
})
