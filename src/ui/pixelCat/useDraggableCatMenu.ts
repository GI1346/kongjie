import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'
import { clampCatMenuPosition } from './pixelCatPhysics'

export interface CatMenuPos {
  left: number
  top: number
}

/** 宠物右键菜单拖拽 Hook：左键按住拖拽手柄区域移动 >= 4px 后拖动并钳位在视口内，自动抑制误触点击。 */
export function useDraggableCatMenu(
  open: boolean,
  initialPos: CatMenuPos,
  menuRef: RefObject<HTMLElement>,
  fallbackSize: { width: number; height: number },
) {
  const [pos, setPos] = useState<CatMenuPos>(initialPos)
  const [dragging, setDragging] = useState(false)
  const posRef = useRef(pos)
  posRef.current = pos
  const suppressClickRef = useRef(false)
  const cleanupDragRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    setPos((cur) =>
      cur.left === initialPos.left && cur.top === initialPos.top
        ? cur
        : { left: initialPos.left, top: initialPos.top },
    )
  }, [initialPos.left, initialPos.top, open])

  useEffect(() => () => {
    cleanupDragRef.current?.()
    cleanupDragRef.current = null
  }, [])

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0 || typeof window === 'undefined') return
      cleanupDragRef.current?.()
      const startX = event.clientX
      const startY = event.clientY
      const baseLeft = posRef.current.left
      const baseTop = posRef.current.top
      const rect = menuRef.current?.getBoundingClientRect()
      const menuW = rect?.width ? Math.round(rect.width) : fallbackSize.width
      const menuH = rect?.height ? Math.round(rect.height) : fallbackSize.height
      let moved = false

      const onMove = (moveEvt: PointerEvent) => {
        const dx = moveEvt.clientX - startX
        const dy = moveEvt.clientY - startY
        if (!moved && Math.hypot(dx, dy) < 4) return
        if (!moved) {
          moved = true
          suppressClickRef.current = true
          setDragging(true)
        }
        window.getSelection?.()?.removeAllRanges()
        const next = clampCatMenuPosition(baseLeft + dx, baseTop + dy, menuW, menuH, 12, 0)
        setPos(next)
      }

      const finish = () => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', finish)
        window.removeEventListener('pointercancel', finish)
        cleanupDragRef.current = null
        setDragging(false)
        if (moved) {
          window.setTimeout(() => {
            suppressClickRef.current = false
          }, 0)
        }
      }

      cleanupDragRef.current = () => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', finish)
        window.removeEventListener('pointercancel', finish)
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', finish)
      window.addEventListener('pointercancel', finish)
    },
    [fallbackSize.height, fallbackSize.width, menuRef],
  )

  const onClickCapture = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (!suppressClickRef.current) return
    event.preventDefault()
    event.stopPropagation()
    suppressClickRef.current = false
  }, [])

  return { pos, dragging, dragHandleProps: { onPointerDown, onClickCapture } }
}
