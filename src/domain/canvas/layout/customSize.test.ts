import {
  clampRatioToMaxAspect,
  customDimensionsPatch,
  declaredRatio,
  normalizeCustomRatio,
  imageTaskCount,
  pixelResolutionTier,
  scaleDimensionsToTier,
  suggestSnappedSize,
} from './customSize'
import { describe, it, expect } from 'vitest'
import {
  customImageSize,
  customSizeIssue,
  parseCustomSize,
  CUSTOM_SIZE_MAX_EDGE,
  CUSTOM_SIZE_MAX_PIXELS,
  CUSTOM_SIZE_MIN_PIXELS,
} from './customSize'

/**
 * 自定义像素尺寸的规则（对账 #542 / #526 的收尾）。
 *
 * 这份测试钉两件事：
 * ① 校验本身（每条约束各一例，且**能说出是哪一条** —— 面板要靠这个给用户人话）；
 * ② 两个出口**同源**：`customImageSize(v) === null` ⟺ `customSizeIssue(v) !== null`
 *    （各写一份规则的话，面板会放行传输层拒收的值，或反过来）。
 */
describe('自定义像素尺寸（domain/canvas/layout/customSize）', () => {
  it('合法值归一成 `宽x高`（空格、`×`、`*` 都认）', () => {
    expect(customImageSize('1024x1536')).toBe('1024x1536')
    expect(customImageSize(' 2048 × 1152 ')).toBe('2048x1152')
    expect(customImageSize('1024*1024')).toBe('1024x1024')
    expect(customSizeIssue('1024x1536')).toBeNull()
  })

  it('解析与约束分开：`parseCustomSize` 只认格式，不管边界', () => {
    expect(parseCustomSize('1024X1536')).toEqual({ w: 1024, h: 1536 })
    expect(parseCustomSize('1024x1000')).toEqual({ w: 1024, h: 1000 })
    expect(parseCustomSize('1024x')).toBeNull()
    expect(parseCustomSize('')).toBeNull()
    expect(parseCustomSize('abc')).toBeNull()
    expect(parseCustomSize(1024)).toBeNull()
  })

  it('★ 每条约束各报各的原因（面板就靠它说人话）', () => {
    /** 格式：压根不是 `宽x高` */
    expect(customSizeIssue('1024x')).toBe('format')
    expect(customSizeIssue('1024 1536')).toBe('format')
    /** 16 的倍数 */
    expect(customSizeIssue('1024x1000')).toBe('snap')
    /** 最长边 */
    expect(customSizeIssue('4096x1024')).toBe('edge')
    /** 总像素：太小 / 太大 */
    expect(customSizeIssue('256x256')).toBe('pixels')
    expect(customSizeIssue('3840x3840')).toBe('pixels')
    /** 长短边比 */
    expect(customSizeIssue('3840x1024')).toBe('aspect')
  })

  it('边界值本身是**合法**的（下限 / 上限都含在内）', () => {
    /** 655360 = 1024×640，正好压在下限上 */
    expect(customSizeIssue('1024x640')).toBeNull()
    /** 最长边 3840 且总像素不超上限 */
    expect(customSizeIssue(`${CUSTOM_SIZE_MAX_EDGE}x1536`)).toBeNull()
    /** 3:1 正好是上限，不是超限 */
    expect(customSizeIssue('3072x1024')).toBeNull()
    expect(CUSTOM_SIZE_MIN_PIXELS).toBe(1024 * 640)
    expect(CUSTOM_SIZE_MAX_PIXELS).toBe(8294400)
  })

  it('两个出口同源：`customImageSize` 为 null ⟺ `customSizeIssue` 非 null', () => {
    const cases = [
      '1024x1536',
      '1024x1000',
      '4096x1024',
      '256x256',
      '3840x3840',
      '3840x1024',
      '1024x',
      '',
    ]
    for (const v of cases) {
      expect(customImageSize(v) === null).toBe(customSizeIssue(v) !== null)
    }
  })
})

it('validates and normalizes both custom modes without losing the intended ratio or pixel tier',()=>{
  expect(customDimensionsPatch('pixels','1280','1920')).toEqual({ratio:'2:3',resolution:'1280x1920'})
  expect(customDimensionsPatch('pixels','1281','1920')).toBeNull()
  expect(customDimensionsPatch('ratio','10','14','1280x1920')).toEqual({ratio:'5:7',resolution:'2k'})
  expect(normalizeCustomRatio('21:9')).toBe('7:3')
  expect(normalizeCustomRatio('12:3')).toBe('4:1')
  expect(normalizeCustomRatio('5:1')).toBe('5:1')
  expect(declaredRatio('7:3',['21:9'])).toBe('21:9')
  expect(pixelResolutionTier('1280x1920',['1K'])).toBe('1k')
  expect(imageTaskCount(5)).toBe(5);expect(imageTaskCount(20)).toBe(20);expect(imageTaskCount(21)).toBe(20)
})

describe('自定义像素 16 倍数建议、1K/2K/4K 等比放大与比例贴近', () => {
  it('非 16 倍数自动计算最接近的合法 16 倍数建议值并夹紧边长', () => {
    expect(suggestSnappedSize(950, 317)).toEqual({ w: 944, h: 320, changed: true })
    expect(suggestSnappedSize(917, 347)).toEqual({ w: 912, h: 352, changed: true })
    expect(suggestSnappedSize(1024, 1536)).toEqual({ w: 1024, h: 1536, changed: false })
    expect(suggestSnappedSize(5, 5000, { minEdge: 64, maxEdge: 3840 })).toEqual({
      w: 64,
      h: 3840,
      changed: true,
    })
  })

  it('按 1K / 2K / 4K 等比放大并对齐到 16 的倍数，且不超出模型最大边长', () => {
    expect(scaleDimensionsToTier(944, 320, 'original')).toEqual({ w: 944, h: 320 })
    expect(scaleDimensionsToTier(944, 320, '1k')).toEqual({ w: 1024, h: 352 })
    expect(scaleDimensionsToTier(944, 320, '2k')).toEqual({ w: 2048, h: 688 })
    expect(scaleDimensionsToTier(944, 320, '4k')).toEqual({ w: 4096, h: 1392 })
    expect(scaleDimensionsToTier(944, 320, '4k', { maxEdge: 3840 })).toEqual({ w: 3840, h: 1296 })
    // 竖图保持高为长边
    expect(scaleDimensionsToTier(320, 944, '4k')).toEqual({ w: 1392, h: 4096 })
    // 8K 等比放大上限同步兼容 8192，以及 1.5K / 3K 档位
    expect(scaleDimensionsToTier(1600, 900, '8k')).toEqual({ w: 8192, h: 4608 })
    expect(scaleDimensionsToTier(1000, 1000, '1.5k')).toEqual({ w: 1536, h: 1536 })
    expect(scaleDimensionsToTier(1000, 1000, '3k')).toEqual({ w: 3072, h: 3072 })
  })

  it('按建议上限贴近比例时保持横竖方向', () => {
    expect(clampRatioToMaxAspect(12, 3, 3)).toEqual({ w: 3, h: 1 })
    expect(clampRatioToMaxAspect(1, 5, 3)).toEqual({ w: 1, h: 3 })
  })
})
