import { describe, expect, it } from 'vitest'
import { manualRecipeForEvent, promptReferenceThumb } from './panelModel'

describe('创作面板上游提示词图标', () => {
  it('复用上游缩略图的编号 / 隐藏 / 删连线语义，并标记为 prompt', () => {
    expect(
      promptReferenceThumb({
        id: 'prompt-1',
        text: '一只猫',
        edgeId: 'edge-1',
        visible: false,
      }),
    ).toEqual({
      owner: 'upstream',
      id: 'prompt-1',
      kind: 'prompt',
      text: '一只猫',
      visible: false,
      removable: true,
      edgeId: 'edge-1',
    })
  })
})

it('API 面板按模态保存用户选参，数量、网页渠道和自动切换不写入', () => {
  const recipe = { channelId: 'a', model: 'm', mode: 'video' as const, params: { ratio: '3:4' } }
  const ev = { type: 'setRatio' as const, ratio: '3:4', recipe }
  expect(manualRecipeForEvent('generation', ev)).toEqual(recipe)
  expect(manualRecipeForEvent('prompt', ev)?.mode).toBe('chat')
  expect(manualRecipeForEvent('generation', { type: 'setCount', count: 4, recipe })).toBeUndefined()
  expect(manualRecipeForEvent('generation', { ...ev, recipe: { ...recipe, model: 'web:a' } })).toBeUndefined()
  expect(manualRecipeForEvent('generation', { type: 'setMode', mode: 'image', keepModel: false, recipe })).toBeUndefined()
})
