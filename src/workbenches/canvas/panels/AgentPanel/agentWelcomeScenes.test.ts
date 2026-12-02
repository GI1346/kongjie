import { describe, expect, it } from 'vitest'
import { WELCOME_SCENES, welcomeCardPosition } from './agentWelcomeScenes'

describe('agent welcome scenes', () => {
  it('每个场景都提供四张可直接起稿的提示词卡片', () => {
    expect(WELCOME_SCENES.map((scene) => scene.id)).toEqual(['creative', 'ecommerce', 'video'])
    for (const scene of WELCOME_SCENES) {
      expect(scene.cards).toHaveLength(4)
      expect(new Set(scene.cards.map((card) => card.id)).size).toBe(4)
      expect(scene.cards.every((card) => card.text.trim().length > 0)).toBe(true)
    }
  })

  it('卡片位置按环形顺序稳定投影', () => {
    expect([0, 1, 2, 3].map((index) => welcomeCardPosition(index, 0, 4)))
      .toEqual(['active', 'next', 'far', 'prev'])
  })
})
