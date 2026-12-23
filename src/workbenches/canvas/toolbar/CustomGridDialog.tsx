import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { GRID_CUSTOM_MAX, splitEdges } from '../../../features/canvas/splitToGrid'
import { useAssetMeta } from '../../../features/shared/assets/index'
import styles from './CustomGridDialog.module.css'

type Axis = 'horizontal' | 'vertical'
type Cuts = Record<Axis, number[]>
const axes = ['horizontal', 'vertical'] as const
const names = { horizontal: '横线', vertical: '竖线' }
const evenly = (count: number) => Array.from({ length: count }, (_, i) => (i + 1) / (count + 1))

function resize(lines: number[], count: number) {
  if (lines.every((v, i) => v === (i + 1) / (lines.length + 1))) return evenly(count)
  if (count < lines.length) return lines.slice(0, count)
  // 已手调的分割线保持原位，新线放在最宽的空档。
  const edges = [0, ...lines, 1]
  let best = 0
  for (let i = 1; i < edges.length - 1; i++) {
    if (edges[i + 1]! - edges[i]! > edges[best + 1]! - edges[best]!) best = i
  }
  const next = [...lines]
  next.splice(best, 0, (edges[best]! + edges[best + 1]!) / 2)
  return next
}

interface Props {
  hash: string
  onClose(): void
  onApply(cuts: Cuts): void
}

export function CustomGridDialog({ hash, onClose, onApply }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const preview = useRef<HTMLDivElement>(null)
  const { url } = useAssetMeta(hash, { preferSource: true })
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [failed, setFailed] = useState(false)
  const [cuts, setCuts] = useState<Cuts>({ horizontal: [0.5], vertical: [0.5] })
  const start = useRef<{ x: number; y: number } | null>(null)
  const [view, setView] = useState({ x: 0, y: 0, scale: 1 })
  const reset = () => setView({ x: 0, y: 0, scale: 1 })
  const rows = cuts.horizontal.length + 1
  const cols = cuts.vertical.length + 1
  const valid = rows * cols > 1 && !!splitEdges(size.w, cols, cuts.vertical) &&
    !!splitEdges(size.h, rows, cuts.horizontal)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])

  const move = (axis: Axis, i: number, position: number) => {
    const length = axis === 'vertical' ? size.w : size.h
    setCuts(current => {
      const lines = [...current[axis]]
      const lower = Math.round((lines[i - 1] ?? 0) * length) + 1
      const upper = Math.round((lines[i + 1] ?? 1) * length) - 1
      lines[i] = Math.max(lower, Math.min(upper, Math.round(position * length))) / length
      return { ...current, [axis]: lines }
    })
  }

  return createPortal(
    <dialog ref={dialog} className={styles.dialog} data-split-custom-menu aria-label="自定义宫格切分"
      onCancel={onClose} onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}
      onWheel={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
      <div className={styles.content}>
        <header className={styles.row}>
          <strong>自定义切分</strong>
          {axes.map(axis => {
            const n = cuts[axis].length
            const change = (count: number) => setCuts({ ...cuts, [axis]: resize(cuts[axis], count) })
            return <div className={styles.counter} key={axis}>
              {names[axis]}
              <button type="button" aria-label={'减少' + names[axis]} disabled={!n}
                onClick={() => change(n - 1)}>−</button>
              <span>{n}</span>
              <button type="button" aria-label={'增加' + names[axis]}
                disabled={n + 1 >= Math.min(GRID_CUSTOM_MAX, axis === 'horizontal' ? size.h : size.w)}
                onClick={() => change(n + 1)}>+</button>
            </div>
          })}
          <button type="button" onClick={() => setCuts({ horizontal: evenly(rows - 1), vertical: evenly(cols - 1) })}>均分</button>
          <button type="button" onClick={reset}>适应窗口 · {Math.round(view.scale * 100)}%</button>
        </header>
        <div className={styles.stage}
          onWheel={e => {
            const box = e.currentTarget.getBoundingClientRect()
            const x = e.clientX - box.left - box.width / 2
            const y = e.clientY - box.top - box.height / 2
            const delta = e.deltaY * (e.deltaMode ? 16 : 1)
            setView(v => {
              const scale = Math.max(0.2, Math.min(12, v.scale * Math.exp(-delta * 0.0015)))
              return { scale, x: x - (x - v.x) * scale / v.scale, y: y - (y - v.y) * scale / v.scale }
            })
          }}
          onPointerDown={e => {
            if (e.button || !e.isPrimary || (e.target as Element).closest('button')) return
            e.currentTarget.setPointerCapture(e.pointerId)
            start.current = { x: e.clientX - view.x, y: e.clientY - view.y }
          }}
          onPointerMove={e => {
            if (!start.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
            setView({ ...view, x: e.clientX - start.current.x, y: e.clientY - start.current.y })
          }}
          onLostPointerCapture={() => { start.current = null }}>
          {url && !failed ? <div ref={preview} className={styles.preview}
            style={size.h ? { width: 'min(' + 100 * view.scale + 'cqw, ' + 100 * view.scale * size.w / size.h + 'cqh)',
              transform: 'translate(' + view.x + 'px,' + view.y + 'px)' } : undefined}>
            <img src={url} alt="切分预览" draggable={false} onError={() => setFailed(true)}
              onLoad={e => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
            {size.h > 0 && axes.map(axis => cuts[axis].map((v, i) => {
              const vertical = axis === 'vertical'
              const length = vertical ? size.w : size.h
              const label = names[axis] + (i + 1) + ' · ' + Math.round(v * length) + ' px'
              return <button type="button" key={axis + i} className={styles.line} data-grid-axis={axis}
                style={{ [vertical ? 'left' : 'top']: v * 100 + '%' }}
                title={label} aria-label={label}
                onPointerDown={e => {
                  if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId)
                }}
                onPointerMove={e => {
                  if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
                  const rect = preview.current!.getBoundingClientRect()
                  move(axis, i, vertical ? (e.clientX - rect.left) / rect.width : (e.clientY - rect.top) / rect.height)
                }}
                onKeyDown={e => {
                  const backward = vertical ? 'ArrowLeft' : 'ArrowUp'
                  const forward = vertical ? 'ArrowRight' : 'ArrowDown'
                  if (e.key !== backward && e.key !== forward) return
                  e.preventDefault()
                  move(axis, i, v + (e.key === forward ? 1 : -1) * (e.shiftKey ? 10 : 1) / length)
                }} />
            }))}
          </div> : <span>{failed ? '无法加载原图' : '正在加载原图…'}</span>}
        </div>
        <footer className={styles.row}>
          <span data-split-custom-value>{rows} 行 × {cols} 列 · {rows * cols} 张</span>
          <small>{rows * cols === 1 ? '请添加至少一条线' : '滚轮缩放 · 线外拖动画面 · 方向键微调'}</small>
          <button type="button" onClick={onClose}>取消</button>
          <button type="button" data-split-confirm className={styles.confirm} disabled={!valid || failed}
            onClick={() => onApply(cuts)}>确认切分</button>
        </footer>
      </div>
    </dialog>, document.body,
  )
}
