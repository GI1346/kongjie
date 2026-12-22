import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import TestRenderer, { act, type ReactTestRenderer } from 'react-test-renderer'
import { createMemoryPlatform } from '../platform/memory'
import { createProjectRepository } from '../state/project/repository'
import { PlatformProvider } from './providers/PlatformProvider'
import { ProjectTree, ProjectDeleteConfirmActions } from './ProjectTree'

describe('ProjectTree delete confirmation', () => {
  it('项目运行时收尾期间禁用确认与取消，并显示忙碌状态', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectDeleteConfirmActions, {
        deleting: true,
        onCancel: vi.fn(),
        onConfirm: vi.fn(),
      }),
    )

    expect(html).toContain('disabled=""')
    expect(html).toContain('收尾中…')
    expect(html.match(/disabled=""/g)).toHaveLength(2)
  })

})

it('项目树首次读取失败时不误报空项目，存储恢复后自动读回', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const platform = createMemoryPlatform()
  let renderer: ReactTestRenderer | undefined
  try {
    await platform.storage.open()
    await createProjectRepository(platform.storage).create({ workbench: 'canvas', name: '恢复示例' })
    vi.spyOn(platform.storage, 'open').mockRejectedValueOnce(new Error('暂时离线'))
    await act(async () => {
      renderer = TestRenderer.create(createElement(PlatformProvider, { create: () => platform },
        createElement(MemoryRouter, null, createElement(ProjectTree, {
          open: true, recentOnly: true, activeProjectId: null,
        })),
      ))
    })
    const text = () => JSON.stringify(renderer?.toJSON())
    expect(text()).toContain('项目列表读取失败')
    expect(text()).not.toContain('还没有项目')
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
    expect(text()).toContain('恢复示例')
    expect(text()).not.toContain('项目列表读取失败')
  } finally {
    act(() => renderer?.unmount())
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})
