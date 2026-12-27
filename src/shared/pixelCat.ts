/**
 * 像素猫共享皮肤 ID 定义（纯类型与常量，无业务状态或颜色字面量）。
 */
export const PIXEL_CAT_SKIN_IDS = [
  'ink-white',
  'calico',
  'tuxedo',
  'cyber',
  'wizard',
  'lucky',
] as const

export type PixelCatSkinId = (typeof PIXEL_CAT_SKIN_IDS)[number]

export function isPixelCatSkinId(value: unknown): value is PixelCatSkinId {
  return typeof value === 'string' && (PIXEL_CAT_SKIN_IDS as readonly string[]).includes(value)
}
