import {
  drawCatCollar,
  drawCatStripes,
  drawCatVisor,
  drawCatWizardHat,
} from './pixelCatAccessories'
import { CAT_GRID_H, CAT_GRID_W, CAT_PIXEL_SCALE } from './pixelCatHomeMatrices'
import { drawPixelCatGrabBack } from './pixelCatHomeSprites'
import type { PixelCatColorCode, PixelCatPalette, PixelCatSkinMeta } from './pixelCatSkins'

export type CanvasCatPose = 'walk' | 'sit' | 'stretch' | 'groom' | 'loaf' | 'drag' | 'fall'

export interface QuadrupedDrawOptions {
  pose: CanvasCatPose
  skin: PixelCatSkinMeta
  palette: PixelCatPalette
  flipX?: boolean
  walkFrame?: number
  tailFrame?: number
  groomFrame?: number
  breathFrame?: number
  kickFrame?: number
  blinking?: boolean
}

type QuadPoint = readonly [number, number, PixelCatColorCode]

interface Drawer {
  px: (x: number, y: number, ch: string) => void
  rect: (x: number, y: number, w: number, h: number, ch: PixelCatColorCode) => void
  row: (x: number, y: number, str: string) => void
  stamp: (x0: number, y0: number, lines: readonly string[]) => void
  done: () => void
}

function createDrawer(ctx: CanvasRenderingContext2D, palette: PixelCatPalette, flipX: boolean): Drawer {
  ctx.clearRect(0, 0, CAT_GRID_W * CAT_PIXEL_SCALE, CAT_GRID_H * CAT_PIXEL_SCALE)
  ctx.save()
  if (flipX) {
    ctx.translate(CAT_GRID_W * CAT_PIXEL_SCALE, 0)
    ctx.scale(-1, 1)
  }
  const px = (x: number, y: number, ch: string) => {
    const col = palette[ch as PixelCatColorCode]
    if (!col || x < 0 || x >= CAT_GRID_W || y < 0 || y >= CAT_GRID_H) return
    ctx.fillStyle = col
    ctx.fillRect(Math.round(x) * CAT_PIXEL_SCALE, Math.round(y) * CAT_PIXEL_SCALE, CAT_PIXEL_SCALE, CAT_PIXEL_SCALE)
  }
  const rect = (x: number, y: number, w: number, h: number, ch: PixelCatColorCode) => {
    for (let dy = 0; dy < h; dy += 1) for (let dx = 0; dx < w; dx += 1) px(x + dx, y + dy, ch)
  }
  const row = (x: number, y: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) if (str[i] !== '.') px(x + i, y, str[i])
  }
  const stamp = (x0: number, y0: number, lines: readonly string[]) => {
    for (let j = 0; j < lines.length; j += 1) row(x0, y0 + j, lines[j])
  }
  return { px, rect, row, stamp, done: () => ctx.restore() }
}

const HEAD_STAMP = [
  '..OO.......OO..',
  '.OFOO.....OOFO.',
  '.OFIOO...OOIFO.',
  '.OFFIOOOOOIFFO.',
  'OFFFFFFFFFFFFFO',
  'OFFFFFFFFFFFFFO',
  'OFFFFHHFFFHHFFO',
  'OWFFHHHHHHHHFWO',
  'OFFFFHHHNHHHFFO',
  '.OWFFHHHHHHFFO.',
  '..OSSSSSSSSSO..',
  '...OOOOOOOOO...',
]

