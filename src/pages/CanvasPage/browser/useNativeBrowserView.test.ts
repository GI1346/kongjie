import { describe, expect, it } from 'vitest'
import { shouldRestoreLoadedBrowserView } from './useNativeBrowserView'

describe('项目浏览器后台视图恢复', () => {
  it('切回已经加载完成的标签时不重新导航，也不触发 20 秒错误态', () => {
    expect(
      shouldRestoreLoadedBrowserView(
        'loading',
        'go',
        'https://gemini.google.com/app',
        'https://gemini.google.com/app',
      ),
    ).toBe(true)
  })

  it('显式刷新或 URL 不同的页面仍执行真实导航', () => {
    expect(
      shouldRestoreLoadedBrowserView(
        'loading',
        'reload',
        'https://gemini.google.com/app',
        'https://gemini.google.com/app',
      ),
    ).toBe(false)
    expect(
      shouldRestoreLoadedBrowserView(
        'loading',
        'go',
        'https://gemini.google.com/app/next',
        'https://gemini.google.com/app',
      ),
    ).toBe(false)
  })
})
