import { describe, expect, it } from 'vitest'
import { categoryOfLogical, logicalOptions, selectedModelCatalog, type CatalogChannelLike } from './modelCatalog'
import { inferModelVendor } from './modelVendor'
import type { ModelCapability } from '../shared/capability'

const cap = (id: string, category: ModelCapability['category'] = 'image'): ModelCapability => ({ id, category, inputTypes: ['text'] })
const channel = (id: string, extra: Partial<CatalogChannelLike> = {}): CatalogChannelLike => ({
  id, enabled: true, priority: 0, order: 0, models: [], ...extra,
})

describe('real model catalog', () => {
  it('only displays checked models, using group selections over stale channel data', () => {
    const legacy = { ...channel('legacy', { models: [cap('checked')] }), modelCache: [cap('unchecked')], modelMap: { Alias: 'checked' } }
    const disabled = channel('disabled', { enabled: false, models: [cap('disabled')] })
    const group = channel('group', {
      models: [cap('stale-channel-model')],
      credentialGroups: [{ priority: 1, models: [cap('group-chat', 'chat'), cap('group-image')] }],
    })
    expect(logicalOptions([legacy, disabled, group], 'image')).toEqual(['checked', 'group-image'])
    expect(logicalOptions([legacy, disabled, group], 'chat')).toEqual(['group-chat'])
    expect(categoryOfLogical([legacy], 'Alias')).toBeUndefined()
  })

  it('deduplicates within a category after sorting channels and groups', () => {
    const first = channel('first', { priority: 4, order: 0, credentialGroups: [
      { priority: 0, models: [cap('last-group')] },
      { priority: 5, models: [cap('same'), cap('same', 'chat'), cap('first-group')] },
    ] })
    const second = channel('second', { priority: 4, order: 1, models: [cap('same'), cap('second')] })
    const lower = channel('lower', { priority: 1, order: -10, models: [cap('same'), cap('lower')] })
    expect(selectedModelCatalog([lower, second, first], 'image').map(({ id, channelId }) => [id, channelId])).toEqual([
      ['same', 'first'], ['first-group', 'first'], ['last-group', 'first'], ['second', 'second'], ['lower', 'lower'],
    ])
    expect(logicalOptions([lower, second, first], 'chat')).toEqual(['same'])
  })

  it('infers a vendor for the icon without substituting the model ID', () => {
    expect(inferModelVendor('vertex/gemini-2.5-pro')).toBe('google')
    expect(inferModelVendor('claude-sonnet-4-5')).toBe('anthropic')
    expect(inferModelVendor('private-model-123')).toBeUndefined()
    expect(selectedModelCatalog([channel('unknown-vendor', { models: [cap('private-model-123')] })])[0])
      .toMatchObject({ id: 'private-model-123', channelId: 'unknown-vendor' })
  })
})
