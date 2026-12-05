import type { StoryboardEditorViewProps } from './StoryboardEditor.types'
import styles from './StoryboardPage.module.css'

export function StoryboardTopBar({
  doc,
  projectName,
  status,
  stats,
  exportActions,
  selected,
  shots,
  actions,
  executionStatus,
  imageActions,
  onOpenLogs,
}: StoryboardEditorViewProps & { onOpenLogs: () => void }) {
  return (
    <header className={styles.bar}>
      <div className={styles.titleWrap}>
        <h1 className={styles.title} data-storyboard-title>
          {doc.script.title || '未命名漫剧'}
        </h1>
        <p className={styles.sub}>{projectName || '漫剧项目'}{selected ? ' · ' + selected.title : ''}</p>
      </div>
      <p className={styles.stats} data-storyboard-stats>
        {stats.episodes} 集 · {stats.shots} 镜 · 粗排 {stats.durationSec} 秒
      </p>
      <span className={styles.status} role="status" data-storyboard-status>
        {status}
      </span>
      <button type="button" className={styles.ghost} disabled={!selected} data-storyboard-top-add-shot onClick={actions.addShot}>＋ 新增镜头</button>
      <button type="button" className={styles.primary} disabled={!selected || shots.length === 0 || executionStatus.isRunning} data-storyboard-top-run-all onClick={() => void imageActions.runEpisode()}>批量出图</button>
      <button
        type="button"
        className={styles.ghost}
        data-storyboard-log
        onClick={onOpenLogs}
      >
        日志
      </button>
      <button
        type="button"
        className={styles.primary}
        data-storyboard-export
        onClick={() => void exportActions.onExport()}
      >
        导出分镜表
      </button>
    </header>
  )
}
