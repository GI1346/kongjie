import type { PixelCatSkinMeta } from './pixelCatSkins'

export interface PixelCatAccessoryDrawer {
  px: (x: number, y: number, ch: string) => void
  row: (x: number, y: number, str: string) => void
}

const WIZARD_HAT_STAMP = [
  '......OOO....',
  '.....OAAAO...',
  '....OABAAAO..',
  '...OAAAAAAAO.',
  '.OOBBBBBBBBBO',
  'OOAAAAAAAAAAO',
] as const

const WIZARD_HAT_COMPACT_STAMP = [
  '.....OO.....',
  '....OAAO....',
  '...OABAAO...',
  '..OAAAAAAO..',
  '.OBBBBBBBBO.',
  'OOAAAAAAAAOO',
] as const

/** 绘制共享巫师帽饰品（支持完整 13px 宽头冠与抓背紧凑头冠） */
export function drawCatWizardHat(
  d: PixelCatAccessoryDrawer,
  x0: number,
  y0: number,
  compact = false,
): void {
  const lines = compact ? WIZARD_HAT_COMPACT_STAMP : WIZARD_HAT_STAMP
  for (let j = 0; j < lines.length; j += 1) {
    d.row(x0, y0 + j, lines[j]!)
  }
}

/** 绘制共享三花额纹 / 虎斑（按锚点阵绘制） */
export function drawCatStripes(
  d: PixelCatAccessoryDrawer,
  points: readonly (readonly [number, number, string])[],
): void {
  for (const [x, y, ch] of points) d.px(x, y, ch)
}

/** 绘制共享颈部配饰（燕尾领结 / 霓虹项圈 / 招财红绳金铃） */
export function drawCatCollar(
  d: PixelCatAccessoryDrawer,
  skin: PixelCatSkinMeta | undefined,
  cx: number,
  cy: number,
): void {
  if (!skin?.collar) return
  if (skin.collar === 'bowtie') {
    d.row(cx, cy, 'ABAA')
    d.row(cx, cy + 1, 'AABA')
  } else if (skin.collar === 'bell') {
    d.row(cx - 1, cy, 'AAAAA')
    d.row(cx, cy + 1, 'OBO')
    d.row(cx, cy + 2, 'OOO')
  } else if (skin.collar === 'neon') {
    d.row(cx - 1, cy, 'AABAA')
  }
}

/** 绘制共享赛博护目镜（支持首页趴姿分镜、抓背双框及四足 3/4 联框） */
export function drawCatVisor(
  d: PixelCatAccessoryDrawer,
  variant: 'home-perched' | 'home-dangling' | 'quad',
  x0: number,
  y0: number,
): void {
  if (variant === 'home-perched') {
    d.row(10, 12, 'OAAAAABO')
    d.row(10, 13, 'OAEAAABO')
    d.row(19, 12, 'OAAAAABO')
    d.row(19, 13, 'OAEAAABO')
  } else if (variant === 'home-dangling') {
    for (const ex of [5, 10]) {
      for (let i = 0; i < 4; i += 1) {
        d.px(ex - 1 + i, 15, 'A')
        d.px(ex - 1 + i, 16, i === 1 ? 'B' : 'A')
      }
    }
  } else {
    d.row(x0 + 4, y0 + 6, 'OAAAAAAAO')
    d.row(x0 + 4, y0 + 7, 'OEEAAEEBO')
  }
}
