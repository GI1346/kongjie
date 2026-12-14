import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createIndexedDbStorage,
  INDEXED_DB_MAX_RETRIES,
  INDEXED_DB_TIMEOUT_MS,
  IndexedDbDeadlockError,
  IndexedDbTimeoutError,
  type IndexedDbLike,
} from './indexedDbStorage'

function createFakeDb(opts: {
  openImpl: () => Promise<unknown>
  queryImpl?: () => Promise<unknown[]>
}): {
  db: IndexedDbLike
  openCalls: number
  closeCalls: number
  setOpen: (open: boolean) => void
} {
  let opened = false
  let openCalls = 0
  let closeCalls = 0
  const db = {
    isOpen: () => opened,
    open: async () => {
      openCalls += 1
      await opts.openImpl()
      opened = true
    },
    close: () => {
      closeCalls += 1
      opened = false
    },
    transaction: ((_mode: unknown, _tables: unknown, fn: () => unknown) =>
      Promise.resolve(fn())) as IndexedDbLike['transaction'],
    projects: {
      toArray: () => (opts.queryImpl ? opts.queryImpl() : Promise.resolve([])),
      where: () => ({
        equals: () => ({
          toArray: () => (opts.queryImpl ? opts.queryImpl() : Promise.resolve([])),
        }),
      }),
    },
  } as unknown as IndexedDbLike
  return {
    db,
    get openCalls() {
      return openCalls
    },
    get closeCalls() {
      return closeCalls
    },
    setOpen: (value: boolean) => {
      opened = value
    },
  }
}

describe('indexedDbStorage 超时检测与自动重连', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('db.open() 挂死超时后自动 close + reopen 重试 2 次，仍挂死则抛出 IndexedDbDeadlockError', async () => {
    vi.useFakeTimers()
    const fake = createFakeDb({
      openImpl: () => new Promise(() => {}),
    })
    const storage = createIndexedDbStorage('test-deadlock', {
      db: fake.db,
      timeoutMs: INDEXED_DB_TIMEOUT_MS,
      maxRetries: INDEXED_DB_MAX_RETRIES,
    })

    const promise = storage.open()
    const handled = promise.catch((error) => error)

    // 3 次尝试（首次 + 2 次重连），每次 3000ms
    await vi.advanceTimersByTimeAsync(INDEXED_DB_TIMEOUT_MS * 3 + 50)

    const error = await handled
    expect(error).toBeInstanceOf(IndexedDbDeadlockError)
    expect((error as IndexedDbDeadlockError).attempts).toBe(3)
    expect((error as IndexedDbDeadlockError).causeError).toBeInstanceOf(IndexedDbTimeoutError)
    expect(fake.openCalls).toBe(3)
    expect(fake.closeCalls).toBe(3)
  })

  it('db.open() 首次超时后 close + reopen 在第 2 次恢复成功', async () => {
    vi.useFakeTimers()
    let count = 0
    const fake = createFakeDb({
      openImpl: () => {
        count += 1
        if (count === 1) return new Promise(() => {})
        return Promise.resolve()
      },
    })
    const storage = createIndexedDbStorage('test-recover', {
      db: fake.db,
      timeoutMs: 3000,
      maxRetries: 2,
    })

    const promise = storage.open()
    await vi.advanceTimersByTimeAsync(3050)
    await expect(promise).resolves.toBeUndefined()
    expect(fake.openCalls).toBe(2)
    expect(fake.closeCalls).toBe(1)
  })

  it('query() 挂起超时时自动 close + reopen 并重试查询恢复数据', async () => {
    vi.useFakeTimers()
    let queryCount = 0
    const fake = createFakeDb({
      openImpl: () => Promise.resolve(),
      queryImpl: () => {
        queryCount += 1
        if (queryCount === 1) return new Promise(() => {})
        return Promise.resolve([{ id: 'p1', name: '大画布' }])
      },
    })
    fake.setOpen(true)
    const storage = createIndexedDbStorage('test-query-recover', {
      db: fake.db,
      timeoutMs: 3000,
      maxRetries: 2,
    })

    const promise = storage.query('projects', {})
    await vi.advanceTimersByTimeAsync(3050)
    await expect(promise).resolves.toEqual([{ id: 'p1', name: '大画布' }])
    expect(queryCount).toBe(2)
    expect(fake.closeCalls).toBeGreaterThanOrEqual(1)
    expect(fake.openCalls).toBe(1)
  })
})
