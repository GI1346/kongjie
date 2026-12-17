/**
 * 下载节点自身的素材（用户 2026-09-18）。
 *
 * 单独成文件的理由与 `importAsset` 对称：**上传与下载是同一条素材通道的两端**，
 * 各自的「读字节 / 定文件名 / 落盘」都应该只有一份实现。塞进页面容器会让
 * 跟随栏、右键菜单、将来的批量导出各写一遍，文件名规则立刻分叉。
 *
 * 依赖注入两个端口（`assets.read` / `files.saveFile`），因此可以在 node 下单测，
 * 不需要真浏览器。
 */
import type { AssetPort, FilePort } from '../../../platform/ports'

/** 扩展名表：与上传侧 `fileSystemAccessFiles` 的 mime 表同源（只取常用几种） */
const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/flac': 'flac',
}

const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/** 把节点标题压成各平台都可用的文件名前缀；空值回落到产品名。 */
export function safeFilePrefix(prefix?: string): string {
  const cleaned = (prefix ?? '')
    .normalize('NFKC')
    .replace(/[<>:"/\\|?*]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim()
  const capped = Array.from(cleaned)
    .map((char) => (char.charCodeAt(0) < 32 ? '-' : char))
    .slice(0, 40)
    .join('')
  if (!capped) return '空界'
  return WINDOWS_RESERVED.test(capped) ? `_${capped}` : capped
}

/**
 * 由素材与画布节点名称生成导出文件名：
 * - 画布里已有重命名标题时，1:1 直接使用该标题（如 `w2-12.png`），不强拼哈希尾巴；
 * - 未传标题或空白标题时，回落为 `空界-<hash前8位>.<ext>`。
 */
export function assetFileName(hash: string, mime: string, prefix?: string): string {
  const ext = EXT_BY_MIME[mime] ?? 'bin'
  const trimmed = prefix?.trim()
  if (trimmed) return `${safeFilePrefix(trimmed)}.${ext}`
  return `空界-${hash.slice(0, 8)}.${ext}`
}

/** 批量导出文件名去重：保留 1:1 画布名称，仅同批存在重名（忽略大小写）时追加 ` (2)`、` (3)`。 */
export function uniqueAssetFileNames(
  items: readonly { hash: string; mime: string; title?: string }[],
): string[] {
  const used = new Map<string, number>()
  return items.map((item) => {
    const ext = EXT_BY_MIME[item.mime] ?? 'bin'
    const base = item.title?.trim() ? safeFilePrefix(item.title) : `空界-${item.hash.slice(0, 8)}`
    const key = `${base.toLowerCase()}.${ext.toLowerCase()}`
    const next = (used.get(key) ?? 0) + 1
    used.set(key, next)
    return next === 1 ? `${base}.${ext}` : `${base} (${next}).${ext}`
  })
}

function formatExportTimestamp(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`
}

export interface BatchDownloadItem {
  hash: string
  title?: string
}

export type DownloadAssetsToFolderResult =
  | { ok: true; status: 'saved'; folderName: string; savedCount: number; missingCount: number; openedCount: number }
  | { ok: true; status: 'cancelled' }
  | { ok: false; reason: 'missing' | 'failed' }

/**
 * 2 张及以上素材批量导出到独立子文件夹：
 * 只弹一次目录选择框，按传入顺序（视觉阅读序）与 1:1 画布名称一次性写盘。
 */
export async function downloadAssetsToFolder(
  deps: DownloadAssetDeps,
  items: readonly BatchDownloadItem[],
  folderLabel?: string,
): Promise<DownloadAssetsToFolderResult> {
  const resolved: { hash: string; mime: string; title?: string; blob: Blob }[] = []
  const remoteOnly: { url: string; hash: string; mime: string; title?: string }[] = []
  let missingCount = 0

  for (const item of items) {
    const payload = await deps.assets.read(item.hash).catch(() => null)
    if (payload) {
      resolved.push({
        hash: item.hash,
        mime: payload.mime,
        title: item.title,
        blob: new Blob([payload.bytes as unknown as BlobPart], { type: payload.mime }),
      })
      continue
    }
    const remote = await deps.assets.readUrl(item.hash).catch(() => null)
    if (!remote) {
      missingCount += 1
      continue
    }
    try {
      const res = await fetch(remote.url)
      if (res.ok) {
        resolved.push({ hash: item.hash, mime: remote.mime, title: item.title, blob: await res.blob() })
        continue
      }
    } catch {
      /* CORS 拦下时交给远端打开列表 */
    }
    remoteOnly.push({ url: remote.url, hash: item.hash, mime: remote.mime, title: item.title })
  }

  if (resolved.length === 0 && remoteOnly.length === 0) {
    return { ok: false, reason: 'missing' }
  }

  const label = folderLabel?.trim()
    ? `${safeFilePrefix(folderLabel)}_${formatExportTimestamp()}`
    : `空界导出_${items.length}张_${formatExportTimestamp()}`

  let folderName = label
  let savedCount = 0
  if (resolved.length > 0) {
    const names = uniqueAssetFileNames(resolved)
    const files = resolved.map((entry, idx) => ({ name: names[idx]!, blob: entry.blob }))
    try {
      if (deps.files.saveFilesToFolder) {
        const res = await deps.files.saveFilesToFolder(label, files)
        if (res.status === 'cancelled') return { ok: true, status: 'cancelled' }
        folderName = res.folderName
        savedCount = res.count
      } else {
        for (const f of files) await deps.files.saveFile(f.name, f.blob)
        savedCount = files.length
      }
    } catch {
      return { ok: false, reason: 'failed' }
    }
  }

  let openedCount = 0
  for (const r of remoteOnly) {
    try {
      await deps.files.saveFromUrl(r.url, assetFileName(r.hash, r.mime, r.title))
      openedCount += 1
    } catch {
      /* 单条远端失败不影响已导出的本地文件 */
    }
  }

  return { ok: true, status: 'saved', folderName, savedCount, missingCount, openedCount }
}

export interface DownloadAssetDeps {
  assets: AssetPort
  files: FilePort
}

/**
 * `via`：这次到底怎么存下来的（用户 2026-10-03，视频成片下载不了）。
 * - `file`：字节到手，真落盘（本地素材走这条，远端托管域放行 CORS 时也走这条）；
 * - `tab`：托管域不给 CORS 头，字节进不了页面，只能把地址交回浏览器
 *   —— 调用方要说一句「已在新标签页打开」，不能默默当成功。
 */
export type DownloadAssetResult =
  | { ok: true; via: 'file' | 'tab' }
  | { ok: false; reason: 'missing' | 'failed' }

/**
 * 读字节 → 落盘。
 *
 * 三种结局都要**如实区分**，不能一律静默返回：
 * - `missing`：素材不在表里（已被清理 / 尚未落库）——要让用户知道「这张图没了」，
 *   否则点了下载没反应，会怀疑是功能坏了；
 * - `failed`：`saveFile` 抛错（用户取消保存**不算错**，那条路径平台层已 resolve）；
 * - `ok`。
 */
export async function downloadAsset(
  deps: DownloadAssetDeps,
  hash: string,
  namePrefix?: string,
): Promise<DownloadAssetResult> {
  const payload = await deps.assets.read(hash).catch(() => null)
  /**
   * 本地没字节**不等于**这张素材不存在：视频成片托管在远端，`assets` 行里
   * 只有一条 `url`（见 `AssetPort.readUrl`）。此前这里直接判 `missing`，
   * 于是用户看到的提示是「素材不在素材库」——而它明明就在。
   */
  if (!payload) {
    const remote = await deps.assets.readUrl(hash).catch(() => null)
    if (!remote) return { ok: false, reason: 'missing' }
    try {
      const via = await deps.files.saveFromUrl(
        remote.url,
        assetFileName(hash, remote.mime, namePrefix),
      )
      return { ok: true, via: via === 'opened' ? 'tab' : 'file' }
    } catch {
      return { ok: false, reason: 'failed' }
    }
  }
  try {
    const blob = new Blob([payload.bytes as unknown as BlobPart], { type: payload.mime })
    await deps.files.saveFile(assetFileName(hash, payload.mime, namePrefix), blob)
    return { ok: true, via: 'file' }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}
