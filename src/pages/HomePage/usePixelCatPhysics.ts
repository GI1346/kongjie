import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'
import {
  CAT_GRID_W,
  CAT_PIXEL_SCALE,
  drawPixelCatFrame,
  getPixelCatSkin,
  isPixelCatReducedMotion,
  resolvePawDirection,
  stepElasticScale,
  stepGrabPendulum,
  usePixelCatThemePalette,
  type PixelCatPointDir,
} from '../../ui/pixelCat/pixelCatSprites'
import type { PixelCatSkinId } from '../../shared/pixelCat'

export type PetMode = 'perched' | 'dragging' | 'falling'

const CAT_PX = CAT_GRID_W * CAT_PIXEL_SCALE
const DEFAULT_PERCH_RATIO_X = 0.89
const SCRATCH_KEYS = ['scratch0', 'scratch1', 'scratch2'] as const

export interface UsePixelCatPhysicsInput {
  anchorRef: RefObject<HTMLElement | null>
  scrollContainerRef?: RefObject<HTMLElement | null>
  skinId: PixelCatSkinId
  typingPulseCount: number
  menuOpen: boolean
  closeMenu: () => void
}

/** 管理像素猫抓背拎起摆动物理、贴合锚点跟踪、鼠标指爪方向与静止抓框动效。 */
export function usePixelCatPhysics({
  anchorRef,
  scrollContainerRef,
  skinId,
  typingPulseCount,
  menuOpen,
  closeMenu,
}: UsePixelCatPhysicsInput) {
  const catRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const [modeState, setModeState] = useState<PetMode>('perched')
  const [hiddenByScroll, setHiddenByScroll] = useState(false)
  const [bubbleShow, setBubbleShow] = useState(true)

  const menuOpenRef = useRef(menuOpen)
  menuOpenRef.current = menuOpen
  const bubbleTimerRef = useRef<number | null>(null)
  const pawIdleTimerRef = useRef<number | null>(null)
  const excitedUntilRef = useRef(0)
  const { paletteRef, refreshPalette } = usePixelCatThemePalette(skinId, catRef)

  const physRef = useRef({
    mode: 'perched' as PetMode,
    perchRatioX: DEFAULT_PERCH_RATIO_X,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    angle: 0,
    angVel: 0,
    scaleX: 1,
    scaleY: 1,
    scaleVx: 0,
    scaleVy: 0,
    lastPtrX: 0,
    lastPtrY: 0,
    ptrTargetX: 0,
    ptrTargetY: 0,
    pawMode: 'idle' as 'idle' | 'point',
    pawDir: 'downLeft' as PixelCatPointDir,
    lookX: 0 as -1 | 0 | 1,
    lookY: 1 as 0 | 1,
    blinking: false,
    tailFrame: 0,
    scratchFrame: 0,
    kickFrame: 0,
    lastTs: 0,
  })

  const skinIdRef = useRef(skinId)
  skinIdRef.current = skinId

  const hideBubble = useCallback(() => {
    setBubbleShow(false)
    if (bubbleTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(bubbleTimerRef.current)
      bubbleTimerRef.current = null
    }
  }, [])

  const applyTransform = useCallback(() => {
    const el = catRef.current
    if (!el) return
    const p = physRef.current
    el.style.transform =
      `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0) ` +
      `rotate(${p.angle.toFixed(2)}deg) ` +
      `scale(${p.scaleX.toFixed(3)}, ${p.scaleY.toFixed(3)})`
  }, [])

  const getPerchTarget = useCallback(() => {
    const anchor = anchorRef.current
    if (!anchor) return null
    const r = anchor.getBoundingClientRect()
    if (r.width <= 0 && r.height <= 0) return null
    const minX = r.left + 56
    const maxX = Math.max(minX, r.right - 56)
    const cx = Math.max(minX, Math.min(maxX, r.left + r.width * physRef.current.perchRatioX))
    const scrollTopBound = scrollContainerRef?.current?.getBoundingClientRect().top ?? 0
    return {
      x: cx - CAT_PX / 2,
      y: r.top - 24 * CAT_PIXEL_SCALE,
      offscreen: r.top < scrollTopBound + 12,
    }
  }, [anchorRef, scrollContainerRef])

  const snapToPerch = useCallback(() => {
    if (physRef.current.mode !== 'perched') return
    const target = getPerchTarget()
    if (!target) return
    physRef.current.x = target.x
    physRef.current.y = target.y
    applyTransform()
    setHiddenByScroll((prev) => (prev === target.offscreen ? prev : target.offscreen))
  }, [applyTransform, getPerchTarget])

  const popBubble = useCallback((durationMs = 4200) => {
    setBubbleShow(true)
    if (typeof window === 'undefined') return
    if (bubbleTimerRef.current !== null) window.clearTimeout(bubbleTimerRef.current)
    bubbleTimerRef.current = window.setTimeout(() => {
      setBubbleShow(false)
    }, durationMs)
  }, [])

  const triggerBounce = useCallback((scaleX = 1.12, scaleY = 0.88) => {
    physRef.current.scaleX = scaleX
    physRef.current.scaleY = scaleY
    popBubble(4200)
  }, [popBubble])

  useEffect(() => {
    if (typingPulseCount > 0 && typeof performance !== 'undefined') {
      excitedUntilRef.current = performance.now() + 900
    }
  }, [typingPulseCount])

  useEffect(() => {
    if (typeof window === 'undefined') return
    bubbleTimerRef.current = window.setTimeout(() => setBubbleShow(false), 4500)
    const periodicId = window.setInterval(() => {
      if (physRef.current.mode === 'perched' && !menuOpenRef.current) {
        popBubble(4000)
      }
    }, 9000)
    return () => {
      if (bubbleTimerRef.current !== null) window.clearTimeout(bubbleTimerRef.current)
      window.clearInterval(periodicId)
    }
  }, [popBubble])

  useEffect(() => {
    if (typeof window === 'undefined') return
    snapToPerch()
    const scrollEl = scrollContainerRef?.current
    const onRelayout = () => snapToPerch()
    window.addEventListener('resize', onRelayout)
    window.addEventListener('scroll', onRelayout, true)
    scrollEl?.addEventListener('scroll', onRelayout, { passive: true })

    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(onRelayout)
      if (anchorRef.current) ro.observe(anchorRef.current)
      if (scrollEl) ro.observe(scrollEl)
    }
    return () => {
      window.removeEventListener('resize', onRelayout)
      window.removeEventListener('scroll', onRelayout, true)
      scrollEl?.removeEventListener('scroll', onRelayout)
      ro?.disconnect()
    }
  }, [anchorRef, scrollContainerRef, snapToPerch])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onPointerMove = (event: PointerEvent) => {
      const p = physRef.current
      if (p.mode !== 'perched') return
      p.pawMode = 'point'
      const pivotX = p.x + 22 * CAT_PIXEL_SCALE
      const pivotY = p.y + 22 * CAT_PIXEL_SCALE
      const dx = event.clientX - pivotX
      const dy = event.clientY - pivotY
      p.pawDir = resolvePawDirection(dx, dy)
      p.lookX = dx < -24 ? -1 : dx > 24 ? 1 : 0
      p.lookY = dy > 10 ? 1 : 0
      if (pawIdleTimerRef.current !== null) window.clearTimeout(pawIdleTimerRef.current)
      pawIdleTimerRef.current = window.setTimeout(() => {
        if (physRef.current.mode === 'perched') {
          physRef.current.pawMode = 'idle'
          physRef.current.lookX = 0
          physRef.current.lookY = 1
        }
      }, 1100)
    }
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      if (pawIdleTimerRef.current !== null) window.clearTimeout(pawIdleTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    let rafId = 0
    let tickCount = 0
    let lastSpriteStep = 0

    const land = (target: { x: number; y: number }) => {
      const p = physRef.current
      p.mode = 'perched'
      p.x = target.x; p.y = target.y
      p.vx = 0; p.vy = 0; p.angle = 0; p.angVel = 0
      p.scaleX = 1.18; p.scaleY = 0.82
      p.scaleVx = 0; p.scaleVy = 0
      p.pawMode = 'idle'
      setModeState('perched')
      popBubble(3200)
    }

    const frame = (ts: number) => {
      const p = physRef.current
      const reduced = isPixelCatReducedMotion()
      const dt = Math.min(0.032, p.lastTs ? (ts - p.lastTs) / 1000 : 0.016)
      p.lastTs = ts

      const stepMs = ts < excitedUntilRef.current ? 130 : 240
      if (!reduced && ts - lastSpriteStep >= stepMs) {
        lastSpriteStep = ts
        tickCount += 1
        if (tickCount % 3 === 0) p.tailFrame = (p.tailFrame + 1) % 2
        p.scratchFrame = tickCount % 3
        p.kickFrame = tickCount % 2
        p.blinking = tickCount % 19 === 0
      }

      if (p.mode === 'dragging') {
        p.x += (p.ptrTargetX - p.x) * 0.44
        p.y += (p.ptrTargetY - p.y) * 0.44
        const pend = stepGrabPendulum(p.angle, p.angVel, dt)
        p.angle = pend.angle
        p.angVel = pend.angVel
        p.scaleX += (0.96 - p.scaleX) * 0.18
        p.scaleY += (1.06 - p.scaleY) * 0.18
        applyTransform()
      } else if (p.mode === 'falling') {
        const target = getPerchTarget()
        if (target) {
          p.vy += 42 * dt
          p.y += p.vy
          p.x += (target.x - p.x) * Math.min(1, 7.5 * dt) + p.vx * 0.35
          p.vx *= 0.88
          const pend = stepGrabPendulum(p.angle, p.angVel, dt)
          p.angle = pend.angle
          p.angVel = pend.angVel
          p.scaleX += (0.97 - p.scaleX) * 0.15
          p.scaleY += (1.04 - p.scaleY) * 0.15
          if (p.y > target.y + 44) {
            p.y += (target.y - p.y) * 0.16
            p.vy *= 0.72
            if (Math.abs(p.y - target.y) < 5 && Math.abs(p.x - target.x) < 6) land(target)
          } else if (p.vy >= 0 && p.y >= target.y) {
            land(target)
          }
          applyTransform()
        } else {
          p.mode = 'perched'
          setModeState('perched')
        }
      } else {
        const elastic = stepElasticScale(p.scaleX, p.scaleY, p.scaleVx, p.scaleVy, dt)
        p.scaleX = elastic.scaleX
        p.scaleY = elastic.scaleY
        p.scaleVx = elastic.vx
        p.scaleVy = elastic.vy
        p.angle = elastic.settled ? 0 : p.angle * 0.82
        snapToPerch()
      }

      const ctx = canvasRef.current?.getContext('2d')
      if (ctx) {
        if (!paletteRef.current) refreshPalette()
        drawPixelCatFrame(ctx, paletteRef.current!, {
          dangling: p.mode === 'dragging' || p.mode === 'falling',
          pawKey: p.pawMode === 'point' ? p.pawDir : SCRATCH_KEYS[p.scratchFrame],
          lookX: p.lookX,
          lookY: p.lookY,
          blinking: p.blinking,
          tailFrame: p.tailFrame,
          kickFrame: p.kickFrame,
          skin: getPixelCatSkin(skinIdRef.current),
        })
      }
      rafId = window.requestAnimationFrame(frame)
    }

    rafId = window.requestAnimationFrame(frame)
    return () => window.cancelAnimationFrame(rafId)
  }, [applyTransform, getPerchTarget, popBubble, refreshPalette, snapToPerch])

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement | null
    if (target?.closest('[data-home-cat-bubble]')) return
    event.preventDefault()
    closeMenu()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    const p = physRef.current
    p.mode = 'dragging'
    p.vx = 0; p.vy = 0; p.angVel = 0
    p.lastPtrX = event.clientX; p.lastPtrY = event.clientY
    p.ptrTargetX = event.clientX - 54
    p.ptrTargetY = event.clientY - 22
    setModeState('dragging')
    setBubbleShow(false)
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const p = physRef.current
    if (p.mode !== 'dragging') return
    const dx = event.clientX - p.lastPtrX
    const dy = event.clientY - p.lastPtrY
    p.lastPtrX = event.clientX; p.lastPtrY = event.clientY
    p.ptrTargetX = event.clientX - 54
    p.ptrTargetY = event.clientY - 22
    p.angVel -= dx * 0.28
    p.vx = dx; p.vy = dy
  }

  const releaseDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const p = physRef.current
    if (p.mode !== 'dragging') return
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    p.mode = 'falling'
    setModeState('falling')
    const anchor = anchorRef.current
    if (anchor) {
      const r = anchor.getBoundingClientRect()
      const cx = p.x + CAT_PX / 2
      if (cx >= r.left - 30 && cx <= r.right + 30) {
        const clamped = Math.max(r.left + 56, Math.min(r.right - 56, cx))
        p.perchRatioX = (clamped - r.left) / Math.max(1, r.width)
      } else {
        p.perchRatioX = DEFAULT_PERCH_RATIO_X
      }
    }
    p.vx = Math.max(-14, Math.min(14, p.vx * 0.6))
    p.vy = Math.max(-8, Math.min(10, p.vy * 0.45))
  }

  return {
    catRef,
    canvasRef,
    modeState,
    hiddenByScroll,
    bubbleShow,
    hideBubble,
    triggerBounce,
    handlePointerDown,
    handlePointerMove,
    releaseDrag,
  }
}
