import { useEffect, useState } from 'react'
import { usePlatform } from '../../app/providers/PlatformProvider'
import type { NodeSnapshot } from '../../domain/canvas/model/node'
import type { ProjectListItem } from '../../domain/project/project'
import { useAssetMeta } from '../../features/shared/assets/index'
import { Icon, Image as IconImage } from '../../ui/icon'
import styles from './HomePage.module.css'

function readNodeHash(node: NodeSnapshot): string | undefined {
  const data = node.data as Record<string, unknown> | undefined
  if (!data) return undefined
  if (typeof data.assetMime === 'string' && data.assetMime.trim().toLowerCase().startsWith('audio/')) {
    return undefined
  }
  for (const key of ['batchResultHash', 'assetHash']) {
    const raw = data[key]
    if (typeof raw === 'string' && raw.trim()) return raw.trim()
  }
  return undefined
}

/**
 * 首页「继续上次创作」全幅作品封面：优先取 project.coverHash，
 * 缺失时兜底查最近更新节点的 batchResultHash / assetHash，无图时呈现极简工作室底态。
 */
export function HomeFeaturedMedia({
  project,
  onMediaChange,
}: {
  project: ProjectListItem | null
  onMediaChange?: (hasMedia: boolean) => void
}) {
  const platform = usePlatform()
  const [fallbackHash, setFallbackHash] = useState<string | undefined>(undefined)

  const directHash = project?.coverHash?.trim() || undefined

  useEffect(() => {
    if (!project || directHash) {
      setFallbackHash(undefined)
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const rows = await platform.storage.query('nodes', { projectId: project.id })
        if (cancelled) return
        const ordered = rows
          .map((row, idx) => ({ node: row as unknown as NodeSnapshot, idx }))
          .sort((a, b) => ((b.node as { updatedAt?: number }).updatedAt ?? b.idx) - ((a.node as { updatedAt?: number }).updatedAt ?? a.idx))
        let found: string | undefined
        for (const item of ordered) {
          const h = readNodeHash(item.node)
          if (h) {
            found = h
            break
          }
        }
        setFallbackHash(found)
      } catch {
        if (!cancelled) setFallbackHash(undefined)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [directHash, platform.storage, project])

  const resolvedHash = directHash ?? fallbackHash
  const meta = useAssetMeta(resolvedHash)
  const isAudio = Boolean(meta.mime?.toLowerCase().startsWith('audio/'))
  const hasMedia = Boolean(meta.url) && !isAudio

  useEffect(() => {
    onMediaChange?.(hasMedia)
  }, [hasMedia, onMediaChange])

  if (!meta.url || isAudio) {
    return (
      <div className={styles.featuredEmptyBg} data-home-featured-empty aria-hidden="true">
        <span className={styles.featuredEmptyBadge}>
          <Icon icon={IconImage} size="sm" />
          <span>{project ? '打开画布继续编排与生成' : '新建无限画布开始创作'}</span>
        </span>
      </div>
    )
  }

  return (
    <div className={styles.featuredMediaStage} data-home-featured-media={meta.mime?.startsWith('video/') ? 'video' : 'image'}>
      {meta.mime?.startsWith('video/') ? (
        <video className={styles.featuredMediaEl} src={meta.url} muted playsInline preload="metadata" />
      ) : (
        <img className={styles.featuredMediaEl} src={meta.url} alt="" aria-hidden="true" draggable={false} />
      )}
    </div>
  )
}
