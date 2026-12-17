import { customImageSize, ratioOfPixels, pixelResolutionTier } from '../layout/customSize'
import type { GenerationData } from '../model/node'
import { imageParamsFor } from '../layout/imageParams'
import { mjSettingsOf } from '../layout/mjParams'
import { isGenerationSource } from '../model/generationSource'

/**
 * 生成请求的参数集（产品文档 §6.8 第三部分）。
 *
 * 抽出来的直接原因：`generation` / `group` / `batch` 三个规格各抄了一份一模一样的
 * `params` 字面量——三处同步修改的代价，在**视频参数**上立刻兑现了：`GenerationData`
 * 里的 `size` / `durationSec` / `refMode` 声明了很久，但三处 params 都只发图片那四项，
 * 于是这三个字段**没有任何消费者**：面板上摆着的视频参数是纯装饰。这正是本项目
 * 反复踩的那类「假成功」——数据结构接好了，链路却从未真正读过它（同 M6-12 的
 * `inputs` 从未被渠道消费）。
 *
 * 语义：图片与视频是**同一个生成节点的功能类别**（`data.mode`），参数集互不相同，
 * 因此这里按 mode 分支，而不是把两套字段揉在一起发出去（渠道收到 `resolution`
 * 却收到的是视频请求，只会让人猜哪几个字段有效）。
 */
export function generationParams(data: GenerationData): Record<string, unknown> {
  /**
   * 工作流 / AI 应用条目：面板拼好的提交体与实例规格原样下发（别的模型不带这两个字段）。
   * 两种前缀都认（#1127 H1：上一版只认 `workflow:`，应用参数在面板上改了也发不出去）。
   */
  const entryModel = /^(workflow|app):/.test(data.model ?? '')
  const workflow = entryModel
    ? {
        ...(data.workflowNodeInfoList?.length ? { workflow: data.workflowNodeInfoList } : {}),
        ...(data.workflowJson ? { workflowJson: data.workflowJson } : {}),
        ...(data.workflowMediaPolicy ? { workflowMediaPolicy: data.workflowMediaPolicy } : {}),
        ...(data.workflowOptionalMediaIds?.length ? { workflowOptionalMediaIds: data.workflowOptionalMediaIds } : {}),
      }
    : {}
  const instanceType = entryModel && data.workflowInstance === 'plus' ? { instanceType: 'plus' } : {}
  /**
   * 按来源只发**这个来源自己的**参数（对账 #1133 逻辑 3）：
   * 工作流来源不带 API 的比例 / 清晰度（RunningHub 应用会把 `ratio` 填进 `aspectRatio` 节点，
   * 上一版切到条目后残留的 API 比例就这样串进了提交体）；CLI 来源的参数在全局参数模板里，节点不带。
   * 没存来源的老节点保持原样（两份都发），由面板打开时补写来源。
   */
  const source = isGenerationSource(data.source) ? data.source : data.model?.startsWith('workflow:') ? 'workflow' : null
  if (source === 'workflow') return { ...workflow, ...instanceType }
  if (source === 'cli') return {}
  if (data.mode === 'video') {
    return {
      ...workflow,
      ...instanceType,
      ratio: data.ratio ?? null,
      size: data.size ?? null,
      resolution: data.resolution ?? null,
      durationSec: data.durationSec ?? null,
      /** RunningHub 等端点按 `duration` 读时长；OpenAI 兼容视频仍读 `durationSec` */
      duration: data.durationSec ?? null,
      ...(data.channelId === 'web:doubao' || data.model?.startsWith('web:doubao:') ? { background: data.background ?? 'auto' } : {}),
      fps: data.fps ?? null,
      refMode: data.refMode ?? null,
      /** 「生成数量」（图三/图六/图八/图十那排 1/2/4）：适配器据此发 `n` */
      count: data.count ?? null,
      /** 图四/图五那种「视频生成模式」；没设过就不发（渠道自己推断） */
      videoMode: data.videoMode ?? null,
      /** 「生成音频 开启/关闭」：未设置 = 不下发（交给模型默认） */
      generateAudio: data.generateAudio ?? null,
    }
  }
  const pixel = source !== 'web' ? customImageSize(data.resolution) : null
  const imageSpec = imageParamsFor(data.model ?? '')
  return {
    ...workflow,
    ...instanceType,
    count: data.count ?? 1,
    ...(pixel ? { size: pixel } : {}),
    ratio: pixel ? ratioOfPixels(pixel) : data.ratio ?? null,
    // `'auto'` 是「不指定」，不是「1K」——原样下发会让渠道收到一个它不认的档位值。
    resolution: pixel ? pixelResolutionTier(pixel,imageSpec?.sizes) : data.resolution && data.resolution !== 'auto' ? data.resolution : null,
    quality: data.quality ?? null,
    /** 只有超分类任务才有倍率；普通生图不能多一个 `scale: null`。 */
    ...(data.scale ? { scale: data.scale } : {}),
    /** 「背景」：同样地，`auto` = 不指定，不下发 */
    background: data.background && data.background !== 'auto' ? data.background : null,
    ...(data.thinkingLevel ? { thinkingLevel: data.thinkingLevel } : {}),
    ...(typeof data.includeThoughts === 'boolean' ? { includeThoughts: data.includeThoughts } : {}),
    ...(data.outputMode && data.outputMode !== 'standard' ? { outputMode: data.outputMode } : {}),
    /**
     * **Midjourney 独有的风格参数**（用户 2026-10-03 图二那份「高级设置」）。
     *
     * 只在**这个模型就是 Midjourney** 时才带上：那串东西最终会拼成提示词后缀
     * （`--stylize 100`），发给别家模型只会变成正文里莫名其妙的字样。
     * 值已经在这里收进官方区间（`mjSettingsOf`），面板与适配器共用同一套默认值。
     */
    ...(imageParamsFor(data.model ?? '')?.dialect === 'midjourney'
      ? {
          mj: mjSettingsOf({
            stylize: data.mjStylize,
            weird: data.mjWeird,
            chaos: data.mjChaos,
            personalize: data.mjPersonalize,
          }),
        }
      : {}),
  }
}
