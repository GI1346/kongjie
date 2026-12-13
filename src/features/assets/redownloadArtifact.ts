import { fingerprintBytes } from '../../domain/shared/hash'
import { imageSizeFromHeader } from '../../domain/shared/imageSize'
import { normalizeRetryableArtifactUrls } from '../../domain/shared/execution/retryableArtifactUrls'
import type { RunRecord } from '../../domain/shared/execution/runRecord'
import type { GenerationData } from '../../domain/canvas/model/node'
import { recordGenerationVersion } from '../../domain/canvas/model/generationHistory'
import type { PlatformKit } from '../../platform/ports'
import type { CanvasStore } from '../../state/workbenches/canvas/store'
import { canvasStoreFor } from '../../state/workbenches/canvas/storeCache'
import { createStore } from '../../state/createStore'
import { createId } from '../../shared/id'
import { errorTextOf } from '../../shared/result'
import { rememberFreshAsset } from '../../platform/freshAssets'
import { canvasRunStatesOf, updateCanvasRunStates } from '../../workbenches/canvas/execution/canvasRunState'
import { emitRunRecordChanged } from '../../workbenches/canvas/execution/runRecordEvents'

const REDOWNLOAD_TIMEOUT_MS = 90_000

export interface RedownloadedAsset {
  hash: string
  mime: string
  bytes: Uint8Array
  width?: number
  height?: number
}

export type RedownloadArtifactResult =
  | { ok: true; asset: RedownloadedAsset; url: string }
  | { ok: false; error: string }

export type AuthHeaderResolver = (url: string) => Record<string, string>

function inferMediaMime(header: string | undefined, bytes: Uint8Array, fallbackMode?: 'image' | 'video'): string {
  const clean = header?.split(';')[0]?.trim().toLowerCase()
  if (clean && (clean.startsWith('image/') || clean.startsWith('video/'))) return clean
  if (bytes.length >= 4) {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
      return 'image/webp'
    }
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif'
  }
  return fallbackMode === 'video' ? 'video/mp4' : 'image/png'
}

/**
 * 仅对上游已返回的产物 URL 执行 HTTP GET 重新下载并落盘；
 * 绝不重新调用生图接口、不重复扣费。
 */
export async function downloadRetryableArtifact(input: {
  platform: Pick<PlatformKit, 'network' | 'storage'>
  urls?: readonly string[] | null
  fallbackErrorText?: string | null
  fallbackMode?: 'image' | 'video'
  projectId?: string
  authHeadersForUrl?: AuthHeaderResolver
  signal?: AbortSignal
}): Promise<RedownloadArtifactResult> {
  const candidates = normalizeRetryableArtifactUrls(input.urls, input.fallbackErrorText)
  if (candidates.length === 0) {
    return { ok: false, error: '没有可重新下载的产物地址' }
  }

  const failures: string[] = []
  for (const url of candidates) {
    try {
      const headers = input.authHeadersForUrl ? input.authHeadersForUrl(url) : {}
      const response = await input.platform.network.request(
        {
          url,
          method: 'GET',
          headers,
          timeoutMs: REDOWNLOAD_TIMEOUT_MS,
        },
        input.signal ?? new AbortController().signal,
      )
      if (response.status < 200 || response.status >= 300) {
        failures.push(`HTTP ${response.status}`)
        continue
      }
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (bytes.length === 0) {
        failures.push('返回内容为空')
        continue
      }
      const contentType = response.headers['content-type'] ?? response.headers['Content-Type']
      const mime = inferMediaMime(contentType, bytes, input.fallbackMode)
      const actual = mime.startsWith('image/') ? imageSizeFromHeader(bytes) : null
      const hash = await fingerprintBytes(bytes)
      if (typeof Blob !== 'undefined') {
        rememberFreshAsset(hash, new Blob([bytes as unknown as BlobPart], { type: mime }))
      }
      await input.platform.storage.open()
      await input.platform.storage.put('assets', {
        id: hash,
        hash,
        mime,
        bytes,
        ...(actual ? { width: actual.width, height: actual.height } : {}),
        createdAt: Date.now(),
        ...(input.projectId ? { projectId: input.projectId } : {}),
      })
      return {
        ok: true,
        url,
        asset: {
          hash,
          mime,
          bytes,
          ...(actual ? { width: actual.width, height: actual.height } : {}),
        },
      }
    } catch (error) {
      if (input.signal?.aborted) {
        return { ok: false, error: '已取消下载' }
      }
      failures.push(errorTextOf(error))
    }
  }

  return {
    ok: false,
    error: `重新下载失败：${failures.slice(0, 2).join('；') || '未知错误'}`,
  }
}