function drawCatHead(
  d: Drawer,
  skin: PixelCatSkinMeta,
  hx: number,
  hy: number,
  opts: { closedEyes?: boolean; surprised?: boolean } = {},
) {
  d.stamp(hx, hy, HEAD_STAMP)
  if (skin.stripes) {
    drawCatStripes(d, [
      [hx + 5, hy + 4, 'A'], [hx + 7, hy + 4, 'A'], [hx + 9, hy + 4, 'A'], [hx + 7, hy + 5, 'S'],
    ])
  }
  if (skin.visor) {
    drawCatVisor(d, 'quad', hx, hy)
  } else if (opts.closedEyes) {
    const lineChar = skin.id === 'lucky' ? 'O' : 'E'
    d.row(hx + 5, hy + 7, `${lineChar}${lineChar}`)
    d.row(hx + 10, hy + 7, `${lineChar}${lineChar}`)
  } else if (opts.surprised) {
    d.rect(hx + 4, hy + 6, 3, 2, 'E')
    d.px(hx + 5, hy + 7, 'P')
    d.rect(hx + 10, hy + 6, 3, 2, 'E')
    d.px(hx + 11, hy + 7, 'P')
  } else {
    d.rect(hx + 5, hy + 6, 2, 2, 'E')
    d.px(hx + 6, hy + 7, 'P')
    d.rect(hx + 10, hy + 6, 2, 2, 'E')
    d.px(hx + 11, hy + 7, 'P')
  }
  if (skin.hat === 'wizard') drawCatWizardHat(d, hx + 1, hy - 4)
}

const WALK_TAILS: readonly (readonly QuadPoint[])[] = [
  [[7,21,'O'],[6,20,'O'],[5,19,'O'],[4,17,'O'],[4,15,'O'],[5,13,'O'],[6,12,'O'],
   [7,22,'F'],[6,21,'F'],[5,20,'F'],[5,18,'F'],[5,16,'F'],[6,14,'F'],
   [8,22,'O'],[7,21,'O'],[6,20,'O'],[6,18,'O'],[6,16,'O'],[7,14,'O'],[7,12,'O']],
  [[7,21,'O'],[6,20,'O'],[5,18,'O'],[5,16,'O'],[6,14,'O'],[7,12,'O'],[8,12,'O'],
   [7,22,'F'],[6,21,'F'],[6,19,'F'],[6,17,'F'],[7,15,'F'],[8,13,'F'],
   [8,22,'O'],[7,20,'O'],[7,18,'O'],[7,16,'O'],[8,14,'O'],[9,13,'O']],
  [[7,21,'O'],[6,20,'O'],[5,19,'O'],[4,17,'O'],[3,15,'O'],[4,13,'O'],[5,12,'O'],
   [7,22,'F'],[6,21,'F'],[5,20,'F'],[4,18,'F'],[4,16,'F'],[5,14,'F'],
   [8,22,'O'],[7,21,'O'],[6,19,'O'],[5,17,'O'],[5,15,'O'],[6,13,'O']],
]

const WALK_FAR_LEGS: readonly (readonly QuadPoint[])[] = [
  [
    [10,28,'O'],[11,28,'S'],[12,28,'O'], [10,29,'O'],[11,29,'S'],[12,29,'O'], [9,30,'O'],[10,30,'S'],[11,30,'O'],
    [8,31,'O'],[9,31,'S'],[10,31,'O'], [8,32,'O'],[9,32,'L'],[10,32,'O'], [8,33,'O'],[9,33,'O'],[10,33,'O'],
    [19,28,'O'],[20,28,'S'],[21,28,'O'], [19,29,'O'],[20,29,'S'],[21,29,'O'], [19,30,'O'],[20,30,'S'],[21,30,'O'],
    [19,31,'O'],[20,31,'S'],[21,31,'O'], [19,32,'O'],[20,32,'L'],[21,32,'O'], [19,33,'O'],[20,33,'O'],[21,33,'O'],
  ],
  [
    [11,28,'O'],[12,28,'S'],[13,28,'O'], [11,29,'O'],[12,29,'S'],[13,29,'O'], [11,30,'O'],[12,30,'S'],[13,30,'O'],
    [12,31,'O'],[13,31,'L'],[14,31,'O'], [12,32,'O'],[13,32,'O'],
    [20,28,'O'],[21,28,'S'],[22,28,'O'], [20,29,'O'],[21,29,'S'],[22,29,'O'], [21,30,'O'],[22,30,'L'],[23,30,'O'],
    [22,31,'O'],[23,31,'O'],
  ],
  [
    [12,28,'O'],[13,28,'S'],[14,28,'O'], [12,29,'O'],[13,29,'S'],[14,29,'O'], [13,30,'O'],[14,30,'S'],[15,30,'O'],
    [13,31,'O'],[14,31,'S'],[15,31,'O'], [13,32,'O'],[14,32,'L'],[15,32,'O'], [14,33,'O'],[15,33,'O'],
    [21,28,'O'],[22,28,'S'],[23,28,'O'], [21,29,'O'],[22,29,'S'],[23,29,'O'], [22,30,'O'],[23,30,'S'],[24,30,'O'],
    [22,31,'O'],[23,31,'S'],[24,31,'O'], [23,32,'O'],[24,32,'L'],[25,32,'O'], [24,33,'O'],[25,33,'O'],
  ],
  [
    [11,28,'O'],[12,28,'S'],[13,28,'O'], [11,29,'O'],[12,29,'S'],[13,29,'O'], [10,30,'O'],[11,30,'L'],[12,30,'O'],
    [10,31,'O'],[11,31,'O'],
    [20,28,'O'],[21,28,'S'],[22,28,'O'], [20,29,'O'],[21,29,'S'],[22,29,'O'], [20,30,'O'],[21,30,'S'],[22,30,'O'],
    [21,31,'O'],[22,31,'L'],[23,31,'O'], [22,32,'O'],[23,32,'O'],
  ],
]

