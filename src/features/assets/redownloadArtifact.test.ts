import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createMemoryPlatform } from '../../platform/memory'
import { createStore } from '../../state/createStore'
import { canvasStoreFor, forgetCanvasStore } from '../../state/workbenches/canvas/storeCache'
import { createAssetLibraryStore } from '../../state/project/assetLibraryStore'
import { AssetPlatformProvider } from '../shared/assets/AssetPlatformContext'
import { generationSpec } from '../../domain/canvas/nodeSpecs/generation'
import type { GenerationData, NodeSnapshot } from '../../domain/canvas/model/node'
import { createRunRecord } from '../../domain/shared/execution/runRecord'
import {
  extractHttpMediaUrls,
  normalizeRetryableArtifactUrls,
} from '../../domain/shared/execution/retryableArtifactUrls'
import {
  canvasRunStatesOf,
  updateCanvasRunState,
} from '../../workbenches/canvas/execution/canvasRunState'
import { GenerationNodeView } from '../../workbenches/canvas/nodes/generation/GenerationNodeView'
import {
  redownloadCanvasFailedNode,
  redownloadHistoryFailure,
} from './redownloadArtifact'

/** Minimal valid 1x1 PNG bytes so imageSizeFromHeader reads real dimensions (1x1). */
const ONE_BY_ONE_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
])

import type { NetworkRequest, NetworkResponse } from '../../platform/ports'

function mockMediaNetwork(bytes: Uint8Array = ONE_BY_ONE_PNG, contentType = 'image/png') {
  return vi.fn(async (_req: NetworkRequest, _signal: AbortSignal): Promise<NetworkResponse> => ({
    status: 200,
    headers: { 'content-type': contentType },
    text: async () => '',
    json: async <T,>() => ({}) as T,
    arrayBuffer: async () => new Uint8Array(bytes).buffer,
  }))
}

describe('retryableArtifactUrls', () => {
  it('extracts http/https media URLs from legacy red error text and strips trailing punctuation', () => {
    const urls = extractHttpMediaUrls(
      '图片已生成，但产物下载失败：https://soonstudio.ai/api/media/abc123.png：error decoding response body；https://cdn.example.com/out/2.webp?sig=1。',
    )
    expect(urls).toEqual([
      'https://soonstudio.ai/api/media/abc123.png',
      'https://cdn.example.com/out/2.webp?sig=1',
    ])
  })

  it('prefers explicit retryableOutputUrls and falls back to error text when empty', () => {
    expect(
      normalizeRetryableArtifactUrls(
        ['https://soonstudio.ai/api/media/explicit.png'],
        'fallback https://soonstudio.ai/api/media/fallback.png',
      ),
    ).toEqual(['https://soonstudio.ai/api/media/explicit.png'])

    expect(
      normalizeRetryableArtifactUrls(
        [],
        '下载失败：https://soonstudio.ai/api/media/legacy.png：error decoding response body',
      ),
    ).toEqual(['https://soonstudio.ai/api/media/legacy.png'])
  })
})

