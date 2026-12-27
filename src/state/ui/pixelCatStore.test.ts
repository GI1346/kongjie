import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  __resetPixelCatPrefsForTest,
  getPixelCatPrefs,
  setPixelCatBubbles,
  setPixelCatSkin,
  setPixelCatWander,
  subscribePixelCatPrefs,
} from './pixelCatStore'

describe('pixelCatStore', () => {
  beforeEach(() => {
    const bag = new Map<string, string>()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => bag.get(k) ?? null,
        setItem: (k: string, v: string) => bag.set(k, v),
        removeItem: (k: string) => bag.delete(k),
      },
    })
    __resetPixelCatPrefsForTest()
  })

  it('默认墨白皮肤且漫步/气泡均开启，支持更新并通知订阅者', () => {
    expect(getPixelCatPrefs()).toEqual({
      skinId: 'ink-white',
      wanderEnabled: true,
      bubblesEnabled: true,
    })

    const spy = vi.fn()
    const unsub = subscribePixelCatPrefs(spy)

    setPixelCatSkin('wizard')
    setPixelCatWander(false)
    setPixelCatBubbles(false)

    expect(spy).toHaveBeenCalledTimes(3)
    expect(getPixelCatPrefs()).toEqual({
      skinId: 'wizard',
      wanderEnabled: false,
      bubblesEnabled: false,
    })

    // 幂等值不重复触发通知
    setPixelCatSkin('wizard')
    expect(spy).toHaveBeenCalledTimes(3)
    unsub()
  })
})
