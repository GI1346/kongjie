import { channelPollDelay } from './channelPollDelay'
import { readReferenceImage } from './readReferenceImage'
import { fingerprintBytes } from '../../domain/shared/hash'
import {
  audioInputsOf,
  referenceImageInputsOf,
  videoInputsOf,
} from '../../domain/shared/execution/inputs'
import type { ModelCapability } from '../../domain/shared/capability'
import { WORKFLOW_MODEL_PREFIX } from '../../domain/project/workflowParams'
import { asAppError, describeError, errorTextOf } from '../../shared/result'
import { bytesToBase64 } from './base64'
import { prepareModelImageInput } from './chatImageInput'
import { submitAppTask, submitWorkflowTask, uploadWorkflowAsset } from './runninghubWorkflow'
import { fillAppNodeValues, instanceTypeOf, resolveWorkflowMedia, runWorkflowTask } from './runninghubWorkflowRun'
import { latestRunList } from './runninghubWorkflowRunList'
import { rhAccountNote } from './runninghubAccount'
import { describeRhError } from './runninghubErrorText'
import type { NetworkResponse, SafeChannelConfig } from '../ports'
import {
  ChannelError,
  type ChannelAdapter,
  type ChannelDeps,
  type GeneratedAsset,
  type ImageRunRequest,
  type VideoRunRequest,
  type VerifyResult,
} from './types'
import {
  RUNNINGHUB_ENDPOINT_SPECS,
  RUNNINGHUB_MODELS,
  type RunningHubDrivenParam,
  type RunningHubMediaParam,
  type RunningHubModel,
  type RunningHubEndpointSpec,
} from './runninghubEndpoints'

/**
 * RunningHub 适配器（用户第 22 批第 3 条：「RunningHub有两个令牌…他的协议也给我做一下」）。
 *
 * ## 接口依据（不是猜的）
 *
 * 全部照 **RunningHub 官方 CLI**（GitHub `HM-RunningHub/RH_CLI`，2026-10-07 的 main）
 * 的源码逐条核对，脚注即源码文件名：
 *
 * | 用途 | 请求 | 来源 |
 * | --- | --- | --- |
 * | 查余额 / 验 Key | `POST {host}/uc/openapi/accountStatus` body `{apikey}` | `http.py` / `account.py` |
 * | 标准模型提交 | `POST {host}/openapi/v2/{endpoint}` + `Authorization: Bearer {key}` | `model/client.py` |
 * | 轮询 | `POST {host}/openapi/v2/query` body `{taskId}` | `poll.py` |
 * | 标准模型上传（>5MB 才用） | `POST {host}/openapi/v2/media/upload/binary` | `media.py` |
 * | AI 应用列表 | `POST {host}/openapi/v2/aiapp/list` | `app/client.py` |
 * | AI 应用节点 | `GET {host}/api/webapp/apiCallDemo?apiKey=&webappId=` | `app/client.py` |
 * | AI 应用提交 | `POST {host}/task/openapi/ai-app/run` | `app/client.py` |
 * | AI 应用上传 | `POST {host}/task/openapi/upload`（multipart + `apiKey`/`fileType=input`） | `media.py` |
 *
 * ## 一把钥匙，三种结算（2026-11-14 真机更正）
 *
 * 旧结论（2026-10-08）是「币 Key 打 AI 应用、金额 Key 打标准模型 ⇒ 两把钥匙」，
 * **实测推翻了**：同一把 Key 打 `POST /uc/openapi/accountStatus` 回
 * `{apiType:"NORMAL", remainCoins:"84", remainPoint:30.000, remainMoney:null}` ——
 * 金额 / RH 币 / 积分三个池子是**同一个账号的账**，扣哪个由账号类型与 `settleMode` 决定；
 * 任务结果 `usage` 里 `consumeMoney / consumeCoins / chargedPoint` 也是同时回的。
 * 官方文档只区分「消费级-会员 Key」与「企业级-共享/独占 Key」（后者才能调模型 API / LLM），
 * 从来没有"币 Key / 金额 Key"。⇒ 渠道只剩一个令牌槽（见 `domain/project/protocol.ts`）。
 *
 * 结算口径的现场证据：`POST /openapi/v2/query` 的 `usage` =
 * `{taskCostTime, consumeMoney, consumeCoins, thirdPartyConsumeMoney, settleMode, chargedPoint}`。
 *
 * 所以模型 id 分成两拨：**标准模型用显示名**（全能图片PRO / 可灵 v3.0 Pro…，见
 * `runninghubEndpoints.ts`），**AI 应用用 `app:` + 应用 id**（工作流用 `workflow:` + workflowId，
 * 见 `domain/project/workflowParams.ts`）。生成时按前缀分派 —— 这是**打哪个端点**的区别，
 * 与"扣哪本账"无关。
 *
 * ## 模型 / 端点两层（2026-10-08 补）
 *
 * 下拉里的一行是**一个模型**（全能图片PRO / 可灵 v3.0 Pro…），请求却要打到**具体端点**上。
 * 同一个模型有文生 / 图生两个端点，选哪个只看这次带不带参考图 —— 与官方 CLI 的
 * `endpoint_for_choice(choice, has_input_image=…)` 同一口径。
 *
 * 端点的参数规格（必填、默认值、档位可选项、媒体键名与是否多值）**由官方目录生成**：
 * `node scripts/gen-runninghub-models.mjs <RH_CLI>/src/rh_cli/catalog/data/capabilities.json`
 * → `runninghubEndpoints.ts`。建请求体的规则照官方 `model/payload.py` 逐条对齐（见 `buildPayload`）。
 *
 * ## 真机实测（2026-10-08，本机 Key：金额 0 / 币 473）
 *
 * 五条请求打到真实接口，回的都是**服务端自己的话**：
 *  - 文生图 n-pro / 文生视频 v3.1-fast / 可灵（补了必填 `sound`+`duration`）→ `812 企业版余额不足`
 *    ⇒ 端点 id、鉴权、请求体形状都被接受，只差钱；
 *  - 图生图 n-pro/edit（`imageUrls` **数组**）、g-3（**单值**）、g-2（数组）→ 同样 `812`
 *    ⇒ 这次修掉的「单值 / 多值」两种形状**都对**（早先写死发数组，g-3 那条是错的）；
 *  - 图生视频 v3.1-fast → `1007 参数校验`（提示词只有 3 个字，服务端要求 ≥5）——
 *    图片与档位都过了，这条错误由 `describeRhError` 翻成人话。
 *
 * 没有一条是网络 / 鉴权 / 端点不存在 —— 这是当时余额下能拿到的最强验证。
 *
 * ## 2026-11-14 第二轮真机（同一站点，账号已变）
 *
 * `accountStatus` 回 `{apiType:"NORMAL", remainCoins:"84", remainPoint:30.000, remainMoney:null}`
 * ⇒ **金额与积分/币已经合成同一个账号的账**，一把 Key 全通（这正是"两把钥匙"那条旧口径作废的现场证据）。
 * 同轮还实测到三件事实（都只读，没花钱）：
 *  - `GET /proxy/{apiKey}/object_info` 与 `/system_stats` **都能通**（真起了一个 RTX 4090 的
 *    ComfyUI 0.3.27）⇒ 官方"原生 ComfyUI 代理"是可用的，将来工作流/本地 ComfyUI 可能共用一套协议；
 *  - `GET /openapi/v2/run/ai-app/{id}` 与 `/openapi/v2/run/workflow/{id}` **都存在**
 *    （GET 回 `code:301 PARAMS_INVALID`）⇒ v2 有新的一套 run 路由，旧 `/task/openapi/*` 是另一形态；
 *  - `/openapi/v2/query` 的错误形状是 **顶层 `errorCode/errorMessage`**（如 `1004 Task not found`），
 *    没有 `code/msg` —— 解析必须按这条读（本适配器已如此）。
 */