describe('画布失败节点原地重新下载转成品图', () => {
  it('downloads via GET only, updates failed node in place preserving position & edges, and flips RunRecord to succeeded', async () => {
    const projectId = 'proj-redownload-canvas'
    const platform = createMemoryPlatform()
    const requestMock = mockMediaNetwork()
    platform.network.request = requestMock

    const store = createStore({ workbench: 'canvas', platform, projectId })
    const sourceNode: NodeSnapshot = {
      id: 'src-1',
      projectId,
      parentId: null,
      disabled: false,
      x: 40,
      y: 80,
      w: 240,
      h: 192,
      title: '并发生成',
      type: 'concurrent',
      data: {} as never,
    }
    const failedNode: NodeSnapshot<GenerationData> = {
      id: 'out-1',
      projectId,
      parentId: null,
      disabled: false,
      x: 520,
      y: 260,
      w: 320,
      h: 240,
      title: '第 1 行 · 并发生成',
      type: 'generation',
      data: {
        ...generationSpec.createDefaultData(),
        prompt: '赛博朋克城市夜景',
        model: 'seedream',
        retryableOutputUrls: ['https://soonstudio.ai/api/media/img-1.png'],
        retryableOutputError:
          '图片已生成，但产物下载失败：https://soonstudio.ai/api/media/img-1.png：error decoding response body',
        retryableOutputRunId: 'rec-fail-1',
      },
    }
    store.hydrate({
      projectId,
      nodes: [sourceNode, failedNode],
      edges: [{ id: 'e-1', projectId, source: 'src-1', target: 'out-1' }],
    })
    updateCanvasRunState(projectId, 'out-1', {
      kind: 'failed',
      error: {
        kind: 'execution',
        detail: 'accepted',
        message: failedNode.data.retryableOutputError,
        retryableUrls: failedNode.data.retryableOutputUrls,
      },
      attempts: 1,
    })

    const failedRecord = createRunRecord({
      id: 'rec-fail-1',
      nodeId: 'out-1',
      projectId,
      version: 1,
      createdAt: 1000,
      status: 'failed',
      inputs: [],
      params: { prompt: '赛博朋克城市夜景', model: 'seedream', mode: 'image' },
      outputHashes: [],
      fingerprint: 'fp-1',
      taskId: 'task-1',
      durationMs: 1200,
      errorText: failedNode.data.retryableOutputError,
      retryableOutputUrls: failedNode.data.retryableOutputUrls,
      scope: {
        scopeVersion: 1,
        workbench: 'canvas',
        subjectId: 'out-1',
        scopeId: projectId,
        operationId: 'op-1',
      },
    })
    await platform.storage.open()
    await platform.storage.put('runRecords', failedRecord as unknown as { id: string } & Record<string, unknown>)

    const result = await redownloadCanvasFailedNode({
      platform,
      store,
      nodeId: 'out-1',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(requestMock).toHaveBeenCalledTimes(1)
    expect(requestMock.mock.calls[0]?.[0]).toMatchObject({
      url: 'https://soonstudio.ai/api/media/img-1.png',
      method: 'GET',
    })

    const snap = store.getSnapshot()
    expect(snap.nodes).toHaveLength(2)
    const updatedNode = snap.nodes.find((n) => n.id === 'out-1')!
    expect(updatedNode.x).toBe(520)
    expect(updatedNode.y).toBe(260)
    expect(snap.edges).toEqual([{ id: 'e-1', projectId, source: 'src-1', target: 'out-1' }])
    const updatedData = updatedNode.data as GenerationData
    expect(updatedData.assetHash).toBe(result.asset.hash)
    expect(updatedData.assetMime).toBe('image/png')
    expect(updatedData.naturalSize).toEqual({ width: 1, height: 1 })
    expect(updatedData.retryableOutputUrls).toBeUndefined()
    expect(updatedData.retryableOutputError).toBeUndefined()
    expect(canvasRunStatesOf(projectId).get('out-1')).toBeUndefined()

    const persistedRows = await platform.storage.query('runRecords', { id: 'rec-fail-1' })
    const persistedRecord = persistedRows[0] as Record<string, unknown>
    expect(persistedRecord.status).toBe('succeeded')
    expect(persistedRecord.outputHashes).toEqual([result.asset.hash])
    expect(persistedRecord.errorText).toBeUndefined()
    expect(persistedRecord.retryableOutputUrls).toBeUndefined()
  })

  it('renders compact redownload button on failed GenerationNodeView when retryable URL exists', () => {
    const platform = createMemoryPlatform()
    const failedNode: NodeSnapshot<GenerationData> = {
      id: 'out-ui-1',
      projectId: 'p1',
      parentId: null,
      disabled: false,
      x: 0,
      y: 0,
      w: 240,
      h: 192,
      title: '输出',
      type: 'generation',
      data: { ...generationSpec.createDefaultData() },
    }
    const htmlWithUrl = renderToStaticMarkup(
      createElement(
        AssetPlatformProvider,
        { platform },
        createElement(GenerationNodeView, {
          node: failedNode,
          size: { w: 240, h: 192 },
          scale: 1,
          selected: false,
          running: false,
          runMode: 'idle',
          error: '图片已生成，但产物下载失败：https://soonstudio.ai/api/media/a.png：error decoding response body',
          emit: vi.fn(),
        }),
      ),
    )
    expect(htmlWithUrl).toContain('data-node-redownload')
    expect(htmlWithUrl).toContain('重新下载')

    const htmlWithoutUrl = renderToStaticMarkup(
      createElement(
        AssetPlatformProvider,
        { platform },
        createElement(GenerationNodeView, {
          node: failedNode,
          size: { w: 240, h: 192 },
          scale: 1,
          selected: false,
          running: false,
          runMode: 'idle',
          error: '余额不足，请充值',
          emit: vi.fn(),
        }),
      ),
    )
    expect(htmlWithoutUrl).not.toContain('data-node-redownload')
  })
})

describe('生成历史重新下载', () => {
  it('redownloads failed history record, updates history store to output, and backfills failed canvas node in place', async () => {
    const projectId = 'proj-redownload-history'
    const platform = createMemoryPlatform()
    const requestMock = mockMediaNetwork()
    platform.network.request = requestMock

    const cached = canvasStoreFor(projectId, () =>
      createStore({ workbench: 'canvas', platform, projectId }),
    )
    const failedNode: NodeSnapshot<GenerationData> = {
      id: 'out-hist-1',
      projectId,
      parentId: null,
      disabled: false,
      x: 640,
      y: 180,
      w: 300,
      h: 220,
      title: '生成结果',
      type: 'generation',
      data: {
        ...generationSpec.createDefaultData(),
        prompt: '海边日落',
        retryableOutputUrls: ['https://soonstudio.ai/api/media/sunset.png'],
        retryableOutputError: '下载失败：https://soonstudio.ai/api/media/sunset.png',
        retryableOutputRunId: 'rec-hist-1',
      },
    }
    cached.store.hydrate({
      projectId,
      nodes: [failedNode],
      edges: [{ id: 'e-h1', projectId, source: 'src-x', target: 'out-hist-1' }],
    })
    cached.hydrated = true

    const failedRecord = createRunRecord({
      id: 'rec-hist-1',
      nodeId: 'out-hist-1',
      projectId,
      version: 1,
      createdAt: 2000,
      status: 'failed',
      inputs: [],
      params: { prompt: '海边日落', model: 'seedream', mode: 'image' },
      outputHashes: [],
      fingerprint: 'fp-h1',
      taskId: 'task-h1',
      durationMs: 900,
      errorText: '下载失败：https://soonstudio.ai/api/media/sunset.png',
      retryableOutputUrls: ['https://soonstudio.ai/api/media/sunset.png'],
      scope: {
        scopeVersion: 1,
        workbench: 'canvas',
        subjectId: 'out-hist-1',
        scopeId: projectId,
        operationId: 'op-h1',
      },
    })
    await platform.storage.open()
    await platform.storage.put('runRecords', failedRecord as unknown as { id: string } & Record<string, unknown>)

    const historyStore = createAssetLibraryStore(
      {
        list: async () => [],
        listHidden: async () => new Set(),
        listTagMap: async () => new Map(),
        save: async () => {},
        remove: async () => {},
        removeMany: async () => 0,
        setTags: async () => {},
      },
      {
        list: async () => [],
        listPage: async () => ({
          items: [
            {
              kind: 'failed',
              id: 'rec-hist-1',
              createdAt: 2000,
              prompt: '海边日落',
              model: 'seedream',
              projectId,
              nodeId: 'out-hist-1',
              errorText: failedRecord.errorText,
              retryableOutputUrls: failedRecord.retryableOutputUrls,
            },
          ],
          nextOffset: 1,
          hasMore: false,
          totalRuns: 1,
        }),
      },
    )
    await historyStore.load()
    expect(historyStore.getState().history[0]?.kind).toBe('failed')

    try {
      const res = await redownloadHistoryFailure({
        platform,
        recordId: 'rec-hist-1',
        projectId,
        nodeId: 'out-hist-1',
        urls: failedRecord.retryableOutputUrls,
        errorText: failedRecord.errorText,
        fallbackMode: 'image',
      })
      expect(res.ok).toBe(true)
      if (!res.ok) return
      expect(res.backfilledNode).toBe(true)

      historyStore.replaceFailedWithOutput('rec-hist-1', {
        hash: res.asset.hash,
        mime: res.asset.mime,
        bytes: res.asset.bytes.byteLength,
        width: res.asset.width,
        height: res.asset.height,
      })

      const nextHistory = historyStore.getState().history
      expect(nextHistory).toHaveLength(1)
      expect(nextHistory[0]).toMatchObject({
        kind: 'output',
        hash: res.asset.hash,
        mime: 'image/png',
        width: 1,
        height: 1,
      })

      const nodeAfter = cached.store.getSnapshot().nodes.find((n) => n.id === 'out-hist-1')!
      expect(nodeAfter.x).toBe(640)
      expect(nodeAfter.y).toBe(180)
      expect((nodeAfter.data as GenerationData).assetHash).toBe(res.asset.hash)

      const recordAfterRows = await platform.storage.query('runRecords', { id: 'rec-hist-1' })
      const recordAfter = recordAfterRows[0] as Record<string, unknown>
      expect(recordAfter.status).toBe('succeeded')
      expect(recordAfter.outputHashes).toEqual([res.asset.hash])
    } finally {
      forgetCanvasStore(projectId)
    }
  })
})
