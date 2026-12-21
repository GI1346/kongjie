import { useCallback, useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { Point } from '../../../domain/canvas/geometry/rect'
import type { useCanvasStore } from '../storeContext'
import type { MarqueeRect } from './flowGraph'
import { marqueeBetween } from './flowSurfacePointer'
import { pointerWorldPointDom } from './flowSurfacePointerDom'
import { beginSelectionMarquee, selectionFromMarquee } from './flowSurfaceFlowActionCoordinator'

export function useFlowMarquee(store: ReturnType<typeof useCanvasStore>) {
  /** 框选矩形（世界坐标）；结束时用 store 真实矩形兜底裁剪。 */
  const selectionMarqueeRef = useRef<MarqueeRect | null>(null)
  const selectionStartRef = useRef<Point | null>(null)
  const selectionBaselineRef = useRef<string[]>([])

  const updateSelectionMarquee = useCallback(
    (event: MouseEvent | ReactPointerEvent<HTMLDivElement>) => {
      if (!selectionStartRef.current) return
      const point = pointerWorldPointDom(event, store)
      if (!point) return
      const start = selectionStartRef.current
      selectionMarqueeRef.current = marqueeBetween(start, point)
    },
    [store],
  )

  const onSelectionStart = useCallback(
    (event: ReactMouseEvent) => {
      const point = pointerWorldPointDom(event.nativeEvent, store)
      if (!point) return
      const session = beginSelectionMarquee({
        point,
        selection: store.getSelection(),
        shiftKey: event.shiftKey,
      })
      store.setSelectionMarqueeActive(true)
      selectionStartRef.current = session.start
      selectionBaselineRef.current = session.baseline
      selectionMarqueeRef.current = session.marquee
    },
    [store],
  )

  const onSelectionEnd = useCallback(
    (event: ReactMouseEvent) => {
      updateSelectionMarquee(event.nativeEvent)
      const marquee = selectionMarqueeRef.current
      const baseline = selectionBaselineRef.current
      selectionStartRef.current = null
      if (!marquee) { store.setSelectionMarqueeActive(false); return }
      /** 等 RF 的 select change 落完，再按 store 几何裁掉框外节点。 */
      window.requestAnimationFrame(() => {
        const ids = selectionFromMarquee({ graph: store.getSnapshot(), marquee, baseline })
        if (ids.length > 0) store.setSelectionAsMulti(ids)
        else store.setSelection(ids)
        selectionMarqueeRef.current = null
        selectionBaselineRef.current = []
        store.setSelectionMarqueeActive(false)
      })
    },
    [store, updateSelectionMarquee],
  )

  return { selectionMarqueeRef, selectionBaselineRef, updateSelectionMarquee, onSelectionStart, onSelectionEnd }
}
