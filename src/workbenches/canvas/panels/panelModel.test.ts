import { createMemoryPlatform } from '../../../platform/memory'
import { registerAllSpecs } from '../../../domain/canvas/nodeSpecs'
import { createCanvasStore } from '../../../state/workbenches/canvas/store'
import { buildPanelModel, toggleThumb } from './panelReferences'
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

it('上游参考图按指定顺序投影，隐藏只作用于当前节点，文案不回填草稿', () => {
  registerAllSpecs()
  const projectId = 'panel-projection'
  const store = createCanvasStore({ platform: createMemoryPlatform(), projectId, debounceMs: 0 })
  for (const id of ['a', 'b', 'out', 'text']) {
    store.dispatch({
      kind: 'node.create', projectId, id, at: { x: 0, y: 0 },
      type: id === 'text' ? 'prompt' : 'generation',
      data: id === 'text' ? { text: '上游正文' } : id === 'out'
        ? { mode: 'image', prompt: '', inputOrder: ['b', 'text', 'a'] }
        : { mode: 'image', assetHash: id },
    })
  }
  for (const source of ['text', 'a', 'b']) store.dispatch({ kind: 'edge.connect', source, target: 'out' })
  const node = (id: string) => store.getSnapshot().nodes.find(n => n.id === id)!
  expect(buildPanelModel(node('text'), store.getSnapshot()).prompt).toBe('')
  toggleThumb('upstream', 'a', node('out'), store)
  const model = buildPanelModel(node('out'), store.getSnapshot())
  expect(model.thumbs.map(t => [t.id, t.visible])).toEqual([['b', true], ['text', true], ['a', false]])
  expect(model.prompt).toBe('')
  expect(store.getSnapshot().edges).toHaveLength(3)
})