const WALK_NEAR_LEGS: readonly (readonly QuadPoint[])[] = [
  [
    [11,27,'F'],[12,27,'F'],[13,27,'O'], [11,28,'O'],[12,28,'F'],[13,28,'O'], [11,29,'O'],[12,29,'F'],[13,29,'O'],
    [12,30,'O'],[13,30,'F'],[14,30,'O'], [12,31,'O'],[13,31,'F'],[14,31,'O'], [12,32,'O'],[13,32,'L'],[14,32,'O'], [13,33,'O'],[14,33,'O'],
    [20,27,'O'],[21,27,'F'],[22,27,'F'], [21,28,'O'],[22,28,'F'],[23,28,'O'], [21,29,'O'],[22,29,'F'],[23,29,'O'],
    [22,30,'O'],[23,30,'F'],[24,30,'O'], [22,31,'O'],[23,31,'F'],[24,31,'O'], [23,32,'O'],[24,32,'L'],[25,32,'O'], [24,33,'O'],[25,33,'O'],
  ],
  [
    [10,27,'F'],[11,27,'F'],[12,27,'O'], [10,28,'O'],[11,28,'F'],[12,28,'O'], [10,29,'O'],[11,29,'F'],[12,29,'O'],
    [10,30,'O'],[11,30,'F'],[12,30,'O'], [10,31,'O'],[11,31,'L'],[12,31,'O'], [11,32,'O'],[12,32,'O'],
    [20,27,'O'],[21,27,'F'],[22,27,'F'], [20,28,'O'],[21,28,'F'],[22,28,'O'], [20,29,'O'],[21,29,'F'],[22,29,'O'],
    [20,30,'O'],[21,30,'F'],[22,30,'O'], [20,31,'O'],[21,31,'L'],[22,31,'O'], [21,32,'O'],[22,32,'O'],
  ],
  [
    [9,27,'O'],[10,27,'F'],[11,27,'F'], [9,28,'O'],[10,28,'F'],[11,28,'O'], [8,29,'O'],[9,29,'F'],[10,29,'O'],
    [8,30,'O'],[9,30,'F'],[10,30,'O'], [7,31,'O'],[8,31,'F'],[9,31,'O'], [7,32,'O'],[8,32,'L'],[9,32,'O'], [7,33,'O'],[8,33,'O'],
    [19,27,'O'],[20,27,'F'],[21,27,'F'], [19,28,'O'],[20,28,'F'],[21,28,'O'], [19,29,'O'],[20,29,'F'],[21,29,'O'],
    [19,30,'O'],[20,30,'F'],[21,30,'O'], [18,31,'O'],[19,31,'F'],[20,31,'O'], [18,32,'O'],[19,32,'L'],[20,32,'O'], [19,33,'O'],[20,33,'O'],
  ],
  [
    [10,27,'O'],[11,27,'F'],[12,27,'F'], [10,28,'O'],[11,28,'F'],[12,28,'O'], [11,29,'O'],[12,29,'F'],[13,29,'O'],
    [11,30,'O'],[12,30,'L'],[13,30,'O'], [11,31,'O'],[12,31,'O'],
    [21,27,'F'],[22,27,'F'],[23,27,'O'], [21,28,'O'],[22,28,'F'],[23,28,'O'], [22,29,'O'],[23,29,'F'],[24,29,'O'],
    [22,30,'O'],[23,30,'L'],[24,30,'O'], [23,31,'O'],[24,31,'O'],
  ],
]

