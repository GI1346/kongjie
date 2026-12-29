import { webChatParamsOf } from '../../../domain/shared/webChannelChatParams'
import { createSameSourceNodes, outputPreview } from '../../../features/canvas/execution/sameSource'
import { useState, useMemo, useRef, useSyncExternalStore } from 'react'
import type { NodeSnapshot, GenerationData, PromptData } from '../../../domain/canvas/model/node'
import { visualWorldRectInGraph } from '../../../domain/canvas/layout/packContainer'
import { requestAgentSkillLibrary } from '../../../features/canvas/agentSkillHandoff'
import { promptSpec } from '../../../domain/canvas/nodeSpecs/prompt'
import { imageAssetInputsOf } from '../../../domain/shared/execution/inputs'
import { describeError } from '../../../shared/result'
import { CreationPanel } from './CreationPanel'
import { ChannelWebviewDock } from './ChannelWebviewDock'
import { useWorkflowPanelSources } from './creation/useWorkflowPanelSources'
import { EmotionPanel } from './EmotionPanel'
import { manualRecipeForEvent, type PanelEvent } from './panelModel'
import { useGraph, useViewportStateWhen, useCanvasStore, useSelection, useSelectionMode } from '../storeContext'
import { useCanvasExecution } from '../execution/CanvasExecutionProvider'
import { usePromptTools } from '../../../features/shared/promptTools/usePromptTools'
import { useChannels } from '../../../app/providers/ChannelStoreProvider'
import { usePlatform } from '../../../app/providers/PlatformProvider'
import { usePresetTextOptional } from '../../../app/providers/PresetTextProvider'
import { useOverlayExit } from '../overlay/useOverlayExit'
import { useHudMotion } from '../overlay/useHudMotion'
import { buildPanelModel } from './panelReferences'
import { handlePanelEvent } from './panelEvents'

/** 面板与节点底边的间距 */
const PANEL_GAP = 12
/**
 * 创作面板的缩放（`.panel` 的 `zoom`）。
 *
 * **这是唯一来源**：值通过 `--panel-zoom` 挂到锚点上，由 `CreationPanel.module.css`
 * 的 `zoom: var(--panel-zoom)` 消费 —— 于是「可用高度」那边做单位换算时
 * 拿到的一定是同一个数，不会出现两处各写 0.75 然后某天只改了一处。
 *
 * 为什么需要它：`zoom` 会把面板内部的**长度单位一起缩小**，而下面算出来的
 * `availableHeight` 是**屏幕像素**。不换算的话给面板 256px 的预算只会渲染成 192px
 * （浪费三成空间），而 `min-height: 360px` 又大于这个预算 ⇒ 面板被顶出视口底部，
 * 参数行与生成按钮直接看不见（用户 2026-10-03 报的「距边界的位置不合适」正是这个）。
 */
/**
 * 面板整体缩放：**保持 0.75**。
 *
 * ⚠️ 2026-10-05 踩过一次：用户说「文字比别家小很多」，我先把这里改成 1 ——
 * 面板是变清楚了，但**整个面板同时被放大**，用户当场否掉：
 * 「好像直接把我的创作面板放大了，我要的是文字，而不是创作面板放大」。
 *
 * 正确做法是**只放大文字**：面板几何（宽 840 / 内距 / 行高）继续走 0.75，
 * 而面板内部那几档字号由 `CreationPanel.module.css` 里的
 * `--fs-label` / `--fs-chip` / `--picker-*` 覆盖值放大一档（见那里的注释）。
 * 于是屏幕上：面板尺寸不变、字变大。
 */
const PANEL_ZOOM = 0.75
const PANEL_WIDTH = 840
/** 出现创作参数面板的节点类型（§6.1「单选提示词 / 生成 / 分组 / 批量节点时出现」） */
const PANEL_TYPES = new Set<NodeSnapshot['type']>(['prompt', 'generation'])
/**
 * 创作参数面板层（架构 §4.7）。
 *
 * 定位：**屏幕坐标**下挂在所选节点正下方、水平居中对齐（§6.8「始终在节点下方，水平中心与节点对齐」），
 * 因此本层放在 [data-world] 之外——缩放画布时面板大小不变（§6.8「缩放独立性」）。
 *
 * 数据：画布表面 持有 graph，本层同样读图算好 PanelModel 注入面板，
 * 面板组件本身不读图（视图层不读图，架构 §4.7）。
 */
type PanelLayerProps = {
  onOpenSettings?: () => void
  /** 打开技能库（用户 2026-09-24）：面板上「管理技能库」与缺技能时的出口 */
  onOpenSkills?: () => void
}

