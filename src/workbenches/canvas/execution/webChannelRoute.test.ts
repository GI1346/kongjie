import { describe, expect, it } from 'vitest'
import { defaultWebChannels } from '../../../domain/shared/webChannels'
import type { RunRequest } from '../../../domain/shared/execution/types'
import { routeWebChannelTasks } from './webChannelRoute'

function makeTask(model: string, kind: RunRequest['kind'] = 'image') {
  return {
    id: 't1',
    nodeId: 'n1',
    request: { kind, channelId: '', model, prompt: '猫', inputs: [], params: {} } as RunRequest,
  }
}

describe('webChannelRoute', () => {
  it('桌面端为 web:flow:imagen4 合成网页渠道并改写 task.request', async () => {
    const tasks = [makeTask('web:flow:imagen4', 'image')]
    const res = await routeWebChannelTasks(tasks, {
      hasDesktopBrowser: true,
      loadSites: async () => defaultWebChannels(),
    })
    expect(res.failures).toEqual([])
    expect(res.channels.get('web:flow')?.protocol).toBe('web-channel:flow')
    expect(tasks[0]?.request.channelId).toBe('web:flow')
    expect(tasks[0]?.request.model).toBe('imagen4')
  })

  it('站点停用或网页端时给出明确拦截提示', async () => {
    const blockedWeb = await routeWebChannelTasks([makeTask('web:flow:imagen4')], {
      hasDesktopBrowser: false,
      loadSites: async () => defaultWebChannels(),
    })
    expect(blockedWeb.failures[0]?.message).toContain('桌面版')

    const disabled = await routeWebChannelTasks([makeTask('web:doubao:seedream')], {
      hasDesktopBrowser: true,
      loadSites: async () => defaultWebChannels().map((s) => (s.id === 'doubao' ? { ...s, enabled: false } : s)),
    })
    expect(disabled.failures[0]?.message).toContain('已停用')
  })
})
