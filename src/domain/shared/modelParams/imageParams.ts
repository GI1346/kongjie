/**
 * **图片模型各自的参数能力**（用户 2026-10-03：
 * 「把图片生成节点和视频生成节点的模型具体每个模型有哪些配置单独设置，不要通用设置，
 *   去官方文档找一下」）。
 *
 * 值域来源写死在这里，**每条都标出处**：
 *
 * - Agnes Image 2.0 Flash / 2.1 Flash / 2.5 Flash：官方文档
 *   `wiki.agnes-ai.com/en/docs/agnes-image-{20,21,25}-flash`（2026-10-03 实读）。
 *   三者的差别是**真差别**，不是文案差别：
 *   · 2.0 的 `size` 是**像素**（`1024x768` 这种），**没有 `ratio`**；
 *   · 2.1 / 2.5 的 `size` 是**档位**（`1K`/`2K`/`3K`/`4K`），画幅由 `ratio` 给（8 档）。
 *   · 三家都**没有** `n`（张数）与 `quality` 这两个参数 —— 面板上摆出来就是死格子。
 *   · 参考图（`image[]`）都支持「公网 URL **或 Data URI Base64**」，2.1 / 2.5 最多 8 张
 *     （文档只对视频写了 8/5 的上限；图片这边给 4，与渠道层 `MAX_IMAGE_INPUTS` 对齐）。
 *
 * 非 Agnes 的固定显示名（对账 #118 / #119 / #129）：
 * - **Comfy-gpt 的三个 GPT Image 档**：`size` 必须是 `WxH`（档位字符串会被拒）、
 *   `quality` 按官方规范逐模型给（`gpt-image-2` 三档；2.5 那两档另有 `xhigh`/`max`）；
 *   面板给的是**比例 × 清晰度**，
 *   发请求时换算成像素（用户 2026-10-03 图一）；
 * - **Nano Banana Pro / 2**：比例按官方表的**各自栏位**（Pro 10 档、2 及 3.1 Flash 14 档）
 *   + `image_size`，且必须走 **Gemini 原生端点**（`/chat/completions` 会把这两个参数吃掉）；
 * - **Midjourney**（2026-10-03 用户两张参考图）：**只有三段** —— 分辨率（只有「自适应」）、
 *   比例（七档）、生成数量；它独有的风格参数（`--stylize` 等）在另一枚「高级设置」里，
 *   见 `mjParams.ts`。⚠️ 它的值域**不是从官网页面上读的**（三个域名都回 403），
 *   是公开的官方参数表，出处的不确定性写在那份文件里。
 *
 * 认不出来的模型**仍然没有规格**（按渠道上报的能力渲染）—— 凭空按第三方文档写一套
 * 等于把「猜的档位」钉进代码，那正是这个项目反复踩过的坑。
 */
export type ImageThinkingLevel = 'minimal' | 'medium' | 'high'
export type ImageOutputMode = 'standard' | 'raster_layer' | 'svg_layer'

export const RASTER_LAYER_PROMPT_PREFIX =
  '将画面拆成多张独立的光栅图层，按从后往前的顺序逐张输出。第一张为移除前景并补全遮挡区域的不透明背景，再将不同主体、装饰元素与文字分别输出为透明底图层。'

export const SVG_LAYER_PROMPT_PREFIX =
  '将画面制作成分层 SVG，保持构图，将背景、主体和文字分别放入独立的命名组，文字尽可能使用可编辑的 text 元素。'

const RASTER_LAYER_HINT_RE =
  /(?:光栅图层|分层\s*png|透明底图层|拆成多张.*图层|layer\s*0|raster[\s_-]*layer)/i
const SVG_LAYER_HINT_RE =
  /(?:分层\s*svg|svg\s*分层|svg_layering|命名组.*svg|可编辑.*text|layered\s*svg)/i

export function applyOutputModePrompt(prompt: string, outputMode?: ImageOutputMode): string {
  const raw = String(prompt ?? '')
  if (outputMode === 'raster_layer') {
    if (RASTER_LAYER_HINT_RE.test(raw)) return raw
    return raw.trim() ? `${RASTER_LAYER_PROMPT_PREFIX}\n\n${raw}` : RASTER_LAYER_PROMPT_PREFIX
  }
  if (outputMode === 'svg_layer') {
    if (SVG_LAYER_HINT_RE.test(raw)) return raw
    return raw.trim() ? `${SVG_LAYER_PROMPT_PREFIX}\n\n${raw}` : SVG_LAYER_PROMPT_PREFIX
  }
  return raw
}

