import { beforeEach, describe, expect, it } from 'vitest'
import {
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
  beforeEach(() => {
    resetChannelDockForTest()
    __resetGlobalSettingsForTest()
  })

  it('syncChannelDockConfig 同步启用站点与账号槽位，并在当前站点停用时自动切到可用站点', () => {
    openChannelDock('gemini', 'gemini-slot2')
    syncChannelDockConfig({
      enabledSites: ['flow', 'libtv'],
      accountsBySite: {
        gemini: [{ id: 'gemini-default', profileId: 'default', label: '账号 1', isDefault: true }],
        flow: [
          { id: 'flow-default', profileId: 'default', label: '主号', isDefault: false },
          { id: 'flow-2', profileId: 'flow-abcd1234', label: '备用号', isDefault: true },
        ],
        doubao: [{ id: 'doubao-default', profileId: 'default', label: '账号 1', isDefault: true }],
        libtv: [{ id: 'libtv-default', profileId: 'default', label: '账号 1', isDefault: true }],
      },
    })

    const state = getChannelDockState()
    expect(state.enabledSites).toEqual(['flow', 'libtv'])
    expect(state.activeSite).toBe('flow')
    expect(state.accountsBySite.flow.map((s) => s.label)).toEqual(['主号', '备用号'])
    expect(state.profileBySite.gemini).toBe('default')
  })

  it('从全局设置点登录打开 channelDock 时自动关闭全局设置并切到指定账号槽位', () => {
    openGlobalSettings('webChannels')
    expect(getGlobalSettings().open).toBe(true)

    openChannelDock('libtv', 'libtv-12345678')
    expect(getGlobalSettings().open).toBe(false)
    expect(getChannelDockState().open).toBe(true)
    expect(getChannelDockState().activeSite).toBe('libtv')
    expect(getChannelDockState().profileBySite.libtv).toBe('libtv-12345678')
  })
})