const DEFAULT_HOST = 'https://www.runninghub.cn'
const ACCOUNT_PATH = '/uc/openapi/accountStatus'
const STD_PATH = '/openapi/v2'
const QUERY_PATH = `${STD_PATH}/query`
const APP_LIST_PATH = `${STD_PATH}/aiapp/list`
const APP_NODE_PATH = '/api/webapp/apiCallDemo'
/** 官方 CLI：本地图 < 5MB 直接内联成 data URI，超过才上传（`media.py`） */
const INLINE_LIMIT_BYTES = 5 * 1024 * 1024
const POLL_INTERVAL_MS = 5000
const POLL_MAX_MS = 20 * 60 * 1000
const VERIFY_TIMEOUT_MS = 20000
const SUBMIT_TIMEOUT_MS = 60000

export { RUNNINGHUB_ENDPOINT_SPECS, RUNNINGHUB_MODELS }

const specById = new Map(RUNNINGHUB_ENDPOINT_SPECS.map((s) => [s.id, s]))
const modelById = new Map(RUNNINGHUB_MODELS.map((m) => [m.id, m]))

/**
 * 模型 id → 这次该打哪个端点。
 *
 * **有参考图 + 该模型有图生档 ⇒ 走图生档**，否则走文生档 —— 与官方 CLI 同一口径
 * （`menus.py` 的 `endpoint_for_choice(choice, has_input_image=…)`）。
 *
 * 只认**模型表里的显示名**（`RUNNINGHUB_MODELS`）。用户 2026-10-08 明确不要
 * 「裸端点 id / `endpoint:` 前缀」那条兼容路 —— 端点 id 是机器名，界面从来不该出现它，
 * 留一条"也认它"的后门只会让下拉里两种写法并存。找不到就报 `missingModel`，
 * 报错文案已经写清是"这个渠道里没有你选的那个模型"。
 */
export function resolveRunningHubEndpoint(
  modelId: string,
  hasReferenceImage: boolean,
): RunningHubEndpointSpec | null {
  const model = modelById.get(modelId)
  if (!model) return null
  const id = hasReferenceImage && model.imageEndpoint ? model.imageEndpoint : model.textEndpoint
  return specById.get(id) ?? null
}

