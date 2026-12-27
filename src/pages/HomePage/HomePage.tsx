import { HomeFeaturedMedia } from './HomeFeaturedMedia'
import { useRef } from 'react'
import { HomeAgentComposer } from './HomeAgentComposer'
import { HomeMcpLauncherBar } from './HomeMcpLauncherBar'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { useProjectReadRetry } from '../../features/shared/project/useProjectReadRetry'
import { useNavigate } from 'react-router-dom'
import { requestNewProjectChoice } from '../../state/ui/newProjectChoice'
import { openGlobalSettings } from '../../state/ui/globalSettings'
import { usePlatform } from '../../app/providers/PlatformProvider'
import { useChannels } from '../../app/providers/ChannelStoreProvider'
import { getProjectsRevision, subscribeProjectsChanged } from '../../state/project/projectEvents'
import { WORKBENCHES, WORKBENCH_ORDER, projectRoute } from '../../domain/shared/workbench'
import type { ProjectListItem } from '../../domain/project/project'
import { formatRelative } from '../../domain/shared/time'
import { useAssetMeta } from '../../features/shared/assets/index'
import { CatLogo } from '../../app/CatLogo'
import { loadHomeDashboardData, type HomeLoadStatus } from './homeDataLoader'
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
      {asset.url && (asset.mime?.startsWith('video/')
        ? <video src={asset.url} muted preload="metadata" />
        : <img src={asset.url} alt="" decoding="async" loading="lazy" />)}
      <span className={styles.badge}>{WORKBENCHES[item.workbench].label}</span>
    </span>
    <strong>{item.name}</strong><small>{formatRelative(item.updatedAt)}</small>
  </button>
}

