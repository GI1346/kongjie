import { useCallback, useEffect, useRef, type RefObject } from 'react'
import type { PixelCatSkinId } from '../../shared/pixelCat'
import { readPixelCatSkinPalette, type PixelCatPalette } from './pixelCatSkins'

/** 监听 data-theme 切换与皮肤变更，同步刷新目标画布的调色板缓存 */
export function usePixelCatThemePalette(
  skinId: PixelCatSkinId,
  targetRef?: RefObject<HTMLElement | null>,
) {
  const paletteRef = useRef<PixelCatPalette | null>(null)
  const skinRef = useRef(skinId)
  skinRef.current = skinId

  const refreshPalette = useCallback(() => {
    paletteRef.current = readPixelCatSkinPalette(skinRef.current, targetRef?.current)
  }, [targetRef])

  useEffect(() => {
    refreshPalette()
  }, [skinId, refreshPalette])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return
    refreshPalette()
    if (typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver(() => refreshPalette())
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    return () => observer.disconnect()
  }, [refreshPalette])

  return { paletteRef, refreshPalette }
}