export function resolveSupportedOutputMode(
  spec: Pick<ImageParamSpec, 'supportsLayering' | 'supportsRasterLayer' | 'supportsSvgLayer'> | null | undefined,
  raw: unknown,
): ImageOutputMode {
  if (spec?.supportsLayering === false) return 'standard'
  const mode = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (mode === 'raster_layer' && spec?.supportsRasterLayer) return 'raster_layer'
  if (mode === 'svg_layer' && spec?.supportsSvgLayer) return 'svg_layer'
  return 'standard'
}

export function exactPixelsForTierRatio(
  spec: Pick<ImageParamSpec, 'exactPixelsByTier'> | null | undefined,
  tier: string,
  ratio: string,
): string | undefined {
  if (!spec?.exactPixelsByTier) return undefined
  const key = tier.trim().toUpperCase()
  const entry = Object.entries(spec.exactPixelsByTier).find(([k]) => k.toUpperCase() === key)?.[1]
  return entry?.[ratio.trim()]
}

export interface ImageParamContext {
  protocol?: string
  providerId?: string
  baseUrl?: string
}

export interface ImageParamSpec {
  /**
   * **清晰度档**（用户 2026-10-03 图一/图二那份：`1K` / `2K` / `4K`）。
   * `pixel` 方言的模型（Agnes Image 2.0）这里是它唯一认的像素尺寸。
   */
  sizes: readonly string[]
  /**
   * **比例档**（**空数组 = 该模型不用 ratio**，面板上这一段不摆）。
   * 图一/图二那份含 `1:2 / 2:1 / 5:4 / 4:5 / 9:21` 这些窄档，
   * 香蕉那份按官方表逐模型给（Pro 10 档、2 及 3.1 Flash 14 档）。
   *
   * ⚠️ 2026-10-16：香蕉那份的 `auto`（自适应）**已从表里撤下**（用户：「比例不需要有 auto，
   * 跟随素材就是 auto 了」）—— 它只活在传输层的默认值里（`GEMINI_DEFAULT_RATIO`）。
   */
  ratios: readonly string[]
  /**
   * **画质档**（**逐模型**，不是「GPT 那几档共用一份」）：
   * `gpt-image-2` 是 `low / medium / high`，2.5 那两档再加 `xhigh` / `max`
   * —— 依据是官方规范的原文（见 `OPENAI_IMAGE_QUALITIES` 的说明）。
   * 面板只负责换中文标签（2026-10-15 起不再带「画质」后缀）。
   */
  qualities: readonly string[]
  /**
   * **背景档**（用户 2026-10-15：只剩两格 —— 默认 / 透明底）。
   *
   * 取 OpenAI 官方的 `background` 枚举；模型不支持时留空 ⇒ 面板不摆这一段。
   */
  backgrounds: readonly string[]
  /**
   * **生成数量**：用户 2026-10-03「数量这个我需要每个模型统一一下，不能有些有，有些没有」
   * ⇒ **所有图片模型都是 1 / 2 / 4**，面板那一段一律存在。
   */
  counts: readonly number[]
  /** 参考图上限（0 = 不支持参考图） */
  maxReferenceImages: number
  /**
   * 尺寸方言（三种，都是**实测/文档**出来的，不是猜的）：
   * - `tier`：`size` 给档位（`1K`/`2K`…）+ `ratio` —— Agnes Image 2.1 / 2.5；
   * - `pixel`：`size` 直接给像素，**没有** `ratio` —— Agnes Image 2.0 Flash；
   * - `openai-images`：**OpenAI 官方 Images API** 那套 —— `size`（`auto` 或三个像素尺寸）
   *   + `quality`（六档）+ `n`，见下面的 `OPENAI_IMAGE_*`。
   * - `chat`：**根本不走 `/images/generations`**，要走 `/chat/completions`，
   *   图在回复正文里以 markdown 链接返回。
   * - `gemini`：走**Gemini 原生端点** `/v1beta/models/<id>:generateContent`，
   *   官方参数 `imageConfig: { aspectRatio, imageSize }` 才生效 ——
   *   2026-10-03 实测：`1:1 + 2K` → 2048×2048、`21:9 + 2K` → 3168×1344，
   *   与官方尺寸表逐字对上；而同一模型的 chat / images 路径**把这两个参数吃掉了**
   *   （三次请求都回同一张 1408×768）。
   * - `midjourney`：**Midjourney 自己的那一套** —— 尺寸档在它这里没有意义
   *   （面板只给一档「自适应」= 不下发），画幅走官方 `--ar`；它真正独有的风格参数
   *   （`--stylize` / `--weird` / `--chaos` / `--p`）单独一张表，见 `mjParams.ts`。
   */
  dialect: 'tier' | 'pixel' | 'openai-images' | 'chat' | 'gemini' | 'midjourney'
  /** 未选清晰度时传输层下发的默认档（缺省 = `sizes[0]`） */
  defaultSize?: string
  /** 单次 API 请求允许的 `n` 上限（缺省 = 不额外限制；多张由画布并发多次 n=1） */
  maxPerRequest?: number
  /** 单张参考图允许的最大字节数（缺省 = 不额外拦截） */
  maxReferenceImageBytes?: number
  /** 支持的思考预算档位（仅声明支持的站点/模型展示并下发） */
  thinkingLevels?: readonly ImageThinkingLevel[]
  /** 思考预算默认档位 */
  defaultThinkingLevel?: ImageThinkingLevel
  /** 是否支持思考过程回传开关（includeThoughts / include_thoughts） */
  supportsIncludeThoughts?: boolean
  /** 是否支持分层输出（显式 false 表示不支持任何分层） */
  supportsLayering?: boolean
  /** 是否支持光栅分层 PNG 输出 */
  supportsRasterLayer?: boolean
  /** 是否支持 SVG 分层输出 */
  supportsSvgLayer?: boolean
  /** 按清晰度档位与比例声明的精确像素尺寸映射（如 Seedream 5.5 1.5K/2K/3K） */
  exactPixelsByTier?: Readonly<Record<string, Readonly<Record<string, string>>>>
}

