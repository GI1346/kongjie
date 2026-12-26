import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createSharedStorage,
  resolveSharedStoreToken,
  resolveSharedStoreUrl,
} from './sharedStorage'

function response(value: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => value,
  } as Response
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('shared storage', () => {
  it('release gate 的运行时端口优先于构建时 URL', () => {
    expect(resolveSharedStoreUrl(19877, 'http://127.0.0.1:28765')).toBe(
      'http://127.0.0.1:19877',
    )
    expect(resolveSharedStoreUrl('19878', '')).toBe('http://127.0.0.1:19878')
  })

  it('没有运行时端口时保持构建 URL，否则回退默认端口', () => {
    expect(resolveSharedStoreUrl(undefined, 'http://127.0.0.1:19000/')).toBe(
      'http://127.0.0.1:19000',
    )
    expect(resolveSharedStoreUrl(undefined, '')).toBe('http://127.0.0.1:28765')
    expect(resolveSharedStoreUrl('0', '')).toBe('http://127.0.0.1:28765')
  })

  it('运行时会话令牌优先于构建时令牌，且自动附加到请求头', async () => {
    expect(resolveSharedStoreToken('  rt-token  ', 'env-token')).toBe('rt-token')
    expect(resolveSharedStoreToken(undefined, '  env-token  ')).toBe('env-token')
    expect(resolveSharedStoreToken('', '   ')).toBeNull()

    const capturedHeaders: Array<Record<string, string>> = []
    vi.stubGlobal('window', { __QINGHUA_SHARED_STORE_TOKEN__: 'session-secret-1' })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        capturedHeaders.push((init?.headers ?? {}) as Record<string, string>)
        return response({ ok: true })
      }),
    )

    await createSharedStorage().put('nodes', { id: 'n1' })
    expect(capturedHeaders[0]).toMatchObject({
      'content-type': 'application/json',
      'x-qinghua-token': 'session-secret-1',
    })
  })

  it('open 接受当前共享存储协议', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        response({
          ok: true,
          service: 'qinghua-shared-store',
          version: 8,
        }),
      ),
    )

    await expect(createSharedStorage().open()).resolves.toBeUndefined()
  })

  it('open 明确拒绝旧共享存储，而不是静默使用慢后端', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        response({
          ok: true,
          service: 'qinghua-shared-store',
          version: 7,
        }),
      ),
    )

    await expect(createSharedStorage().open()).rejects.toThrow('共享存储服务版本过旧')
  })

  it('put 把 Uint8Array 编成可跨端传输的标记，query 再还原', async () => {
    const calls: Array<{ url: string; body: unknown }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
        if (url.endsWith('/query')) {
          return response({
            rows: [
              {
                id: 'a1',
                bytes: { __qhType: 'u8', base64: btoa(String.fromCharCode(1, 2, 3)) },
              },
            ],
          })
        }
        return response({ ok: true })
      }),
    )

    const storage = createSharedStorage()
    await storage.put('assets', { id: 'a1', bytes: new Uint8Array([1, 2, 3]) })
    const rows = await storage.query('assets', { id: 'a1' })

    expect(calls[0]!.body).toMatchObject({
      table: 'assets',
      row: { id: 'a1', bytes: { __qhType: 'u8' } },
    })
    expect(Array.from(rows[0]!.bytes as Uint8Array)).toEqual([1, 2, 3])
  })

  it('queryPage 把分页条件传到共享存储并还原行数据', async () => {
    const calls: Array<{ url: string; body: unknown }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
        return response({
          rows: [{ id: 'r1', projectId: 'p1', createdAt: 10 }],
          total: 201,
        })
      }),
    )

    const page = await createSharedStorage().queryPage?.(
      'runRecords',
      { projectId: 'p1', action: 'shot-image' },
      {
        missingFields: ['parentRunId'],
        ranges: [{ field: 'createdAt', from: 1, to: 20 }],
        orderBy: { field: 'createdAt', direction: 'desc' },
        offset: 198,
        limit: 3,
      },
    )

    expect(calls[0]!.url).toContain('/queryPage')
    expect(calls[0]!.body).toMatchObject({
      table: 'runRecords',
      filter: { projectId: 'p1', action: 'shot-image' },
      missingFields: ['parentRunId'],
      ranges: [{ field: 'createdAt', from: 1, to: 20 }],
      orderBy: { field: 'createdAt', direction: 'desc' },
      offset: 198,
      limit: 3,
    })
    expect(page).toMatchObject({
      rows: [{ id: 'r1', projectId: 'p1', createdAt: 10 }],
      total: 201,
    })
  })

  it('transaction 在回调成功后才一次提交，失败则一次都不提交', async () => {
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url)
        return response({ ok: true })
      }),
    )
    const storage = createSharedStorage()

    await storage.transaction(['nodes'], async (tx) => {
      await tx.put('nodes', { id: 'n1' })
      await tx.put('nodes', { id: 'n2' })
    })
    expect(urls.filter((url) => url.endsWith('/tx'))).toHaveLength(1)
    expect(urls.filter((url) => url.endsWith('/put'))).toHaveLength(0)

    urls.length = 0
    await expect(
      storage.transaction(['nodes'], async (tx) => {
        await tx.put('nodes', { id: 'n3' })
        throw new Error('stop')
      }),
    ).rejects.toThrow('stop')
    expect(urls.filter((url) => url.endsWith('/tx'))).toHaveLength(0)
  })

  it('事务之外的并发写不会混进当前事务，也不会被事务提交吞掉', async () => {
    const calls: Array<{ url: string; body: unknown }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
        return response({ ok: true })
      }),
    )
    const storage = createSharedStorage()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let entered!: () => void
    const ready = new Promise<void>((resolve) => {
      entered = resolve
    })
    const txRun = storage.transaction(['nodes'], async (tx) => {
      await tx.put('nodes', { id: 'tx-row', projectId: 'p1' })
      entered()
      await gate
    })
    await ready
    await storage.put('nodes', { id: 'outside-row', projectId: 'p1' })
    release()
    await txRun

    const direct = calls.find((call) => call.url.endsWith('/put'))
    const atomic = calls.find((call) => call.url.endsWith('/tx'))
    expect(direct?.body).toMatchObject({ table: 'nodes', row: { id: 'outside-row' } })
    expect(atomic?.body).toMatchObject({ ops: [{ kind: 'put', table: 'nodes' }] })
    expect(JSON.stringify(atomic?.body)).not.toContain('outside-row')
  })

  it('activeDataDir 从 /health 读取实际目录并在失败或缺失时返回 null', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        response({ ok: true, service: 'qinghua-shared-store', version: 8, dataDir: '  E:/软件/无限画布/轻画/data-v2  ' }),
      )
      .mockResolvedValueOnce(
        response({ ok: true, service: 'qinghua-shared-store', version: 8 }),
      )
      .mockResolvedValueOnce(response({ ok: true, service: 'other', version: 8, dataDir: 'E:/wrong' }))
      .mockRejectedValueOnce(new Error('network error'))
    vi.stubGlobal('fetch', fetchMock)

    const storage = createSharedStorage()
    await expect(storage.activeDataDir?.()).resolves.toBe('E:/软件/无限画布/轻画/data-v2')
    await expect(storage.activeDataDir?.()).resolves.toBeNull()
    await expect(storage.activeDataDir?.()).resolves.toBeNull()
    await expect(storage.activeDataDir?.()).resolves.toBeNull()
  })
})
