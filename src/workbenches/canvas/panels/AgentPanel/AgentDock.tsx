import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { Icon, Sparkles, ChevronLeft } from '../../../../ui/icon'
import { createPortal } from 'react-dom'
import { openAgentSettings } from '../../../../state/ui/globalSettings'
import { closeChannelDock } from '../../../../state/ui/channelDock'
import { AgentPanel } from './AgentPanel'
import {
  AGENT_DOCK_LEGACY_STORAGE_KEY,
  AGENT_SHELL_STORAGE_KEY,
  AGENT_SHELL_WIDTH_DEFAULT,
  AGENT_SHELL_WIDTH_MIN,
  agentShellAvailableWidth,
  agentShellMaxWidth,
  dampAgentShellWidth,
  agentShellWidth,
  nearestAgentShellSnap,
  parseAgentShellState,
  parseLegacyAgentShellState,
  resizedAgentShellWidth,
  type AgentShellState,
} from './agentShellLayout'
import styles from './AgentDock.module.css'
import type { TaskShutdownControl } from '../../../../features/shared/lifecycle/taskLifecycle'

interface DragState { kind: 'resize'; startX: number; originWidth: number; rawWidth: number }

function readStoredShellState(): AgentShellState | null {
  try {
    const current = parseAgentShellState(localStorage.getItem(AGENT_SHELL_STORAGE_KEY))
    if (current) return current
    return parseLegacyAgentShellState(localStorage.getItem(AGENT_DOCK_LEGACY_STORAGE_KEY))
  } catch {
    return null
  }
}

function measureAgentAvailableWidth(): number {
  const rail = document.querySelector<HTMLElement>('[data-rail-slot]')
  const railWidth = rail?.getBoundingClientRect().width ?? 64
  return agentShellAvailableWidth(window.innerWidth, railWidth)
}

