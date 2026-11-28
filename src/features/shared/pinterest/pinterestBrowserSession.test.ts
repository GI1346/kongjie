import { describe, expect, it, vi } from 'vitest'
import type { AgentBrowserPort } from '../../../platform/agentBrowser'
import {
  loadPinterestBrowserOverview,
  loadSelectedPinterestBrowserPins,
  parsePinterestBrowserBoardDetail,
  parsePinterestBrowserBoards,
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

  it('parsePinterestBrowserBoards 解析图板并标记 kind=board', () => {
    const parsed = parsePinterestBrowserBoards(
      JSON.stringify({
        loggedIn: true,
        username: 'designer',
        boards: [
          { id: '/designer/good-img/', name: '好图', pinCount: 50 },
          { id: '/designer/pack/', name: '包装', pinCount: 7 },
        ],
      }),
    )
    expect(parsed.loggedIn).toBe(true)
    expect(parsed.username).toBe('designer')
    expect(parsed.boards).toEqual([
      { id: '/designer/good-img/', name: '好图', kind: 'board', pinCount: 50 },
      { id: '/designer/pack/', name: '包装', kind: 'board', pinCount: 7 },
    ])
  })

  it('parsePinterestBrowserBoardDetail 解析图板具体分层与 parentBoardId', () => {
    const detail = parsePinterestBrowserBoardDetail(
      JSON.stringify({
        loggedIn: true,
        sections: [{ id: '/designer/pack/box/', name: '礼盒结构', pinCount: 12 }],
        pins: [{ id: '205', title: '金属质感', imageUrl: 'https://i.pinimg.com/originals/205.jpg' }],
      }),
      { id: '/designer/pack/', name: '包装', kind: 'board' },
    )
    expect(detail.sections).toEqual([
      {
        id: '/designer/pack/box/',
        name: '↳ 包装 / 礼盒结构',
        kind: 'section',
        parentBoardId: '/designer/pack/',
        pinCount: 12,
      },
    ])
    expect(detail.pins[0]?.id).toBe('205')
  })

  it('parsePinterestBrowserPins 过滤外站干扰图与去重', () => {
    const res = parsePinterestBrowserPins(
      JSON.stringify({
        loggedIn: true,
        pins: [
          { id: '101', title: '霓虹茶馆', imageUrl: 'https://i.pinimg.com/736x/101.jpg' },
          { id: '101', title: '重复', imageUrl: 'https://i.pinimg.com/736x/101.jpg' },
          { id: '102', title: '干扰', imageUrl: 'https://example.com/ad.jpg' },
        ],
      }),
      '/designer/pack/',
    )
    expect(res.pins).toHaveLength(1)
    expect(res.pins[0]?.id).toBe('101')
  })

  it('loadPinterestBrowserOverview 拉取 Pin 图页 + 图板 + 图板内分层与预加载 Pin', async () => {
    const browser: AgentBrowserPort = {
      load: vi
        .fn()
        .mockResolvedValueOnce(
          JSON.stringify({
            loggedIn: true,
            username: 'cat',
            boards: [{ id: '/cat/ui/', name: 'UI', pinCount: 10 }],
          }),
        )
        .mockResolvedValueOnce(
          JSON.stringify({
            loggedIn: true,
            sections: [{ id: '/cat/ui/cards/', name: '卡片', pinCount: 4 }],
            pins: [],
          }),
        )
        .mockResolvedValueOnce(
          JSON.stringify({
            loggedIn: true,
            pins: [{ id: '1', title: 'Pin 图 1', imageUrl: 'https://i.pinimg.com/736x/1.jpg' }],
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
    expect(overview.boards.map((b) => [b.kind, b.id])).toEqual([
      ['pins', '/cat/_pins/'],
      ['board', '/cat/ui/'],
      ['section', '/cat/ui/cards/'],
    ])
    expect(overview.pins.map((p) => p.id)).toEqual(['1'])
  })

  it('loadSelectedPinterestBrowserPins 勾选父图板时自动展开拉取所有子分层并去重', async () => {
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
    const boards = [
      { id: '/cat/ui/', name: 'UI', kind: 'board' as const },
      { id: '/cat/ui/cards/', name: '↳ UI / 卡片', kind: 'section' as const, parentBoardId: '/cat/ui/' },
    ]
    const pins = await loadSelectedPinterestBrowserPins(browser, boards, new Set(['/cat/ui/']))
    expect(pins.map((p) => p.id)).toEqual(['1', '2'])
  })
})
