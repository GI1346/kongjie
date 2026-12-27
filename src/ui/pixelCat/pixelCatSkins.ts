import type { PixelCatSkinId } from '../../shared/pixelCat'

export const PIXEL_CAT_COLOR_CODES = ['O', 'F', 'S', 'L', 'H', 'I', 'N', 'E', 'P', 'K', 'W', 'A', 'B'] as const

export type PixelCatColorCode = (typeof PIXEL_CAT_COLOR_CODES)[number]

export type PixelCatPalette = Record<PixelCatColorCode, string>

export interface PixelCatSkinMeta {
  id: PixelCatSkinId
  name: string
  tag: string
  hat: 'wizard' | null
  collar: 'bowtie' | 'neon' | 'bell' | null
  visor: boolean
  stripes: boolean
}

export const PIXEL_CAT_SKINS: readonly PixelCatSkinMeta[] = [
  { id: 'ink-white', name: '空界墨白', tag: '经典默认', hat: null, collar: null, visor: false, stripes: false },
  { id: 'calico', name: '橘白三花', tag: '暖橘虎纹', hat: null, collar: null, visor: false, stripes: true },
  { id: 'tuxedo', name: '燕尾黑猫', tag: '翡翠瞳·领结', hat: null, collar: 'bowtie', visor: false, stripes: false },
  { id: 'cyber', name: '赛博霓虹', tag: '像素护目镜', hat: null, collar: 'neon', visor: true, stripes: false },
  { id: 'wizard', name: '像素法师', tag: '星辰巫师帽', hat: 'wizard', collar: null, visor: false, stripes: false },
  { id: 'lucky', name: '招财金猫', tag: '红绳金铃铛', hat: null, collar: 'bell', visor: false, stripes: false },
]

export function getPixelCatSkin(skinId: PixelCatSkinId): PixelCatSkinMeta {
  return PIXEL_CAT_SKINS.find((skin) => skin.id === skinId) ?? PIXEL_CAT_SKINS[0]!
}

function emptyPalette(): PixelCatPalette {
  return { O: '', F: '', S: '', L: '', H: '', I: '', N: '', E: '', P: '', K: '', W: '', A: '', B: '' }
}

/** 从 DOM CSS 变量读取指定皮肤的统一调色板（首页与画布同一口径，颜色唯一来源在 src/ui/tokens.css） */
export function readPixelCatSkinPalette(
  skinId: PixelCatSkinId,
  target?: HTMLElement | null,
): PixelCatPalette {
  const out = emptyPalette()
  if (typeof window === 'undefined' || typeof document === 'undefined') return out
  const el = target ?? document.documentElement
  const cs = window.getComputedStyle(el)
  for (const code of PIXEL_CAT_COLOR_CODES) {
    const token = `--pixel-cat-${skinId}-${code.toLowerCase()}`
    out[code] = cs.getPropertyValue(token).trim()
  }
  return out
}

/** 兼容默认墨白皮肤调色板读取 */
export function readPixelCatPalette(target?: HTMLElement | null): PixelCatPalette {
  return readPixelCatSkinPalette('ink-white', target)
}
