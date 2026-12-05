import { useEffect, useState, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { requestNewProjectChoice } from '../../state/ui/newProjectChoice'
import { openGlobalSettings } from '../../state/ui/globalSettings'
import { usePlatform } from '../../app/providers/PlatformProvider'
import { useChannels } from '../../app/providers/ChannelStoreProvider'
import { createProjectRepository } from '../../state/project/repository'
import { getProjectsRevision, subscribeProjectsChanged } from '../../state/project/projectEvents'
import { createWebChannelAccountStore } from '../../state/project/webChannelAccountStore'
import { WORKBENCHES, WORKBENCH_ORDER, projectRoute, type WorkbenchId } from '../../domain/shared/workbench'
import type { ProjectListItem } from '../../domain/project/project'
import { formatRelative } from '../../domain/shared/time'
import { useAssetMeta } from '../../features/shared/assets/index'
import { CatLogo } from '../../app/CatLogo'
import styles from './HomePage.module.css'

const LAUNCH = {
  canvas: { title: '无限画布', hint: '自由连接素材、提示词与生成节点', mark: '↗' },
  ecommerce: { title: '电商工作台', hint: '商品素材、营销方案与成图制作', mark: '▦' },
  storyboard: { title: '漫剧分镜', hint: '组织剧本、分集与逐镜生成', mark: '▤' },
}

function RecentProject({ item, onOpen }: { item: ProjectListItem; onOpen: () => void }) {
  const asset = useAssetMeta(item.coverHash ?? undefined, { preferThumb: true })
  return <button type="button" className={styles.project} onClick={onOpen} title={item.name}>
    <span className={styles.cover}>
      {asset.url && (asset.mime?.startsWith('video/') ? <video src={asset.url} muted preload="metadata" /> : <img src={asset.url} alt="" />)}
      <span className={styles.badge}>{WORKBENCHES[item.workbench].label}</span>
    </span>
    <strong>{item.name}</strong><small>{formatRelative(item.updatedAt)}</small>
  </button>
}

export function HomePage() {
  const navigate = useNavigate()
  const { storage } = usePlatform()
  const channels = useChannels()
  const state = useSyncExternalStore(channels.subscribe, channels.getState, channels.getState)
  const revision = useSyncExternalStore(subscribeProjectsChanged, getProjectsRevision, getProjectsRevision)
  const [recent, setRecent] = useState<ProjectListItem[]>([])
  const [accounts, setAccounts] = useState<number | null>(null)
  const [used, setUsed] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    void createProjectRepository(storage).list().then(items => { if (active) setRecent([...items].sort((a,b) => b.updatedAt-a.updatedAt).slice(0, 8)) }).catch(() => {})
    void createWebChannelAccountStore(storage).load().then(pool => { if (active) setAccounts(pool.accounts.length) }).catch(() => {})
    void storage.estimateUsage().then(value => { if (active) setUsed(value.used) }).catch(() => {})
    return () => { active = false }
  }, [storage, revision])
  const create = async (workbench: WorkbenchId) => {
    setBusy(true)
    setError('')
    try {
      const item = await createProjectRepository(storage).create({ workbench })
      navigate(projectRoute(workbench, item.id))
    } catch { setError('创建项目失败，请重试'); setBusy(false) }
  }
  return (
    <div className={styles.page} data-home-page>
      <main className={styles.inner}>
        <header className={styles.header}>
          <div><div className={styles.brand}><CatLogo size={24} /> 空界工作室</div>
            <h1 className={styles.title}>欢迎回来</h1><p className={styles.subtitle}>从一个想法开始，在这里继续你的创作。</p></div>
          <div className={styles.status}>
            <button onClick={() => openGlobalSettings('channels')}>API 渠道 <b>{state.loaded ? state.channels.filter(c => c.enabled).length : '…'}</b></button>
            <button onClick={() => openGlobalSettings('webChannels')}>网页账号 <b>{accounts ?? '…'}</b></button>
            <button onClick={() => openGlobalSettings('storage')}>存储 <b>{used === null ? '…' : `${(used / 1024 ** 2).toFixed(1)} MB`}</b></button>
          </div>
        </header>
        <div className={styles.sectionHead}><h2>开始创作</h2><button className={styles.primary} data-home-new onClick={requestNewProjectChoice}>＋ 新建项目</button></div>
        <div className={styles.launchGrid}>
          {WORKBENCH_ORDER.map(id => <button key={id} disabled={busy} className={styles.launch} onClick={() => void create(id)}><span className={styles.mark}>{LAUNCH[id].mark}</span><strong>新建{LAUNCH[id].title}</strong><small>{LAUNCH[id].hint}</small><span className={styles.arrow}>→</span></button>)}
        </div>
        {error && <p role="alert">{error}</p>}
        <div className={styles.sectionHead}><h2>最近编辑</h2><button className={styles.ghost} data-home-projects onClick={() => navigate('/projects')}>查看全部项目 →</button></div>
        {recent.length ? <div className={styles.projectGrid}>{recent.map(item => <RecentProject key={item.id} item={item} onOpen={() => navigate(projectRoute(item.workbench,item.id))} />)}</div> : <p className={styles.empty}>还没有最近项目，选择上方工作台创建你的第一个项目。</p>}
      </main>
    </div>
  )
}
