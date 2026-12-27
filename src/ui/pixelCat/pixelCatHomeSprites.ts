import {
  drawCatCollar,
  drawCatStripes,
  drawCatVisor,
  drawCatWizardHat,
  type PixelCatAccessoryDrawer,
} from './pixelCatAccessories'
import {
  CAT_GRID_H,
  CAT_GRID_W,
  CAT_PIXEL_SCALE,
  PIXEL_CAT_BASE,
  PIXEL_CAT_GRAB_BACK_BASE,
  PIXEL_CAT_GRAB_BACK_LIMBS,
  PIXEL_CAT_PAW_SPRITES,
  PIXEL_CAT_TAIL_FRAMES,
  type PixelCatPawKey,
  type PixelCatPointDir,
} from './pixelCatHomeMatrices'
import type { PixelCatColorCode, PixelCatPalette, PixelCatSkinMeta } from './pixelCatSkins'

export interface PixelCatDrawState {
  dangling: boolean
  pawKey: PixelCatPawKey
  lookX: -1 | 0 | 1
  lookY: 0 | 1
  blinking: boolean
  tailFrame: number
  kickFrame: number
  skin?: PixelCatSkinMeta
}

export interface PixelCatGrabBackOptions {
  skin?: PixelCatSkinMeta
  kickFrame?: number
  flipX?: boolean
  spreadPaws?: boolean
}

const HOME_PERCHED_STRIPES: readonly (readonly [number, number, string])[] = [
  [16, 7, 'A'], [17, 7, 'A'], [16, 8, 'A'], [17, 8, 'S'],
  [14, 19, 'A'], [15, 19, 'A'], [20, 19, 'A'], [21, 19, 'A'],
]

const GRAB_BACK_STRIPES: readonly (readonly [number, number, string])[] = [
  [8, 12, 'A'], [9, 12, 'A'], [8, 13, 'A'],
  [18, 15, 'A'], [19, 15, 'A'], [22, 16, 'A'], [23, 16, 'A'],
]

function createPixelDrawer(ctx: CanvasRenderingContext2D, palette: PixelCatPalette): PixelCatAccessoryDrawer {
  const px = (x: number, y: number, ch: string) => {
    const col = palette[ch as PixelCatColorCode]
    if (!col || x < 0 || y < 0 || x >= CAT_GRID_W || y >= CAT_GRID_H) return
    ctx.fillStyle = col
    ctx.fillRect(x * CAT_PIXEL_SCALE, y * CAT_PIXEL_SCALE, CAT_PIXEL_SCALE, CAT_PIXEL_SCALE)
  }
  const row = (x: number, y: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) if (str[i] !== '.') px(x + i, y, str[i]!)
  }
  return { px, row }
}

/** 根据鼠标相对猫爪枢轴的偏移量计算 6 方向像素猫爪帧 */
export function resolvePawDirection(dx: number, dy: number): PixelCatPointDir {
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI
  if (deg >= -155 && deg < -45) return 'upLeft'
  if (deg >= -45 && deg < 20) return 'upRight'
  if (deg >= 20 && deg < 68) return 'downRight'
  if (deg >= 68 && deg < 112) return 'down'
  if (deg >= 112 && deg < 155) return 'downLeft'
  return 'left'
}

/**
 * 首页与画布共用的「抓背拎起 / 悬空落底」动作绘制函数（以首页 Agent 弓背拎起形象为唯一视觉源）。
 * 补齐全部 6 套皮肤饰品（巫师帽、护目镜、领结、霓虹圈、金铃铛、虎纹）并支持水平翻转。
 */
