import { describe, expect, it } from 'vitest'
import {
  clampBrowserWindow,
  clampBrowserZoom,
  fitBrowserWindow,
  maximizeBrowserWindow,
  moveBrowserWindow,
  resizeBrowserWindow,
  resizeBrowserWindowEdge,
} from './browserWindow'

describe('canvas browser window geometry', () => {
  it('fits a larger centered window inside the current canvas', () => {
    expect(fitBrowserWindow({ width: 1024, height: 700 })).toEqual({
      x: 32,
      y: 20,
      width: 960,
      height: 660,
    })
  })

  it('maximizes inside margins and clamps custom rect when stage resizes', () => {
    expect(maximizeBrowserWindow({ width: 1200, height: 800 })).toEqual({
      x: 12,
      y: 12,
      width: 1176,
      height: 776,
    })
    expect(
      clampBrowserWindow({ x: 800, y: 500, width: 600, height: 420 }, { width: 1000, height: 700 }),
    ).toEqual({
      x: 388,
      y: 268,
      width: 600,
      height: 420,
    })
  })

  it('clamps browser content zoom between 0.5 and 2.0', () => {
    expect(clampBrowserZoom(0.2)).toBe(0.5)
    expect(clampBrowserZoom(1.3)).toBe(1.3)
    expect(clampBrowserZoom(3.5)).toBe(2)
    expect(clampBrowserZoom(Number.NaN)).toBe(1)
  })

  it('keeps dragging inside the canvas margins', () => {
    const start = { x: 100, y: 100, width: 500, height: 400 }
    expect(moveBrowserWindow(start, -500, -500, { width: 1200, height: 800 }))
      .toEqual({ x: 12, y: 12, width: 500, height: 400 })
    expect(moveBrowserWindow(start, 500, 500, { width: 1200, height: 800 }))
      .toEqual({ x: 600, y: 388, width: 500, height: 400 })
  })

  it('clamps resize to both the minimum and the canvas edge across edges', () => {
    const start = { x: 300, y: 200, width: 500, height: 400 }
    expect(resizeBrowserWindow(start, -900, -900, { width: 1024, height: 700 }))
      .toEqual({ x: 300, y: 200, width: 420, height: 280 })
    expect(resizeBrowserWindow(start, 900, 900, { width: 1024, height: 700 }))
      .toEqual({ x: 300, y: 200, width: 712, height: 488 })
    expect(resizeBrowserWindowEdge(start, 80, 120, 'e', { width: 1024, height: 700 }))
      .toEqual({ x: 300, y: 200, width: 580, height: 400 })
    expect(resizeBrowserWindowEdge(start, 80, 40, 's', { width: 1024, height: 700 }))
      .toEqual({ x: 300, y: 200, width: 500, height: 440 })
  })
})
