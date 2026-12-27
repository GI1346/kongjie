import { useEffect, useRef } from 'react'
import type { PixelCatSkinId } from '../../shared/pixelCat'
import { CAT_GRID_H, CAT_GRID_W, CAT_PIXEL_SCALE } from './pixelCatHomeMatrices'
import { drawPixelCatFrame } from './pixelCatHomeSprites'
import { PIXEL_CAT_SKINS, readPixelCatSkinPalette, type PixelCatSkinMeta } from './pixelCatSkins'
import styles from './PixelCatWardrobeGrid.module.css'

function HomeCatAvatarCanvas({ skin }: { skin: PixelCatSkinMeta }) {
  const ref = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const draw = () => {
      const ctx = ref.current?.getContext?.('2d')
      if (!ctx) return
      const palette = readPixelCatSkinPalette(skin.id, ref.current)
      drawPixelCatFrame(ctx, palette, {
        dangling: false,
        pawKey: 'scratch0',
        lookX: 0,
        lookY: 0,
        blinking: false,
        tailFrame: 0,
        kickFrame: 0,
        skin,
      })
    }
    draw()
    if (typeof window === 'undefined' || typeof document === 'undefined') return
    if (typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver(draw)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    return () => observer.disconnect()
  }, [skin])

  return (
    <canvas
      ref={ref}
      className={styles.canvas}
      width={CAT_GRID_W * CAT_PIXEL_SCALE}
      height={CAT_GRID_H * CAT_PIXEL_SCALE}
    />
  )
}

export interface PixelCatWardrobeGridProps {
  selectedSkinId: PixelCatSkinId
  onSelectSkin: (skinId: PixelCatSkinId, skinName: string) => void
  compact?: boolean
  itemAttrName?: 'data-canvas-cat-skin' | 'data-home-cat-skin'
}

/** 首页与画布共用的 6 套像素猫头像换装网格（统一以首页 Agent 猫形象绘制头像） */
export function PixelCatWardrobeGrid({
  selectedSkinId,
  onSelectSkin,
  compact = false,
  itemAttrName = 'data-canvas-cat-skin',
}: PixelCatWardrobeGridProps) {
  return (
    <div
      className={compact ? `${styles.grid} ${styles.gridCompact}` : styles.grid}
      data-cat-wardrobe
      role="group"
      aria-label="选择像素猫皮肤"
    >
      {PIXEL_CAT_SKINS.map((skin) => {
        const selected = selectedSkinId === skin.id
        const itemAttr =
          itemAttrName === 'data-home-cat-skin'
            ? { 'data-home-cat-skin': skin.id }
            : { 'data-canvas-cat-skin': skin.id }
        return (
          <button
            key={skin.id}
            type="button"
            aria-pressed={selected}
            className={selected ? `${styles.card} ${styles.cardActive}` : styles.card}
            {...itemAttr}
            onClick={() => onSelectSkin(skin.id, skin.name)}
          >
            <HomeCatAvatarCanvas skin={skin} />
            <span className={styles.name}>{skin.name}</span>
            {!compact && <span className={styles.tag}>{skin.tag}</span>}
          </button>
        )
      })}
    </div>
  )
}
