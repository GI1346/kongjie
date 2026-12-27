import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { expect, it } from 'vitest'
import { PlatformProvider } from '../../app/providers/PlatformProvider'
import { createMemoryPlatform } from '../../platform/memory'
import { CanvasLaunchpad } from './CanvasLaunchpad'

it('只提供素材与图像视频两个快捷入口', () => {
  const markup = renderToStaticMarkup(createElement(MemoryRouter, null,
    createElement(PlatformProvider, { create: () => createMemoryPlatform() },
      createElement(CanvasLaunchpad))))
  expect([...markup.matchAll(/data-canvas-launch-card="([a-z]+)"/g)].map(m => m[1])).toEqual(['asset','generation'])
  expect(markup).toContain('data-canvas-create')
})