/** Agnes 2.1 / 2.5 支持的 8 档画幅（官方尺寸表逐行都在） */
const AGNES_IMAGE_RATIOS = [
  '1:1',
  '3:4',
  '4:3',
  '16:9',
  '9:16',
  '2:3',
  '3:2',
  '21:9',
] as const

const AGNES_IMAGE_TIERS = ['1K', '2K', '3K', '4K'] as const

/** Seedream 5.5（`seedream-5-5`）支持的 8 档比例与 1.5K/2K/3K 精确像素映射 */
const SEEDREAM_55_RATIOS = [
  '1:1',
  '4:3',
  '3:4',
  '16:9',
  '9:16',
  '3:2',
  '2:3',
  '21:9',
] as const

const SEEDREAM_55_TIERS = ['1.5K', '2K', '3K'] as const

const SEEDREAM_55_EXACT_PIXELS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  '1.5K': {
    '1:1': '1536x1536',
    '4:3': '1728x1296',
    '3:4': '1296x1728',
    '16:9': '1920x1080',
    '9:16': '1080x1920',
    '3:2': '1872x1248',
    '2:3': '1248x1872',
    '21:9': '2268x972',
  },
  '2K': {
    '1:1': '2048x2048',
    '4:3': '2304x1728',
    '3:4': '1728x2304',
    '16:9': '2560x1440',
    '9:16': '1440x2560',
    '3:2': '2496x1664',
    '2:3': '1664x2496',
    '21:9': '3024x1296',
  },
  '3K': {
    '1:1': '3072x3072',
    '4:3': '3456x2592',
    '3:4': '2592x3456',
    '16:9': '3840x2160',
    '9:16': '2160x3840',
    '3:2': '3744x2496',
    '2:3': '2496x3744',
    '21:9': '4536x1944',
  },
}

/**
 * **Gemini 图像的官方宽高比 —— 两个模型不是同一张表**（2026-10-16 修正）。
 *
 * 官方《图片生成》那张表把每个模型单列：`3.1 Pro Image`（Nano Banana Pro）一栏是
 * **10 档**，`Nano Banana 2.1` 与 `3.1 Flash Image` 两栏才是 **14 档** ——
 * 多出来的 `1:4 / 1:8 / 4:1 / 8:1` 四个长条**只有后两者支持**。
 *
 * 用户 2026-10-16：「香蕉 pro 没有这么多尺寸」。此前两个模型共用 14 档那张表，
 * 于是 Pro 的面板上多摆了四格它不认的比例 —— 点下去要么被模型忽略、要么悄悄回 1:1，
 * 正是本项目最忌讳的「摆着好看、按了没用」。
 */
const GEMINI_FLASH_RATIOS = [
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
] as const

/** `3.1 Pro Image` 及 SoonStudio Nano Banana 的 10 档常规比例（不含 `1:4 / 1:8 / 4:1 / 8:1`） */
const GEMINI_PRO_RATIOS = [
  '1:1',
  '2:3',
  '3:2',
  '3:4',
  '4:3',
  '4:5',
  '5:4',
  '9:16',
  '16:9',
  '21:9',
] as const

/** SoonStudio `gemini-nano-banana-2.1`：`auto` + 10 档常规比例 */
const SOONSTUDIO_BANANA_21_RATIOS = ['auto', ...GEMINI_PRO_RATIOS] as const

