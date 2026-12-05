import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { usePlatform } from '../../app/providers/PlatformProvider'
import { withPreparedProjectRuntimes } from '../../app/ProjectRuntimeRegistry'
import { invalidateAssets } from '../../platform/assetInvalidation'
import { pauseInspirationWrites } from '../../state/project/inspirationRepository'
import { notifyProjectsChanged } from '../../state/project/projectEvents'
import type { GlobalCleanupStats } from '../../platform/ports'
import { useNavigate } from 'react-router-dom'
import styles from './StoragePanel.module.css'

const mb = (n: number) => n > 0 && n < 10 * 1024 ? n + ' B' : (n / 1024 / 1024).toFixed(2) + ' MB'

export function GlobalCleanupCard({ onCleaned, disabled }: { onCleaned(): void; disabled: boolean }) {
  const { storage, storageAdmin: admin } = usePlatform()
  const navigate = useNavigate()
  const [estimate, setEstimate] = useState<GlobalCleanupStats | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<GlobalCleanupStats | null>(null)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLElement>(null)
  useEffect(() => { if (running) dialog.current?.focus() }, [running])
  useEffect(() => {
    let alive = true
    if (admin?.inspectGlobalCleanup) void admin.inspectGlobalCleanup().then(value => { if (alive) setEstimate(value) }).catch(err => { if (alive) setError(String(err)) })
    return () => { alive = false }
  }, [admin])
  const purge = async () => {
    if (!admin?.purgeGlobalData || running) return
    setRunning(true); setError('')
    let resume: (() => void) | undefined
    try {
      resume = await pauseInspirationWrites(storage)
      const ids = (await storage.query('projects', {}, { fields: ['id'] })).map(row => row.id)
      const stats = await withPreparedProjectRuntimes(ids, () => admin.purgeGlobalData!(), { includeRegistered: true })
      invalidateAssets(); notifyProjectsChanged(); setResult(stats); onCleaned()
      navigate('/projects')
      try { setEstimate(await admin.inspectGlobalCleanup?.() ?? null) } catch { setEstimate(null) }
    } catch (err) { resume?.(); setError(String(err)) }
    finally { setRunning(false) }
  }
  if (!admin?.inspectGlobalCleanup || !admin.purgeGlobalData) return null
  return <section className={styles.globalCleanup} data-global-cleanup>
    <div className={styles.blockHead}><div><h3 className={styles.title}>全局深度清理</h3>
      <p className={styles.caption}>预计可释放 {estimate ? mb(estimate.estimatedBytes) : '统计中…'}</p></div>
      <button type="button" className={styles.dangerAction} disabled={disabled || !estimate || running} onClick={() => { setResult(null); setConfirm(true) }}>一键深度清理</button></div>
    {estimate && <p className={styles.meta}>媒体 {mb(estimate.mediaBytes)} · 缓存 {mb(estimate.cacheBytes)} · 日志 {mb(estimate.logBytes)}</p>}
    {error && <p role="alert" className={styles.dangerText}>{error}</p>}
    {confirm && createPortal(<div className={styles.cleanupScrim}>
      <section ref={dialog} tabIndex={-1} className={styles.cleanupDialog} role="dialog" aria-modal="true" aria-label="确认全局深度清理" onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!running && !result) setConfirm(false) }
        if (event.key === 'Tab') {
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
          const first = buttons[0], last = buttons.at(-1)
          if (!first || (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
            event.preventDefault(); (event.shiftKey ? last : first)?.focus()
          }
        }
      }}>
        <h3 className={styles.title}>{result ? '清理完成' : '确认全局深度清理（不可恢复）'}</h3>
        {result ? <p data-global-cleanup-result role="status">已清理 {result.counts.projects ?? 0} 个项目、{result.counts.assets ?? 0} 份素材、{result.counts.runRecords ?? 0} 条日志，实际释放 {mb(result.freedBytes)}。
          {result.fileFailures > 0 && ' 有 ' + result.fileFailures + ' 个文件或压缩操作未能完成。'}{(result.remainingCacheBytes ?? 0) > 0 && ' 仍有 ' + mb(result.remainingCacheBytes!) + ' 网页缓存未释放。'}</p> : <div className={styles.cleanupColumns}>
          <div className={styles.cleanupKeep}><strong>将严格保留</strong><ul><li>API 中转配置与密钥</li><li>网页渠道登录账号</li><li>自建技能</li></ul></div>
          <div className={styles.cleanupRemove}><strong>将一律清除</strong><ul><li>全部项目与回收站</li><li>图片视频与缩略图缓存</li><li>生成历史与灵感缓存</li><li>运行日志与网页壳垃圾缓存</li></ul></div>
        </div>}
        {running && <p role="status">正在停止项目运行并清理数据，请勿关闭应用…</p>}
        {error && <p role="alert" className={styles.dangerText}>{error}</p>}
        <div className={styles.headActions}>
          <button autoFocus type="button" className={styles.btn} disabled={running} onClick={() => { setConfirm(false); if (result) window.location.reload() }}>{result ? '完成，刷新工作区' : '取消'}</button>
          {!result && <button type="button" className={styles.dangerAction} disabled={running} onClick={() => void purge()}>确认彻底清理</button>}
        </div>
      </section>
    </div>, document.body)}
  </section>
}
