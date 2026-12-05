import { useEffect, useMemo, useState } from 'react'
import { useAssetMeta } from '../../features/shared/assets'
import type { InspirationCase } from '../../domain/inspiration/cases'
import { inspirationMediaUrls } from '../../domain/inspiration/media'
import type { InspirationRepository } from '../../state/project/inspirationRepository'
import styles from './InspirationPage.module.css'

type OnCached = (sourceId: string, caseId: string, hash: string | null) => void

export function useInspirationPreview(item: InspirationCase, repo: InspirationRepository, onCached?: OnCached) {
  const urls = useMemo(() => inspirationMediaUrls(item.imageUrl), [item.imageUrl])
  const [remoteIndex, setRemoteIndex] = useState(0)
  const [badHash, setBadHash] = useState<string | null>(null)
  const [repaired, setRepaired] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => { setRemoteIndex(0); setBadHash(null); setRepaired(null); setRetry(0) }, [item.sourceId,item.id,item.imageUrl])
  const hash = repaired || item.imageHash
  const cached = useAssetMeta(hash && hash !== badHash ? hash : undefined, { preferThumb: true })
  const local = hash && hash !== badHash ? cached.url : null
  const src = local || urls[remoteIndex] || ''
  useEffect(() => {
    if (!item.imageUrl) return
    let alive = true
    const force = retry > 0
    void repo.cacheImage(item.sourceId,item.id,item.imageUrl,force).then(next => {
      if (!alive) return
      if (next && (next !== item.imageHash || force)) { setRepaired(next); setBadHash(previous => previous === next ? previous : null) }
      if (!next && item.imageHash) setBadHash(item.imageHash)
      if (next !== (item.imageHash ?? null)) onCached?.(item.sourceId,item.id,next)
    })
    return () => { alive = false }
  }, [item.id,item.sourceId,item.imageUrl,item.imageHash,repo,onCached,retry])
  return {
    src, local: Boolean(local),
    fail() {
      if (local && hash) { setBadHash(hash); setRepaired(null); setRemoteIndex(0); setRetry(n => n + 1) }
      else setRemoteIndex(index => index + 1)
    },
    retry() { setRemoteIndex(0); setBadHash(null); setRepaired(null); setRetry(n => n + 1) },
  }
}

export function InspirationShot({ item, repo, onCached, onOpen }: { item: InspirationCase; repo: InspirationRepository; onCached: OnCached; onOpen(): void }) {
  const preview = useInspirationPreview(item,repo,onCached)
  if (item.videoUrl) return <video src={item.videoUrl} poster={preview.src || undefined} muted playsInline preload="metadata"
    data-inspiration-open data-inspiration-cached={preview.local ? 'true' : undefined} onClick={onOpen} />
  if (preview.src) return <img key={preview.src} src={preview.src} alt={item.title} loading="lazy" referrerPolicy="no-referrer"
    data-inspiration-open data-inspiration-cached={preview.local ? 'true' : undefined} onClick={onOpen} onError={preview.fail} />
  return <span className={styles.shotEmpty}>{item.imageUrl ? <>图片暂时无法加载<button type="button" className={styles.imageRetry} data-inspiration-retry onClick={preview.retry}>重试加载</button></> : '没有预览图'}</span>
}
