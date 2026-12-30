import { useContext, useMemo, useSyncExternalStore } from 'react'
import { ChannelStoreContext } from '../../app/providers/ChannelStoreProvider'
import { AGENT_CONTEXT_WINDOW } from '../../domain/agent/modelMessageWindow'
import { channelIdForLogical, toLogicalName } from '../../domain/project/modelCatalog'
import type { sendPromptToAgent } from '../../features/canvas/agentHandoff'
import { stripMentionMarkup, type MentionRef } from '../../shared/mentionTokens'
import { deriveProjectTitle } from './useHomeComposerExample'

const noopSubscribe = () => () => {}
const getNullSnapshot = () => null

/** 计算首页 `@` 4 列媒体网格的方向键下一个索引；非方向键返回 null。 */
export function nextHomeMentionGridIndex(
  key: string,
  currentIdx: number,
  len: number,
): number | null {
  if (len <= 0) return null
  if (key === 'ArrowRight') return (currentIdx + 1) % len
  if (key === 'ArrowLeft') return (currentIdx - 1 + len) % len
  if (key === 'ArrowDown') return len > 4 ? (currentIdx + 4 < len ? currentIdx + 4 : currentIdx % 4) : (currentIdx + 1) % len
  if (key === 'ArrowUp') return len > 4 ? (currentIdx - 4 >= 0 ? currentIdx - 4 : currentIdx) : (currentIdx - 1 + len) % len
  return null
}

/** 构造首页 Agent 交接画布的标题与 Handoff 载荷。 */
export function buildHomeAgentSubmission(input: {
  cleanText: string
  hasPayload: boolean
  parsedMentions: readonly MentionRef[]
  selectedSkillId: string
  hasSkillsLoaded: boolean
  activeModelId?: string
  chatChannelId?: string
  selectedImageModel: string
  selectedVideoModel: string
  selectedAudioModel?: string
  contextWindow?: number
  autoRun: boolean
  attachments: readonly { id: string; file: File; label: string }[]
}): { projectName: string | undefined; handoff: Parameters<typeof sendPromptToAgent>[1] | null } {
  const cleanTitleText = stripMentionMarkup(input.cleanText).trim()
  const projectName = input.hasPayload
    ? deriveProjectTitle(cleanTitleText || input.cleanText)
    : undefined
  const ctxDiff =
    input.contextWindow !== undefined && input.contextWindow !== AGENT_CONTEXT_WINDOW
      ? input.contextWindow
      : undefined
  const handoffAttachments = input.attachments.map((item) => ({
    draftId: item.id,
    file: item.file,
    label: item.label,
  }))
  const firstMentionedSkillId = input.parsedMentions.find((m) => m.kind === 'skill')?.id
  const effectiveSkillId =
    firstMentionedSkillId ||
    (!input.hasSkillsLoaded ? input.selectedSkillId || undefined : undefined)
  const hasAny = Boolean(
    input.hasPayload ||
      effectiveSkillId ||
      input.activeModelId ||
      input.selectedImageModel ||
      input.selectedVideoModel ||
      input.selectedAudioModel ||
      ctxDiff !== undefined ||
      input.autoRun,
  )
  return {
    projectName,
    handoff: hasAny
      ? {
          text: input.cleanText,
          skillId: effectiveSkillId,
          model: input.activeModelId,
          chatChannelId: input.chatChannelId,
          imageModel: input.selectedImageModel || undefined,
          videoModel: input.selectedVideoModel || undefined,
          audioModel: input.selectedAudioModel || undefined,
          contextWindow: ctxDiff,
          autoRun: input.autoRun ? true : undefined,
          attachments: handoffAttachments.length > 0 ? handoffAttachments : undefined,
          autoSend: input.hasPayload && !!input.activeModelId,
        }
      : null,
  }
}

/** 首页 Agent 可用对话 / 生图 / 视频 / 音频模型集合。 */
export function useHomeComposerModels(
  selectedModelId: string | null,
  savedDefaultModel: string | null,
) {
  const channelCtx = useContext(ChannelStoreContext)
  const channelSnapshot = useSyncExternalStore(
    channelCtx ? channelCtx.subscribe : noopSubscribe,
    channelCtx ? channelCtx.getState : getNullSnapshot,
    channelCtx ? channelCtx.getState : getNullSnapshot,
  )
  const enabledChannels = useMemo(
    () => (channelSnapshot ? channelSnapshot.channels.filter((c) => c.enabled) : []),
    [channelSnapshot],
  )
  const modelsOf = (cat: 'chat' | 'image' | 'video' | 'audio') => {
    if (!channelCtx || !channelSnapshot) return []
    return channelCtx
      .globalModelsOf(cat)
      .filter((m) => channelIdForLogical(enabledChannels, m.id) !== undefined)
      .map((m) => ({ id: String(m.id), label: String(m.id) }))
  }
  const availableChatModels = useMemo(() => modelsOf('chat'), [channelCtx, channelSnapshot, enabledChannels])
  const availableImageModels = useMemo(() => modelsOf('image'), [channelCtx, channelSnapshot, enabledChannels])
  const availableVideoModels = useMemo(() => modelsOf('video'), [channelCtx, channelSnapshot, enabledChannels])
  const availableAudioModels = useMemo(() => modelsOf('audio'), [channelCtx, channelSnapshot, enabledChannels])
  const activeModel = useMemo(() => {
    if (availableChatModels.length === 0) return null
    if (selectedModelId) {
      const manual = availableChatModels.find((m) => m.id === selectedModelId)
      if (manual) return manual
    }
    if (savedDefaultModel) {
      const logical = toLogicalName(enabledChannels, savedDefaultModel) || savedDefaultModel
      const savedHit = availableChatModels.find((m) => m.id === logical)
      if (savedHit) return savedHit
    }
    return availableChatModels[0]
  }, [availableChatModels, enabledChannels, savedDefaultModel, selectedModelId])

  return {
    channelCtx,
    enabledChannels,
    availableChatModels,
    availableImageModels,
    availableVideoModels,
    availableAudioModels,
    activeModel,
  }
}