/** SoonStudio `gemini-nano-banana-3` 单张参考图字节上限（35MB） */
export const SOONSTUDIO_BANANA_3_MAX_REF_BYTES = 35 * 1024 * 1024

/**
 * **GPT Image 的面板档位**（用户 2026-10-03 图一）：
 *
 * - 比例：**13 档**（`1:1 / 1:2 / 2:1 / 9:16 / 16:9 / 3:4 / 4:3 / 3:2 / 2:3 / 5:4 / 4:5 / 21:9 / 9:21`）
 *   —— 用户原话「我不想用具体的像素标志，我想要比例那种档位」；
 * - 清晰度：`1K / 2K / 4K`（与香蕉一致），发请求时按 `比例 × 清晰度` 换算成像素 `size`
 *   （OpenAI 的 `size` 只认像素，官方规范里 `auto`/`1024x1024`/`1536x1024`/`1024x1536`）；
 *   **面板上还多一格「自定义」**（用户 2026-10-15）—— 直接填 `宽x高`，见 `customImageSize`；
 * - 画质：`low / medium / high / xhigh / max`（OpenAI 官方枚举，面板显示成
 *   低 / 标准 / 高 / 超高 / 极致）；
 * - 背景：`auto / transparent`（OpenAI 官方 `background` 枚举的子集，
 *   面板显示成 默认 / 透明底）。
 *
 * ⚠️ 这里列的是**能力表**，`自定义` 那种哨兵值**不在其中**：它是面板上的入口，
 * 不是接口枚举 —— 写进来会让「有哪些合法档位」这件事变得说不清。
 */
const OPENAI_IMAGE_RATIOS = [
  '1:1',
  '1:2',
  '2:1',
  '9:16',
  '16:9',
  '3:4',
  '4:3',
  '3:2',
  '2:3',
  '5:4',
  '4:5',
  '21:9',
  '9:21',
] as const
/** `gpt-image-2.6-flare` / `gpt-image-2.6-sunburst` 支持的比例（含 `auto`，不含 `5:4/4:5`） */
const OPENAI_IMAGE_26_RATIOS = [
  'auto',
  '1:1',
  '3:2',
  '2:3',
  '4:3',
  '3:4',
  '16:9',
  '9:16',
  '2:1',
  '1:2',
  '21:9',
  '9:21',
] as const
/** `gpt-image-2.6-1k` 支持的 11 档比例 */
const OPENAI_IMAGE_26_1K_RATIOS = [
  '1:1',
  '3:2',
  '2:3',
  '4:3',
  '3:4',
  '5:4',
  '4:5',
  '16:9',
  '9:16',
  '21:9',
  '9:21',
] as const
const OPENAI_IMAGE_QUALITIES = ['low', 'medium', 'high'] as const
/** 2.5 那两档多出来的两级（官方原文见上） */
const OPENAI_IMAGE_QUALITIES_25 = [...OPENAI_IMAGE_QUALITIES, 'xhigh', 'max'] as const
const OPENAI_IMAGE_QUALITIES_WITH_AUTO = ['auto', ...OPENAI_IMAGE_QUALITIES] as const
const OPENAI_IMAGE_QUALITIES_25_WITH_AUTO = ['auto', ...OPENAI_IMAGE_QUALITIES_25] as const
const OPENAI_IMAGE_QUALITIES_26_1K = ['auto', 'low'] as const
/**
 * 背景 **只有两档**（用户 2026-10-15：「背景不需要三个了，直接就两个，默认和透明底」）。
 *
 * 原先三档是照 OpenAI 官方 `background` 枚举抄的（`auto / opaque / transparent`）。
 * 砍掉 `opaque` 的原因是它在中转站上**基本读不出差别**：模型本来就不会替你把
 * 已有背景抠掉，「保留背景」与「默认」在出图上几乎同一条路径，摆着只是让人多犹豫一次。
 *
 * ⚠️ 值仍是**接口枚举**，只有文案换中文（`auto` → 默认、`transparent` → 透明底）：
 * 传输层照旧只发它认识的枚举，见 `openaiImages.ts` 里那段背景白名单。
 */
const OPENAI_IMAGE_BACKGROUNDS = ['auto', 'transparent'] as const
const OPENAI_IMAGE_TIERS = ['1K', '2K', '4K'] as const

/** 所有图片模型统一的生成数量（用户 2026-10-03：「数量…每个模型统一一下」） */
const IMAGE_COUNTS = [1, 2, 4] as const