export function HomePage() {
  const scroll = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const { storage, storageAdmin } = usePlatform()
  const channels = useChannels()
  const state = useSyncExternalStore(channels.subscribe, channels.getState, channels.getState)
  const revision = useSyncExternalStore(subscribeProjectsChanged, getProjectsRevision, getProjectsRevision)
  const [recent, setRecent] = useState<ProjectListItem[]>([])
  const [projectsStatus, setProjectsStatus] = useState<HomeLoadStatus>('loading')
  const [accounts, setAccounts] = useState<number | null>(null)
  const [accountsStatus, setAccountsStatus] = useState<HomeLoadStatus>('loading')
  const [used, setUsed] = useState<number | null>(null)
  const [usedStatus, setUsedStatus] = useState<HomeLoadStatus>('loading')
  const [channelsStatus, setChannelsStatus] = useState<HomeLoadStatus>(
    state.loaded ? 'ready' : 'loading',
  )
  const [failures, setFailures] = useState(0)
  const storageDeadlocked = failures > 0
  const [retryId, setRetryId] = useState(0)
  const retry = useCallback(() => setRetryId(id => id + 1), [])
  useProjectReadRetry(failures, projectsStatus === 'loading', retry)
  const [restarting, setRestarting] = useState(false)

  useEffect(() => {
    let active = true
    setProjectsStatus('loading')
    setAccountsStatus('loading')
    setUsedStatus('loading')
    if (!channels.getState().loaded) setChannelsStatus('loading')

    void loadHomeDashboardData({ storage, channels }).then((result) => {
      if (!active) return
      if (result.projectsStatus === 'ready') setRecent(result.recent)
      setProjectsStatus(result.projectsStatus)
      setAccounts(result.accounts)
      setAccountsStatus(result.accountsStatus)
      setUsed(result.used)
      setUsedStatus(result.usedStatus)
      setChannelsStatus(result.channelsStatus)
      setFailures(count => result.storageDeadlocked ? count + 1 : 0)
    })

    return () => { active = false }
  }, [storage, channels, revision, retryId])

  const restartApp = async () => {
    setRestarting(true)
    try {
      if (storageAdmin?.restartApp) {
        await storageAdmin.restartApp()
        return
      }
    } catch {
      /* 壳重启失败时回退到前端重载 */
    }
    if (typeof window !== 'undefined') window.location.reload()
  }

  const latest = recent.find(item => item.workbench === 'canvas') ?? null
  const channelBadge = state.loaded
    ? state.channels.filter(c => c.enabled).length
    : channelsStatus === 'error'
      ? '异常'
      : '…'
  const accountBadge = accountsStatus === 'error'
    ? '异常'
    : accounts === null
      ? '…'
      : accounts
  const usageBadge = usedStatus === 'error'
    ? '异常'
    : used === null
      ? '…'
      : `${(used / 1024 ** 2).toFixed(1)} MB`

  return (
    <div ref={scroll} className={styles.page} data-home-page
      onPointerMove={event => {
        if (document.documentElement.dataset.motion === 'reduced') return
        const el = event.currentTarget
        const rect = el.getBoundingClientRect()
        el.style.setProperty('--spot-x', (event.clientX - rect.left) + 'px')
        el.style.setProperty('--spot-y', (event.clientY - rect.top + el.scrollTop) + 'px')
        el.style.setProperty('--spot-opacity', '1')
      }}
      onPointerLeave={e => e.currentTarget.style.setProperty('--spot-opacity', '0')}>
      <div className={styles.stageBackdrop} aria-hidden="true">
        <div className={styles.stageDotsBase} /><div className={styles.stageDotsLit} /><div className={styles.stageHalo} />
      </div>
      <main className={styles.inner}>
        {storageDeadlocked && (
          <div className={styles.deadlockBanner} role="alert" data-home-storage-alert>
            <span>部分本地数据暂时无法读取，可重试或重启空界。</span>
            <button type="button" className={styles.restartBtn} disabled={projectsStatus === 'loading'} onClick={retry}>
              {projectsStatus === 'loading' ? '读取中…' : '重试'}
            </button>
            <button
              type="button"
              className={styles.restartBtn}
              data-home-restart
              disabled={restarting}
              onClick={() => void restartApp()}
            >
              {restarting ? '正在重启…' : '立即重启空界'}
            </button>
          </div>
        )}
        <header className={styles.header}>
          <div className={styles.brand}><CatLogo size={76} />
            <div><h1 className={styles.title}>KONGJIE</h1><p className={styles.subtitle}>空界 · 让灵感落在画布上</p></div>
          </div>
          <div className={styles.status}>
            <button onClick={() => openGlobalSettings('channels')}>API 渠道 <b>{channelBadge}</b></button>
            <button onClick={() => openGlobalSettings('webChannels')}>网页账号 <b>{accountBadge}</b></button>
            <button onClick={() => openGlobalSettings('storage')}>存储 <b>{usageBadge}</b></button>
          </div>
        </header>
        <HomeAgentComposer scrollContainerRef={scroll} />
        <HomeMcpLauncherBar />
        <section className={styles.bento} aria-label="开始创作">
        <button type="button" className={styles.featured} data-home-featured-project={latest?.id ?? 'empty'}
          onClick={() => navigate(latest ? projectRoute('canvas', latest.id) : '/canvas')}>
          <HomeFeaturedMedia project={latest} />
          <span className={styles.featuredLabel}>{latest?.name ?? '无限画布'}</span>
        </button>
        <div className={styles.launchGrid}>
          {WORKBENCH_ORDER.map(id => <button key={id} className={styles.launch} onClick={() => navigate('/' + id)}><span className={styles.mark}>{LAUNCH[id].mark}</span><strong>新建{LAUNCH[id].title}</strong><small>{LAUNCH[id].hint}</small><span className={styles.arrow}>→</span></button>)}
        </div>
        </section>
        <div className={styles.sectionHead}><h2>最近编辑</h2>
          <button className={styles.primary} data-home-new onClick={requestNewProjectChoice}>＋ 新建项目</button><button className={styles.ghost} data-home-projects onClick={() => navigate('/projects')}>查看全部项目 →</button></div>
        {recent.length ? (
          <div className={styles.projectGrid}>{recent.map(item => <RecentProject key={item.id} item={item} onOpen={() => navigate(projectRoute(item.workbench, item.id))} />)}</div>
        ) : projectsStatus === 'loading' ? (
          <p className={styles.empty} data-home-projects-loading>加载项目中…</p>
        ) : projectsStatus === 'error' ? (
          <p className={styles.empty} data-home-projects-error>项目列表暂时无法加载，请稍后重试。</p>
        ) : (
          <p className={styles.empty} data-home-projects-empty>还没有最近项目，选择上方工作台创建你的第一个项目。</p>
        )}
      </main>
    </div>
  )
}