// 网页宿主始终占用同一位置。节点选中、拖动、取消选择只切换左侧创作面板。
export function PanelLayer(props: PanelLayerProps) {
  return (
    <>
      <SelectionPanel {...props} />
      <ChannelWebviewDock />
    </>
  )
}

function SelectionPanel({ onOpenSettings, onOpenSkills }: PanelLayerProps) {
  const [preview, setPreview] = useState<{ id: string; repeat: boolean } | null>(null)
  const graph = useGraph()
  const selection = useSelection()
  const selectionMode = useSelectionMode()
  const store = useCanvasStore()
  const exec = useCanvasExecution()
  /** 情绪那条流水线要读素材字节（裁局部）——平台端口在这一层拿 */
  const platform = usePlatform()
  /** 配方记忆（用户 2026-09-23）：面板里改完参数即写回该渠道的配方 */
  const channels = useChannels()
const workflowSources = useWorkflowPanelSources()
  /** 功能预设词（后台中枢）：改了要立刻生效，见 PresetTextProvider 的注释 */
  const presetText = usePresetTextOptional()
  // §6.15：拖动期间面板立即隐藏；发生**真实位移**的拖动，松手后保持隐藏，
  // 直到下一次显式选中（setSelection 复位 panelDismissed）——节点已被挪走，
  // 面板再弹回来只会「追着节点跑」。普通单击（无位移）不算拖动，面板照常出现。
  const dragging = useSyncExternalStore(store.subscribeDragging, store.isDragging, store.isDragging)
  const marqueeActive = useSyncExternalStore(store.subscribe, store.isSelectionMarqueeActive, store.isSelectionMarqueeActive)
  const panelDismissed = useSyncExternalStore(
    store.subscribe,
    store.isPanelDismissed,
    store.isPanelDismissed,
  )
  const renamingId = useSyncExternalStore(store.subscribe, store.getRenamingId, store.getRenamingId)
  // 多选不显示面板（§6.15）；单选且类型适用才显示；拖动中 / 拖过后 / 重命名期间同样隐藏
  const selectedNode = useMemo(() => {
    if (dragging || marqueeActive || panelDismissed || renamingId !== null) return null
    if (selectionMode === 'multi' || selection.length !== 1) return null
    const n = graph.nodes.find((x) => x.id === selection[0])
    return n && PANEL_TYPES.has(n.type) ? n : null
  }, [graph.nodes, selection, selectionMode, dragging, marqueeActive, panelDismissed, renamingId])
  const { value: exitingNode, closing } = useOverlayExit(selectedNode, selection.length === 0 && !marqueeActive, 240)
  const visibleNode = selectedNode ?? exitingNode
  const panelRef = useRef<HTMLDivElement>(null)
  const panelMotionRef = useRef<HTMLDivElement>(null)
  useHudMotion(panelMotionRef, 'panel', closing, visibleNode?.id ?? '')
  const viewport = useViewportStateWhen(visibleNode !== null)
  // 提示词节点的「优化 / 翻译」工具（§6.7）：面板是纯视图，状态由本层持有
  const promptData = selectedNode?.type === 'prompt' ? (selectedNode.data as PromptData) : null
  /**
   * 选中提示词节点的上游图片素材（§6.7 反推）：与节点本体、与真正发出的请求
   * 取同一份 `promptSpec.collectInputs`，不在这里另算。
   */
  const promptImageInputs = useMemo(
    () =>
      selectedNode?.type === 'prompt'
        ? imageAssetInputsOf(
            promptSpec.collectInputs({
              node: selectedNode as NodeSnapshot<PromptData>,
              graph,
            }),
          )
        : [],
    [selectedNode, graph],
  )
  const promptTools = usePromptTools({
    completeText: req => exec.completeText({ ...req, params: webChatParamsOf(promptData ?? {}) }),
    subjectId: selectedNode?.id ?? '',
    channelId: promptData?.channelId,
    model: promptData?.model,
    imageInputs: promptImageInputs,
    presetOverrides: presetText.overrides,
    onResult: (text) => {
      if (!selectedNode || selectedNode.type !== 'prompt') return
      /*
       * 优化 / 翻译 / 反推的结果写**节点结果正文**（`text`），不覆盖面板里的输入草稿。
       * 用户 2026-10-23：下面写提示词，上面显示结果，两者隔开。
       * 进撤销栈（`transient:false`）——「一键改了整段结果」必须能反悔。
       */
      store.dispatch({
        kind: 'node.updateData',
        id: selectedNode.id,
        patch: { text },
        transient: false,
      })
      /**
       * 长文本自动开大编辑框（用户 2026-09-24：「长文本框也要」）。
       *
       * 面板里那个输入框只有几行高，而技能（如「详情页策划」）的产出往往是一整篇 ——
       * 在小框里看它得反复滚动，等于没法用。项目里已经有为此做的
       * 「大编辑框灯箱」（`TextEditorLayer`，带 Markdown 工具栏），直接复用它。
       *
       * 阈值 200 字：短结果（翻译一句话）开框反而打断节奏；
       * 长的说明它已经是一篇文档，适合大框 + 格式工具。
       */
      if (text.length >= 200) store.openTextEditor(selectedNode.id)
    },
  })
  if (!visibleNode) return null
  /**
   * 面板模型（缩略图 / 集合卡）。
   *
   * 提到这里算一次，因为「跟随素材」这一档的开放条件要从**同一份**结果读
   * （见 `hasSourceImage`）——两处各算一遍迟早漂移。
   */
  const panelModel = buildPanelModel(visibleNode, graph)
  /**
   * 两种面板共用的**唯一出口**：面板只 emit 语义事件，由 `handlePanelEvent` 翻成命令
   * （架构 §4.7 ①）。情绪面板与创作面板走同一个函数，因为它们的参数事件完全同源
   * （`setModel` / `setRatio` / `setCount` / `run` / `setEmotion`）—— 各接一份必然漂移。
   */
  const emitPanelEvent = (ev: PanelEvent) => {
    const lock = manualRecipeForEvent(visibleNode.type, ev)
    if (lock) {
      void channels.manualRecipes?.save(lock.mode, lock.channelId, lock.model, lock.params)
        .catch(() => store.notify('无法保存生成参数，下次启动后请重新选择', 'error'))
    }
    handlePanelEvent(
      ev,
      visibleNode,
      store,
      exec,
      promptTools,
      platform,
      channels,
      onOpenSettings,
      (channelId, model, params) => {
        void channels.rememberRecipe(channelId, model, params)
      },
    )
  }
  const state = exec.nodeStateOf(visibleNode.id)
  const running = state?.kind === 'queued' || state?.kind === 'running'
  const error = state?.kind === 'failed' ? describeError(state.error) : null
  // 批量子节点按容器网格视觉矩形锚定，普通/分组节点与 toWorldRectInGraph 一致（对账 #1229）
  const rect = visualWorldRectInGraph(visibleNode, graph)
  // world → screen：屏幕 = (世界 - 视口平移) × zoom（与画布视口的 transform 互逆）
  const screenX = (rect.x + rect.w / 2 - viewport.x) * viewport.zoom
  const panelEdge = PANEL_WIDTH * PANEL_ZOOM / 2 + PANEL_GAP
  const screenY = (rect.y + rect.h - viewport.y) * viewport.zoom + PANEL_GAP
  // 面板可用竖向空间 = 画布表面高度 − 锚点位置 − 底部留白（同坐标系，避免 --shell-gap 溢出；下限 220px）
  const surfaceHeight =
    (typeof document === 'undefined'
      ? null
      : document.querySelector<HTMLElement>('[data-canvas-surface]')?.getBoundingClientRect().height) ??
    (typeof window === 'undefined' ? 800 : window.innerHeight)
  const availableHeight = Math.max(220, surfaceHeight - screenY - PANEL_GAP)
  const cells = preview?.id === visibleNode.id && !running && !closing
    ? outputPreview(visibleNode, graph, preview.repeat) : []
  return (
    <>
    {cells.map((cell, index) => (
      <div key={index} data-placement-preview aria-hidden="true" style={{
        position: 'absolute', pointerEvents: 'none', zIndex: 3,
        left: (rect.x + cell.x - visibleNode.x - viewport.x) * viewport.zoom,
        top: (rect.y + cell.y - visibleNode.y - viewport.y) * viewport.zoom,
        width: cell.w * viewport.zoom, height: cell.h * viewport.zoom,
        border: '2px dashed currentColor', borderRadius: 12, opacity: 0.65, boxSizing: 'border-box',
      }} />
    ))}
    <div
      className="panel-anchor"
      style={{
        position: 'absolute',
        // The leftmost prompt mode must remain reachable even at the edge of the canvas.
        left: visibleNode.type === 'prompt'
          ? `clamp(min(50%, ${panelEdge}px), ${screenX}px, max(50%, calc(100% - ${panelEdge}px)))`
          : screenX,
        ['--panel-width' as string]: PANEL_WIDTH + 'px',
        top: screenY,
        transform: 'translateX(-50%)',
        zIndex: 20,
        ['--panel-zoom' as string]: String(PANEL_ZOOM),
        /**
         * ⚠️ 换算成**面板内部**的长度单位（屏幕像素 ÷ 缩放）。
         * 见 `PANEL_ZOOM` 的说明：不换算就等于把预算打了七五折。
         */
        ['--panel-available-h' as string]: `${availableHeight / PANEL_ZOOM}px`,
        pointerEvents: closing ? 'none' : 'auto',
      }}
      data-panel-anchor={visibleNode.id}
      data-panel-closing={closing ? 'true' : undefined}
      ref={panelRef}
    >
      <div ref={panelMotionRef} data-hud-motion-layer="panel">
      {/**
       * 节点下方这块浮层有**两种模式**（用户 2026-10-05 第 1 条）：
       * - 选了情绪 → **情绪面板**（独立一块，头排带生图模型 / 比例 / 张数 / 生成）；
       * - 其余情况 → 创作参数面板。
       * 两者互斥、同一位置、同一套外壳几何（`PanelShell.module.css`），
       * 所以这里只切内容，不各画一层。
       */}
      {panelModel.emotion ? (
        <EmotionPanel
          key={visibleNode.id}
          model={panelModel}
          data={visibleNode.data as GenerationData}
          running={running}
          onEvent={emitPanelEvent}
          onClose={() => emitPanelEvent({ type: 'setEmotion', emotion: null })}
        />
      ) : (
      <CreationPanel
        /* 按节点 id 重挂载：切换节点时入场动画才会重新播（同一个 DOM 复用会"没有动画"） */
        key={visibleNode.id}
        outputActions={visibleNode.type !== 'generation' ? undefined : {
          preview: kind => setPreview(kind ? { id: visibleNode.id, repeat: kind === 'repeat' } : null),
          repeat: (binding) => {
            setPreview(null)
            try {
              const ids = createSameSourceNodes(store, visibleNode.id, binding)
              for (const id of ids) {
                void exec.runNode(id, { inPlace: true, strictChannel: true })
                  .catch(() => store.notify('同源再抽未完成，请查看节点状态', 'error'))
              }
            } catch (error) {
              store.notify(error instanceof Error ? error.message : '无法复用上游输入', 'error')
            }
          },
        }}
        nodeId={visibleNode.id}
        data={visibleNode.data as GenerationData}
        model={panelModel}
        disabled={visibleNode.disabled}
        running={running}
        globalRunning={exec.isRunning && !running}
        error={error}
        onEvent={emitPanelEvent}
        onClose={() => store.setSelection([])}
        mode={visibleNode.type === 'prompt' ? 'prompt' : 'generation'}
        llmOutputMode={visibleNode.type === 'prompt' ? (visibleNode.data as PromptData).llmOutputMode : undefined}
        // 功能类别切换只给生成节点（§6.8）：分组 / 批量共用同一面板，但类别由内容决定
        showCategoryToggle={visibleNode.type === 'generation'}
        /**
         * 「跟随素材」这一档的开放条件：这次生成**有图片参考**（用户 2026-09-24）。
         *
         * 判据取面板模型里已经算好的东西，不另扫一遍图：
         *  - 任何一张缩略图（上游素材 / 自身素材）都算；
         *  - **集合卡也算** —— 批量当上游时面板不展开缩略图，但执行期会逐项展开成
         *    参考图，正是最需要「跟随素材」的场景。漏了它这一档在主要用法下就没了。
         */
        hasSourceImage={
          panelModel.thumbs.some((t) => !!t.assetHash) || panelModel.collections.length > 0
        }
        /**
         * 分发器语义（用户 2026-09-24）：批量节点接了配好的下游生成节点时，
         * 面板上的「生成」按钮实际跑的是**下游节点**（用它的参数）——
         * 与循环节点、提示词节点同一条语义，文案要说清是「生成下游节点」。
         */
        promptTools={promptTools}
        onOpenSkills={() => {
          const onSelect = (skillId: string) =>
            store.dispatch({ kind: 'node.updateData', id: visibleNode.id, patch: { skillId }, transient: false })
          if (!requestAgentSkillLibrary(graph.projectId, { kind: 'prompt', nodeId: visibleNode.id, onSelect })) {
            onOpenSkills?.()
          }
        }}
        promptImageCount={promptImageInputs.length}
        workflowSources={workflowSources}
      />
      )}
      </div>
    </div>
    </>
  )
}
