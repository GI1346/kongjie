import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Icon, Play } from '../../ui/icon'
import type { StoryboardEditorViewProps, StoryboardStage } from './StoryboardEditor.types'
import stageStyles from './StoryboardStages.module.css'

export function StoryboardTopBar({
  doc,
  status,
  stats,
  selected,
  imageActions,
  executionStatus,
  shots,
  timeline,
  timelineSrt,
  timelineSrtCues,
  rendering,
  canRenderLocally,
  stage,
  onStageChange,
  actions,
  exportActions,
  onOpenLogs,
}: StoryboardEditorViewProps & {
  stage: StoryboardStage
  onStageChange: (stage: StoryboardStage) => void
  onOpenLogs: () => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menuWrapRef = useRef<HTMLDivElement>(null)
  const assetCount = doc.characters.length + doc.scenes.length

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (menuWrapRef.current?.contains(event.target as Node)) return
      setMenuOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setMenuOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [menuOpen])

  const tabs: readonly { id: StoryboardStage; label: string }[] = [
    { id: 'script', label: '① 原文与剧本' },
    { id: 'cast', label: `② 角色与场景 (${assetCount})` },
    { id: 'shots', label: '③ 分集与分镜制作' },
  ]

  return (
    <header className={stageStyles.topBar}>
      <div className={stageStyles.topLeft}>
        <h1 className={stageStyles.topTitle} data-storyboard-title>
          {doc.script.title || '未命名漫剧'}
        </h1>
        <p className={stageStyles.topStats} data-storyboard-stats>
          {stats.episodes} 集 · {stats.shots} 镜 · 粗排 {stats.durationSec} 秒
        </p>
        {status ? (
          <span className={stageStyles.topStatus} role="status" data-storyboard-status>
            {status}
          </span>
        ) : (
          <span className={stageStyles.topStatus} role="status" data-storyboard-status />
        )}
      </div>

      <nav className={stageStyles.stageTabs} role="tablist" aria-label="漫剧制作阶段">
        {tabs.map((tab) => {
          const active = stage === tab.id
          return (

        <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={
                active ? `${stageStyles.stageTab} ${stageStyles.stageTabOn}` : stageStyles.stageTab
              }
              data-storyboard-stage-tab={tab.id}
              onClick={() => onStageChange(tab.id)}
            >
              {tab.label}
            </button>
          )
        })}
      </nav>

      <div className={stageStyles.topRight}>
          <button type="button" className={stageStyles.topBtn} disabled={!selected} data-storyboard-top-add-shot onClick={actions.addShot}>＋ 新增镜头</button>
      <button type="button" className={stageStyles.topBtn} disabled={!selected || shots.length === 0 || executionStatus.isRunning} data-storyboard-top-run-all onClick={() => void imageActions.runEpisode()}>批量出图</button>
        <button
          type="button"
          className={stageStyles.topBtn}
          data-storyboard-preview
          disabled={timeline.clips.length === 0}
          onClick={actions.openPreview}
        >
          <Icon icon={Play} px={13} />
          <span>预览这一集</span>
        </button>

        <div className={stageStyles.exportGroup} ref={menuWrapRef}>
          <button
            type="button"
            className={stageStyles.exportMain}
            data-storyboard-export
            onClick={() => {
              setMenuOpen(false)
              void exportActions.onExport()
            }}
          >
            导出分镜表
          </button>
          <button
            type="button"
            className={stageStyles.exportCaret}
            aria-label="更多导出选项"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            data-storyboard-export-menu-toggle
            onClick={() => setMenuOpen((cur) => !cur)}
          >
            <Icon icon={ChevronDown} px={14} />
          </button>
          {menuOpen ? (
            <div className={stageStyles.exportMenu} role="menu" data-storyboard-export-menu>
              <button
                type="button"
                role="menuitem"
                className={stageStyles.exportMenuItem}
                data-storyboard-export-pack
                disabled={shots.length === 0}
                onClick={() => {
                  setMenuOpen(false)
                  void exportActions.onExportPack()
                }}
              >
                导出合成包
              </button>
              <button
                type="button"
                role="menuitem"
                className={stageStyles.exportMenuItem}
                data-storyboard-export-srt
                disabled={!timelineSrt}
                title={
                  timelineSrt
                    ? `下载这一集的 SRT，共 ${timelineSrtCues} 条字幕`
                    : '这一集还没有可导出的台词字幕'
                }
                onClick={() => {
                  setMenuOpen(false)
                  void exportActions.onExportSrt()
                }}
              >
                导出 SRT
              </button>
              {canRenderLocally ? (
                <button
                  type="button"
                  role="menuitem"
                  className={stageStyles.exportMenuItem}
                  data-storyboard-render-video
                  disabled={timeline.clips.length === 0 || rendering}
                  title="调用本机 FFmpeg 直接合成并保存成片；需要 FFmpeg 已加入 PATH"
                  onClick={() => {
                    setMenuOpen(false)
                    void exportActions.renderEpisode()
                  }}
                >
                  {rendering ? '本机合成中…' : '本机合成成片'}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        <button
          type="button"
          className={stageStyles.topBtn}
          data-storyboard-log
          onClick={onOpenLogs}
        >
          日志
        </button>
      </div>
    </header>
  )
}
