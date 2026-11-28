import { describe, expect, it, vi } from 'vitest'
import type { AgentBrowserPort } from '../../../platform/agentBrowser'
import {
  loadPinterestBrowserBoardPins,
  loadPinterestBrowserOverview,
  loadSelectedPinterestBrowserPins,
  parsePinterestBrowserPins,
  parsePinterestBrowserSaved,
} from './pinterestBrowserSession'

describe('pinterestBrowserSession', () => {
  it('未登录时返回 loggedIn=false 并清空收藏列表', () => {
    const parsed = parsePinterestBrowserSaved(
      JSON.stringify({
        loggedIn: false,
        username: '',
        boards: [],
        pins: [{ id: '1', title: 'ignore', imageUrl: 'https://i.pinimg.com/736x/a.jpg' }],
      }),
    )
    expect(parsed).toEqual({
      loggedIn: false,
      username: '',
      boards: [],
      pins: [],
    })
  })

  it('已登录时保留收藏板与 i.pinimg.com 收藏图并去重', () => {
    const parsed = parsePinterestBrowserSaved(
      JSON.stringify({
        loggedIn: true,
        username: 'designer',
        boards: [
          { id: '/designer/_saved/', name: '全部已保存' },
          { id: '/designer/poster-ref/', name: '海报参考', pinCount: 12 },
        ],
        pins: [
          { id: '101', title: '霓虹茶馆', imageUrl: 'https://i.pinimg.com/736x/101.jpg', link: 'https://www.pinterest.com/pin/101/' },
          { id: '101', title: '重复', imageUrl: 'https://i.pinimg.com/736x/101.jpg' },
          { id: '102', title: '外站干扰图', imageUrl: 'https://example.com/ad.jpg' },
        ],
      }),
    )
    expect(parsed.loggedIn).toBe(true)
    expect(parsed.username).toBe('designer')
    expect(parsed.boards).toEqual([
      { id: '/designer/_saved/', name: '全部已保存' },
      { id: '/designer/poster-ref/', name: '海报参考', pinCount: 12 },
    ])
    expect(parsed.pins).toEqual([
      {
        id: '101',
        boardId: '/designer/_saved/',
        title: '霓虹茶馆',
        imageUrl: 'https://i.pinimg.com/736x/101.jpg',
        link: 'https://www.pinterest.com/pin/101/',
      },
    ])
  })

  it('parsePinterestBrowserPins 为指定收藏板解析 Pin 列表', () => {
    const res = parsePinterestBrowserPins(
      JSON.stringify({
        loggedIn: true,
        pins: [{ id: '205', title: '金属质感', imageUrl: 'https://i.pinimg.com/originals/205.jpg' }],
      }),
      '/designer/material/',
    )
    expect(res.loggedIn).toBe(true)
    expect(res.pins[0]).toMatchObject({ id: '205', boardId: '/designer/material/', title: '金属质感' })
  })

  it('loadPinterestBrowserOverview 与 loadPinterestBrowserBoardPins 调用浏览器端口读取收藏', async () => {
    const browser: AgentBrowserPort = {
      load: vi
        .fn()
        .mockResolvedValueOnce(
          JSON.stringify({
            loggedIn: true,
            username: 'cat',
            boards: [{ id: '/cat/ui/', name: 'UI' }],
            pins: [{ id: '1', title: '卡片', imageUrl: 'https://i.pinimg.com/736x/1.jpg' }],
          }),
        )
        .mockResolvedValueOnce(
          JSON.stringify({
            loggedIn: true,
            pins: [{ id: '2', title: '网格', imageUrl: 'https://i.pinimg.com/736x/2.jpg' }],
          }),
        ),
      snapshot: vi.fn(),
      show: vi.fn(),
      hide: vi.fn(),
      close: vi.fn(),
      subscribe: () => () => undefined,
    }
    const overview = await loadPinterestBrowserOverview(browser)
    expect(overview.username).toBe('cat')
    const boardPins = await loadPinterestBrowserBoardPins(browser, overview.boards[0]!)
    expect(boardPins).toHaveLength(1)
    expect(boardPins[0]?.id).toBe('2')
  })

  it('loadSelectedPinterestBrowserPins 汇总所选收藏板并按 id 去重', async () => {
    const browser: AgentBrowserPort = {
      load: vi
        .fn()
        .mockResolvedValueOnce(JSON.stringify({ loggedIn: true, pins: [{ id: '1', title: 'A', imageUrl: 'https://i.pinimg.com/736x/1.jpg' }] }))
        .mockResolvedValueOnce(JSON.stringify({ loggedIn: true, pins: [{ id: '1', title: 'A', imageUrl: 'https://i.pinimg.com/736x/1.jpg' }, { id: '2', title: 'B', imageUrl: 'https://i.pinimg.com/736x/2.jpg' }] })),
      snapshot: vi.fn(),
      show: vi.fn(),
      hide: vi.fn(),
      close: vi.fn(),
      subscribe: () => () => undefined,
    }
    const pins = await loadSelectedPinterestBrowserPins(
      browser,
      [{ id: '/cat/a/', name: 'A' }, { id: '/cat/b/', name: 'B' }],
      new Set(['/cat/a/', '/cat/b/']),
    )
    expect(pins.map((p) => p.id)).toEqual(['1', '2'])
  })
})
