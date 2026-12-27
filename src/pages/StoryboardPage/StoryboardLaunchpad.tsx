import { useMemo, useRef, useState, type DragEvent as ReactDragEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { usePlatform } from '../../app/providers/PlatformProvider'
import { projectRoute } from '../../domain/shared/workbench'
import { createProjectRepository } from '../../state/project/repository'
import { createStoryboardStore } from '../../state/project/storyboardStore'
import { ArrowRight, FileText, Icon, Upload, X } from '../../ui/icon'
import {
  buildStoryboardLaunchDoc,
  estimateStoryboardLaunchStats,
  formatScriptFileSize,
  stripScriptExtension,
  type StoryboardLaunchMode,
} from './storyboardLaunchHandoff'
import styles from './StoryboardLaunchpad.module.css'

interface LoadedScriptFile {
  name: string
  size: number
}

const ACCEPTED_SCRIPT_RE = /\.(?:txt|md|markdown)$/i

export function StoryboardLaunchpad() {
  const platform = usePlatform()
  const navigate = useNavigate()
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [mode, setMode] = useState<StoryboardLaunchMode>('split')
  const [loadedFile, setLoadedFile] = useState<LoadedScriptFile | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [busy, setBusy] = useState<'blank' | 'run' | null>(null)
  const [error, setError] = useState('')

  const stats = useMemo(
    () => estimateStoryboardLaunchStats(text, mode),
    [mode, text],
  )
  const hasText = stats.chars > 0

  const primaryLabel = useMemo(() => {
    if (busy === 'run') return '正在开机建项…'
    if (!hasText) return '创建空白漫剧项目'
    return mode === 'single' ? '开机 · 创建单集项目' : '开机 · 创建并拆集'
  }, [busy, hasText, mode])

  const loadFile = async (file: File | null | undefined) => {
    if (!file) return
    if (!ACCEPTED_SCRIPT_RE.test(file.name) && file.type && !file.type.startsWith('text/')) {
      setError('请选择 .txt 或 .md 格式的剧本文本文件')
      return
    }
    try {
      const content = await file.text()
      setError('')
      setText(content)
      setLoadedFile({ name: file.name, size: file.size })
      if (!title.trim()) {
        const inferred = stripScriptExtension(file.name)
        if (inferred) setTitle(inferred)
      }
    } catch {
      setError('剧本文件读取失败，请确认文件为 UTF-8 文本格式后重试')
    }
  }

  const clearLoadedFile = () => {
    setLoadedFile(null)
    setText('')
    setError('')
  }

  const enterBlank = async () => {
    setBusy('blank')
    setError('')
    try {
      const repo = createProjectRepository(platform.storage)
      const project = await repo.create({ name: '漫剧', workbench: 'storyboard' })
      navigate(projectRoute('storyboard', project.id))
    } catch {
      setError('新建项目失败，稍后再试')
      setBusy(null)
    }
  }

  const launchProject = async () => {
    setBusy('run')
    setError('')
    try {
      const repo = createProjectRepository(platform.storage)
      const resolvedName = title.trim() || '漫剧'
      const project = await repo.create({ name: resolvedName, workbench: 'storyboard' })
      if (hasText || title.trim()) {
        const doc = buildStoryboardLaunchDoc({
          projectId: project.id,
          title,
          text,
          mode,
        })
        await createStoryboardStore(platform.storage).save(doc)
      }
      navigate(
        projectRoute('storyboard', project.id),
        hasText && mode === 'split'
          ? {
              state: {
                storyboardLaunchHandoff: {
                  projectId: project.id,
                  autoSplit: true,
                },
              },
            }
          : undefined,
      )
    } catch {
      setError('新建漫剧项目失败，请稍后重试')
      setBusy(null)
    }
  }

  const handleDrop = (e: ReactDragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer?.files?.[0]
    void loadFile(file)
  }

  return (
    <div className={styles.viewport} data-storyboard-empty-page data-storyboard-launchpad>
      <div className={styles.wrap}>
        <header className={styles.header}>
          <span className={styles.eyebrow}>DIRECTOR&apos;S SLATE</span>
          <h1 className={styles.heading}>投递一份剧本，即刻开机拆集</h1>
        </header>

        <section className={styles.slate} aria-label="漫剧剧本投递场记板">
          <div className={styles.slateStrip} aria-hidden="true" />

          <div className={styles.slateHead}>
            <input
              type="text"
              className={styles.titleInput}
              value={title}
              placeholder="输入漫剧片名（或上传剧本自动识别）…"
              aria-label="漫剧片名"
              data-storyboard-launch-title
              onChange={(e) => setTitle(e.target.value)}
            />
            <div className={styles.modeTabs} role="group" aria-label="建项模式">
              <button
                type="button"
                className={mode === 'split' ? `${styles.modeChip} ${styles.modeChipOn}` : styles.modeChip}
                aria-pressed={mode === 'split'}
                data-storyboard-launch-mode="split"
                onClick={() => setMode('split')}
              >
                拆成多集
              </button>
              <button
                type="button"
                className={mode === 'single' ? `${styles.modeChip} ${styles.modeChipOn}` : styles.modeChip}
                aria-pressed={mode === 'single'}
                data-storyboard-launch-mode="single"
                onClick={() => setMode('single')}
              >
                单集剧本
              </button>
            </div>
          </div>

          <div className={styles.slateBody}>
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,text/plain,text/markdown"
              className={styles.hiddenInput}
              data-storyboard-launch-file-input
              onChange={(e) => {
                void loadFile(e.target.files?.[0])
                e.currentTarget.value = ''
              }}
            />

            <div
              className={[
                styles.dropZone,
                loadedFile ? styles.dropZoneLoaded : '',
                dragOver ? styles.dropZoneOver : '',
              ]
                .filter(Boolean)
                .join(' ')}
              data-storyboard-launch-drop
              onDragOver={(e) => {
                e.preventDefault()
                setDragOver(true)
              }}
              onDragLeave={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
                setDragOver(false)
              }}
              onDrop={handleDrop}
              onClick={() => {
                if (!loadedFile) fileInputRef.current?.click()
              }}
              role={loadedFile ? undefined : 'button'}
              tabIndex={loadedFile ? undefined : 0}
              onKeyDown={(e) => {
                if (!loadedFile && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault()
                  fileInputRef.current?.click()
                }
              }}
            >
              <div className={styles.dropMeta}>
                <span className={styles.dropIcon} aria-hidden="true">
                  <Icon icon={loadedFile ? FileText : Upload} px={16} />
                </span>
                <div className={styles.dropCopy}>
                  <span className={styles.dropTitle}>
                    {loadedFile ? loadedFile.name : '拖入或点击上传剧本文件（.txt / .md）'}
                  </span>
                  <span className={styles.dropSub}>
                    {loadedFile
                      ? `已载入 · ${formatScriptFileSize(loadedFile.size)} · 正文已同步到下方可继续编辑`
                      : '上传后自动剥离后缀填入片名，也可直接在下方粘贴正文'}
                  </span>
                </div>
              </div>
              <div className={styles.dropActions}>
                <button
                  type="button"
                  className={styles.btnLite}
                  data-storyboard-launch-pick
                  onClick={(e) => {
                    e.stopPropagation()
                    fileInputRef.current?.click()
                  }}
                >
                  {loadedFile ? '重新选择' : '选择文件'}
                </button>
                {loadedFile ? (
                  <button
                    type="button"
                    className={styles.btnIcon}
                    aria-label="清空已载入剧本"
                    data-storyboard-launch-clear
                    onClick={(e) => {
                      e.stopPropagation()
                      clearLoadedFile()
                    }}
                  >
                    <Icon icon={X} px={14} />
                  </button>
                ) : null}
              </div>
            </div>

            <textarea
              className={styles.textarea}
              rows={6}
              value={text}
              placeholder="或者直接把小说章节 / 大纲 / 剧本正文粘贴在这里…"
              data-storyboard-launch-text
              onChange={(e) => {
                setText(e.target.value)
                setError('')
              }}
            />

            {error ? (
              <p className={styles.error} role="alert" data-storyboard-launch-error>
                {error}
              </p>
            ) : null}
          </div>

          <footer className={styles.slateFoot}>
            <div className={styles.footStats}>
              <span className={styles.statsPrimary} data-storyboard-launch-stats>
                {stats.label}
              </span>
              <span className={styles.dotSep} aria-hidden="true">·</span>
              <span className={styles.statsNote}>自动识别章节标记并抽取角色/场景</span>
            </div>
            <div className={styles.footActions}>
              <button
                type="button"
                className={styles.ghostLink}
                disabled={busy !== null}
                data-storyboard-create
                onClick={() => void enterBlank()}
              >
                {busy === 'blank' ? '正在进入…' : '进空白工作台'}
              </button>
              <button
                type="button"
                className={styles.ctaBtn}
                disabled={busy !== null}
                data-storyboard-launch-run
                onClick={() => void launchProject()}
              >
                <span>{primaryLabel}</span>
                <Icon icon={ArrowRight} px={15} />
              </button>
            </div>
          </footer>
        </section>
      </div>
    </div>
  )
}
