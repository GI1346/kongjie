import { beforeEach, describe, expect, it } from 'vitest'
import {
  clampChannelDockWidth,
  getChannelDockState,
  openChannelDock,
  resetChannelDockForTest,
  syncChannelDockConfig,
} from './channelDock'
import {
  __resetGlobalSettingsForTest,
  getGlobalSettings,
  openGlobalSettings,
} from './globalSettings'

describe('channelDock 与全局设置同步', () => {
  it('宽度取决于实际画布，保留大屏偏好并适应窄窗口', () => {
    expect(clampChannelDockWidth(1800)).toBe(1800)
    expect(clampChannelDockWidth(1800, 1450)).toBe(1450)
    expect(clampChannelDockWidth(1800, 300)).toBe(300)
    expect(clampChannelDockWidth(5, 850)).toBe(360)
  })

  beforeEach(() => {
    resetChannelDockForTest()
    __resetGlobalSettingsForTest()
  })

  it('syncChannelDockConfig 同步启用站点与账号槽位，并在当前站点停用时自动切到可用站点', () => {
    openChannelDock('gemini', 'gemini-slot2')
    syncChannelDockConfig({
      enabledSites: ['flow', 'doubao'],
      accountsBySite: {
        jimeng: [], muse: [], chatgpt: [],
        gemini: [{ id: 'gemini-default', profileId: 'default', label: '账号 1', isDefault: true }],
        flow: [
          { id: 'flow-default', profileId: 'default', label: '主号', isDefault: false },
          { id: 'flow-2', profileId: 'flow-abcd1234', label: '备用号', isDefault: true },
        ],
        doubao: [{ id: 'doubao-default', profileId: 'default', label: '账号 1', isDefault: true }],
      },
    })

    const state = getChannelDockState()
    expect(state.enabledSites).toEqual(['flow', 'doubao'])
    expect(state.activeSite).toBe('flow')
    expect(state.accountsBySite.flow.map((s) => s.label)).toEqual(['主号', '备用号'])
    expect(state.profileBySite.gemini).toBe('default')
  })

  it('从全局设置点登录打开 channelDock 时自动关闭全局设置并切到指定账号槽位', () => {
    openGlobalSettings('webChannels')
    expect(getGlobalSettings().open).toBe(true)

    openChannelDock('doubao', 'doubao-12345678')
    expect(getGlobalSettings().open).toBe(false)
    expect(getChannelDockState().open).toBe(true)
    expect(getChannelDockState().activeSite).toBe('doubao')
    expect(getChannelDockState().profileBySite.doubao).toBe('doubao-12345678')
  })
})
