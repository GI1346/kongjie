import { describe, expect, it } from 'vitest'
import { extraImageQualities, imageParamsFor } from './imageParams'

/**
 * **图片模型各自的参数能力**（用户 2026-10-03：
 * 「把图片生成节点里每个模型具体有哪些配置单独设置，不要通用设置，去官方文档找一下」）。
 *
 * 每一条的出处都写在 `imageParams.ts` 的注释里。而**面板摆哪几段**由用户 2026-10-03
 * 给的两张参考面板（图一 GPT、图二 香蕉）拍板 —— 那两张就是「用户要看到什么」。
 */
describe('imageParamsFor · 图片模型各自的参数能力', () => {
  it('65535 扩展画质不重定义尺寸和张数，也不扩展其他站点和模型', () => {
    const task = { protocol: '65536-task' }
    for (const model of [
      'gpt-image-2.5', 'gpt-image-2.5-auto', 'gpt-image-2.6-eco', 'gpt-image-2.6-eco2',
      'gpt-image-2.5-flare-auto', 'gpt-image-2.5-flare-eco',
      'gpt-image-2.5-sunburst-auto', 'gpt-image-2.5-sunburst-eco',
      'gpt-image-2.6-flare-eco', 'gpt-image-2.6-sunburst-eco',
    ]) {
      expect(extraImageQualities(model, task)).toEqual(['auto', 'low', 'medium', 'high', 'xhigh', 'max'])
      expect(imageParamsFor(model, task)).toBeUndefined()
      expect(extraImageQualities(model, { protocol: 'soonstudio' })).toBeUndefined()
      expect(extraImageQualities(model, { protocol: 'openai' })).toBeUndefined()
    }
    for (const model of ['gpt-image-2', 'gpt-image-2.5-1k', 'gpt-image-2.6-native', 'gpt-image-2.6-eco3',
      'gpt-image-2.6-flare', 'gpt-image-2.5-sunburst', 'gpt-image-2.5-1k-eco', 'gpt-image-2.6-flare-eco-extra']) {
      expect(extraImageQualities(model, task)).toBeUndefined()
    }
  })
  it('★★ Agnes Image 2.0 / 2.1 / 2.5 Flash 统一为**档位**方言：1K–4K（含 3K）+ 8 档画幅', () => {
    for (const model of ['agnes-image-2.0-flash', 'agnes-image-2.1-flash', 'agnes-image-2.5-flash']) {
      const spec = imageParamsFor(model)
      expect(spec?.dialect).toBe('tier')
      expect(spec?.sizes).toEqual(['1K', '2K', '3K', '4K'])
      expect(spec?.ratios).toEqual([
        '1:1',
        '3:4',
        '4:3',
        '16:9',
        '9:16',
        '2:3',
        '3:2',
        '21:9',
      ])
      expect(spec?.qualities).toEqual([])
      expect(spec?.backgrounds).toEqual([])
    }
  })

  it('★ 前端显示名与上游 ID 都能查到同一份规格', () => {
    expect(imageParamsFor('Agnes Image 2.5 Flash')?.sizes).toEqual(
      imageParamsFor('agnes-image-2.5-flash')?.sizes,
    )
  })

  /**
   * 认不出来的模型**故意没有规格**（参数以渠道上报为准，不凭猜写死）。
   *
   * ⚠️ Midjourney 2026-10-03 起**有**规格了（用户：「mj 的参数好像没有改，参考图一改一下」），
   * 不再是这一档的例子 —— 见本文件末尾那条。
   */
  it('认不出来的模型故意没有规格（参数以渠道上报为准，不凭猜写死）', () => {
    expect(imageParamsFor('')).toBeUndefined()
    expect(imageParamsFor('某站的私有图片模型')).toBeUndefined()
  })

  /**
   * ★★ **生成数量对每个图片模型统一**（用户 2026-10-03：「数量这个我需要每个模型统一一下，
   * 不能有些有，有些没有」）。
   *
   * 这是**用户口径压过接口口径**的一处：Agnes 图片文档里没有 `n`，
   * 但用户在面板上要求「每个模型都有 1 / 2 / 4」，所以规格里统一给上 ——
   * 面板不再出现「这个模型有数量、那个模型没有」的漂移。
   */
  it('★★ 所有图片模型都有同一组生成数量（1 / 2 / 4）', () => {
    const names = [
      'agnes-image-2.0-flash',
      'agnes-image-2.1-flash',
      'agnes-image-2.5-flash',
      'GPT Image 2',
      'GPT Image 2.5 Flare',
      'Nano Banana Pro',
      'Nano Banana 2.1',
      'Nano Banana 2',
    ]
    for (const name of names) {
      expect(imageParamsFor(name)?.counts, name).toEqual([1, 2, 4])
    }
  })

  /**
   * **Nano Banana（Gemini 系）**：参数全部来自 Google 官方文档
   * 《图片生成》那张尺寸表 —— 走 **Gemini 原生端点**才生效
   * （`chat` / `images` 路径会把这两个参数吃掉）。
   *
   * ⚠️ **两个模型的比例档数不一样**（2026-10-16 修正）：官方表里
   * `1:4 / 1:8 / 4:1 / 8:1` 四个长条只出现在 2.1 与 3.1 Flash Image 两栏，
   * `3.1 Pro Image` 只有 10 档。此前两个模型共用 14 档那张表 —— 用户当场看出
   * 「香蕉 pro 没有这么多尺寸」。
   *
   * 面板也不再有 `auto` 那一格（用户：「比例不需要有 auto，跟随素材就是 auto 了」）——
   * 「不下发 aspectRatio」这个默认值由传输层兜底（见 `GEMINI_DEFAULT_RATIO`），
   * 不再混进能力表。
   */
  it('★★ Nano Banana Pro / 2.1 / 2：gemini 方言、比例与尺寸档逐模型照官方文档', () => {
    const flashRatios = [
      '1:1',
      '1:4',
      '1:8',
      '2:3',
      '3:2',
      '3:4',
      '4:1',
      '4:3',
      '4:5',
      '5:4',
      '8:1',
      '9:16',
      '16:9',
      '21:9',
    ]
    const proRatios = flashRatios.filter((r) => !['1:4', '1:8', '4:1', '8:1'].includes(r))
    for (const name of ['Nano Banana Pro', 'gemini-3-pro-image']) {
      const spec = imageParamsFor(name)
      expect(spec?.dialect).toBe('gemini')
      expect(spec?.ratios).toEqual(proRatios)
      expect(spec?.ratios).toHaveLength(10)
      /** 官方：「512 像素 (0.5K) 仅限 Gemini 3.1 Flash Image」 ⇒ Pro 只有 1K/2K/4K */
      expect(spec?.sizes).toEqual(['1K', '2K', '4K'])
    }
    for (const name of ['Nano Banana 2', 'gemini-3.1-flash-image']) {
      const spec = imageParamsFor(name)
      expect(spec?.dialect).toBe('gemini')
      expect(spec?.sizes).toEqual(['512', '1K', '2K', '4K'])
      expect(spec?.qualities).toEqual([])
      expect(spec?.ratios).toEqual(flashRatios)
      expect(spec?.ratios).toHaveLength(14)
    }
    for (const name of ['Nano Banana 2.1', 'gemini-nano-banana-2.1']) {
      const spec = imageParamsFor(name)
      expect(spec?.dialect).toBe('gemini')
      expect(spec?.sizes).toEqual(['1K', '2K', '4K'])
      expect(spec?.qualities).toEqual([])
      expect(spec?.ratios).toEqual(flashRatios)
      expect(spec?.ratios).toHaveLength(14)
      expect(spec?.ratios).not.toContain('auto')
      expect(spec?.sizes).not.toContain('512')
    }
    /** 两个模型都不该再有 `auto` 那一格 */
    expect(imageParamsFor('Nano Banana Pro')?.ratios).not.toContain('auto')
    expect(imageParamsFor('Nano Banana 2')?.ratios).not.toContain('auto')
  })

  it('★ 同一族的变体 ID（-2k / -4k / -preview）按前缀归一到同一份 gemini 规格', () => {
    for (const name of [
      'nano-banana-pro',
      'nano-banana-pro-2k',
      'gemini-3-pro-image-2k',
      'gemini-3-pro-image-4k',
      'gemini-nano-banana-2.1-preview',
      'gemini-3.1-flash-image-preview',
    ]) {
      expect(imageParamsFor(name)?.dialect).toBe('gemini')
    }
  })

  it('★★ gemini-nano-banana-3 及其常见变体：gemini 方言、1K/2K/4K/8K（默认 2K）、14 档比例、14 张参考图、单次 n=1、支持光栅与 SVG 分层', () => {
    const variants = ['gemini-nano-banana-3', 'Gemini-Nano-Banana-3', 'nano-banana-3', 'nano_banana_3', 'nanobanana-3', 'NanoBanana3', 'gemini-nano-banana-3-preview', 'Nano Banana 3']
    for (const name of variants) {
      const spec = imageParamsFor(name)
      expect(spec?.dialect, name).toBe('gemini')
      expect(spec?.sizes).toEqual(['1K', '2K', '4K', '8K'])
      expect(spec?.defaultSize).toBe('2K')
      expect(spec?.ratios).toEqual(['1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9'])
      expect(spec?.maxReferenceImages).toBe(14)
      expect(spec?.maxPerRequest).toBe(1)
      expect(spec?.supportsLayering).toBe(true)
      expect(spec?.supportsRasterLayer).toBe(true)
      expect(spec?.supportsSvgLayer).toBe(true)
    }
    /** 不影响既有 2 / 2.1 规则，也不误吞 3.x 之类的其他编号 */
    expect(imageParamsFor('gemini-nano-banana-2.1')?.maxReferenceImages).toBe(0)
    expect(imageParamsFor('gemini-nano-banana-2.1')?.maxPerRequest).toBeUndefined()
    expect(imageParamsFor('nano-banana-30')).toBeUndefined()
    expect(imageParamsFor('nano-banana-3.5')).toBeUndefined()
  })

  it('★★ seedream-5-5（Seedream 5.5）：1.5K/2K/3K、8 档比例精确像素映射且禁止分层', () => {
    for (const name of ['seedream-5-5', 'Seedream 5.5', 'seedream-5.5']) {
      const spec = imageParamsFor(name, { protocol: '65536-task', baseUrl: 'https://task.65536.space' })
      expect(spec?.sizes, name).toEqual(['1.5K', '2K', '3K'])
      expect(spec?.sizes).not.toContain('1K')
      expect(spec?.sizes).not.toContain('4K')
      expect(spec?.sizes).not.toContain('8K')
      expect(spec?.ratios).toEqual(['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '21:9'])
      expect(spec?.supportsLayering).toBe(false)
      expect(spec?.supportsRasterLayer).toBe(false)
      expect(spec?.supportsSvgLayer).toBe(false)
      expect(spec?.exactPixelsByTier?.['1.5K']).toEqual({
        '1:1': '1536x1536',
        '4:3': '1728x1296',
        '3:4': '1296x1728',
        '16:9': '1920x1080',
        '9:16': '1080x1920',
        '3:2': '1872x1248',
        '2:3': '1248x1872',
        '21:9': '2268x972',
      })
      expect(spec?.exactPixelsByTier?.['2K']?.['1:1']).toBe('2048x2048')
    }
  })

  /**
   * ★★ **GPT Image 三档 = 用户图一那份面板**（用户 2026-10-03：
   * 「我不想用具体的像素标志，我想要比例那种档位，和香蕉模型一样那种……而且我还想要
   * 画质那种档位，把 GPT 的，需要加上背景这个参数」）。
   *
   * 于是 GPT 的不再是「官方 size 四选一」，而是：
   * 画质（逐模型：2 是低/中/高，2.5 另有超高/极致）→ 清晰度（1K/2K/4K）→ 背景（默认/透明底）
   * → 比例（13 档）→ 生成数量。发请求时把「比例 × 清晰度」换算成 OpenAI 认的像素 `size`。
   */
  it('★★ GPT Image 三档：比例 13 档 + 清晰度 1K/2K/4K + 逐模型画质 + 两档背景', () => {
    for (const name of ['GPT Image 2', 'GPT Image 2.5 Flare', 'GPT Image 2.5 Sunburst']) {
      const spec = imageParamsFor(name)
      expect(spec?.dialect).toBe('openai-images')
      expect(spec?.sizes).toEqual(['1K', '2K', '4K'])
      expect(spec?.ratios).toHaveLength(13)
      expect(spec?.ratios).toContain('21:9')
      expect(spec?.ratios).toContain('9:21')
      /**
       * 画质**逐模型**（官方 `CreateImageRequest.quality` 原文：「The GPT image models
       * support `low`, `medium`, and `high`. `gpt-image-2.5-sunburst` and
       * `gpt-image-2.5-flare` … also support `xhigh` and `max`」）：
       * `gpt-image-2` 三档，2.5 那两档五档。`auto` 两边都不摆（语义 = 不下发）。
       */
      expect(spec?.qualities).toEqual(
        name === 'GPT Image 2'
          ? ['low', 'medium', 'high']
          : ['low', 'medium', 'high', 'xhigh', 'max'],
      )
      /**
       * 背景 2026-10-15 起**只剩两档**（用户：「背景不需要三个了，直接就两个，默认和透明底」）
       * —— `opaque`（原「保留背景」）已从能力表里拿掉。
       */
      expect(spec?.backgrounds).toEqual(['auto', 'transparent'])
      expect(spec?.counts).toEqual([1, 2, 4])
    }
    // 上游 ID 与显示名查到同一份
    expect(imageParamsFor('gpt-image-2.5-flare')?.qualities).toEqual(
      imageParamsFor('GPT Image 2.5 Flare')?.qualities,
    )
  })

  /**
   * ★★ **Midjourney 只有三段**（用户 2026-10-03：「mj 的参数好像没有改，参考图一改一下」）。
   *
   * 图一那份面板就是这三段：分辨率（只有「自适应」）/ 比例（七格）/ 生成数量。
   * 所以这里**没有** `qualities` 与 `backgrounds` —— 那是 OpenAI 那几档才有的东西，
   * 摆到 MJ 上就是点了没用的死格子。它独有的风格参数走**另一枚「高级设置」**，
   * 见 `mjParams.test.ts`。
   */
  it('★★ Midjourney：三段 —— 分辨率只有自适应 / 比例七档 / 数量 1·2·4，没有画质与背景', () => {
    for (const name of ['Midjourney', 'midjourney']) {
      const spec = imageParamsFor(name)
      expect(spec?.dialect).toBe('midjourney')
      expect(spec?.sizes).toEqual(['auto'])
      expect(spec?.ratios).toEqual(['1:1', '9:16', '16:9', '3:4', '4:3', '3:2', '2:3'])
      expect(spec?.qualities).toEqual([])
      expect(spec?.backgrounds).toEqual([])
      expect(spec?.counts).toEqual([1, 2, 4])
    }
  })

  it('★★ SoonStudio 8 款绘图模型规格矩阵与 65535 4 款模型隔离', () => {
    const soon = { protocol: 'soonstudio' }
    const s26 = imageParamsFor('gpt-image-2.6-flare', soon)
    expect(s26?.sizes).toEqual(['1K', '2K', '4K'])
    expect(s26?.ratios).toContain('auto')
    expect(s26?.ratios).not.toContain('5:4')
    expect(s26?.qualities).toEqual(['auto', 'low', 'medium', 'high', 'xhigh', 'max'])
    expect(s26?.maxPerRequest).toBe(10)
    expect(s26?.maxReferenceImages).toBe(16)

    const s261k = imageParamsFor('gpt-image-2.6-1k', soon)
    expect(s261k?.sizes).toEqual(['1K'])
    expect(s261k?.qualities).toEqual(['auto', 'low'])
    expect(s261k?.maxPerRequest).toBe(1)
    expect(s261k?.maxReferenceImages).toBe(16)

    const s251k = imageParamsFor('gpt-image-2.5-1k', soon)
    expect(s251k?.sizes).toEqual(['1K'])
    expect(s251k?.qualities).toEqual(['auto', 'low', 'medium', 'high'])
    expect(s251k?.maxPerRequest).toBe(4)
    expect(s251k?.maxReferenceImages).toBe(5)

    const sb3 = imageParamsFor('gemini-nano-banana-3', soon)
    expect(sb3?.ratios).toHaveLength(10)
    expect(sb3?.ratios).not.toContain('1:4')
    expect(sb3?.maxPerRequest).toBe(1)
    expect(sb3?.maxReferenceImages).toBe(14)
    expect(sb3?.maxReferenceImageBytes).toBe(35 * 1024 * 1024)

    const sb21 = imageParamsFor('gemini-nano-banana-2.1', soon)
    expect(sb21?.ratios[0]).toBe('auto')
    expect(sb21?.ratios).toHaveLength(11)
    expect(sb21?.ratios).not.toContain('8:1')
    expect(sb21?.maxReferenceImages).toBe(14)

    const s65 = { protocol: '65536-task', baseUrl: 'https://my.65535.space' }
    expect(imageParamsFor('gemini-3-pro-image', s65)).toMatchObject({
      thinkingLevels: ['high'],
      defaultThinkingLevel: 'high',
      backgrounds: [],
    })
    expect(imageParamsFor('gemini-3.1-flash-image', s65)).toMatchObject({
      thinkingLevels: ['minimal', 'high'],
      defaultThinkingLevel: 'minimal',
      backgrounds: [],
    })
    expect(imageParamsFor('gemini-nano-banana-2.1', s65)).toMatchObject({
      thinkingLevels: ['minimal', 'medium', 'high'],
      defaultThinkingLevel: 'medium',
      backgrounds: [],
    })
    expect(imageParamsFor('gemini-nano-banana-3', s65)).toMatchObject({
      thinkingLevels: ['minimal', 'medium', 'high'],
      defaultThinkingLevel: 'medium',
      backgrounds: ['auto', 'transparent'],
    })
    // 非 65535 渠道不暴露思考预算与 banana-3 透明底
    expect(imageParamsFor('gemini-nano-banana-3', soon)?.thinkingLevels).toBeUndefined()
    expect(imageParamsFor('gemini-nano-banana-3', soon)?.backgrounds).toEqual([])
  })
})
