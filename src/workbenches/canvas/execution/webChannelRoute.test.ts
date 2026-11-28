import { describe, expect, it } from 'vitest'
import { defaultWebChannels } from '../../../domain/shared/webChannels'
import type { RunRequest } from '../../../domain/shared/execution/types'
import { createMemoryPlatform } from '../../../platform/memory'
import { routeWebChannelTasks, webChannelRouteDepsOf } from './webChannelRoute'

function makeTask(model: string, kind: RunRequest['kind'] = 'image') {
  return {
    id: 't1',
    nodeId: 'n1',
    request: { kind, channelId: '', model, prompt: '猫', inputs: [], params: {} } as RunRequest,
  }
}

describe('webChannelRoute', () => {
  it('桌面端为新模型 ID 与兼容旧别名合成网页渠道并规范化 task.request.model', async () => {
    const tasks = [makeTask('web:flow:nano-banana-2.1', 'image')]
    const res = await routeWebChannelTasks(tasks, {
      hasDesktopBrowser: true,
      loadSites: async () => defaultWebChannels(),
    })
    expect(res.failures).toEqual([])
    expect(res.channels.get('web:flow')?.protocol).toBe('web-channel:flow')
    expect(tasks[0]?.request.channelId).toBe('web:flow')
    expect(tasks[0]?.request.model).toBe('nano-banana-2.1')

    const legacy = [makeTask('web:flow:imagen4', 'image')]
    const resLegacy = await routeWebChannelTasks(legacy, {
      hasDesktopBrowser: true,
      loadSites: async () => defaultWebChannels(),
    })
    expect(resLegacy.failures).toEqual([])
    expect(legacy[0]?.request.model).toBe('nano-banana-2.1')
  })

  it('严禁串类：视频模型放到生图任务时明确拦截', async () => {
    const mismatch = await routeWebChannelTasks([makeTask('web:flow:omni-1.2-flash', 'image')], {
      hasDesktopBrowser: true,
      loadSites: async () => defaultWebChannels(),
    })
    expect(mismatch.failures[0]?.message).toContain('不支持当前任务类型')
  })

  it('站点停用或网页端时给出明确拦截提示', async () => {
    const blockedWeb = await routeWebChannelTasks([makeTask('web:flow:nano-banana-pro')], {
      hasDesktopBrowser: false,
      loadSites: async () => defaultWebChannels(),
    })
    expect(blockedWeb.failures[0]?.message).toContain('桌面版')

    const disabled = await routeWebChannelTasks([makeTask('web:doubao:seedream-5.5')], {
      hasDesktopBrowser: true,
      loadSites: async () => defaultWebChannels().map((s) => (s.id === 'doubao' ? { ...s, enabled: false } : s)),
    })
    expect(disabled.failures[0]?.message).toContain('已停用')
  })

  it('webChannelRouteDepsOf 识别统一项目浏览器端口 browserView', () => {
    const mem = createMemoryPlatform()
    expect(webChannelRouteDepsOf({ storage: mem.storage, browserView: {} }).hasDesktopBrowser).toBe(true)
    expect(webChannelRouteDepsOf({ storage: mem.storage }).hasDesktopBrowser).toBe(false)
  })
})
