import { describe, expect, it } from 'vitest'
import { capabilityOfLogical } from '../../../../domain/project/modelCatalog'
import {
  explicitMediaModelsFromMentions,
  preferredGeneratedModel,
} from './mediaMentions'

describe('explicitMediaModelsFromMentions', () => {
  it('keeps the first explicit image and video model from this user turn', () => {
    expect(
      explicitMediaModelsFromMentions(
        [
          { kind: 'node', id: 'node-1' },
          { kind: 'model', id: 'GPT Image 2' },
          { kind: 'model', id: 'Nano Banana 2.1' },
          { kind: 'model', id: 'Seedance 2.5' },
          { kind: 'model', id: 'Video Model B' },
        ],
        (model) =>
          model === 'GPT Image 2' || model === 'Nano Banana 2.1'
            ? 'image'
            : model.includes('Video') || model === 'Seedance 2.5'
              ? 'video'
              : 'chat',
      ),
    ).toEqual({ image: 'GPT Image 2', video: 'Seedance 2.5' })
  })

  it('ignores chat and unknown models', () => {
    expect(
      explicitMediaModelsFromMentions(
        [
          { kind: 'model', id: 'Deepseek 4.1 Flash' },
          { kind: 'model', id: 'Unknown' },
        ],
        (model) => (model.includes('Deepseek') ? 'chat' : 'unknown'),
      ),
    ).toEqual({})
  })

  it('keeps an explicitly selected frontend image model even when its spelling differs from the upstream id', () => {
    const channels = [
      {
        id: 'chat2api',
        enabled: true,
        models: [
          {
            id: 'gpt-image-2.6',
            category: 'image' as const,
            inputTypes: ['text' as const],
          },
        ],
        modelCache: [],
      },
    ]

    expect(
      explicitMediaModelsFromMentions(
        [{ kind: 'model', id: 'gpt-image-2.6' }],
        (model) => capabilityOfLogical(channels, model)?.category,
      ),
    ).toEqual({ image: 'gpt-image-2.6' })
  })

  it('lets this turn’s model chip beat inherited, sticky and selected-node models', () => {
    expect(
      preferredGeneratedModel({
        explicit: 'GPT Image 2',
        planned: 'Nano Banana 2.1',
        sessionPicked: 'Seedream 4',
        sticky: 'Old Sticky',
        selected: 'Selected',
      }),
    ).toBe('GPT Image 2')
    expect(
      preferredGeneratedModel({
        explicit: '',
        planned: '',
        sessionPicked: 'Seedream 4',
        sticky: 'Old Sticky',
        selected: 'Selected',
      }),
    ).toBe('Seedream 4')
  })

  it('lets an explicit model in the agent plan beat sessionPicked default while explicit chip still wins', () => {
    expect(
      preferredGeneratedModel({
        planned: 'gemini-nano-banana-3',
        sessionPicked: 'agnes-image-2.5-flash',
      }),
    ).toBe('gemini-nano-banana-3')
    expect(
      preferredGeneratedModel({
        explicit: 'gpt-image-2.6',
        planned: 'gemini-nano-banana-3',
        sessionPicked: 'agnes-image-2.5-flash',
      }),
    ).toBe('gpt-image-2.6')
  })
})