/**
 * **Midjourney 的比例档** —— 取用户 2026-10-03 图一那份面板里的七个。
 *
 * ⚠️ 与官方口径的差别要写明：Midjourney 官方 `--ar` 允许 **1:4 – 4:1** 之间的比例，
 * 而这七个是参考产品（用户指定要照抄的那一版）摆出来的子集。之所以不按官方全开：
 * 用户明确说「参考图一改一下」，图一就是这七格；要放开的话改这一个数组即可。
 */
const MIDJOURNEY_RATIOS = ['1:1', '9:16', '16:9', '3:4', '4:3', '3:2', '2:3'] as const

export const IMAGE_PARAM_SPECS: Record<string, ImageParamSpec> = {
  'agnes-image-2.0-flash': {
    sizes: AGNES_IMAGE_TIERS,
    ratios: AGNES_IMAGE_RATIOS,
    qualities: [],
    backgrounds: [],
    counts: IMAGE_COUNTS,
    maxReferenceImages: 4,
    dialect: 'tier',
  },
  'agnes-image-2.1-flash': {
    sizes: AGNES_IMAGE_TIERS,
    ratios: AGNES_IMAGE_RATIOS,
    qualities: [],
    backgrounds: [],
    counts: IMAGE_COUNTS,
    maxReferenceImages: 4,
    dialect: 'tier',
  },
  'agnes-image-2.5-flash': {
    sizes: AGNES_IMAGE_TIERS,
    ratios: AGNES_IMAGE_RATIOS,
    qualities: [],
    backgrounds: [],
    counts: IMAGE_COUNTS,
    maxReferenceImages: 4,
    dialect: 'tier',
  },
  /**
   * **GPT Image 三档 —— 直接用 OpenAI 官方规范**（用户 2026-10-03：「就走官方的，
   * 你直接看前端是什么模型就去看什么官方的模型就行了」）。
   *
   * 出处：OpenAI 官方 OpenAPI 规范（`openai/openai-openapi` 仓库的 `CreateImageRequest`，
   * 2026-10-03 实读）——
   * - `size`：`auto / 1024x1024 / 1536x1024 / 1024x1536`（`256x256` / `512x512` /
   *   `1792x1024` 在规范里已标为**废弃的老尺寸**，故不摆）；
   *   —— 另外规范明确允许**自定像素**（`WIDTHxHEIGHT`，两边都要能被 16 整除、
   *   长短边比 1:3–3:1、最大 3840×2160），这就是面板上「自定义」那一格的依据，
   *   见 `openaiImages.ts` 的 `customImageSize`；
   * - `quality`：**逐模型** —— `gpt-image-2` 是 `low / medium / high`；
   *   `gpt-image-2.5-flare` / `-sunburst` 另有 `xhigh` / `max`（官方原文见
   *   `OPENAI_IMAGE_QUALITIES` 的说明）；
   * - `n`：**1–10**（面板给 1 / 2 / 4 / 9，都在范围内）。
   */
  'gpt-image-2': {
    sizes: OPENAI_IMAGE_TIERS,
    ratios: OPENAI_IMAGE_RATIOS,
    qualities: OPENAI_IMAGE_QUALITIES,
    backgrounds: OPENAI_IMAGE_BACKGROUNDS,
    counts: IMAGE_COUNTS,
    maxReferenceImages: 4,
    dialect: 'openai-images',
  },
  'gpt-image-2.5-1k': {
    sizes: ['1K'],
    defaultSize: '1K',
    ratios: OPENAI_IMAGE_RATIOS,
    qualities: OPENAI_IMAGE_QUALITIES_WITH_AUTO,
    backgrounds: OPENAI_IMAGE_BACKGROUNDS,
    counts: IMAGE_COUNTS,
    maxPerRequest: 4,
    maxReferenceImages: 5,
    dialect: 'openai-images',
  },
  'gpt-image-2.5-flare': {
    sizes: OPENAI_IMAGE_TIERS,
    ratios: OPENAI_IMAGE_RATIOS,
    qualities: OPENAI_IMAGE_QUALITIES_25,
    backgrounds: OPENAI_IMAGE_BACKGROUNDS,
    counts: IMAGE_COUNTS,
    maxPerRequest: 4,
    maxReferenceImages: 5,
    dialect: 'openai-images',
  },
  'gpt-image-2.5-sunburst': {
    sizes: OPENAI_IMAGE_TIERS,
    ratios: OPENAI_IMAGE_RATIOS,
    qualities: OPENAI_IMAGE_QUALITIES_25,
    backgrounds: OPENAI_IMAGE_BACKGROUNDS,
    counts: IMAGE_COUNTS,
    maxPerRequest: 4,
    maxReferenceImages: 5,
    dialect: 'openai-images',
  },
  'gpt-image-2.6-1k': {
    sizes: ['1K'],
    defaultSize: '1K',
    ratios: OPENAI_IMAGE_26_1K_RATIOS,
    qualities: OPENAI_IMAGE_QUALITIES_26_1K,
    backgrounds: OPENAI_IMAGE_BACKGROUNDS,
    counts: [1],
    maxPerRequest: 1,
    maxReferenceImages: 16,
    dialect: 'openai-images',
  },
  'gpt-image-2.6-flare': {
    sizes: OPENAI_IMAGE_TIERS,
    ratios: OPENAI_IMAGE_26_RATIOS,
    qualities: OPENAI_IMAGE_QUALITIES_25_WITH_AUTO,
    backgrounds: OPENAI_IMAGE_BACKGROUNDS,
    counts: IMAGE_COUNTS,
    maxPerRequest: 10,
    maxReferenceImages: 16,
    dialect: 'openai-images',
  },
  'gpt-image-2.6-sunburst': {
    sizes: OPENAI_IMAGE_TIERS,
    ratios: OPENAI_IMAGE_26_RATIOS,
    qualities: OPENAI_IMAGE_QUALITIES_25_WITH_AUTO,
    backgrounds: OPENAI_IMAGE_BACKGROUNDS,
    counts: IMAGE_COUNTS,
    maxPerRequest: 10,
    maxReferenceImages: 16,
    dialect: 'openai-images',
  },
  /**
   * **Nano Banana Pro（`gemini-3-pro-image`）** —— 参数全部来自 Google 官方文档
   * 《图片生成》（2026-10-16 复读官方尺寸表）：宽高比 **10 档**、
   * `image_size` 支持 `1K / 2K / 4K`（Pro 不含 512）。
   *
   * ⚠️ 那 10 档就是官方表里 `3.1 Pro Image` 一栏（不带 `1:4 / 1:8 / 4:1 / 8:1`）——
   * 见 `GEMINI_PRO_RATIOS` 的说明，别再和 Flash 那份 14 档的表混用。
   *
   * 文档特别注明 **`image_size` 必须大写 K**（小写会被拒）。
   */
  'gemini-3-pro-image': {
    sizes: ['1K', '2K', '4K'],
    ratios: GEMINI_PRO_RATIOS,
    qualities: [],
    backgrounds: [],
    counts: IMAGE_COUNTS,
    maxReferenceImages: 0,
    dialect: 'gemini',
  },
  /**
   * **Nano Banana 2.1（`gemini-nano-banana-2.1`）**：官方图片生成文档
   * 2026-10-17 口径 —— 宽高比 14 档，`1K / 2K / 4K`（不支持 512），
   * 属于 `gemini` 方言，走原生 `generateContent`。
   */
  'gemini-nano-banana-2.1': {
    sizes: ['1K', '2K', '4K'],
    ratios: GEMINI_FLASH_RATIOS,
    qualities: [],
    backgrounds: [],
    counts: IMAGE_COUNTS,
    maxReferenceImages: 0,
    dialect: 'gemini',
  },
  /**
   * **Nano Banana 3（`gemini-nano-banana-3`）**：`gemini` 方言（`aspect_ratio` + `image_size`），
   * `1K / 2K / 4K / 8K`（默认 2K）、完整 14 档比例（含 `4:1 / 1:4 / 8:1 / 1:8`）、
   * 最多 14 张参考图；单次请求固定 `n = 1`（上游拒收 `n > 1`）；支持光栅分层 PNG 与 SVG 分层。
   */
  'gemini-nano-banana-3': {
    sizes: ['1K', '2K', '4K', '8K'],
    defaultSize: '2K',
    ratios: GEMINI_FLASH_RATIOS,
    qualities: [],
    backgrounds: [],
    counts: IMAGE_COUNTS,
    maxReferenceImages: 14,
    maxPerRequest: 1,
    dialect: 'gemini',
    supportsLayering: true,
    supportsRasterLayer: true,
    supportsSvgLayer: true,
  },
  /**
   * **Seedream 5.5（`seedream-5-5`）**：65535「任务专用」新增模型，
   * 清晰度 `1.5K / 2K / 3K`、8 档比例与精确像素映射，不支持分层输出。
   */
  'seedream-5-5': {
    sizes: SEEDREAM_55_TIERS,
    defaultSize: '1.5K',
    ratios: SEEDREAM_55_RATIOS,
    qualities: [],
    backgrounds: [],
    counts: IMAGE_COUNTS,
    maxReferenceImages: 14,
    dialect: 'tier',
    supportsLayering: false,
    supportsRasterLayer: false,
    supportsSvgLayer: false,
    exactPixelsByTier: SEEDREAM_55_EXACT_PIXELS,
  },
  /**
   * **Nano Banana 2（`gemini-3.1-flash-image`）**：同一份官方文档，
   * **宽高比 14 档**（比 Pro 多 `1:4 / 1:8 / 4:1 / 8:1` 四个长条），
   * 且多一档 `512`（「Gemini 3.1 Flash Image 新增了较小的 512 像素 (0.5K) 分辨率」）。
   *
   * `auto` 已从这两个模型的表里撤下（用户 2026-10-16：「比例不需要有 auto，
   * 跟随素材就是 auto 了」）—— 「跟输入图一致」这件事由面板上的**跟随素材**
   * 这一档表达；没有输入图时它本就不出现，而官方默认就是 1:1。
   * 传输层的「不下发 aspectRatio」默认值见 `openaiImages.ts` 的 `GEMINI_DEFAULT_RATIO`。
   */
  'gemini-3.1-flash-image': {
    sizes: ['512', '1K', '2K', '4K'],
    ratios: GEMINI_FLASH_RATIOS,
    qualities: [],
    backgrounds: [],
    counts: IMAGE_COUNTS,
    maxReferenceImages: 0,
    dialect: 'gemini',
  },
  /**
   * **Midjourney**（用户 2026-10-03：「mj 的参数好像没有改，参考图一改一下」）。
   *
   * 图一那份面板只有三段，这里就照着给三段：
   *  · **分辨率**只剩一档「自适应」—— Midjourney 没有尺寸档这种参数，
   *    给「1K/2K/4K」等于摆一排点了没用的格子（`auto` = 不下发任何尺寸字段）；
   *  · **比例**七档（见 `MIDJOURNEY_RATIOS`）；
   *  · **生成数量 1 / 2 / 4** —— 按用户 2026-10-03 的另一条要求，
   *    图片模型的数量**统一**成这一组，不因模型而异。
   *
   * 没有 `qualities` / `backgrounds`：那两段是 OpenAI 那几档才有的东西。
   * 它独有的风格参数（`--stylize` 等）不在这一段里，而是**参数行末尾那枚
   * 「高级设置」**，见 `mjParams.ts`。
   */
  midjourney: {
    sizes: ['auto'],
    ratios: MIDJOURNEY_RATIOS,
    qualities: [],
    backgrounds: [],
    counts: IMAGE_COUNTS,
    maxReferenceImages: 4,
    dialect: 'midjourney',
  },
}

