import type { RunTaskState } from '../../../features/shared/execution/runEngine'

export interface GroupRunProgress {
  planId: string
  total: number
  running: number
  done: number
}

interface GroupRunRecord {
  snapshot: GroupRunProgress
  runningTasks: Set<string>
  settledTasks: Set<string>
}

const runStatesByProject = new Map<string, Map<string, RunTaskState>>()
const groupProgressByProject = new Map<string, Map<string, GroupRunRecord>>()
const runStateListeners = new Map<string, Set<() => void>>()

function notifyProjectListeners(projectId: string): void {
  for (const listener of runStateListeners.get(projectId) ?? []) {
    listener()
  }
}

export function canvasRunStatesOf(
  projectId: string,
): Map<string, RunTaskState> {
  const hit = runStatesByProject.get(projectId)
  if (hit) return hit
  const fresh = new Map<string, RunTaskState>()
  runStatesByProject.set(projectId, fresh)
  return fresh
}

export function canvasGroupRunProgressOf(
  projectId: string,
  groupId: string,
): GroupRunProgress | undefined {
  return groupProgressByProject.get(projectId)?.get(groupId)?.snapshot
}

export function setCanvasGroupRunProgress(
  projectId: string,
  groupId: string,
  progress: GroupRunProgress | null,
): void {
  let bucket = groupProgressByProject.get(projectId)
  if (!progress) {
    if (!bucket?.delete(groupId)) return
    notifyProjectListeners(projectId)
    return
  }
  if (!bucket) {
    bucket = new Map()
    groupProgressByProject.set(projectId, bucket)
  }
  bucket.set(groupId, {
    snapshot: progress,
    runningTasks: new Set(),
    settledTasks: new Set(),
  })
  notifyProjectListeners(projectId)
}

export function updateCanvasGroupRunTask(
  projectId: string,
  planId: string,
  taskId: string,
  state: RunTaskState,
): void {
  const bucket = groupProgressByProject.get(projectId)
  if (!bucket) return
  for (const [groupId, record] of bucket) {
    if (record.snapshot.planId !== planId) continue
    const prevRunning = record.runningTasks.size
    const prevDone = record.settledTasks.size
    if (state.kind === 'running') {
      record.runningTasks.add(taskId)
    } else if (state.kind !== 'queued') {
      record.runningTasks.delete(taskId)
      record.settledTasks.add(taskId)
    }
    if (
      record.runningTasks.size !== prevRunning ||
      record.settledTasks.size !== prevDone
    ) {
      record.snapshot = {
        planId: record.snapshot.planId,
        total: record.snapshot.total,
        running: record.runningTasks.size,
        done: record.settledTasks.size,
      }
      bucket.set(groupId, record)
      notifyProjectListeners(projectId)
    }
  }
}

export function clearCanvasGroupRunProgressByPlan(
  projectId: string,
  planId: string,
): void {
  const bucket = groupProgressByProject.get(projectId)
  if (!bucket) return
  let changed = false
  for (const [groupId, record] of bucket) {
    if (record.snapshot.planId === planId) {
      bucket.delete(groupId)
      changed = true
    }
  }
  if (changed) notifyProjectListeners(projectId)
}

export function canvasRunIsRunning(projectId: string): boolean {
  for (const state of canvasRunStatesOf(projectId).values()) {
    if (state.kind === 'queued' || state.kind === 'running') return true
  }
  return false
}

export function updateCanvasRunStates(
  projectId: string,
  update: (
    previous: Map<string, RunTaskState>,
  ) => Map<string, RunTaskState>,
): void {
  runStatesByProject.set(
    projectId,
    update(canvasRunStatesOf(projectId)),
  )
  notifyProjectListeners(projectId)
}

export function updateCanvasRunState(
  projectId: string,
  nodeId: string,
  state: RunTaskState,
): void {
  updateCanvasRunStates(
    projectId,
    (previous) => new Map(previous).set(nodeId, state),
  )
}

export function subscribeCanvasRunStates(
  projectId: string,
  listener: () => void,
): () => void {
  let listeners = runStateListeners.get(projectId)
  if (!listeners) {
    listeners = new Set()
    runStateListeners.set(projectId, listeners)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function clearCanvasRunStates(projectId: string): void {
  runStatesByProject.delete(projectId)
  groupProgressByProject.delete(projectId)
  notifyProjectListeners(projectId)
  runStateListeners.delete(projectId)
}

export function resetCanvasRunStatesForTests(): void {
  runStatesByProject.clear()
  groupProgressByProject.clear()
  runStateListeners.clear()
}