/**
 * 模型 → 轻画的模型能力表。
 *
 * 档位照**文生档**报（那是没有参考图时的默认路径）；图生档少某一档时，
 * 适配器**不会**把那个档位发出去（见 `buildPayload` 第 ③ 条）—— 发一个端点不认的值
 * 只会换来一句看不懂的服务端报错。
 *
 * `inputTypes` 里的 image 表示端点**接受**图片：可能来自独立图生档，也可能是
 * 主媒体槽 / 次媒体槽中的参考图。即使图片只是可选项，也要如实上报，否则工作台
 * 会以为模型不支持画面参考，最终把一个官方能力静默丢掉。
 */
export function runningHubCapability(model: RunningHubModel): ModelCapability {
  const spec = specById.get(model.textEndpoint)
  const mediaSlots = [spec?.media, spec?.secondaryMedia].filter(
    (slot): slot is RunningHubMediaParam => slot !== undefined,
  )
  const needsImage =
    model.imageEndpoint !== undefined ||
    mediaSlots.some((slot) => slot.type === 'IMAGE')
  const needsVideo = mediaSlots.some((slot) => slot.type === 'VIDEO')
  const needsAudio = spec?.audio?.required === true
  const durations = spec?.duration?.options
    ?.map((v) => Number(v))
    .filter((v) => Number.isFinite(v))
  const inputTypes: ModelCapability['inputTypes'] = [
    'text',
    ...(needsImage ? (['image'] as const) : []),
    ...(needsVideo ? (['video'] as const) : []),
    ...(needsAudio ? (['audio'] as const) : []),
  ]
  return {
    id: model.id,
    category: model.kind,
    inputTypes,
    ...(spec?.ratio?.options ? { aspectRatios: [...spec.ratio.options] } : {}),
    ...(spec?.resolution?.options ? { resolutions: [...spec.resolution.options] } : {}),
    ...(spec?.scale?.options ? { scales: [...spec.scale.options] } : {}),
    ...(spec?.fps?.options
      ? {
          frameRates: spec.fps.options
            .map((v) => Number(v))
            .filter((v) => Number.isFinite(v)),
        }
      : {}),
    ...(durations && durations.length > 0
      ? { durations: [Math.min(...durations), Math.max(...durations)] as [number, number] }
      : {}),
    maxCount: 1,
  }
}

/** AI 应用（`app:` 前缀）的模型 id 前缀 */
const APP_PREFIX = 'app:'

/** 工作流条目的模型 id 前缀：从 domain 引，设置页与执行端必须认同同一个字面量 */
const WORKFLOW_PREFIX = WORKFLOW_MODEL_PREFIX

/**
 * 产物条目。**三种形状都收**，因为 RunningHub 有三个地方回它们：
 * - `POST /openapi/v2/query`（V2，现行）：`{url, outputType}`；
 * - `POST /task/openapi/outputs`（官方文档标注「将废弃」）：`{fileUrl, fileType}`；
 * - webhook 的 `eventData`（同上，`fileUrl/fileType`）。
 * 只认第一种会在旧接口/回调那条路上把"明明成功、有产物"判成"没有产物"。
 */
export interface RhResultItem {
  url?: string
  outputUrl?: string
  outputType?: string
  fileUrl?: string
  fileType?: string
  text?: string
}

interface RhResponse {
  code?: number
  msg?: string
  message?: string
  status?: string
  taskId?: string
  errorCode?: string
  errorMessage?: string
  data?: {
    taskId?: string
    files?: unknown[]
    nodeInfoList?: RhNode[]
    records?: { invokeExample?: string; title?: string; description?: string }[]
    download_url?: string
    fileName?: string
    [k: string]: unknown
  }
  results?: RhResultItem[] | null
  usage?: {
    consumeMoney?: string | number
    consumeCoins?: string | number
    thirdPartyConsumeMoney?: string | number
    settleMode?: string
    chargedPoint?: string | number
  } | null
}

interface RhNode {
  nodeId: number | string
  fieldName: string
  fieldType?: string
  fieldValue?: unknown
}

/**
 * 产物条目 → 可下载地址（**纯函数**，三种形状都认，见 `RhResponse.results` 的注释）。
 *
 * 顺序即服务端给的顺序：多产物落库时 `thumbOrder` 依赖它，"第一张是主图"这条不能乱。
 */
export function resultUrlsOf(items: readonly RhResultItem[]): string[] {
  const out: string[] = []
  for (const item of items) {
    const url = item.url ?? item.outputUrl ?? item.fileUrl
    if (typeof url === 'string' && url.length > 0) out.push(url)
  }
  return out
}

/**
 * 上游失败 → 报错。
 *
 * `channel` 的 detail 是**封闭枚举**（只有 missingKey / missingModel / unsupported），
 * 装不下 RunningHub 自己给的文案；`http` + body 是仓库既定的做法（见 `asyncTask.ts`
 * 的任务失败分支）：展示侧会拼成「服务端返回错误（HTTP xxx）：<它自己的话>」，
 * 用户据此就能分清"余额不够"和"Key 不对"。
 */
function upstreamError(status: number | null, message: string): ChannelError {
  const code = status !== null && status >= 400 ? status : 502
  return new ChannelError({ kind: 'http', status: code, body: message })
}

