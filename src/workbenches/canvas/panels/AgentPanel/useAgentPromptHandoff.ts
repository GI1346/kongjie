import { useCallback, useEffect, useRef } from 'react'
import { mentionToken } from '../../../../shared/mentionTokens'
import {
  buildHandoffAutoSendBody,
  handoffNeedsWebChannels,
  resolveHandoffNodesAndText,
  type HandoffOrderedNode,
} from './handoffMentionResolution'
import { nodeLabelOf } from './agentConversationItems'
import {
  peekPromptAgentHandoff,
  subscribePromptAgentHandoff,
  takePromptAgentHandoff,
} from '../../../../features/canvas/agentHandoff'
import type { AgentSession } from '../../../../state/agent/sessionStore'
import type { CanvasStore } from '../../../../state/workbenches/canvas/store'

export interface AgentPromptHandoffInput {
  active: boolean
  projectId: string
  currentId: string | undefined
  webChannelsReady?: boolean
  store: CanvasStore
  attachFiles: (
    files: FileList | readonly File[] | null,
    opts?: { insertMentions?: boolean },
  ) => Promise<unknown>
  setSkill: (skillId: string) => Promise<unknown>
  pickModel: (model: string, channelId?: string) => Promise<unknown>
  setModelKind?: (kind: 'imageModel' | 'videoModel', model: string) => Promise<unknown>
  patchContextWindow?: (contextWindow: number) => Promise<unknown>
  setAutoRun?: (autoRun: boolean) => Promise<unknown>
  setDraft: (updater: (previous: string) => string) => void
  loadLatestSession?: () => Promise<AgentSession | null>
  sendText: (text: string, queuedSession?: AgentSession) => Promise<unknown>
  runPromiseDetached: (task: Promise<unknown>, label: string) => void
}

/** 接收首页「工作室启动台 Agent 对话框」的一次性交接（#1304）。 */
export function useAgentPromptHandoff({
  active,
  projectId,
  currentId,
  webChannelsReady = true,
  store,
  attachFiles,
  setSkill,
  pickModel,
  setModelKind,
  patchContextWindow,
  setAutoRun,
  setDraft,
  loadLatestSession,
  sendText,
  runPromiseDetached,
}: AgentPromptHandoffInput): void {
  const runningRef = useRef(false)

  const consume = useCallback(async () => {
    if (!active || !currentId || runningRef.current) return
    const pending = peekPromptAgentHandoff(projectId)
    if (!pending) return
    if (!webChannelsReady && handoffNeedsWebChannels(pending)) return
    const handoff = takePromptAgentHandoff(projectId)
    if (!handoff) return
    runningRef.current = true
    try {
      let orderedNodes: HandoffOrderedNode[] = []
      let resolvedText = handoff.text
      const orderedFiles = handoff.attachments?.length
        ? handoff.attachments.map((item) => item.file)
        : handoff.files ?? []
      if (orderedFiles.length > 0) {
        const before = new Set(store.getSnapshot().nodes.map((node) => node.id))
        await attachFiles(orderedFiles, { insertMentions: false })
        const added = store.getSnapshot().nodes.filter((node) => !before.has(node.id))
        const allNodes = store.getSnapshot().nodes
        const resolved = resolveHandoffNodesAndText(
          added,
          (id) => nodeLabelOf(allNodes, id),
          resolvedText,
          handoff.attachments,
          handoff.files,
        )
        orderedNodes = resolved.orderedNodes
        resolvedText = resolved.resolvedText
      }
      const sessionUpdates: Promise<unknown>[] = [
        handoff.skillId ? setSkill(handoff.skillId) : Promise.resolve(),
        handoff.model
          ? handoff.chatChannelId ? pickModel(handoff.model, handoff.chatChannelId) : pickModel(handoff.model)
          : Promise.resolve(),
        handoff.imageModel && setModelKind ? setModelKind('imageModel', handoff.imageModel) : Promise.resolve(),
        handoff.videoModel && setModelKind ? setModelKind('videoModel', handoff.videoModel) : Promise.resolve(),

        typeof handoff.contextWindow === 'number' && patchContextWindow
          ? patchContextWindow(handoff.contextWindow)
          : Promise.resolve(),
        typeof handoff.autoRun === 'boolean' && setAutoRun ? setAutoRun(handoff.autoRun) : Promise.resolve(),
      ]
      await Promise.all(sessionUpdates)
      const body =
        handoff.autoSend && orderedNodes.length > 0
          ? buildHandoffAutoSendBody(resolvedText, orderedNodes)
          : [
              orderedNodes.length > 0 && !handoff.attachments?.length
                ? orderedNodes.map((n) => mentionToken(n.kind, n.id, n.label)).join(' ')
                : '',
              resolvedText,
            ]
              .filter(Boolean)
              .join(' ')
              .trim()
      // 参考素材未完整导入时只保留草稿，避免缺图发送。
      if (handoff.autoSend && body && orderedNodes.length === orderedFiles.length) {
        const latestSession = await loadLatestSession?.()
        await sendText(body, latestSession ?? undefined)
      } else if (body) {
        setDraft((previous) => (previous.trim() ? `${previous.trim()} ${body}` : body))
      }
    } finally {
      runningRef.current = false
    }
  }, [
    active, attachFiles, currentId, loadLatestSession, patchContextWindow,
    pickModel, projectId, sendText, setAutoRun, setDraft, setModelKind, setSkill, store,
    webChannelsReady,
  ])

  useEffect(() => {
    if (!active || !currentId) return
    runPromiseDetached(consume(), '接收首页创作请求失败')
    return subscribePromptAgentHandoff(projectId, () => {
      runPromiseDetached(consume(), '接收首页创作请求失败')
    })
  }, [active, consume, currentId, projectId, runPromiseDetached])
}