/** 前端显示名 → 上游 ID（只列我们真在用的 Agnes 图片档） */
const ALIASES: Record<string, string> = {
  'Agnes Image 2.0 Flash': 'agnes-image-2.0-flash',
  'Agnes Image 2.1 Flash': 'agnes-image-2.1-flash',
  'Agnes Image 2.5 Flash': 'agnes-image-2.5-flash',
  'GPT Image 2': 'gpt-image-2',
  'GPT Image 2.5 1K': 'gpt-image-2.5-1k',
  'GPT Image 2.5 Flare': 'gpt-image-2.5-flare',
  'GPT Image 2.5 Sunburst': 'gpt-image-2.5-sunburst',
  'GPT Image 2.6 1K': 'gpt-image-2.6-1k',
  'GPT Image 2.6 Flare': 'gpt-image-2.6-flare',
  'GPT Image 2.6 Sunburst': 'gpt-image-2.6-sunburst',
  'Nano Banana Pro': 'gemini-3-pro-image',
  'Nano Banana 2.1': 'gemini-nano-banana-2.1',
  'Nano Banana 3': 'gemini-nano-banana-3',
  'Nano Banana 2': 'gemini-3.1-flash-image',
  'Seedream 5.5': 'seedream-5-5',
  /** 前端显示名 → 上游 ID：中转站那边就叫 `midjourney`（小写） */
  Midjourney: 'midjourney',
}

