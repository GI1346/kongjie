import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react'
import { useNavigate } from 'react-router-dom'
import { usePlatform } from '../../app/providers/PlatformProvider'
import { isUnspecifiedMime } from '../../domain/shared/mimeSniff'
import { projectRoute } from '../../domain/shared/workbench'
import { draggedFiles, hasDraggedFiles } from '../../features/canvas/dropImport'
import { IMPORT_ACCEPT, isImportableMedia } from '../../features/canvas/importAsset'
import { createProjectRepository } from '../../state/project/repository'
import type { TemplateId } from '../../state/project/templates'
import { ArrowRight, Icon, ImageUp, MousePointer2, Sparkles } from '../../ui/icon'
import styles from './CanvasLaunchpad.module.css'

export interface CanvasLaunchState {
  template?: TemplateId
  seedNodeType?: 'generation'
  openContextMenuAt?: { clientX: number; clientY: number }
  pendingFiles?: readonly File[]
}

function titleFromFileName(name?: string): string {
  const clean = (name ?? '').replace(/\.[^.]+$/, '').trim()
  return clean ? clean.slice(0, 24) : '未命名项目'
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return true
  return Boolean(
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement?.getAttribute('data-motion') === 'reduced',
  )
}



/** 无限画布无项目入口启动台：素材和生成双入口 + 右键直接进画布开菜单。 */
export function CanvasLaunchpad() {
  const platform = usePlatform()
  const navigate = useNavigate()

  const stageRef = useRef<HTMLDivElement>(null)
  const spotRafRef = useRef<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [dragOver, setDragOver] = useState(false)

  useEffect(() => {
    return () => {
      if (spotRafRef.current !== null) cancelAnimationFrame(spotRafRef.current)
    }
  }, [])

  const createAndOpen = async (name: string, state?: CanvasLaunchState) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const repo = createProjectRepository(platform.storage)
      const project = await repo.create({ name: name || '未命名项目', workbench: 'canvas' })
      navigate(projectRoute('canvas', project.id), state ? { state } : undefined)
    } catch {
      setError('新建画布失败，请稍后重试')
      setBusy(false)
    }
  }

  const handlePickAsset = async () => {
    if (busy) return
    setError('')
    const picked = await platform.files.pickFile(IMPORT_ACCEPT)
    if (!picked) return
    const mime = picked.mime || picked.blob.type
    if (!isUnspecifiedMime(mime) && !isImportableMedia(mime)) {
      setError('只支持图片、视频或音频文件')
      return
    }
    const file = new File([picked.blob], picked.name || '素材', { type: mime })
    await createAndOpen(titleFromFileName(picked.name), { pendingFiles: [file] })
  }

  const handleStageDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null
    if (target?.closest?.('button, input, form, a, [data-launchpad-interactive]')) return
    void createAndOpen('未命名项目')
  }

  const handleStageContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null
    if (target?.closest?.('button, input, form, a, [data-launchpad-interactive]')) return
    e.preventDefault()
    void createAndOpen('未命名项目', {
      openContextMenuAt: { clientX: e.clientX, clientY: e.clientY },
    })
  }

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(e)) return
    e.preventDefault()
    if (!dragOver) setDragOver(true)
  }

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!stageRef.current?.contains(e.relatedTarget as Node)) {
      setDragOver(false)
    }
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    setDragOver(false)
    if (!hasDraggedFiles(e)) return
    e.preventDefault()
    const valid = draggedFiles(e).filter(
      (file) => isUnspecifiedMime(file.type) || isImportableMedia(file.type),
    )
    if (valid.length === 0) {
      setError('只支持拖入图片、视频或音频文件')
      return
    }
    void createAndOpen(titleFromFileName(valid[0]?.name), { pendingFiles: valid })
  }

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (prefersReducedMotion()) return
    const el = stageRef.current
    if (!el) return
    const { clientX, clientY } = e
    if (spotRafRef.current !== null) cancelAnimationFrame(spotRafRef.current)
    spotRafRef.current = requestAnimationFrame(() => {
      spotRafRef.current = null
      const rect = el.getBoundingClientRect()
      el.style.setProperty('--spot-x', `${Math.round(clientX - rect.left)}px`)
      el.style.setProperty('--spot-y', `${Math.round(clientY - rect.top + el.scrollTop)}px`)
      el.style.setProperty('--spot-opacity', '1')
    })
  }

  const handlePointerLeave = () => {
    if (spotRafRef.current !== null) {
      cancelAnimationFrame(spotRafRef.current)
      spotRafRef.current = null
    }
    stageRef.current?.style.setProperty('--spot-opacity', '0')
  }

  const cards = [
    {
      key: 'asset',
      num: '01',
      icon: ImageUp,
      title: '从素材开始',
      desc: '上传图片、视频或音频',
      onClick: () => void handlePickAsset(),
    },
    {
      key: 'generation',
      num: '02',
      icon: Sparkles,
      title: '生成图片 / 视频',
      desc: '新建图片或视频节点',
      onClick: () => void createAndOpen('未命名项目', { seedNodeType: 'generation' }),
    },
  ] as const

  return (
    <div
      ref={stageRef}
      className={`${styles.stage} ${dragOver ? styles.stageDragOver : ''}`}
      data-canvas-empty-page
      data-canvas-launchpad
      onDoubleClick={handleStageDoubleClick}
      onContextMenu={handleStageContextMenu}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      <div className={styles.backdrop} aria-hidden="true">
        <div className={styles.dotsBase} />
        <div className={styles.dotsLit} />
        <div className={styles.spotHalo} />
      </div>

      <div className={styles.inner}>
        <div className={styles.head}>
          <div className={styles.eyebrow}>ATELIER · INFINITE CANVAS</div>
          <h1 className={styles.title}>展开一块无限画布</h1>
          <button
            type="button"
            className={styles.cue}
            data-canvas-create
            disabled={busy}
            aria-label="右键打开菜单创建节点"
            title="点击创建空白画布，或右键空白处打开菜单"
            onClick={() => void createAndOpen('未命名项目')}
          >
            <Icon icon={MousePointer2} px={16} />
            <span>右键打开菜单创建节点</span>
          </button>
        </div>

        <div className={styles.cards} data-canvas-launch-cards>
          {cards.map((card) => (
            <button
              key={card.key}
              type="button"
              className={styles.card}
              data-canvas-launch-card={card.key}
              disabled={busy}
              onClick={card.onClick}
            >
              <span className={styles.cardTop}>
                <span className={styles.cardIcon} aria-hidden="true">
                  <Icon icon={card.icon} px={20} />
                </span>
                <span className={styles.numWrap} aria-hidden="true">
                  <span className={styles.num}>{card.num}</span>
                  <span className={styles.arrow}>
                    <Icon icon={ArrowRight} px={15} />
                  </span>
                </span>
              </span>
              <span className={styles.cardCopy}>
                <span className={styles.cardTitle}>{card.title}</span>
                <span className={styles.cardDesc}>{card.desc}</span>
              </span>
            </button>
          ))}
        </div>

        <p className={styles.footHint}>也支持直接将本地图片、视频或音频拖入此处开画</p>

        {error ? (
          <p className={styles.error} role="alert" data-canvas-launch-error>
            {error}
          </p>
        ) : null}
      </div>
    </div>
  )
}
