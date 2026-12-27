import { createElement, createRef } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDraggableCatMenu, type CatMenuPos } from './useDraggableCatMenu'

type WinListener = (evt: Record<string, unknown>) => void

function installMockWindow(width = 800, height = 600) {
  const listeners = new Map<string, Set<WinListener>>()
  const win = {
    innerWidth: width,
    innerHeight: height,
    addEventListener: vi.fn((type: string, fn: WinListener) => {
      let set = listeners.get(type)
      if (!set) {
        set = new Set()
        listeners.set(type, set)
      }
      set.add(fn)
    }),
    removeEventListener: vi.fn((type: string, fn: WinListener) => {
      listeners.get(type)?.delete(fn)
    }),
    dispatch(type: string, payload: Record<string, unknown> = {}) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn(payload)
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0
    },
    getSelection: () => ({ removeAllRanges: vi.fn() }),
    setTimeout,
    clearTimeout,
  }
  vi.stubGlobal('window', win)
  return win
}

interface SnapshotRef {
  pos: CatMenuPos
  dragging: boolean
  dragHandleProps: ReturnType<typeof useDraggableCatMenu>['dragHandleProps']
}

function Harness({
  open = true,
  initialPos = { left: 120, top: 140 },
  snapshot,
}: {
  open?: boolean
  initialPos?: CatMenuPos
  snapshot: SnapshotRef
}) {
  const menuRef = createRef<HTMLElement>()
  const res = useDraggableCatMenu(open, initialPos, menuRef, { width: 200, height: 180 })
  snapshot.pos = res.pos
  snapshot.dragging = res.dragging
  snapshot.dragHandleProps = res.dragHandleProps
  return createElement('div', {
    'data-left': res.pos.left,
    'data-top': res.pos.top,
    'data-dragging': res.dragging ? 'true' : 'false',
  })
}

describe('useDraggableCatMenu', () => {
  let win: ReturnType<typeof installMockWindow>

  beforeEach(() => {
    win = installMockWindow(800, 600)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('ignores tiny pointer movement below 4px threshold', () => {
    const snap = {} as SnapshotRef
    act(() => {
      TestRenderer.create(createElement(Harness, { snapshot: snap }))
    })

    act(() => {
      snap.dragHandleProps.onPointerDown({ button: 0, clientX: 200, clientY: 200 } as never)
      win.dispatch('pointermove', { clientX: 202, clientY: 202 })
    })

    expect(snap.dragging).toBe(false)
    expect(snap.pos).toEqual({ left: 120, top: 140 })

    act(() => {
      win.dispatch('pointerup')
    })
    expect(win.listenerCount('pointermove')).toBe(0)
  })

  it('drags once movement >= 4px and clamps inside viewport bounds', () => {
    const snap = {} as SnapshotRef
    act(() => {
      TestRenderer.create(createElement(Harness, { snapshot: snap }))
    })

    act(() => {
      snap.dragHandleProps.onPointerDown({ button: 0, clientX: 200, clientY: 200 } as never)
      win.dispatch('pointermove', { clientX: 210, clientY: 205 })
    })

    expect(snap.dragging).toBe(true)
    expect(snap.pos).toEqual({ left: 130, top: 145 })

    // Clamps to (800 - 200 - 12 = 588, 600 - 180 - 12 = 408)
    act(() => {
      win.dispatch('pointermove', { clientX: 1600, clientY: 1400 })
    })
    expect(snap.pos).toEqual({ left: 588, top: 408 })

    // Clamps to top-left 12px margin
    act(() => {
      win.dispatch('pointermove', { clientX: -500, clientY: -500 })
    })
    expect(snap.pos).toEqual({ left: 12, top: 12 })

    act(() => {
      win.dispatch('pointerup')
    })
    expect(snap.dragging).toBe(false)
  })

  it('suppresses click immediately after drag via onClickCapture', () => {
    const snap = {} as SnapshotRef
    act(() => {
      TestRenderer.create(createElement(Harness, { snapshot: snap }))
    })

    act(() => {
      snap.dragHandleProps.onPointerDown({ button: 0, clientX: 100, clientY: 100 } as never)
      win.dispatch('pointermove', { clientX: 120, clientY: 100 })
      win.dispatch('pointerup')
    })

    const evt1 = { preventDefault: vi.fn(), stopPropagation: vi.fn() }
    snap.dragHandleProps.onClickCapture(evt1 as never)
    expect(evt1.preventDefault).toHaveBeenCalledTimes(1)
    expect(evt1.stopPropagation).toHaveBeenCalledTimes(1)

    const evt2 = { preventDefault: vi.fn(), stopPropagation: vi.fn() }
    snap.dragHandleProps.onClickCapture(evt2 as never)
    expect(evt2.preventDefault).not.toHaveBeenCalled()
  })

  it('cleans up window pointer listeners when unmounted mid-drag', () => {
    const snap = {} as SnapshotRef
    let tree!: TestRenderer.ReactTestRenderer
    act(() => {
      tree = TestRenderer.create(createElement(Harness, { snapshot: snap }))
    })

    act(() => {
      snap.dragHandleProps.onPointerDown({ button: 0, clientX: 100, clientY: 100 } as never)
    })

    expect(win.listenerCount('pointermove')).toBe(1)
    expect(win.listenerCount('pointerup')).toBe(1)
    expect(win.listenerCount('pointercancel')).toBe(1)

    act(() => {
      tree.unmount()
    })

    expect(win.listenerCount('pointermove')).toBe(0)
    expect(win.listenerCount('pointerup')).toBe(0)
    expect(win.listenerCount('pointercancel')).toBe(0)
  })
})