export function isSoonStudioProvider(context?: ImageParamContext): boolean {
  if (!context) return false
  if (context.protocol?.toLowerCase() === 'soonstudio') return true
  if (context.providerId && /soonstudio/i.test(context.providerId)) return true
  if (context.baseUrl && /(?:^|\/\/|\.)soonstudio\.ai(?:[:/]|$)/i.test(context.baseUrl)) return true
  return false
}

export function is65535Provider(context?: ImageParamContext): boolean {
  if (!context) return false
  const protocol = context.protocol?.toLowerCase() ?? ''
  if (protocol === '65536-task' || protocol === '65536-chat' || protocol === '65535') return true
  if (context.providerId && /6553[56]/i.test(context.providerId)) return true
  if (context.baseUrl && /(?:^|\/\/|\.)6553[56]\.space(?:[:/]|$)/i.test(context.baseUrl)) return true
  return false
}

/** 65535/65536 的 Auto、Eco、Eco2 可带 Flare 或 Sunburst 分组。仅补画质，不改原模型 ID。 */
export function extraImageQualities(model: string, context?: ImageParamContext) {
  if (!is65535Provider(context) || isSoonStudioProvider(context)) return undefined
  return /^gpt-image-2\.[56](?:(?:-flare|-sunburst)?-(?:auto|eco2?))?$/i.test(model.trim())
    ? OPENAI_IMAGE_QUALITIES_25_WITH_AUTO
    : undefined
}

