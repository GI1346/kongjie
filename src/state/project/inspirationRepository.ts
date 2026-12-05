import type { NetworkPort, StoragePort } from '../../platform/ports'
import {
  dedupeIds,
  parseInspirationCases,
  parseReadmeCases,
  parseRequestCases,
  parseTextCases,
  type InspirationCase,
} from '../../domain/inspiration/cases'
import type { InspirationSource } from '../../domain/inspiration/sources'
import { errorTextOf } from '../../shared/result'
import { inspirationMediaUrls, validatedInspirationMime } from '../../domain/inspiration/media'
import { invalidateAssets } from '../../platform/assetInvalidation'
import { fingerprintBytes } from '../../domain/shared/hash'

/**
 * 一个来源的**索引缓存**。
 *
 * 只有索引：标题 / 提示词 / 标签 / 预览图外链 / 出处。媒体一个字节都不落地 ——
 * 用户 2026-10-14 明确说过「同步本地太大了，因为里面还有视频」。
 */
export interface CachedSource {
  sourceId: string
  cases: InspirationCase[]
  /** 上次**成功**拉到的时间（失败时保留旧值，界面靠它说明这是什么时候的数据） */
  fetchedAt: number
  /** 本次刷新失败的原因（有它就说明屏幕上这份是上一次的） */
  error?: string
}

export interface InspirationRepository {
  readAll(): Promise<CachedSource[]>
  read(sourceId: string): Promise<CachedSource | null>
  remove(sourceId: string): Promise<void>
  /**
   * 拉一个来源的数据文件并解析。
   *
   * **失败不抛、也不覆盖旧缓存**：网络抖一下就把几 MB 的好数据换成空表，
   * 用户下次打开只会看到一个空页面，比「这次没刷成功」糟糕得多。
   */
  refresh(source: InspirationSource, signal: AbortSignal): Promise<CachedSource>
  /** 首次看到某张预览图时把字节缓存到本地；失败返回 null，不阻塞卡片显示外链。 */
  cacheImage(sourceId: string, caseId: string, url: string, force?: boolean): Promise<string | null>
}

const write = (
  storage: StoragePort,
  sourceId: string,
  cases: InspirationCase[],
  fetchedAt: number,
) => storage.put('inspirationCache', { id: sourceId, sourceId, cases, fetchedAt })

const queues = new WeakMap<StoragePort, Map<string, Promise<unknown>>>()
const jobs = new WeakMap<StoragePort, Map<string, Promise<string | null>>>()
const paused = new WeakSet<StoragePort>()
export function inspirationWritesPaused(storage: StoragePort): boolean { return paused.has(storage) }
/** Quiesce writes before global cleanup; pending network results are discarded while paused. */
export async function pauseInspirationWrites(storage: StoragePort): Promise<() => void> {
  paused.add(storage)
  await Promise.allSettled([...(queues.get(storage)?.values() ?? [])])
  return () => { paused.delete(storage) }
}
function serial<T>(storage: StoragePort, id: string, run: () => Promise<T>): Promise<T> {
  const queue = queues.get(storage) ?? new Map<string, Promise<unknown>>()
  queues.set(storage, queue)
  const next = (queue.get(id) ?? Promise.resolve()).catch(() => undefined).then(run)
  queue.set(id, next)
  return next.finally(() => { if (queue.get(id) === next) queue.delete(id) })
}

