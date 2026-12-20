import type { GenerationContextAsset } from '../../../../domain/canvas/model/node'
import type { Channel } from '../../../../domain/project/channel'
import {
  capabilityOfLogical,
  channelIdForLogical,
} from '../../../../domain/project/modelCatalog'
import type { AgentNodeType, AgentPlanNode } from '../../../../domain/agent/plan'
import {
  allocateContextAssetsForNode,
  seriesNodePurpose,
} from '../../../../domain/agent/seriesAnchors'
import { imageContextAssets } from './agentToolContextAssets'
import { preferredGeneratedModel } from './mediaMentions'
import { NON_API_MODEL } from '../../../../domain/canvas/model/generationSource'

/** Agent 只用 API 来源（#1133）：条目 / 本机 CLI 模型不进候选，落到下一层 */
const apiModel = (model: string | undefined): string | undefined =>
  model && !NON_API_MODEL.test(model) ? model : undefined

export interface AgentToolRecipeSession {
  id: string
  channelId: string
  imageModel?: string
  videoModel?: string
}

export interface AgentToolRecipeContextInput {
  sessionId: string
  session?: AgentToolRecipeSession
  getExplicitMediaModels: () =>
    | { image?: string; video?: string }
    | undefined
  getStickyModels: () => { image?: string; video?: string }
  selectedModelOf: (kind: 'image' | 'video') => string
  allChannels: readonly Channel[]
  enabledChannels: readonly Channel[]
  getContextAssets: () => readonly (
    | (GenerationContextAsset & { mime: string })
  )[]
  rememberStickyModel: (
    sessionId: string,
    kind: 'image' | 'video',
    model: string,
  ) => void
  persistStickyModel: (
    sessionId: string,
    kind: 'image' | 'video',
    model: string,
  ) => void
}

export interface AgentToolRecipeContext {
  recipeForGenerated: (
    type: AgentNodeType,
    node: { data: Record<string, unknown> },
  ) => { channelId: string; model: string } | undefined
  explicitRecipeForGenerated: (
    type: AgentNodeType,
    node: { data: Record<string, unknown> },
  ) => { channelId: string; model: string } | undefined
  contextAssetsForGenerated: (
    type: AgentNodeType,
    node?: Pick<AgentPlanNode, 'title' | 'data'>,
  ) => readonly (GenerationContextAsset & { mime: string })[] | undefined
  categoryOfModel: (
    model: string,
  ) => 'image' | 'video' | 'chat' | undefined
  channelIdForModel: (model: string) => string | undefined
}

export function createAgentToolRecipeContext(
  input: AgentToolRecipeContextInput,
): AgentToolRecipeContext {
  return {
    recipeForGenerated: (type, node) => {
      if (type !== 'generation') return undefined
      const kind = node.data.mode === 'video' ? 'video' : 'image'
      const planned =
        typeof node.data.model === 'string'
          ? node.data.model.trim()
          : ''
      const plannedChannelId =
        typeof node.data.channelId === 'string'
          ? node.data.channelId.trim()
          : ''
      const validPlanned =
        planned && channelIdForLogical(input.enabledChannels, planned)
          ? planned
          : undefined
      const explicit = input.getExplicitMediaModels()?.[kind]
      const sessionPicked =
        kind === 'video'
          ? input.session?.videoModel
          : input.session?.imageModel
      const stored = input.getStickyModels()[kind]
      const model = preferredGeneratedModel({
        explicit: apiModel(explicit),
        planned: apiModel(validPlanned),
        sessionPicked: apiModel(sessionPicked),
        sticky: apiModel(stored),
        selected: apiModel(input.selectedModelOf(kind)),
      })
      if (!model) return undefined
      const validPlannedChannelId =
        plannedChannelId &&
        validPlanned &&
        model === validPlanned &&
        input.enabledChannels.some(
          (ch) =>
            ch.id === plannedChannelId &&
            ch.models.some((m) => m.id === model),
        )
          ? plannedChannelId
          : undefined
      const channelId =
        validPlannedChannelId ??
        channelIdForLogical(
          input.enabledChannels,
          model,
          input.session?.channelId,
        )
      if (!channelId) return undefined
      if (model !== stored) {
        input.rememberStickyModel(input.sessionId, kind, model)
        if (input.session) {
          input.persistStickyModel(input.sessionId, kind, model)
        }
      }
      return { channelId, model }
    },
    explicitRecipeForGenerated: (type, node) => {
      if (type !== 'generation') return undefined
      const kind = node.data.mode === 'video' ? 'video' : 'image'
      const model = apiModel(input.getExplicitMediaModels()?.[kind])
      if (!model) return undefined
      const channelId = channelIdForLogical(
        input.enabledChannels,
        model,
        input.session?.channelId,
      )
      return { channelId: channelId ?? '', model }
    },
    contextAssetsForGenerated: (type, node) => {
      if (type !== 'generation') return undefined
      // G4：按节点用途分配（Logo 节点不拿产品主体 / 排版参考），Logo 永远排第一。
      return allocateContextAssetsForNode(
        node ? seriesNodePurpose(node) : 'other',
        imageContextAssets(input.getContextAssets()),
      )
    },
    categoryOfModel: (model) => {
      const category = capabilityOfLogical(
        input.allChannels,
        model,
      )?.category
      return category === 'audio' || category === 'unknown'
        ? undefined
        : category
    },
    channelIdForModel: (model) =>
      channelIdForLogical(input.enabledChannels, model),
  }
}