function canonicalImageModelId(model: string): string | undefined {
  const name = String(model ?? '').trim()
  if (!name) return undefined
  if (IMAGE_PARAM_SPECS[name]) return name
  const aliased = ALIASES[name]
  if (aliased && IMAGE_PARAM_SPECS[aliased]) return aliased
  const lower = name.toLowerCase()
  if (IMAGE_PARAM_SPECS[lower]) return lower
  if (/^gemini-3-pro-image/.test(lower)) return 'gemini-3-pro-image'
  if (/^nano-banana-pro(?:-|$)/.test(lower)) return 'gemini-3-pro-image'
  if (/^gemini-nano-banana-2\.1/.test(lower)) return 'gemini-nano-banana-2.1'
  if (/^gemini-3\.1-flash-image/.test(lower)) return 'gemini-3.1-flash-image'
  if (/^(?:gemini[-_ ]?)?nano[-_ ]?banana[-_ ]?3(?:$|[-_ ])/i.test(name)) {
    return 'gemini-nano-banana-3'
  }
  if (/^seedream[-_ ]?5[.-]5(?:$|[-_ ])/i.test(name)) {
    return 'seedream-5-5'
  }
  return undefined
}

const S65535_GEMINI_OVERRIDES: Partial<Record<string, Partial<ImageParamSpec>>> = {
  'gemini-3-pro-image': {
    thinkingLevels: ['high'],
    defaultThinkingLevel: 'high',
    supportsIncludeThoughts: true,
    backgrounds: [],
  },
  'gemini-3.1-flash-image': {
    thinkingLevels: ['minimal', 'high'],
    defaultThinkingLevel: 'minimal',
    supportsIncludeThoughts: true,
    backgrounds: [],
  },
  'gemini-nano-banana-2.1': {
    thinkingLevels: ['minimal', 'medium', 'high'],
    defaultThinkingLevel: 'medium',
    supportsIncludeThoughts: true,
    backgrounds: [],
  },
  'gemini-nano-banana-3': {
    thinkingLevels: ['minimal', 'medium', 'high'],
    defaultThinkingLevel: 'medium',
    supportsIncludeThoughts: true,
    backgrounds: OPENAI_IMAGE_BACKGROUNDS,
  },
}

const SOONSTUDIO_OVERRIDES: Partial<Record<string, Partial<ImageParamSpec>>> = {
  'gpt-image-2.5-flare': {
    qualities: OPENAI_IMAGE_QUALITIES_25_WITH_AUTO,
  },
  'gpt-image-2.5-sunburst': {
    qualities: OPENAI_IMAGE_QUALITIES_25_WITH_AUTO,
  },
  'gemini-nano-banana-3': {
    sizes: ['1K', '2K', '4K'],
    ratios: GEMINI_PRO_RATIOS,
    counts: [1],
    maxPerRequest: 1,
    maxReferenceImages: 14,
    maxReferenceImageBytes: SOONSTUDIO_BANANA_3_MAX_REF_BYTES,
    supportsLayering: false,
    supportsRasterLayer: false,
    supportsSvgLayer: false,
  },
  'gemini-nano-banana-2.1': {
    ratios: SOONSTUDIO_BANANA_21_RATIOS,
    maxReferenceImages: 14,
  },
}

/** 按模型名（及可选站点上下文）取规格；认不出来返回 `undefined` ⇒ 面板退回「按渠道上报的能力渲染」 */
export function imageParamsFor(
  model: string,
  context?: ImageParamContext,
): ImageParamSpec | undefined {
  const canonical = canonicalImageModelId(model)
  if (!canonical) return undefined
  const base = IMAGE_PARAM_SPECS[canonical]
  if (!base) return undefined
  if (isSoonStudioProvider(context)) {
    const patch = SOONSTUDIO_OVERRIDES[canonical]
    return patch ? { ...base, ...patch } : base
  }
  if (is65535Provider(context)) {
    const patch = S65535_GEMINI_OVERRIDES[canonical]
    return patch ? { ...base, ...patch } : base
  }
  return base
}