export function createInspirationRepository(
  storage: StoragePort,
  network: NetworkPort,
  desktopProxy = false,
): InspirationRepository {
  const imageCacheJobs = jobs.get(storage) ?? new Map<string, Promise<string | null>>()
  jobs.set(storage, imageCacheJobs)
  async function pull(url: string, signal: AbortSignal, max: number) {
    return network.request({ url, method: 'GET', timeoutMs: 30_000, ...(desktopProxy ? { publicOnly: true } : {}), maxResponseBytes: max }, signal)
  }
  const toCached = (row: Record<string, unknown> | undefined): CachedSource | null => {
    if (!row) return null
    const sourceId = typeof row.sourceId === 'string' ? row.sourceId : String(row.id ?? '')
    if (!sourceId) return null
    return {
      sourceId,
      /**
       * 缓存里可能是**修 id 去重之前**存下来的重复数据；读的时候再兜一次，
       * 否则用户不点「刷新案例」就仍然会踩到 React key 冲突（切来源卡片不换）。
       */
      cases: Array.isArray(row.cases) ? dedupeIds(row.cases as InspirationCase[]) : [],
      fetchedAt: typeof row.fetchedAt === 'number' ? row.fetchedAt : 0,
    }
  }

  const repo: InspirationRepository = {
    async readAll() {
      const rows = (await storage.query('inspirationCache', {})) as unknown as Record<
        string,
        unknown
      >[]
      return rows.map(toCached).filter((x): x is CachedSource => x !== null)
    },

    async read(sourceId) {
      const rows = (await storage.query('inspirationCache', {
        id: sourceId,
      })) as unknown as Record<string, unknown>[]
      return toCached(rows[0])
    },

    async remove(sourceId) {
      await serial(storage, sourceId, () => storage.delete('inspirationCache', sourceId))
    },

    async refresh(source, signal) {
      const previous = await repo.read(source.id)
      try {
        if (paused.has(storage)) throw new Error('存储清理中')
        const multiUrls = source.dataUrls?.length ? source.dataUrls : null
        const multi = !!multiUrls
        const urls =
          multiUrls ??
          [source.dataUrl, source.fallbackDataUrl].filter(
            (url): url is string => typeof url === 'string' && url.length > 0,
          )
        const allCases: InspirationCase[] = []
        let partialError: string | undefined
        const readOne = async (url: string): Promise<InspirationCase[]> => {
          let res: Awaited<ReturnType<NetworkPort['request']>> | undefined
          let error: unknown
          for (const candidate of inspirationMediaUrls(url)) {
            try {
              const next = await pull(candidate, signal, 30 * 1024 * 1024)
              if (next.status < 200 || next.status >= 300) throw new Error('HTTP ' + next.status)
              res = next; break
            } catch (err) { error = err }
          }
          if (!res) throw error ?? new Error('无可用公开来源')
          const cases =
            source.format === 'readme'
              ? parseReadmeCases(await res.text(), source)
              : source.format === 'text'
                ? parseTextCases(await res.text(), source, url)
              : source.format === 'request'
                ? parseRequestCases(await res.text(), source, url)
                : parseInspirationCases(await res.json(), source)
          if (cases.length === 0) {
            throw new Error('这个来源这次没解析出任何案例（可能上游改了数据格式）')
          }
          return cases
        }

        if (multi) {
          const results = await Promise.allSettled(urls.map(readOne))
          const failed = results.filter(
            (result): result is PromiseRejectedResult => result.status === 'rejected',
          )
          for (const result of results) {
            if (result.status === 'fulfilled') allCases.push(...result.value)
          }
          if (allCases.length === 0 && failed[0]) throw failed[0].reason
          if (failed.length > 0) {
            partialError = `部分分片加载失败：${errorTextOf(failed[0]!.reason)}`
          }
        } else {
          let lastError: unknown
          for (const url of urls) {
            try {
              allCases.push(...(await readOne(url)))
              break
            } catch (error) {
              lastError = error
            }
          }
          if (allCases.length === 0 && lastError) throw lastError
        }
        if (allCases.length === 0) {
          throw new Error('这个来源没有可用数据文件')
        }
        const fresh = dedupeIds(allCases)
        const freshIds = new Set(fresh.map((item) => item.id))
        const cases =
          partialError && previous?.cases.length
            ? dedupeIds([
                ...previous.cases.filter((item) => !freshIds.has(item.id)),
                ...fresh,
              ])
            : fresh
        const fetchedAt = Date.now()
        const merged = await serial(storage, source.id, async () => {
          signal.throwIfAborted()
          if (paused.has(storage)) throw new Error('存储清理中')
          const latest = await repo.read(source.id)
          const prior = new Map(latest?.cases.map(item => [item.id,item]))
          // Recompute the partial merge at commit time too; an earlier snapshot must not revive a removed hash.
          const next = (partialError && latest ? dedupeIds([...latest.cases.filter(item => !freshIds.has(item.id)), ...fresh]) : cases).map(item => {
            const old = prior.get(item.id)
            return old?.imageHash && old.imageUrl === item.imageUrl ? { ...item, imageHash: old.imageHash } : item
          })
          await write(storage, source.id, next, fetchedAt)
          return next
        })
        return {
          sourceId: source.id,
          cases: merged,
          fetchedAt,
          ...(partialError ? { error: partialError } : {}),
        }
      } catch (e) {
        return {
          sourceId: source.id,
          cases: previous?.cases ?? [],
          fetchedAt: previous?.fetchedAt ?? 0,
          error: errorTextOf(e),
        }
      }
    },

    async cacheImage(sourceId, caseId, url, force = false) {
      if (paused.has(storage)) return null
      const key = JSON.stringify([sourceId,caseId,url,force])
      const existing = imageCacheJobs.get(key)
      if (existing) return existing
      const job = (async (): Promise<string | null> => {
        try {
          const hit = (await repo.read(sourceId))?.cases.find(item => item.id === caseId && item.imageUrl === url)
          if (!hit) return null
          if (hit.imageHash && !force) {
            try {
              const [asset] = await storage.query('assets', {id:hit.imageHash})
              if (asset?.bytes instanceof Uint8Array && validatedInspirationMime(asset.bytes,String(asset.mime ?? ''))) return hit.imageHash
            } catch { /* Missing backing file: re-fetch. */ }
          }
          let image: { bytes: Uint8Array; mime: string } | undefined
          for (const candidate of inspirationMediaUrls(url)) {
            try {
              const response = await pull(candidate, new AbortController().signal, 20 * 1024 * 1024)
              if (response.status < 200 || response.status >= 300) continue
              const bytes = new Uint8Array(await response.arrayBuffer())
              const header = Object.entries(response.headers).find(([name]) => name.toLowerCase() === 'content-type')?.[1] ?? ''
              const mime = validatedInspirationMime(bytes, header)
              if (mime && bytes.length <= 20 * 1024 * 1024) { image = { bytes, mime }; break }
            } catch { /* Retry only a known mirror. */ }
          }
          const hash = image ? await fingerprintBytes(image.bytes) : null
          return await serial(storage, sourceId, async () => {
            if (paused.has(storage)) return null
            const latest = await repo.read(sourceId)
            const current = latest?.cases.find(item => item.id === caseId && item.imageUrl === url)
            if (!latest || !current) return null
            if (image && hash) await storage.put('assets', { id: hash, hash, ...image, createdAt: Date.now(), projectId: 'inspiration-library' })
            // If another cache job repaired this case in the meantime, never overwrite its result with a failure.
            if (!hash && current.imageHash !== hit.imageHash) return current.imageHash ?? null
            const cases = latest.cases.map(item => {
              if (item.id !== caseId) return item
              const {imageHash: _old, ...rest} = item
              void _old
              return hash ? { ...rest, imageHash: hash } : rest
            })
            await write(storage, sourceId, cases, latest.fetchedAt)
            if (force && hash) invalidateAssets([hash])
            return hash
          })
        } catch { return null }
        finally { imageCacheJobs.delete(key) }
      })()
      imageCacheJobs.set(key, job)
      return job
    },
  }
  return repo
}