function storeShellState(state: AgentShellState): void {
  try {
    localStorage.setItem(AGENT_SHELL_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // A blocked localStorage must not stop the Agent from opening.
  }
}

/** Right-side shell slot retains the mounted Agent session when collapsed. */
export function AgentDock({
  hostId,
  projectId,
  active,
  open,
  onOpenChange,
  onDisposeReady,
}: {
  hostId: string
  projectId: string
  active: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onDisposeReady?: (
    beginShutdown: () => TaskShutdownControl,
  ) => (() => void) | void
}) {
  const [mounted, setMounted] = useState(open)
  const [panelHidden, setPanelHidden] = useState(!open)
  const [shellAnimatedOpen, setShellAnimatedOpen] = useState(open)
  const [shell, setShell] = useState<AgentShellState | null>(null)
  const [running, setRunning] = useState(false)
  const [toggleTarget, setToggleTarget] = useState<HTMLElement | null>(null)
  const [handleTarget, setHandleTarget] = useState<HTMLElement | null>(null)
  const [dragging, setDragging] = useState<DragState['kind'] | null>(null)
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null)
  const shellRef = useRef<AgentShellState | null>(null)
  const dragRef = useRef<DragState | null>(null)

  const applyShell = useCallback((next: AgentShellState) => {
    shellRef.current = next
    setShell(next)
  }, [])

  useLayoutEffect(() => {
    if (!active) return
    const resize = () => {
      const width = shellRef.current?.width ?? readStoredShellState()?.width ?? AGENT_SHELL_WIDTH_DEFAULT
      applyShell({ width: agentShellWidth(width, measureAgentAvailableWidth()) })
    }
    const attach = () => {
      setToggleTarget(document.querySelector<HTMLElement>('[data-canvas-agent-toggle-slot]'))
      setHandleTarget(document.querySelector<HTMLElement>('[data-canvas-surface]'))
    }
    resize(); attach()
    const observer = new MutationObserver(attach)
    observer.observe(document.documentElement, { childList: true, subtree: true })
    window.addEventListener('resize', resize)
    return () => { observer.disconnect(); window.removeEventListener('resize', resize) }
  }, [active, applyShell])

  useLayoutEffect(() => {
    const target = document.querySelector<HTMLElement>('[data-agent-shell-slot]')
    setPortalTarget(target ?? document.body)
  }, [])

  useLayoutEffect(() => {
    if (!portalTarget || !active) return
    portalTarget.setAttribute('data-agent-shell-owner', hostId)
    return () => {
      if (portalTarget.getAttribute('data-agent-shell-owner') === hostId) {
        portalTarget.removeAttribute('data-agent-shell-owner')
        portalTarget.removeAttribute('data-agent-shell-active')
        portalTarget.removeAttribute('data-agent-shell-resizing')
        portalTarget.style.removeProperty('--agent-shell-width')
      }
    }
  }, [active, hostId, portalTarget])

  useLayoutEffect(() => {
    if (
      !portalTarget ||
      !active ||
      portalTarget.getAttribute('data-agent-shell-owner') !== hostId
    ) {
      return
    }
    if (shellAnimatedOpen) portalTarget.setAttribute('data-agent-shell-active', 'true')
    else portalTarget.removeAttribute('data-agent-shell-active')
    return () => {
      if (portalTarget.getAttribute('data-agent-shell-owner') === hostId) {
        portalTarget.removeAttribute('data-agent-shell-active')
      }
    }
  }, [active, hostId, portalTarget, shellAnimatedOpen])

  useLayoutEffect(() => {
    if (
      !portalTarget ||
      !active ||
      !shell ||
      portalTarget.getAttribute('data-agent-shell-owner') !== hostId
    ) {
      return
    }
    portalTarget.style.setProperty('--agent-shell-width', `${shell.width}px`)
    return () => {
      if (portalTarget.getAttribute('data-agent-shell-owner') !== hostId) return
      portalTarget.style.removeProperty('--agent-shell-width')
    }
  }, [active, hostId, portalTarget, shell])

  useLayoutEffect(() => {
    if (
      !portalTarget ||
      !active ||
      portalTarget.getAttribute('data-agent-shell-owner') !== hostId
    ) {
      return
    }
    if (dragging === 'resize') {
      portalTarget.setAttribute('data-agent-shell-resizing', 'true')
    } else {
      portalTarget.removeAttribute('data-agent-shell-resizing')
    }
    return () => {
      if (portalTarget.getAttribute('data-agent-shell-owner') === hostId) {
        portalTarget.removeAttribute('data-agent-shell-resizing')
      }
    }
  }, [active, dragging, hostId, portalTarget])

  useLayoutEffect(() => {
    if (active && open) closeChannelDock()
  }, [active, open])

  useLayoutEffect(() => {
    if (!active || !open) {
      setShellAnimatedOpen(false)
      return
    }
    setMounted(true)
    setPanelHidden(false)
    let secondFrame = 0
    let thirdFrame = 0
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        /**
         * 面板保持挂载后，卸载/重挂不再天然提供“第一帧宽度为 0”。
         * 再等一帧，让浏览器先提交收起宽度，再开启壳层宽度过渡；
         * 这样运行态不丢，展开动画也仍然存在。
         */
        thirdFrame = window.requestAnimationFrame(() => setShellAnimatedOpen(true))
      })
    })
    return () => {
      window.cancelAnimationFrame(firstFrame)
      window.cancelAnimationFrame(secondFrame)
      window.cancelAnimationFrame(thirdFrame)
    }
  }, [active, open])

  useLayoutEffect(() => {
    if (open) return
    setShellAnimatedOpen(false)
    if (!mounted || panelHidden) return
    /**
     * 收起态只隐藏宿主，不卸载 AgentPanel。
     *
     * 模型循环、AbortController、会话状态和队列泵都活在 AgentPanel 内；
     * 关闭面板时卸载会让正在运行的任务失去停止能力与思考态。
     */
    const timer = window.setTimeout(() => setPanelHidden(true), 260)
    return () => window.clearTimeout(timer)
  }, [mounted, open, panelHidden])

  const beginDrag = (event: ReactPointerEvent<HTMLElement>, next: DragState) => {
    if (event.button !== 0) return
    event.preventDefault()
    dragRef.current = next
    setDragging(next.kind)

    const onMove = (moveEvent: PointerEvent) => {
      const current = dragRef.current
      const base = shellRef.current
      if (!current || !base) return
      const availableWidth = measureAgentAvailableWidth()
      const rawWidth = resizedAgentShellWidth(
        current.originWidth,
        current.startX,
        moveEvent.clientX,
        availableWidth,
      )
      current.rawWidth = rawWidth
      applyShell({
        ...base,
        width: dampAgentShellWidth(rawWidth, availableWidth),
      })
    }

    const finish = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      const current = dragRef.current
      setDragging(null)
      if (current?.kind === 'resize') {
        const availableWidth = measureAgentAvailableWidth()
        const snapped = nearestAgentShellSnap(current.rawWidth, availableWidth)
        if (snapped) {
          const latest = shellRef.current
          if (latest) applyShell({ ...latest, width: snapped })
        }
      }
      if (shellRef.current) storeShellState(shellRef.current)
      dragRef.current = null
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
  }

  const onResizePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const current = shellRef.current
    if (!current || getComputedStyle(event.currentTarget).visibility !== 'visible') return
    beginDrag(event, {
      kind: 'resize',
      startX: event.clientX,
      originWidth: current.width,
      rawWidth: current.width,
    })
  }

  const saveWidth = (width: number) => {
    const current = shellRef.current
    if (!current) return
    const next = {
      ...current,
      width: agentShellWidth(width, measureAgentAvailableWidth()),
    }
    applyShell(next)
    storeShellState(next)
  }

  const onResizeKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    const current = shellRef.current
    if (!current || getComputedStyle(event.currentTarget).visibility !== 'visible') return
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      saveWidth(current.width + 16)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      saveWidth(current.width - 16)
    } else if (event.key === 'Home') {
      event.preventDefault()
      saveWidth(AGENT_SHELL_WIDTH_MIN)
    } else if (event.key === 'End') {
      event.preventDefault()
      saveWidth(agentShellMaxWidth(measureAgentAvailableWidth()))
    }
  }

  const panelId =
    `canvas-agent-panel-${projectId.replace(/[^a-zA-Z0-9_-]/g, '-')}`
  const panel =
    mounted && portalTarget && shell
      ? createPortal(
          <div
            id={panelId}
            className={styles.panelFrame}
            data-agent-floating-panel={active ? true : undefined}
            data-agent-shell-panel={active ? true : undefined}
            data-agent-host-control={active ? undefined : true}
            data-agent-host-id={hostId}
            data-agent-host-active={active ? 'true' : 'false'}
            data-agent-shell-panel-width={shell.width}
            data-agent-shell-open={open ? 'true' : 'false'}
            data-agent-dragging={dragging ?? undefined}
            hidden={!active || panelHidden}
            role="region"
            aria-label="Agent 面板"
          >
            <div
              className={styles.panelSurface}
              data-agent-shell-surface={active ? true : undefined}
            >
              <AgentPanel
                projectId={projectId}
                active={active}
                onClose={() => onOpenChange(false)}
                onOpenSettings={() => openAgentSettings('basic')}
                onDisposeReady={onDisposeReady}
                onRunningChange={setRunning}
              />
            </div>
            <button
              type="button"
              className={styles.resizeHandle}
              data-agent-resize
              role="separator"
              aria-orientation="vertical"
              aria-controls={panelId}
              aria-label="调整 Agent 面板宽度"
              aria-valuemin={AGENT_SHELL_WIDTH_MIN}
              aria-valuemax={agentShellMaxWidth(measureAgentAvailableWidth())}
              aria-valuenow={shell.width}
              title="左右拖动调整宽度；方向键微调"
              onPointerDown={onResizePointerDown}
              onKeyDown={onResizeKeyDown}
            />
          </div>,
          portalTarget,
        )
      : null

  return (
    <>
      {active && toggleTarget && createPortal(<button type="button" className={styles.toggle}
        data-canvas-agent data-agent-expanded={open ? 'true' : 'false'} aria-label={open ? '收起 Agent' : '打开 Agent'}
        aria-controls={panelId} aria-expanded={open} onClick={() => onOpenChange(!open)}>Agent</button>, toggleTarget)}
      {active && !open && handleTarget && createPortal(<button type="button" className={styles.handle}
        data-agent-dock-handle aria-label="展开 Agent" aria-controls={panelId} aria-expanded={false}
        onPointerDown={e => e.stopPropagation()} onClick={() => onOpenChange(true)}>
        <Icon icon={Sparkles} size="sm" /><span>Agent</span><i data-agent-dock-running={running} aria-label={running ? '运行中' : '空闲'} />
        <Icon icon={ChevronLeft} size="sm" />
      </button>, handleTarget)}
      {panel}
    </>
  )
}
