import { createProject } from '../../../domain/project/project'
import { invoke } from '@tauri-apps/api/core'
import { getAgentBridgeState, shouldPrefill } from '../../../state/ui/agentBridgeState'
import { buildContinueProjectPrompt } from './bridgeClientCatalog'
import { getLaunchNotice, showLaunchNotice, type Notice } from './launchNotice'

export function projectPrompt(notice: Notice) {
  const { projectMeta, mcpAllowWriteAndGenerate } = getAgentBridgeState()
  if (!projectMeta || projectMeta.projectId !== notice.project) return null
  return buildContinueProjectPrompt(notice.client, projectMeta, mcpAllowWriteAndGenerate)
}

export function cursorDraft(project: string) {
  const state = getAgentBridgeState()
  const meta = project ? state.projectMeta : {
    projectId: '', projectName: createProject({ workbench: 'canvas' }, '', 0).name, nodeCount: 0,
  }
  return meta?.projectId === project
    ? buildContinueProjectPrompt('cursor', meta, state.mcpAllowWriteAndGenerate) : undefined
}

// Discard pending drafts on navigation, but allow React to replay the effect.
const watching = new WeakSet<Notice>()
export function watchDraft(notice: Notice) {
  watching.add(notice)
  let stopped = false
  let retry = !!notice.retry
  let newChat = !retry && !notice.verifyOnly
  let timer: ReturnType<typeof setTimeout>
  const current = () => !stopped && getLaunchNotice() === notice
  const finish = (status: Notice['status']) => {
    if (current()) showLaunchNotice({ ...notice, status })
  }
  const deadline = setTimeout(() => finish('failed'), 12000)
  const poll = async () => {
    if (!current()) return
    if (!shouldPrefill(notice.client)) return finish('manual')
    const prompt = projectPrompt(notice)
    if (prompt) {
      try {
        const status = await invoke<string>('prefill_mcp_chat', {
          clientId: notice.client, prompt, retry,
          verifyOnly: !!notice.verifyOnly, newChat,
        })
        retry = false
        if (status === 'filled' || status === 'occupied') return finish(status)
        if (status === 'opened') newChat = false
        else if (status !== 'waiting') return finish('failed')
      } catch { return finish('failed') }
    }
    if (current()) timer = setTimeout(poll, 450)
  }
  timer = setTimeout(poll, notice.retry ? 0 : 450)
  return () => {
    stopped = true; clearTimeout(timer); clearTimeout(deadline); watching.delete(notice)
    queueMicrotask(() => {
      if (!watching.has(notice) && getLaunchNotice() === notice) showLaunchNotice(null)
    })
  }
}