async function markRunRecordSucceeded(
  platform: Pick<PlatformKit, 'storage'>,
  input: {
    runId?: string
    nodeId?: string
    projectId?: string
    asset: RedownloadedAsset
  },
): Promise<string | null> {
  await platform.storage.open()
  let target: RunRecord | null = null
  if (input.runId) {
    const rows = await platform.storage.query('runRecords', { id: input.runId })
    const row = rows[0]
    if (row && typeof row === 'object') target = row as unknown as RunRecord
  }
  if (!target && input.projectId && input.nodeId) {
    const rows = await platform.storage.query('runRecords', { projectId: input.projectId })
    const candidates = (rows as unknown as RunRecord[])
      .filter((row) => row.nodeId === input.nodeId && row.status === 'failed')
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    target = candidates[0] ?? null
  }
  if (!target) return null

  const updated: RunRecord = {
    ...target,
    status: 'succeeded',
    outputHashes: [input.asset.hash],
    ...(input.asset.width && input.asset.height
      ? { outputWidth: input.asset.width, outputHeight: input.asset.height }
      : {}),
  }
  delete updated.errorText
  delete updated.retryableOutputUrls
  delete updated.failedOutputItems
  await platform.storage.put('runRecords', updated as unknown as { id: string } & Record<string, unknown>)
  emitRunRecordChanged()
  return updated.id
}

function patchNodeWithRedownloadedAsset(
  store: CanvasStore,
  nodeId: string,
  asset: RedownloadedAsset,
  backfillOnlyIfFailed: boolean,
): boolean {
  const snapshot = store.getSnapshot()
  const node = snapshot.nodes.find((item) => item.id === nodeId)
  if (!node || node.type !== 'generation') return false
  const data = node.data as GenerationData
  const projectId = snapshot.projectId
  if (backfillOnlyIfFailed) {
    const runState = canvasRunStatesOf(projectId).get(nodeId)
    const isFailed =
      !data.assetHash &&
      (runState?.kind === 'failed' ||
        Boolean(data.retryableOutputUrls?.length) ||
        Boolean(data.retryableOutputError))
    if (!isFailed) return false
  }

  const natural =
    asset.width && asset.height ? { width: asset.width, height: asset.height } : undefined
  const patch: Partial<GenerationData> = {
    assetHash: asset.hash,
    assetMime: asset.mime,
    naturalSize: natural,
    thumbOrder: [asset.hash],
    assetOrigin: 'generated',
    retryableOutputUrls: undefined,
    retryableOutputError: undefined,
    retryableOutputRunId: undefined,
    ...recordGenerationVersion(data, {
      id: createId('version'),
      assetHash: asset.hash,
      assetMime: asset.mime,
      naturalSize: natural,
      prompt: data.lastRunPrompt || data.prompt,
      model: data.model,
      createdAt: Date.now(),
    }),
  }

  // 原地更新节点数据，保留原位置与所有连线
  store.dispatch({
    kind: 'node.updateData',
    id: nodeId,
    patch,
    transient: false,
  })
  updateCanvasRunStates(projectId, (prev) => {
    if (!prev.has(nodeId)) return prev
    const next = new Map(prev)
    next.delete(nodeId)
    return next
  })
  return true
}

