import { assetNodeSize } from '../../domain/canvas/layout/assetNodeSize'
import { isUnspecifiedMime, resolveMediaMime } from '../../domain/shared/mimeSniff'
import type { Point } from '../../domain/canvas/geometry/rect'
import {
  snapshotImportDefaults, createAssetNode,
  importAssetFile,
  isImportableMedia,
  type ImportDeps,
  type ImportedAsset,
} from './importAsset'
import { createReferenceLedgerRepository } from '../../state/project/referenceLedgerRepository'

/** 拖入多个文件时，相邻节点的水平间距（产品文档 §6.3） */
export const IMPORT_GAP = 24

/** 项目参考卡拖到画布时使用的应用内 MIME；不复用 Files，避免被当成系统文件导入。 */
export const REFERENCE_DRAG_MIME = 'application/x-qinghua-reference'

export function hasDraggedReference(e: { dataTransfer: DataTransfer }): boolean {
  return Array.from(e.dataTransfer.types ?? []).includes(REFERENCE_DRAG_MIME)
}

export function setReferenceDragData(dataTransfer: DataTransfer, referenceId: string): void {
  dataTransfer.setData(REFERENCE_DRAG_MIME, referenceId)
  dataTransfer.effectAllowed = 'copy'
}

export function draggedReferenceId(e: { dataTransfer: DataTransfer }): string {
  if (!hasDraggedReference(e)) return ''
  return e.dataTransfer.getData(REFERENCE_DRAG_MIME).trim()
}

/** `dataTransfer` 里带的是文件（而不是画布内的节点拖拽） */
export function hasDraggedFiles(e: { dataTransfer: DataTransfer }): boolean {
  return Array.from(e.dataTransfer.types ?? []).includes('Files')
}

/**
 * 取出拖进来的文件。**只能在 `drop` 里用** ——
 * `dragover` / `dragenter` 阶段浏览器**不给** `files`（安全限制，列表恒为空），
 * 那时要判断"这是不是文件拖拽"只能用 `hasDraggedFiles`。
 *
 * ⚠️ 这条区分是有代价的：用户 2026-10-16 报「软件外的东西拖不进画布」，
 * 病根就是 `onDragOver` 曾用本函数判断、拿到空数组就 `return`，
 * 于是**没有 `preventDefault`** ⇒ 浏览器按"这里不接收"处理 ⇒ **`drop` 根本不派发**。
 * 合成事件（`dispatchEvent('drop', { dataTransfer })`）自带文件列表，
 * 正好绕开这一点 —— 冒烟全绿、真人一次都拖不进去。对账 #551。
 */
export function draggedFiles(e: { dataTransfer: DataTransfer }): File[] {
  if (!hasDraggedFiles(e)) return []
  return Array.from(e.dataTransfer.files ?? [])
}

export interface DropImportResult {
  /** 建成并选中了的节点 id */
  ids: string[]
  /** 类型不支持被跳过的文件数（调用方据此给一句提示） */
  rejected: number
}

/**
 * 从**系统剪贴板**里取出可导入的媒体文件（图片 / 视频）。
 *
 * 用户 2026-10-16 报「软件外的内容复制不进画布」：整条链路此前**没有任何
 * `paste` 监听** —— 画布的 `Ctrl+V` 只认「应用内复制的节点快照」，
 * 从截图工具 / 浏览器复制来的图一律无人接手（对账 #551）。
 *
 * **优先读 `files`，它拿不到东西时才回落 `items`。**
 *
 * ⚠️ 不能"两条都读、再按元数据去重"（2026-10-17 实测踩到）：粘贴一张图时浏览器**两个
 * 容器都报同一个文件**，但两边的 `lastModified` 可以**差 1 毫秒**（实测
 * `files[0]=…163` / `items[0]=…164`）⇒ 任何按 `name:size:lastModified` 去重的写法都
 * 拦不住 ⇒ **一次粘贴建出两个一模一样的节点**。只有拿不到 `files` 的少数来源
 * （见单测）才值得去读 `items`。
 *
 * **没有媒体就返回空数组** —— 调用方据此放行默认行为，不能把用户粘文字、
 * 粘文件路径这类操作一并吞掉。
 */
export function clipboardMediaFiles(data: DataTransfer | null): File[] {
  if (!data) return []
  const out: File[] = []
  const seen = new Set<string>()
  const push = (file: File | null): void => {
    if (!file) return
    // 与拖入同一口径：类型为空时不拦，交给后续按字节判断
    if (!isUnspecifiedMime(file.type) && !isImportableMedia(file.type)) return
    // 不把 lastModified 纳入去重键：浏览器在 files 与 items 中对同一截图可能产生 1ms 差值
    const key = `${file.name}:${file.size}:${file.type}`
    if (seen.has(key)) return
    seen.add(key)
    out.push(file)
  }
  for (const file of Array.from(data.files ?? [])) push(file)
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== 'file') continue
    if (!isUnspecifiedMime(item.type) && !isImportableMedia(item.type)) continue
    push(item.getAsFile())
  }
  return out
}

