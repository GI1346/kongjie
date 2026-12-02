import { beforeEach, describe, expect, it } from 'vitest'
import { getGlobalSettings, openGlobalSettings, __resetGlobalSettingsForTest } from './globalSettings'
import {
  bindProjectBrowserWindowEvents,
  closeProjectBrowser,
  createProjectBrowserTab,
  ensureProjectBrowserTab,
  getProjectBrowserState,
  openProjectBrowser,
  PROJECT_BROWSER_OPEN_EVENT,
  removeProjectBrowserTab,
  resetProjectBrowserForTest,
  selectProjectBrowserTab,
  updateProjectBrowserTab,
} from './projectBrowser'

describe('projectBrowser 多标签统一状态', () => {
  beforeEach(() => {
    resetProjectBrowserForTest()
    __resetGlobalSettingsForTest()
  })

  it('打开网页渠道标签时自动关闭全局设置并复用稳定 tabId，不覆盖已停留的 URL', () => {
    openGlobalSettings('webChannels')
    expect(getGlobalSettings().open).toBe(true)

    openProjectBrowser({
      tabId: 'web-flow',
      url: 'https://labs.google/fx/tools/flow',
      title: 'Google Flow',
      webChannelId: 'flow',
    })
    expect(getGlobalSettings().open).toBe(false)
    expect(getProjectBrowserState().open).toBe(true)
    expect(getProjectBrowserState().activeTabId).toBe('web-flow')

    updateProjectBrowserTab('web-flow', { url: 'https://labs.google/fx/tools/flow/project/abc' })
    openProjectBrowser({
      tabId: 'web-flow',
      url: 'https://labs.google/fx/tools/flow',
      title: 'Google Flow',
      webChannelId: 'flow',
    })
    expect(getProjectBrowserState().tabs.find((t) => t.id === 'web-flow')?.url)
      .toBe('https://labs.google/fx/tools/flow/project/abc')
  })

  it('ensureProjectBrowserTab 静默登记后台标签，closeProjectBrowser 保留全部标签页', () => {
    ensureProjectBrowserTab({
      tabId: 'web-doubao',
      url: 'https://www.doubao.com/chat/',
      title: '豆包',
      webChannelId: 'doubao',
    })
    expect(getProjectBrowserState().open).toBe(false)
    expect(getProjectBrowserState().tabs.some((t) => t.id === 'web-doubao')).toBe(true)

    openProjectBrowser({ tabId: 'web-doubao' })
    expect(getProjectBrowserState().activeTabId).toBe('web-doubao')
    closeProjectBrowser()
    expect(getProjectBrowserState().open).toBe(false)
    expect(getProjectBrowserState().tabs.some((t) => t.id === 'web-doubao')).toBe(true)
  })

  it('支持新建、切换、关闭标签并在删空后自动保留一个空白页', () => {
    const t2 = createProjectBrowserTab()
    expect(getProjectBrowserState().activeTabId).toBe(t2)
    selectProjectBrowserTab('canvas')
    expect(getProjectBrowserState().activeTabId).toBe('canvas')

    removeProjectBrowserTab(t2)
    removeProjectBrowserTab('canvas')
    expect(getProjectBrowserState().tabs).toHaveLength(1)
    expect(getProjectBrowserState().tabs[0]?.url).toBe('')
  })

  it('响应 PROJECT_BROWSER_OPEN_EVENT 事件', () => {
    const target = new EventTarget()
    const unbind = bindProjectBrowserWindowEvents(target)
    try {
      target.dispatchEvent(new CustomEvent(PROJECT_BROWSER_OPEN_EVENT, {
        detail: { tabId: 'web-flow', url: 'https://labs.google/fx/tools/flow', title: 'Google Flow', webChannelId: 'flow', show: true },
      }))
      expect(getProjectBrowserState().open).toBe(true)
      expect(getProjectBrowserState().activeTabId).toBe('web-flow')
    } finally {
      unbind()
    }
  })

  it('同一站点的多个账号各开各的标签页，不按站点合并', () => {
    ensureProjectBrowserTab({ tabId: 'web-flow', url: 'https://labs.google/fx/tools/flow', title: 'Google Flow', webChannelId: 'flow' })
    openProjectBrowser({ tabId: 'wa-flow-a1b2c3d4', url: 'https://labs.google/fx/tools/flow', title: 'Google Flow · 账号 2', webChannelId: 'flow' })
    const ids = getProjectBrowserState().tabs.map((t) => t.id)
    expect(ids).toContain('web-flow')
    expect(ids).toContain('wa-flow-a1b2c3d4')
    expect(getProjectBrowserState().activeTabId).toBe('wa-flow-a1b2c3d4')
  })
})
