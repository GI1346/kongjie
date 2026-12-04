import { describe, expect, it, vi } from 'vitest'
import { dailyWebSessionName, runDailyWebPages, type DailyPage } from './webChannelDailyRun'

describe('web channel daily session', () => {
  it('使用本地自然日和统一名称', () => {
    expect(dailyWebSessionName(new Date(2026, 11, 1, 23, 59))).toBe('2026-12-01-空界')
    expect(dailyWebSessionName(new Date(2027, 0, 9, 0, 1))).toBe('2027-01-09-空界')
  })

  it('整页导航由原生层完成，再在新文档继续任务', async () => {
    const visits: DailyPage[] = []
    const result = await runDailyWebPages('flow', 'https://flow.google.com/', async (page) => {
      visits.push(page)
      return visits.length === 1
        ? { status: 'daily-navigation', action: 'open', url: '/project/day' } as const
        : { status: 'ok' } as const
    })
    expect(result).toEqual({ status: 'ok' })
    expect(visits).toEqual([
      { action: 'index', url: 'https://flow.google.com/' },
      { action: 'open', url: 'https://flow.google.com/project/day' },
    ])
  })

  it('拒绝跳到非目标域名，避免把参数发进错误页面', async () => {
    await expect(runDailyWebPages('doubao', 'https://www.doubao.com/chat/', async () => ({
      status: 'daily-navigation',
      action: 'open',
      url: 'https://example.com/chat/day',
    }))).rejects.toThrow('每日会话链接与渠道不符')
  })

  it('导航次数有限，不在未知页面无限重试', async () => {
    const run = vi.fn(async () => ({
      status: 'daily-navigation',
      action: 'index',
      url: '',
    }))
    await expect(runDailyWebPages('chatgpt', 'https://chatgpt.com/', run))
      .rejects.toThrow('未能确认当天网页会话')
    expect(run).toHaveBeenCalledTimes(4)
  })
})