const SIT_BODY = [
  '....OOOOOOOO....', '..OFFFFFFFFFO...', '..OFFFFFFFFFFO..', '.OFFFFFFFLLLLOO.',
  '.OSSSSFFFFLLLLO.', 'OSSSSSSFFFLLLLO.', 'OSSSSSSFFFLLLLO.', 'OSSSSSSFFFLLLLO.',
  'OSSSSSSFFOLLLLOO', '.OSSSSSSFOLLLOOO', '..OOOOOOOOLOO...',
]

function drawWalk(d: Drawer, skin: PixelCatSkinMeta, frame: number, tailFrame: number, blinking: boolean) {
  const f = Math.abs(frame) % 4
  const bob = f === 1 || f === 3 ? -1 : 0
  for (const [x, y, c] of WALK_TAILS[Math.abs(tailFrame) % 3]) d.px(x, y + 1 + bob, c)
  for (const [x, y, c] of WALK_FAR_LEGS[f]) d.px(x, y + bob, c)
  d.stamp(7, 21 + bob, [
    '..OOOOOOOOOOOOOO..', '.OFFFFFFFFFFFFFFO.', 'OFFFFFFFFFFFFFFFFO', 'OFFFFFFFFFFFFFFFFO',
    'OSSSSFFFFFFFFSSSSO', 'OSSSSSFFFFFFSSSSSO', '.OSSSSLLLLLLSSSSO.', '..OOSSLLLLLLSSOO..',
  ])
  if (skin.stripes) {
    d.rect(11, 22 + bob, 2, 3, 'A'); d.rect(15, 22 + bob, 2, 3, 'A'); d.rect(19, 22 + bob, 2, 2, 'A')
  }
  for (const [x, y, c] of WALK_NEAR_LEGS[f]) d.px(x, y + bob, c)
  drawCatHead(d, skin, 18, 13 + bob, { closedEyes: blinking })
  drawCatCollar(d, skin, 20, 23 + bob)
}

function drawSit(d: Drawer, skin: PixelCatSkinMeta, tailFrame: number, blinking: boolean) {
  const t: readonly QuadPoint[] = Math.abs(tailFrame) % 2 === 0
    ? [[8,31,'O'],[7,31,'O'],[6,30,'O'],[5,28,'O'],[5,26,'O'],[6,25,'O'],[8,32,'F'],[7,32,'F'],[6,31,'F'],[6,29,'F'],[6,27,'F'],[9,32,'O'],[8,33,'O'],[7,33,'O'],[6,32,'O'],[5,30,'O'],[7,26,'O']]
    : [[8,31,'O'],[7,30,'O'],[6,28,'O'],[6,26,'O'],[7,24,'O'],[8,24,'O'],[8,32,'F'],[7,31,'F'],[7,29,'F'],[7,27,'F'],[8,25,'F'],[9,32,'O'],[8,33,'O'],[7,32,'O'],[7,30,'O'],[8,28,'O'],[9,25,'O']]
  for (const [x, y, c] of t) d.px(x, y, c)
  d.stamp(10, 22, SIT_BODY)
  d.row(20, 32, 'OLLO'); d.row(20, 33, 'OOOO')
  if (skin.stripes) { d.rect(13, 24, 2, 3, 'A'); d.rect(12, 28, 3, 2, 'A') }
  drawCatHead(d, skin, 14, 12, { closedEyes: blinking })
  drawCatCollar(d, skin, 18, 23)
}