/**
 * 把拖入的文件批量导成素材节点（**两个画布表面共用一份实现**）。
 *
 * 两条必须保持的约定：
 * 1. 先取齐素材（异步），再**同步**建节点 —— 计划区间内不夹 `await`，
 *    这样整批导入才真的合成一个撤销单元（§6.3「一次导入 = 一次撤销步骤」）；
 * 2. 横向依次排开（间距 24、各按自己的宽度）—— 叠成一摞等于只导进了一张。
 *
 * 抽出来的理由与「下载」同一条：两个表面各写一遍，迟早在其中一处漏掉修好的行为。
 */
export async function importDroppedFiles(
  deps: ImportDeps,
  files: readonly File[],
  at: Point,
): Promise<DropImportResult> {
  deps = snapshotImportDefaults(deps)
  const assets: ImportedAsset[] = []
  let rejected = 0
  for (const file of files) {
    // 类型未知（空 type）时不拦，交给后续按字节判断
    if (!isUnspecifiedMime(file.type) && !isImportableMedia(file.type)) {
      rejected += 1
      continue
    }
    const asset = await importAssetFile(deps, file)
    if (asset) assets.push(asset)
    else rejected += 1
  }
  if (assets.length === 0) return { ids: [], rejected }

  const ids: string[] = []
  // `activePlan` 是单个变量 ⇒ 计划不可嵌套，故整批只开一次、createAssetNode 传 ownPlan=false
  deps.store.beginPlan(`import:${assets.map((a) => a.hash.slice(0, 8)).join('-')}`, '导入素材')
  let offsetX = 0
  for (const asset of assets) {
    const size = assetNodeSize({ width: asset.width, height: asset.height })
    const id = createAssetNode(
      deps,
      asset,
      { x: Math.round(at.x + offsetX - size.w / 2), y: Math.round(at.y - size.h / 2) },
      false,
    )
    if (id) ids.push(id)
    offsetX += size.w + IMPORT_GAP
  }
  deps.store.endPlan()
  return { ids, rejected }
}

export type ReferenceDropOutcome =
  | { ok: true; nodeId: string; title: string }
  | { ok: false; reason: string }

/**
 * 项目参考卡落到画布：参考只持有 assets hash，因此先回查素材元数据，再走与文件导入
 * 相同的 `createAssetNode`。这样节点尺寸、自然比例、撤销与选中语义只有一份实现。
 */
export async function dropReferenceToCanvas(
  deps: ImportDeps,
  referenceId: string,
  at: Point,
): Promise<ReferenceDropOutcome> {
  const id = referenceId.trim()
  if (!id) return { ok: false, reason: '参考卡片缺少标识，无法放到画布' }

  const repository = createReferenceLedgerRepository(deps.platform.storage)
  const item = (await repository.listItems(deps.projectId)).find((row) => row.id === id)
  if (!item) return { ok: false, reason: '项目里找不到这张参考，可能已经被移除' }
  if (item.kind !== 'image' && item.kind !== 'video') {
    return { ok: false, reason: '只有图片或视频参考可以放到画布' }
  }
  if (!item.assetHash) return { ok: false, reason: '这条参考没有可放到画布的素材' }

  const [asset] = await deps.platform.storage.query('assets', { id: item.assetHash }, {
    includePayload: false,
    fields: ['id', 'mime', 'width', 'height'],
  })
  let mime = typeof asset?.mime === 'string' ? asset.mime : ''
  if (asset && isUnspecifiedMime(mime)) {
    const original = await deps.platform.assets.read(item.assetHash)
    if (original) mime = resolveMediaMime(original.bytes, original.mime)
  }
  if (!asset || !isImportableMedia(mime)) {
    return { ok: false, reason: '参考素材内容不存在或格式已损坏' }
  }

  const width = positiveNumber(asset.width)
  const height = positiveNumber(asset.height)
  const size = assetNodeSize({ width, height })
  const nodeId = createAssetNode(
    deps,
    {
      hash: item.assetHash,
      mime,
      name: item.title,
      ...(width && height ? { width, height } : {}),
    },
    { x: Math.round(at.x - size.w / 2), y: Math.round(at.y - size.h / 2) },
  )
  if (!nodeId) return { ok: false, reason: '画布没有建立参考素材节点' }

  deps.store.setSelection([nodeId])
  return { ok: true, nodeId, title: item.title }
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}
