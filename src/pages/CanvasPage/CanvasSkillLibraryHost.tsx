import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  subscribeAgentSkillLibraryRequest,
  type SkillLibraryTarget,
} from '../../features/canvas/agentSkillHandoff'

const SkillLibraryOverlay = lazy(() =>
  import('./SkillLibraryOverlay').then((module) => ({ default: module.SkillLibraryOverlay })),
)

/**
 * 画布页里接住「Agent / 提示词节点技能按钮 → 打开技能库」的宿主：订阅本项目的请求，
 * 在画布舞台（`canvasStage`）里挂居中的技能库浮层。Agent 面板由 AppShell 常驻渲染，
 * 不在画布页子树里，所以经 `features/canvas/agentSkillHandoff` 的订阅通信。
 */
export function CanvasSkillLibraryHost({ projectId }: { projectId: string }) {
  const [target, setTarget] = useState<SkillLibraryTarget | null>(null)
  const navigate = useNavigate()
  useEffect(
    () =>
      subscribeAgentSkillLibraryRequest(projectId, (next) =>
        setTarget((current) => {
          if (!current) return next
          if (
            current.kind === next.kind &&
            (current.kind === 'agent' || (next.kind === 'prompt' && current.nodeId === next.nodeId))
          ) {
            return null
          }
          return next
        }),
      ),
    [projectId],
  )
  useEffect(() => {
    setTarget(null)
  }, [projectId])
  const close = useCallback(() => setTarget(null), [])
  const openSkillsPage = useCallback(() => {
    setTarget(null)
    navigate('/skills')
  }, [navigate])
  if (!target) return null
  return (
    <Suspense fallback={null}>
      <SkillLibraryOverlay
        projectId={projectId}
        target={target}
        onClose={close}
        onOpenSkillsPage={openSkillsPage}
      />
    </Suspense>
  )
}