function drawStretch(d: Drawer, skin: PixelCatSkinMeta, tailFrame: number) {
  const tail: readonly QuadPoint[] = [[8,21,'O'],[7,19,'O'],[6,17,'O'],[6,14,'O'],[7,12,'O'],[8,12,'O'],[8,22,'F'],[7,20,'F'],[7,18,'F'],[7,15,'F'],[8,13,'F'],[9,21,'O'],[8,19,'O'],[8,17,'O'],[8,15,'O'],[9,13,'O']]
  for (const [x, y, c] of tail) d.px(x, y + (Math.abs(tailFrame) % 2), c)
  d.stamp(8, 22, [
    '.OOOOOO.........', 'OFFFFFFOO.......', 'OFFFFFFFFOO.....', 'OSSSFFFFFFFOO...',
    '.OSSSFFFFFFFFOO.', '..OSSSFFFFFFLLLO', '...OOSOOOSSLLLLO', '....OFO...OLLLLL',
    '....OFO.....OLLL', '....OLO.........', '....OOO.........',
  ])
  d.row(24, 30, 'LOOOO'); d.row(21, 31, 'OOLLLLLLO'); d.row(23, 32, 'OLLLLLLO'); d.row(24, 33, 'OOOOOO')
  drawCatHead(d, skin, 19, 18, { closedEyes: true })
  drawCatCollar(d, skin, 21, 29)
}

function drawGroom(d: Drawer, skin: PixelCatSkinMeta, groomFrame: number) {
  d.stamp(10, 22, SIT_BODY)
  d.row(20, 32, 'OLLO'); d.row(20, 33, 'OOOO')
  drawCatHead(d, skin, 14, 13, { closedEyes: true })
  drawCatCollar(d, skin, 18, 24)
  d.stamp(Math.abs(groomFrame) % 2 === 0 ? 25 : 24, Math.abs(groomFrame) % 2 === 0 ? 21 : 22, [
    '.OOO.', 'OKLLO', 'OLLLO', '.OOO.',
  ])
}

function drawLoaf(d: Drawer, skin: PixelCatSkinMeta, breathFrame: number) {
  const b = Math.abs(breathFrame) % 2
  d.stamp(7, 25 + b, [
    '....OOOOOOOOOOOO....', '..OOFFFFFFFFFFFFOO..', '.OFFFFFFFFFFFFFFFFO.', 'OFFFFFFFFFFFFFFFFFFO',
    'OSSSSFFFFFFFFFFFFSSO', 'OSSSSSSFFFFFFFFSSSSO', '.OSSSSSSLLLLLLSSSSO.', '..OOOOOOOOOOOOOOOO..',
  ])
  if (skin.stripes) { d.rect(12, 26 + b, 2, 3, 'A'); d.rect(16, 26 + b, 2, 3, 'A') }
  drawCatHead(d, skin, 17, 17 + b, { closedEyes: true })
  drawCatCollar(d, skin, 20, 28 + b)
}

/** 在 crisp 108×108 canvas 上绘制画布四足像素猫动作帧（drag/fall 复用首页 Agent 猫抓背形态，walk/sit 等复用共享饰品） */
export function drawQuadrupedCatFrame(ctx: CanvasRenderingContext2D, opts: QuadrupedDrawOptions): void {
  if (opts.pose === 'drag') {
    drawPixelCatGrabBack(ctx, opts.palette, {
      skin: opts.skin,
      kickFrame: opts.kickFrame ?? 0,
      flipX: opts.flipX,
    })
    return
  }
  if (opts.pose === 'fall') {
    drawPixelCatGrabBack(ctx, opts.palette, {
      skin: opts.skin,
      kickFrame: 1,
      flipX: opts.flipX,
      spreadPaws: true,
    })
    return
  }

  const d = createDrawer(ctx, opts.palette, opts.flipX === true)
  const tail = opts.tailFrame ?? 0
  const blink = opts.blinking === true
  switch (opts.pose) {
    case 'walk':
      drawWalk(d, opts.skin, opts.walkFrame ?? 0, tail, blink)
      break
    case 'stretch':
      drawStretch(d, opts.skin, tail)
      break
    case 'groom':
      drawGroom(d, opts.skin, opts.groomFrame ?? 0)
      break
    case 'loaf':
      drawLoaf(d, opts.skin, opts.breathFrame ?? 0)
      break
    case 'sit':
    default:
      drawSit(d, opts.skin, tail, blink)
      break
  }
  d.done()
}
