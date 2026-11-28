import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { subscribeAgentSkillLibraryRequest, type SkillLibraryTarget } from '../../features/canvas/agentSkillHandoff'

const EXIT_MS = 160
const SkillLibraryOverlay = lazy(() =>
  import('./SkillLibraryOverlay').then((module) => ({ default: module.SkillLibraryOverlay })),
)

function sameTarget(a: SkillLibraryTarget, b: SkillLibraryTarget): boolean {
  return a.kind === b.kind && (a.kind === 'agent' || (b.kind === 'prompt' && a.nodeId === b.nodeId))
}

/** 画布技能库宿主：接住 Agent / 提示词技能按钮请求，并在关闭时保留 160ms 出场动画。 */
export function CanvasSkillLibraryHost({ projectId }: { projectId: string }) {
  const [target, setTarget] = useState<SkillLibraryTarget | null>(null)
  const [closing, setClosing] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stateRef = useRef({ target, closing })
  stateRef.current = { target, closing }
  const navigate = useNavigate()

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const requestClose = useCallback(() => {
    if (!stateRef.current.target || stateRef.current.closing) return
    clearTimer()
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setTarget(null)
      setClosing(false)
      return
    }
    setClosing(true)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      setTarget(null)
      setClosing(false)
    }, EXIT_MS)
  }, [clearTimer])

  useEffect(() => subscribeAgentSkillLibraryRequest(projectId, (next) => {
    const cur = stateRef.current
    if (cur.target && !cur.closing && sameTarget(cur.target, next)) { requestClose(); return }
    clearTimer()
    setClosing(false)
    setTarget(next)
  }), [clearTimer, projectId, requestClose])

  useEffect(() => {
    clearTimer()
    setClosing(false)
    setTarget(null)
    return clearTimer
  }, [clearTimer, projectId])

  const openSkillsPage = useCallback(() => {
    clearTimer()
    setClosing(false)
    setTarget(null)
    navigate('/skills')
  }, [clearTimer, navigate])

  if (!target) return null
  return (
    <Suspense fallback={null}>
      <SkillLibraryOverlay projectId={projectId} target={target} closing={closing} onClose={requestClose} onOpenSkillsPage={openSkillsPage} />
    </Suspense>
  )
}