/**
 * 画布失败节点原地重新下载：下载成功后原地把黑框节点更新为成品图（保留原位置与所有连线），
 * 并同步把对应生成历史记录翻绿。
 */
export async function redownloadCanvasFailedNode(input: {
  platform: Pick<PlatformKit, 'network' | 'storage'>
  store: CanvasStore
  nodeId: string
  errorText?: string | null
  authHeadersForUrl?: AuthHeaderResolver
  signal?: AbortSignal
}): Promise<{ ok: true; asset: RedownloadedAsset; updatedRunId: string | null } | { ok: false; error: string }> {
  const snapshot = input.store.getSnapshot()
  const node = snapshot.nodes.find((item) => item.id === input.nodeId)
  if (!node || node.type !== 'generation') {
    return { ok: false, error: '目标节点不存在' }
  }
  const data = node.data as GenerationData
  const downloaded = await downloadRetryableArtifact({
    platform: input.platform,
    urls: data.retryableOutputUrls,
    fallbackErrorText: input.errorText ?? data.retryableOutputError,
    fallbackMode: data.mode,
    projectId: snapshot.projectId,
    authHeadersForUrl: input.authHeadersForUrl,
    signal: input.signal,
  })
  if (!downloaded.ok) return downloaded

  patchNodeWithRedownloadedAsset(input.store, input.nodeId, downloaded.asset, false)
  await input.store.flush()
  const updatedRunId = await markRunRecordSucceeded(input.platform, {
    runId: data.retryableOutputRunId,
    nodeId: input.nodeId,
    projectId: snapshot.projectId,
    asset: downloaded.asset,
  })
  return { ok: true, asset: downloaded.asset, updatedRunId }
}

/**
 * 生成历史失败卡片重新下载：下载成功后更新历史记录为成功并刷新缩略图；
 * 若原画布节点仍在且为失败态，一并原地回填。
 */
export async function redownloadHistoryFailure(input: {
  platform: PlatformKit
  recordId: string
  projectId?: string
  nodeId?: string
  urls?: readonly string[] | null
  errorText?: string | null
  fallbackMode?: 'image' | 'video'
  authHeadersForUrl?: AuthHeaderResolver
  signal?: AbortSignal
}): Promise<{ ok: true; asset: RedownloadedAsset; backfilledNode: boolean } | { ok: false; error: string }> {
  const downloaded = await downloadRetryableArtifact({
    platform: input.platform,
    urls: input.urls,
    fallbackErrorText: input.errorText,
    fallbackMode: input.fallbackMode,
    projectId: input.projectId,
    authHeadersForUrl: input.authHeadersForUrl,
    signal: input.signal,
  })
  if (!downloaded.ok) return downloaded

  await markRunRecordSucceeded(input.platform, {
    runId: input.recordId,
    nodeId: input.nodeId,
    projectId: input.projectId,
    asset: downloaded.asset,
  })

  let backfilledNode = false
  if (input.projectId && input.nodeId) {
    try {
      const cached = canvasStoreFor(input.projectId, () =>
        createStore({ workbench: 'canvas', platform: input.platform, projectId: input.projectId! }),
      )
      if (!cached.hydrated) {
        await input.platform.storage.open()
        const [nodeRows, edgeRows] = await Promise.all([
          input.platform.storage.query('nodes', { projectId: input.projectId }),
          input.platform.storage.query('edges', { projectId: input.projectId }),
        ])
        cached.store.hydrate({
          projectId: input.projectId,
          nodes: nodeRows as never,
          edges: edgeRows as never,
        })
        cached.hydrated = true
      }
      backfilledNode = patchNodeWithRedownloadedAsset(
        cached.store,
        input.nodeId,
        downloaded.asset,
        true,
      )
      if (backfilledNode) await cached.store.flush()
    } catch {
      /* 画布项目已删或不可访问时，不影响生成历史本身翻绿 */
    }
  }

  return { ok: true, asset: downloaded.asset, backfilledNode }
}