export function drawPixelCatGrabBack(
  ctx: CanvasRenderingContext2D,
  palette: PixelCatPalette,
  opts: PixelCatGrabBackOptions = {},
): void {
  ctx.clearRect(0, 0, CAT_GRID_W * CAT_PIXEL_SCALE, CAT_GRID_H * CAT_PIXEL_SCALE)
  ctx.save?.()
  if (opts.flipX) {
    ctx.translate(CAT_GRID_W * CAT_PIXEL_SCALE, 0)
    ctx.scale(-1, 1)
  }
  const d = createPixelDrawer(ctx, palette)
  PIXEL_CAT_GRAB_BACK_BASE.forEach((rowStr, y) => {
    for (let x = 0; x < rowStr.length; x += 1) {
      if (rowStr[x] !== '.') d.px(x, y, rowStr[x]!)
    }
  })

  if (opts.skin?.stripes) drawCatStripes(d, GRAB_BACK_STRIPES)
  for (const ex of [5, 10]) {
    d.px(ex, 15, 'E'); d.px(ex + 1, 15, 'E'); d.px(ex + 2, 15, 'E')
    d.px(ex, 16, 'E'); d.px(ex + 1, 16, 'P'); d.px(ex + 2, 16, 'E')
    d.px(ex, 17, 'E'); d.px(ex + 1, 17, 'E'); d.px(ex + 2, 17, 'E')
  }

  const limbIdx = opts.spreadPaws ? 1 : Math.abs(opts.kickFrame ?? 0) % 2
  const limbs = PIXEL_CAT_GRAB_BACK_LIMBS[limbIdx]!
  for (const [x, y, ch] of limbs) d.px(x, opts.spreadPaws && y >= 21 ? y + 1 : y, ch)

  if (opts.skin?.hat === 'wizard') drawCatWizardHat(d, 3, 4, true)
  if (opts.skin?.visor) drawCatVisor(d, 'home-dangling', 0, 0)
  drawCatCollar(d, opts.skin, 6, 20)
  ctx.restore?.()
}

/** 在 crisp 108×108 canvas 上绘制首页像素猫（趴姿 / 共用抓背拎起，支持 6 套皮肤与饰品） */
export function drawPixelCatFrame(
  ctx: CanvasRenderingContext2D,
  palette: PixelCatPalette,
  state: PixelCatDrawState,
): void {
  if (state.dangling) {
    drawPixelCatGrabBack(ctx, palette, { skin: state.skin, kickFrame: state.kickFrame })
    return
  }
  ctx.clearRect(0, 0, CAT_GRID_W * CAT_PIXEL_SCALE, CAT_GRID_H * CAT_PIXEL_SCALE)
  const d = createPixelDrawer(ctx, palette)

  const tail = PIXEL_CAT_TAIL_FRAMES[Math.abs(state.tailFrame) % 2]!
  for (const [x, y, ch] of tail) d.px(x, y, ch)
  PIXEL_CAT_BASE.forEach((rowStr, y) => {
    for (let x = 0; x < rowStr.length; x += 1) {
      if (rowStr[x] !== '.') d.px(x, y, rowStr[x]!)
    }
  })

  if (state.skin?.stripes) drawCatStripes(d, HOME_PERCHED_STRIPES)
  const eyeY = 12
  if (state.skin?.visor) {
    drawCatVisor(d, 'home-perched', 0, 0)
  } else if (state.blinking) {
    for (const ex of [11, 21]) {
      d.px(ex, eyeY + 1, 'O'); d.px(ex + 1, eyeY + 1, 'O'); d.px(ex + 2, eyeY + 1, 'O')
    }
  } else {
    for (const ex of [11, 21]) {
      for (let dy = 0; dy < 3; dy += 1) {
        for (let dx = 0; dx < 3; dx += 1) d.px(ex + dx, eyeY + dy, 'E')
      }
      d.px(ex + (state.lookX < 0 ? 0 : state.lookX > 0 ? 2 : 1), eyeY + (state.lookY > 0 ? 2 : 0), 'P')
    }
  }

  if (state.skin?.hat === 'wizard') drawCatWizardHat(d, 11, 1)
  drawCatCollar(d, state.skin, 16, 20)
  const pawPixels = PIXEL_CAT_PAW_SPRITES[state.pawKey] ?? PIXEL_CAT_PAW_SPRITES.scratch0
  for (const [x, y, ch] of pawPixels) d.px(x, y, ch)
}
