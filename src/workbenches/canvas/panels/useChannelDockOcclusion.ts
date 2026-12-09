import { useEffect, useState, type RefObject } from 'react'

/**
 * 兜底 DOM 遮挡检测：采样宿主容器中心与四角内缩点，若命中非自身/非子孙且非 tooltip 的顶层元素，
 * 说明被全屏看图、全局设置或任意高 z-index 弹窗盖住，须临时隐藏原生 WebView2。
 */
export function isViewportOccludedByDom(viewport: HTMLElement | null): boolean {
  if (!viewport || typeof document === 'undefined' || typeof document.elementFromPoint !== 'function') {
    return false
  }
  const rect = viewport.getBoundingClientRect()
  if (rect.width < 2 || rect.height < 2) return true
  const maxX = Math.max(0, (window.innerWidth || rect.right) - 1)
  const maxY = Math.max(0, (window.innerHeight || rect.bottom) - 1)
  const ix = Math.min(12, rect.width / 4)
  const iy = Math.min(12, rect.height / 4)
  const points: ReadonlyArray<readonly [number, number]> = [
    [rect.left + rect.width / 2, rect.top + rect.height / 2],
    [rect.left + ix, rect.top + iy],
    [rect.right - ix, rect.top + iy],
    [rect.left + ix, rect.bottom - iy],
    [rect.right - ix, rect.bottom - iy],
  ]
  for (const [rawX, rawY] of points) {
    const x = Math.max(0, Math.min(maxX, rawX))
    const y = Math.max(0, Math.min(maxY, rawY))
    const hit = document.elementFromPoint(x, y)
    if (!hit || hit === viewport || viewport.contains(hit)) continue
    if (hit.closest('[role="tooltip"]')) continue
    return true
  }
  return false
}

/**
 * 监听 document.body 的 MutationObserver（rAF 合帧节流）与窗口 resize/focus，
 * 实时返回宿主容器是否被任意高 z-index DOM 浮层遮挡。
 */
export function useViewportDomOcclusion(
  viewportRef: RefObject<HTMLElement | null>,
  active: boolean,
): boolean {
  const [occluded, setOccluded] = useState(false)

  useEffect(() => {
    if (!active || typeof document === 'undefined') {
      setOccluded(false)
      return
    }
    let raf = 0
    const check = () => {
      raf = 0
      setOccluded(isViewportOccludedByDom(viewportRef.current))
    }
    const schedule = () => {
      if (!raf) raf = window.requestAnimationFrame(check)
    }
    schedule()
    const observer = new MutationObserver(schedule)
    if (document.body) {
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'open', 'data-state'],
      })
    }
    window.addEventListener('resize', schedule)
    window.addEventListener('focus', schedule)
    return () => {
      if (raf) window.cancelAnimationFrame(raf)
      observer.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('focus', schedule)
    }
  }, [active, viewportRef])

  return occluded
}