function acceptedAfterSubmit(message: string): ChannelError {
  return new ChannelError({
    kind: 'execution',
    detail: 'accepted',
    message,
  })
}

function submitOutcomeUnknown(error: unknown): boolean {
  const app = asAppError(error)
  if (app?.kind === 'http') {
    return app.status === 408 || app.status === 429 || app.status >= 500
  }
  return true
}

export { describeRhError } from './runninghubErrorText'

export interface RunningHubOptions {
  /** 供单测注入：不传则按 5s 真实间隔轮询 */
  pollIntervalMs?: number
  pollTimeoutMs?: number
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  now?: () => number
}

/** 轮询等待；取消时立刻退出，不把 20 分钟干等完 */
export function createRunningHubAdapter(
  config: SafeChannelConfig & { apiKey: string | null },
  deps: ChannelDeps,
  options: RunningHubOptions = {},
): ChannelAdapter {
  const host = (config.baseUrl || DEFAULT_HOST).replace(/\/+$/, '')
  const key = config.apiKey ?? ''
  const pollInterval = options.pollIntervalMs ?? POLL_INTERVAL_MS
  const pollTimeout = options.pollTimeoutMs ?? POLL_MAX_MS
  const sleepFn = options.sleep ?? channelPollDelay
  const now = options.now ?? (() => Date.now())

  const json = async (
    url: string,
    body: unknown,
    signal: AbortSignal,
    timeout: number,
  ): Promise<NetworkResponse> => {
    const res = await deps.network.request(
      {
        url,
        method: 'POST',
        headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        body,
        timeoutMs: timeout,
      },
      signal,
    )
    if (res.status < 200 || res.status >= 300) {
      const detail = await res.text().catch(() => '')
      throw new ChannelError({ kind: 'http', status: res.status, body: detail })
    }
    return res
  }

  const readJson = async (res: NetworkResponse): Promise<RhResponse> => {
    const text = await res.text()
    try {
      return JSON.parse(text) as RhResponse
    } catch {
      throw new ChannelError({ kind: 'parse', raw: `RunningHub 返回了非 JSON（HTTP ${res.status}）：${text.slice(0, 200)}` })
    }
  }

  /** 提交 + 轮询到出结果（两条路共用：`query` 是同一个） */
  const waitForTask = async (taskId: string, signal: AbortSignal): Promise<RhResponse> => {
    const started = now()
    let lastFailure = ''
    for (;;) {
      if (signal.aborted) throw new ChannelError({ kind: 'network', detail: 'aborted' })
      try {
        const res = await readJson(
          await json(`${host}${QUERY_PATH}`, { taskId }, signal, VERIFY_TIMEOUT_MS),
        )
        if (res.status === 'SUCCESS') return res
        if (res.status === 'FAILED') {
          throw acceptedAfterSubmit(
            `RunningHub 任务 ${taskId} 已提交但失败：${describeRhError(res, '任务失败')}`,
          )
        }
        if (typeof res.code === 'number' && res.code !== 0) {
          throw acceptedAfterSubmit(
            `RunningHub 任务 ${taskId} 已提交，后续查询失败：${describeRhError(res, '查询失败')}`,
          )
        }
      } catch (e) {
        if (signal.aborted) throw e
        if (e instanceof ChannelError && e.appError.kind === 'execution') throw e
        if (
          e instanceof ChannelError &&
          e.appError.kind === 'http' &&
          e.appError.status !== 408 &&
          e.appError.status !== 429 &&
          e.appError.status < 500
        ) {
          throw acceptedAfterSubmit(
            `RunningHub 任务 ${taskId} 已提交，后续查询失败：${errorTextOf(e)}`,
          )
        }
        lastFailure = errorTextOf(e)
      }
      if (now() - started + pollInterval >= pollTimeout) {
        throw acceptedAfterSubmit(
          `RunningHub 任务 ${taskId} 已提交，但轮询超时或结果未知：${lastFailure || '无响应'}`,
        )
      }
      await sleepFn(pollInterval, signal)
    }
  }

  /** 结果 URL → 字节（桌面壳里 fetch 不受 CORS 限制；浏览器里若被拦，报可读的错） */
  const download = async (
    url: string,
    signal: AbortSignal,
    fallbackMime = 'image/png',
  ): Promise<{ bytes: Uint8Array; mime: string }> => {
    let res: NetworkResponse
    try {
      res = await deps.network.request({ url, method: 'GET', timeoutMs: 120000 }, signal)
    } catch (err) {
      throw new ChannelError({
        kind: 'parse',
        raw: `产物下载失败（浏览器里可能是 CORS 限制，桌面版不受影响）：${String(err).slice(0, 120)}`,
      })
    }
    const bytes = new Uint8Array(await res.arrayBuffer())
    const rawMime = (res.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase()
    const mime = /^(image|video|audio)\//.test(rawMime ?? '') ? rawMime! : fallbackMime
    return { bytes, mime }
  }

  const mediaFileName = (mime: string, prefix: string): string => {
    const ext =
      ({
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/webp': 'webp',
        'audio/mpeg': 'mp3',
        'audio/wav': 'wav',
        'audio/ogg': 'ogg',
        'audio/mp4': 'm4a',
        'audio/aac': 'aac',
        'audio/flac': 'flac',
        'video/mp4': 'mp4',
        'video/webm': 'webm',
        'video/quicktime': 'mov',
      } as Record<string, string>)[mime.toLowerCase()] ?? 'bin'
    return `${prefix}.${ext}`
  }

  const uploadMedia = async (
    bytes: Uint8Array,
    mime: string,
    signal: AbortSignal,
    prefix: string,
  ): Promise<string> => {
    const form = new FormData()
    form.append(
      'file',
      new Blob([bytes as BlobPart], { type: mime }),
      mediaFileName(mime, prefix),
    )
    const res = await readJson(
      await deps.network.request(
        {
          url: `${host}${STD_PATH}/media/upload/binary`,
          method: 'POST',
          headers: key ? { Authorization: `Bearer ${key}` } : {},
          body: form,
          timeoutMs: 120000,
        },
        signal,
      ),
    )
    if (res.code !== 0 || !res.data?.download_url) {
      throw upstreamError(null, describeRhError(res, '素材上传失败'))
    }
    return res.data.download_url
  }

  const assetsFrom = async (
    res: RhResponse,
    signal: AbortSignal,
    fallbackMime = 'image/png',
  ): Promise<GeneratedAsset[]> => {
    const items = res.results ?? []
    const urls = resultUrlsOf(items)
    if (urls.length === 0) {
      const text = items.map((i) => i.text).filter(Boolean).join('\n')
      throw new ChannelError({
        kind: 'parse',
        raw: text ? `任务没有产物文件，只回了文本：${text.slice(0, 200)}` : '任务成功但没有返回产物',
      })
    }
    const out: GeneratedAsset[] = []
    for (const url of urls) {
      const { bytes, mime } = await download(url, signal, fallbackMime)
      out.push({ hash: await fingerprintBytes(bytes), mime, bytes, url })
    }
    return out
  }

  /**
   * 参考图 → 端点认的值。两条规则照搬官方 CLI 的 `media.py`：
   *  ① **视频档一律上传**（它是 `force_upload=True`：视频端点不吃 data URI）；
   *  ② 其余 < 5MB 内联成 data URI，超过才先上传换 `download_url`。
   *
   * 素材本体要经 `deps.assets.read(hash)` 读——渠道层只拿得到 hash（M6-12）。
   * 缺少原图时中止请求，以保持参考图编号。
   */
  const resolveImages = async (
    spec: RunningHubEndpointSpec,
    request: ImageRunRequest | VideoRunRequest,
    signal: AbortSignal,
  ): Promise<string[]> => {
    const values: string[] = []
    for (const ref of referenceImageInputsOf(request.inputs)) {
      const payload = await readReferenceImage(deps.assets, ref, values.length + 1)
      const prepared = await prepareModelImageInput({
        bytes: payload.bytes,
        mime: payload.mime || ref.mime,
      })
      const bytes = new Uint8Array(prepared.bytes)
      const mime = prepared.mime
      if (spec.kind !== 'video' && bytes.byteLength < INLINE_LIMIT_BYTES) {
        values.push(`data:${mime};base64,${bytesToBase64(bytes)}`)
        continue
      }
      values.push(await uploadMedia(bytes, mime, signal, 'ref'))
    }
    return values
  }

  /**
   * 音频输入：数字人口播端点的 `audioUrl` 是独立媒体键。
   *
   * 统一先走官方 binary upload，不内联 data URI：音频端点多数要求可抓取 URL，
   * 且上传后会得到服务端自己的 `download_url`，比把几十 MB 塞进 JSON 稳。
   */
  const resolveAudio = async (
    request: ImageRunRequest | VideoRunRequest,
    signal: AbortSignal,
  ): Promise<string[]> => {
    const values: string[] = []
    for (const ref of audioInputsOf(request.inputs)) {
      const payload = await deps.assets.read(ref.assetHash).catch(() => null)
      if (!payload || payload.bytes.length === 0) continue
      values.push(
        await uploadMedia(
          new Uint8Array(payload.bytes),
          payload.mime || ref.mime,
          signal,
          'audio',
        ),
      )
    }
    return values
  }

  /**
   * 视频输入：视频超清端点要求一个可下载的视频 URL。
   *
   * 与音频同一条路径：先走官方 binary upload，再把服务端返回的 download_url
   * 写进目录声明的媒体键。视频不内联 data URI，避免几十 MB 的 base64 撑爆 JSON。
   */
  const resolveVideos = async (
    request: ImageRunRequest | VideoRunRequest,
    signal: AbortSignal,
  ): Promise<string[]> => {
    const values: string[] = []
    for (const ref of videoInputsOf(request.inputs)) {
      const payload = await deps.assets.read(ref.assetHash).catch(() => null)
      if (!payload || payload.bytes.length === 0) continue
      values.push(
        await uploadMedia(
          new Uint8Array(payload.bytes),
          payload.mime || ref.mime,
          signal,
          'video',
        ),
      )
    }
    return values
  }

  /**
   * 建请求体：四条规则逐条对齐官方 CLI 的 `model/payload.py`。
   *
   *  ① 提示词写进端点的 prompt 键；
   *  ② 参考图写进端点的媒体键，**多值 / 单值由目录的 `multiple` 决定** —— 这里以前写死
   *     「`imageUrls` 且多值」，而 `rhart-image-g-3/image-to-image` 收的是**单值**；
   *  ③ 界面能驱动的档位（比例 / 清晰度 / 时长）**只在该端点真的声明了那一档、
   *     且取值在它的可选项里**时才发：发一个端点不认的值，换来的只有一句看不懂的服务端报错；
   *  ④ 最后：**必填 + 有默认值**而还没填的，一律补官方目录给的默认值 ——
   *     少了这一步，`rhart-image-n-pro-official/edit` 这种「resolution 必填」的端点必然被拒。
   */
  const buildPayload = (
    spec: RunningHubEndpointSpec,
    request: ImageRunRequest | VideoRunRequest,
    images: string[],
    videos: string[],
    audios: string[],
  ): Record<string, unknown> => {
    const payload: Record<string, unknown> = {}
    if (spec.promptKey) payload[spec.promptKey] = request.prompt

    const putMedia = (media: RunningHubEndpointSpec['media']) => {
      if (!media || (media.type !== 'IMAGE' && media.type !== 'VIDEO')) return
      const values = media.type === 'VIDEO' ? videos : images
      if (values.length === 0) {
        /** 必填媒体缺了：当场说清差什么，别让服务端回一句看不懂的 4xx */
        if (media.required) {
          throw new ChannelError({
            kind: 'validation',
            field: media.type === 'VIDEO' ? '输入视频' : '参考图',
            reason:
              media.type === 'VIDEO'
                ? '这个模型必须带一段输入视频（把视频节点连到它左边）'
                : '这个模型必须带一张参考图（把图片 / 生成节点连到它左边）',
          })
        }
      } else {
        payload[media.key] = media.multiple ? values : values[0]
      }
    }
    putMedia(spec.media)
    putMedia(spec.secondaryMedia)

    const audio = spec.audio
    if (audio) {
      if (audios.length === 0) {
        if (audio.required) {
          throw new ChannelError({
            kind: 'validation',
            field: '配音音频',
            reason: '这个模型必须带一段配音音频',
          })
        }
      } else {
        payload[audio.key] = audio.multiple ? audios : audios[0]
      }
    }

    const put = (declared: RunningHubDrivenParam | undefined, raw: unknown) => {
      if (!declared) return
      const value = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw : ''
      if (value === '') return
      if (declared.options && !declared.options.includes(value)) return
      payload[declared.key] = value
    }
    put(spec.ratio, request.params?.ratio)
    put(spec.resolution, request.params?.resolution)
    put(spec.duration, request.params?.duration)
    put(spec.scale, request.params?.scale)
    put(spec.fps, request.params?.fps)

    for (const [k, v] of Object.entries(spec.requiredDefaults ?? {})) {
      if (!(k in payload)) payload[k] = v
    }
    return payload
  }

  /** 标准模型端点：建请求体 → 提交 → 轮询 → 下载 */
  const runSpec = async (
    spec: RunningHubEndpointSpec,
    request: ImageRunRequest | VideoRunRequest,
    signal: AbortSignal,
  ): Promise<GeneratedAsset[]> => {
    const imageSlot = [spec.media, spec.secondaryMedia].find(slot => slot?.type === 'IMAGE')
    const referenceCount = referenceImageInputsOf(request.inputs).length
    if (!imageSlot && request.kind === 'image' && referenceCount > 0) {
      throw new ChannelError({ kind: 'validation', field: '参考图', reason: '这个生图模型没有参考图输入位置' })
    }
    if (imageSlot && !imageSlot.multiple && referenceCount > 1) {
      throw new ChannelError({ kind: 'validation', field: '参考图', reason: '这个模型只接收一张参考图' })
    }
    const hasVideoSlot = [spec.media, spec.secondaryMedia].some(
      (slot) => slot?.type === 'VIDEO',
    )
    const images = imageSlot ? await resolveImages(spec, request, signal) : []
    const videos = hasVideoSlot ? await resolveVideos(request, signal) : []
    const audios = spec.audio ? await resolveAudio(request, signal) : []
    const payload = buildPayload(spec, request, images, videos, audios)
    let submitted: RhResponse
    try {
      submitted = await readJson(
        await json(`${host}${STD_PATH}/${spec.id}`, payload, signal, SUBMIT_TIMEOUT_MS),
      )
    } catch (e) {
      if (signal.aborted) throw e
      if (!submitOutcomeUnknown(e)) throw e
      throw acceptedAfterSubmit(`RunningHub 任务提交结果未知：${errorTextOf(e)}`)
    }
    if (submitted.code !== 0) {
      throw new ChannelError({
        kind: 'http',
        status: 400,
        body: describeRhError(submitted, '提交失败'),
      })
    }
    const taskId = submitted.taskId || submitted.data?.taskId
    if (!taskId) {
      throw acceptedAfterSubmit(
        `RunningHub 任务已提交，但响应里没有 taskId：${describeRhError(submitted, '无 taskId')}`,
      )
    }
    return assetsFrom(
      await waitForTask(String(taskId), signal),
      signal,
      spec.kind === 'video' ? 'video/mp4' : 'image/png',
    )
  }

  /** AI 应用（`app:`）：拉节点 → 填提示词 / 图 → 跑 → 轮询 */
  const runApp = async (
    webappId: string,
    request: ImageRunRequest | VideoRunRequest,
    signal: AbortSignal,
  ): Promise<GeneratedAsset[]> => {
    const info = await readJson(
      await deps.network.request(
        {
          url: `${host}${APP_NODE_PATH}?apiKey=${encodeURIComponent(key)}&webappId=${encodeURIComponent(webappId)}`,
          method: 'GET',
          timeoutMs: VERIFY_TIMEOUT_MS,
        },
        signal,
      ),
    )
    const nodes: RhNode[] = info.data?.nodeInfoList ?? []
    if (info.code !== 0 || nodes.length === 0) {
      throw upstreamError(null, describeRhError(info, '这个 AI 应用没有可修改节点（先在网页端成功跑一次）'))
    }
    const nodes2 = nodes.map((n) => ({ ...n }))
    const endpoint = { host, apiKey: key }
    /**
     * 面板暴露字段 → 按最新条目重拼，媒体哨兵按类型换成上传后的文件名（#1127 H1 / M3 / M9）；
     * 再按 nodeId+fieldName 精确覆盖到应用节点上（`fillAppNodeValues`）。
     */
    const runList = await latestRunList(deps.storage, { channelId: config.id, kind: 'app', entryId: webappId, raw: request.params?.workflow, prompt: '' })
    const exposed = await resolveWorkflowMedia(deps, endpoint, runList, request.inputs, signal)
    fillAppNodeValues(nodes2, request.prompt, { ...request.params, workflow: exposed })

    /** 没有暴露媒体字段的老节点：参考图按旧口径依次塞进 IMAGE 节点 */
    const refs = runList.some((item) => item.type === 'image' || item.type === 'video' || item.type === 'audio') ? [] : referenceImageInputsOf(request.inputs)
    const imageNodes = nodes2.filter((n) => n.fieldType === 'IMAGE')
    if (refs.length > imageNodes.length) throw new ChannelError({ kind: 'validation', field: '参考图', reason: `这个应用只有 ${imageNodes.length} 个图片输入位置` })
    for (const [i, ref] of refs.entries()) {
      const payload = await readReferenceImage(deps.assets, ref, i + 1)
      const fileName = await uploadWorkflowAsset(deps, endpoint, { bytes: payload.bytes, mime: payload.mime || ref.mime }, 'ref.png', signal)
      imageNodes[i]!.fieldValue = fileName
    }

    let taskId: string
    try {
      /* 先 v2 Bearer，1001 才退回旧接口；19 位应用 id 在旧接口里按字符串发（`webappIdPayload`） */
      taskId = await submitAppTask(
        { network: deps.network },
        endpoint,
        { webappId, nodeInfoList: nodes2.map((n) => ({ nodeId: String(n.nodeId), fieldName: String(n.fieldName), fieldValue: n.fieldValue === undefined || n.fieldValue === null ? '' : String(n.fieldValue) })), ...instanceTypeOf(request.params) },
        signal,
      )
    } catch (e) {
      if (signal.aborted) throw e
      if (!submitOutcomeUnknown(e)) throw e
      throw acceptedAfterSubmit(`RunningHub AI 应用提交结果未知：${errorTextOf(e)}`)
    }
    return assetsFrom(
      await waitForTask(String(taskId), signal),
      signal,
      request.kind === 'video' ? 'video/mp4' : 'image/png',
    )
  }

  /** 自建工作流（`workflow:`）：提交 → 等结果 → 下载（等待循环在 `runninghubWorkflowRun`） */
  const runWorkflow = async (
    workflowId: string,
    request: ImageRunRequest | VideoRunRequest,
    signal: AbortSignal,
  ): Promise<GeneratedAsset[]> => {
    const endpoint = { host, apiKey: key }
    /* 执行期按最新条目重拼（取消暴露的不发、新暴露的带默认值、必填拦截、提示词填进 text 字段，#1127 M9） */
    const runList = await latestRunList(deps.storage, { channelId: config.id, kind: 'workflow', entryId: workflowId, raw: request.params?.workflow, prompt: request.prompt })
    const nodeInfoList = await resolveWorkflowMedia(deps, endpoint, runList, request.inputs, signal)
    let taskId: string
    try {
      const input = { workflowId, ...(nodeInfoList.length > 0 ? { nodeInfoList } : {}), ...instanceTypeOf(request.params) }
      taskId = await submitWorkflowTask({ network: deps.network }, endpoint, input, signal)
    } catch (e) {
      if (signal.aborted) throw e
      if (!submitOutcomeUnknown(e)) throw e
      throw acceptedAfterSubmit(`RunningHub 工作流提交结果未知：${errorTextOf(e)}`)
    }
    const urls = await runWorkflowTask({ network: deps.network }, endpoint, taskId, {
      signal,
      pollIntervalMs: pollInterval,
      pollTimeoutMs: pollTimeout,
      sleep: sleepFn,
      now,
    })
    const fallback = request.kind === 'video' ? 'video/mp4' : 'image/png'
    const assets: GeneratedAsset[] = []
    for (const url of urls) {
      const { bytes, mime } = await download(url, signal, fallback)
      assets.push({ hash: await fingerprintBytes(bytes), mime, bytes, url })
    }
    return assets
  }
  const generate = async (
    request: ImageRunRequest | VideoRunRequest,
    signal: AbortSignal,
  ): Promise<GeneratedAsset[]> => {
    if (!key) {
      throw new ChannelError({ kind: 'channel', detail: 'missingKey' })
    }
    if (request.model.startsWith(APP_PREFIX)) {
      return runApp(request.model.slice(APP_PREFIX.length), request, signal)
    }
    if (request.model.startsWith(WORKFLOW_PREFIX)) {
      return runWorkflow(request.model.slice(WORKFLOW_PREFIX.length), request, signal)
    }
    /**
     * **有参考图就走图生档**（模型表里成对），没有就走文生档 —— 这一步是
     * 「用户不用理解 t2i / i2i」的关键，与官方 CLI 同一口径
     * （`menus.py` 的 `endpoint_for_choice(choice, has_input_image=…)`）。
     */
    const hasImage = referenceImageInputsOf(request.inputs).length > 0
    const spec = resolveRunningHubEndpoint(request.model, hasImage)
    if (!spec) {
      throw new ChannelError({ kind: 'channel', detail: 'missingModel' })
    }
    return runSpec(spec, request, signal)
  }

  /**
   * 模型清单 = **标准模型**（来自官方目录）+ **推荐 AI 应用**（`app:` 前缀）。
   *
   * 应用那一拉是 best-effort：拉不到就只给模型，不让整次验证失败 ——
   * 有些账号 `aiapp/list` 本来就是空的（没发布过/没权限），那不该被当成「渠道没配好」。
   */
  const assertAccountReady = async (signal: AbortSignal): Promise<void> => {
    if (!key) throw new ChannelError({ kind: 'channel', detail: 'missingKey' })
    const res = await readJson(
      await json(`${host}${ACCOUNT_PATH}`, { apikey: key }, signal, VERIFY_TIMEOUT_MS),
    )
    if (res.code !== 0) {
      const message = describeRhError(res, 'Key 验证失败')
      throw new ChannelError({ kind: 'http', status: 401, body: message })
    }
  }

  const listModels = async (
    signal: AbortSignal,
    accountAlreadyChecked = false,
  ): Promise<ModelCapability[]> => {
    if (!accountAlreadyChecked) await assertAccountReady(signal)
    const models: ModelCapability[] = RUNNINGHUB_MODELS.map(runningHubCapability)
    try {
      const res = await readJson(
        await json(`${host}${APP_LIST_PATH}`, { current: 1, size: 30, sort: 'RECOMMEND' }, signal, VERIFY_TIMEOUT_MS),
      )
      for (const record of res.data?.records ?? []) {
        const idMatch = /\/run\/ai-app\/(\d+)/.exec(record.invokeExample ?? '')
        if (!idMatch) continue
        const title = record.title ?? `AI 应用 ${idMatch[1]}`
        /** 应用不分类型，按标题关键字猜一个：猜错只影响下拉分组，不影响能否出图 */
        const video = /视频|video/i.test(title)
        models.push({
          id: `${APP_PREFIX}${idMatch[1]}`,
          category: video ? 'video' : 'image',
          inputTypes: ['text', 'image'],
        })
      }
    } catch {
      /* 应用列表拿不到不影响端点那条路 */
    }
    return models
  }

  return {
    protocol: config.protocol,
    async verify(_cfg, signal): Promise<VerifyResult> {
      if (!key) {
        return { ok: false, error: { kind: 'channel', detail: 'missingKey' } }
      }
      /** 这次 `accountStatus` 的 data：既用来判通不通，也顺手给状态行补一句余额事实 */
      let account: unknown
      try {
        const res = await readJson(await json(`${host}${ACCOUNT_PATH}`, { apikey: key }, signal, VERIFY_TIMEOUT_MS))
        if (res.code !== 0) {
          const message = describeRhError(res, 'Key 验证失败')
          return { ok: false, error: { kind: 'http', status: 401, body: message }, message }
        }
        account = res.data
      } catch (e) {
        const appError = asAppError(e)
        if (!appError) throw e
        return { ok: false, error: appError, message: describeError(appError) }
      }
      /* 余额跟着验证结果回来（原 `rh check` 的职责，CLI 已删除）；只带 note，不写 modelCache */
      const note = rhAccountNote(account)
      const models = await listModels(signal, true)
      return note ? { ok: true, models, note } : { ok: true, models }
    },
    listModels: (_cfg, signal) => listModels(signal),
    generateImage: (request, signal) => generate(request, signal),
    generateVideo: (request, signal) => generate(request, signal),
    async completeText(): Promise<never> {
      throw new ChannelError({ kind: 'channel', detail: 'unsupported' })
    },
  }
}
