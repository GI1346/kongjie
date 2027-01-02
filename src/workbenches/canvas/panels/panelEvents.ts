import type { NodeSnapshot, GenerationData, PromptData } from '../../../domain/canvas/model/node'
import { switchSourcePatch } from '../../../domain/canvas/model/generationSource'
import { clampDuration } from '../../../domain/shared/capability'
import type { PanelEvent, RecipeSnapshot } from './panelModel'
import type { useCanvasStore } from '../storeContext'
import { focusAndSelectCanvasNode } from '../surface/fitView'
import type { useCanvasExecution } from '../execution/CanvasExecutionProvider'
import type { usePromptTools } from '../../../features/shared/promptTools/usePromptTools'
import type { useChannels } from '../../../app/providers/ChannelStoreProvider'
import type { usePlatform } from '../../../app/providers/PlatformProvider'
import { isRecipeEdit } from '../../../domain/project/generationPreset'
import { defaultPresetOptions, emotionById, presetById } from '../../../domain/canvas/layout/presets'
import { resolveFaceBox } from '../../../features/canvas/emotionEdit'
import { lightboxSourceRectForNode } from '../../../features/canvas/lightboxSourceRect'
import { openThumbnailLightbox } from '../../../features/canvas/lightboxOpen'
import { faceDepsOf, detectFaceInBackground } from './panelFaceDetection'
import { toggleThumb, toggleGroupPrompt, reorderThumbs } from './panelReferences'

/** 面板事件 → 命令 / 执行（架构 §4.7 ①：面板只能 emit，由这里翻译） */
/** 面板 LLM 输入源：只读草稿；节点正文是结果，不反向带进面板。 */
function promptSourceOf(data: PromptData): string {
  return data.draft ?? ''
}

export function handlePanelEvent(
  event: PanelEvent,
  node: NodeSnapshot,
  store: ReturnType<typeof useCanvasStore>,
  exec: ReturnType<typeof useCanvasExecution>,
  promptTools: ReturnType<typeof usePromptTools>,
  /** 情绪那条局部改脸流水线要读素材字节 / 解析「看图」用的对话模型 */
  platform: ReturnType<typeof usePlatform>,
  channels: ReturnType<typeof useChannels>,
  /** 宿主导航：由页面容器注入，工作台层不认识路由（见 panelModel.PanelEvent） */
  onOpenSettings?: () => void,
  /** 记录配方（用户 2026-09-23：改了参数就记，不等生成成功） */
  rememberRecipe?: (channelId: string, model: string, params: Record<string, unknown>) => void,
): void {
  const patch = (p: Partial<GenerationData>) =>
    store.dispatch({ kind: 'node.updateData', id: node.id, patch: p as Record<string, unknown>, transient: true })

  /**
   * 参数变更后记配方（用户 2026-09-23）。
   *
   * 关键：**用 `patch` 合并后的结果**去记，而不是只记这次改的那一项——
   * 用户要的是「这一套参数」，不是「最后一次动的那一格」。
   * 例如先选 16:9、再选 2张，配方里必须同时留着比例和张数。
   *
   * 只有渠道与模型都有值时才记（`rememberRecipe` 内部也挡了一道）：
   * 半份配方（有渠道没模型）会让下一个节点落在一个跑不起来的组合上。
   */
  const remember = (eventType: string, recipe?: RecipeSnapshot) => {
    if (!rememberRecipe || !recipe) return
    /**
     * 名单守卫：只有「配方跟踪字段」的变更才落库。
     *
     * 这一道不是多余的——`remember` 是**通用**的，将来有人在别的分支（比如改提示词）
     * 顺手调它，配方就会被内容污染。`isRecipeEdit` 把「哪些算参数」这条产品规则
     * 收在 domain 层，加了新参数只改那一处；配套单测钉住每一档。
     */
    if (!isRecipeEdit(eventType)) return
    /**
     * 配方**整份由面板带过来**（`event.recipe`），本层不再从节点 data 上现取。
     *
     * 实测教训（2026-09-23）：原先从节点上取渠道与模型，而节点为空、只有面板兜底
     * 显示着它们时，取到的永远是空 ⇒ 改了参数一条配方都记不上 ⇒ 表现为
     * 「改了参数，再新建还是原来的默认值」。面板才是知道「眼前这套是什么」的那一方。
     *
     * 仍要挡「有渠道没模型」这种半份配方：下一个节点落在一个跑不起来的组合上，
     * 比不带默认值更糟。
     */
    const { channelId, model, params } = recipe
    if (!channelId || !model) return
    rememberRecipe(channelId, model, params)
  }

  switch (event.type) {
    case 'setLlmOutputMode':
      if (node.type === 'prompt') store.dispatch({ kind: 'node.updateData', id: node.id, patch: { llmOutputMode: event.mode } })
      break
    case 'setPrompt':
      /*
       * 用户 2026-10-23：「面板 = LLM 输入草稿、上方节点 = 结果」：
       * 输入只写 `draft`，不碰 `text`。结果由优化 / 翻译 / 反推 / 技能产生。
       */
      if (node.type === 'prompt') {
        patch({ draft: event.text } as Partial<GenerationData>)
      } else patch({ prompt: event.text })
      break
    case 'setChannel':
      // 换渠道后模型缓存变了，清空模型避免脏值
      patch({ channelId: event.channelId, model: '' })
      break
    case 'setModel':
      patch({
        model: event.model,
        ...(event.channelId ? { channelId: event.channelId } : {}),
      })
      remember(event.type, event.recipe)
      break
    case 'setDimensions':
      patch({ratio:event.ratio,resolution:event.resolution})
      remember('setResolution',event.recipe)
      break
    case 'setRatio':
      patch({ ratio: event.ratio })
      remember(event.type, event.recipe)
      break
    case 'setResolution':
      patch({ resolution: event.resolution as GenerationData['resolution'] })
      remember(event.type, event.recipe)
      break
    case 'setQuality':
      patch({ quality: event.quality as GenerationData['quality'] })
      remember(event.type, event.recipe)
      break
    case 'setWebChatParams':
      patch(event.params)
      break
    case 'setBackground':
      patch({ background: event.background })
      remember(event.type, event.recipe)
      break
    case 'setThinkingLevel':
      patch({ thinkingLevel: event.thinkingLevel })
      remember(event.type, event.recipe)
      break
    case 'setIncludeThoughts':
      patch({ includeThoughts: event.includeThoughts })
      remember(event.type, event.recipe)
      break
    case 'setOutputMode':
      patch({ outputMode: event.outputMode })
      remember(event.type, event.recipe)
      break
    case 'setCount':
      patch({ count: event.count })
      remember(event.type, event.recipe)
      break
    case 'setMode':
      // 切换功能类别：模型不属于新类别时一并清空（网页渠道若有对应类别模型则原地切到该模型）
      patch(
        event.nextPick
          ? { mode: event.mode, ...switchSourcePatch({ ...(node.data as GenerationData), source: 'web' }, event.nextPick) }
          : event.keepModel
            ? { mode: event.mode }
            : { mode: event.mode, model: '' },
      )
      // 切类别时若清了模型，这次不进配方（半份配方没意义）；保留模型才记
      if (event.keepModel && !event.nextPick) remember(event.type, event.recipe)
      break
    case 'setSize':
      patch({ size: event.size })
      remember(event.type, event.recipe)
      break
    case 'setDurationSec':
      // 越界在领域层夹回（clampDuration，§6.8「滑块 3 – 15 秒」）
      patch({ durationSec: clampDuration(event.sec) })
      remember(event.type, event.recipe)
      break
    case 'setRefMode':
      patch({ refMode: event.refMode })
      remember(event.type, event.recipe)
      break
    case 'setVideoMode':
      patch({ videoMode: event.videoMode })
      remember(event.type, event.recipe)
      break
    case 'setGenerateAudio':
      patch({ generateAudio: event.generateAudio })
      remember(event.type, event.recipe)
      break
    case 'selectSource':
      /* 按来源分存参数：当前来源收进存档、目标来源放回（#1133）；只有 API 那一档记配方 */
      patch(switchSourcePatch({ ...(node.data as GenerationData), source: event.from }, event.pick))
      if (event.pick.source === 'api') remember('setModel', event.recipe)
      break
    case 'adoptSource':
      patch({ source: event.source })
      break
    case 'setWorkflowRun':
      patch({
        workflowNodeInfoList: event.list,
        ...(event.instance ? { workflowInstance: event.instance } : {}),
      })
      break
    /**
     * Midjourney 独有的风格参数（用户 2026-10-03 图二）。
     * 事件名与字段同名，落库就是一对一 —— 不做任何换算（面板那边已经收进官方区间）。
     */
    case 'setMjStylize':
      patch({ mjStylize: event.value })
      remember(event.type, event.recipe)
      break
    case 'setMjWeird':
      patch({ mjWeird: event.value })
      remember(event.type, event.recipe)
      break
    case 'setMjChaos':
      patch({ mjChaos: event.value })
      remember(event.type, event.recipe)
      break
    case 'setMjPersonalize':
      patch({ mjPersonalize: event.value })
      remember(event.type, event.recipe)
      break
    case 'toggleThumb':
      toggleThumb(event.owner, event.id, node, store)
      break
    case 'toggleCollection':
      toggleThumb('upstream', event.id, node, store)
      break
    case 'removeOwnAsset':
      // 删除节点自身内容（§6.6）：清掉 hash，节点回到空态（本体露出占位框 + `+`）。
      // 媒体本体留在 assets 表不动——它是内容寻址的，别的节点可能还引用同一张图。
      store.dispatch({
        kind: 'node.updateData',
        id: node.id,
        patch: { assetHash: undefined },
        transient: false,
      })
      break
    /**
     * 删除某一张缩略图（用户 2026-09-21）。
     *
     * 两种语义按 `owner` 分流：
     * - `self` → 清空本节点的素材，回到「没上传图片」状态；
     * - `upstream` → 删掉那条**连线**（上游节点与其素材都保留）。
     *
     * ⚠️ 上游那条必须走 `edge.remove` 而不是改上游节点的数据：
     * 上游的图**不属于本节点**，改它等于越权删别人的内容。
     * 用户要的是「这条上游素材不再进来」，那就是删连线。
     */
    case 'removeThumb': {
      if (event.owner === 'self') {
        store.dispatch({
          kind: 'node.updateData',
          id: node.id,
          patch: { assetHash: undefined },
          transient: false,
        })
        break
      }
      const edge = store.getSnapshot().edges.find((e) => e.source === event.id && e.target === node.id)
      if (!edge) break
      store.dispatch({ kind: 'edge.remove', id: edge.id })
      store.showUndoBar('已移除上游素材')
      break
    }
    case 'togglePrompt':
      toggleGroupPrompt(node, store)
      break
    case 'previewThumb':
      openThumbnailLightbox(store, event.host, event.assetHash)
      break
    case 'focusNode':
      focusAndSelectCanvasNode(store, event.id)
      break
    case 'beginUpstreamPick':
      if (event.nodeId) store.beginUpstreamPick(event.nodeId)
      break
    case 'reorderThumbs':
      reorderThumbs(event.owner, event.order, node, store)
      break
    case 'optimize':
      // 输入取面板草稿；结果经 onResult 写节点正文
      promptTools.run(promptSourceOf(node.data as PromptData), 'optimize')
      break
    case 'translate':
      promptTools.run(promptSourceOf(node.data as PromptData), 'translate')
      break
    case 'run':
      void exec.runNode(node.id)
      break
    /**
     * 情绪调节的「生成」（用户 2026-10-06 定的最终口径）。
     *
     * 只有一条链：**识别人脸 → 点生成 → 直接出图**（照参考实现 VOZEB-PRO 的做法）。
     * 识别不出脸时开灯箱让人自己框（`store.openFaceLightbox`），框完再点生成。
     *
     * **不再经过「局部图 → 融合」那条流水线**（用户原话：「不用出局部图的节点然后再
     * 进行生成再通过融合节点融合，我的融合节点是另外一套工作流的逻辑」）：
     * 那张局部图与那个融合节点都会凭空多出来，而融合节点属于另一套工作流
     * （原图 + 若干带上下文的局部修改图 → 本地像素合成），两者不该焊在一起。
     *
     * 产物落成**源图右侧的一个新节点**（`exec.runNode(node.id, { alt: true })`，
     * 与 Alt+R 同一条落位规则）：原图留着不动，用户能对照；同时「落点不是源节点自己」
     * 才会把**源图当参考图**带进这次请求（`buildRunPlan`），也就是真的图生图 ——
     * 直接复用源节点自己跑的话，它的图不会被当成输入，那就变成按提示词重画一张了。
     */
    case 'runEmotion': {
      const emotion = emotionById((node.data as GenerationData).emotion)
      if (!emotion) {
        store.notify('先在面板上选一个情绪点位', 'error')
        break
      }
      void (async () => {
        /**
         * **已经框过脸**（面板上的小框 / 上次手动框的）就不重认：那是个既成事实，
         * 重认既慢又可能跟用户看到的不一样。直接进生成。
         */
        if ((node.data as GenerationData).faceBox) {
          await exec.runNode(node.id, { alt: true })
          return
        }
        /**
         * 「脸在哪」：走 `resolveFaceBox`（本机检测 → 问看图模型）。
         * 候选与调用都收在 `faceDepsOf` 里 —— 与**打开面板时的后台识别**共用同一份，
         * 免得「候选怎么排」在两处漂移。
         */
        const out = await resolveFaceBox(
          await faceDepsOf({ platform, store, exec, channels }, node.id),
          { nodeId: node.id },
        )
        if (!out.ok) {
          /**
           * 自动认不出来**不是死胡同**：说清为什么，并直接把框选灯箱开出来
           * （用户 2026-10-06：「识别不了的话要手动框选」）。
           */
          store.notify(`${out.reason}。已在灯箱里打开这张图，框住脸再点「生成」`, 'error')
          store.openFaceLightbox(node.id, { sourceRect: lightboxSourceRectForNode(node.id, (node.data as GenerationData).assetHash) })
          return
        }
        /** 认出脸 → 写进节点（提示词会带着它）→ 直接生成 */
        store.dispatch({ kind: 'node.updateData', id: node.id, patch: { faceBox: out.box } })
        store.notify(
          out.detectedBy === 'local'
            ? '已在本机识别人脸：正在按这个表情重新出图'
            : '已识别人脸：正在按这个表情重新出图',
        )
        await exec.runNode(node.id, { alt: true })
      })()
      break
    }
    /**
     * 选中 / 取消**技能**（用户 2026-09-24）。
     *
     * 这是**设定**，不是动作：只把「用哪条技能」写到节点上，不发任何请求。
     * 生效时刻是下一次点生成（见 CanvasExecutionProvider 的 applySkillIfSelected）。
     * 因此这里用 `transient: false` —— 选技能是一次明确的编辑，要能撤销。
     */
    case 'selectSkill':
      if (node.type !== 'prompt') break
      patch({ skillId: event.skillId ?? undefined } as Partial<GenerationData>)
      break
    /**
     * 预设 / 情绪（用户 2026-10-05 第 14 条）。
     *
     * 走的是与比例 / 画质同一个 `patch`（**不进撤销栈**的瞬时参数编辑）——
     * 选预设是「换个版式」，与改比例同类；能不能撤销与它们保持一致，
     * 别为这一个参数单独开一条撤销语义。
     *
     * 三个字段存的全是 **id**，正文在那份唯一表 `domain/canvas/layout/presets.ts`。
     */
    case 'setPreset': {
      const next = presetById(event.preset)
      /** 换预设时把二级搭配重置成新预设的默认值：留着旧搭配会拼出一句用户没选过的话 */
      patch({
        preset: next?.id,
        presetOptions: next ? defaultPresetOptions(next) : undefined,
      } as Partial<GenerationData>)
      break
    }
    case 'setPresetOption':
      patch({
        presetOptions: { ...(node.data as GenerationData).presetOptions, [event.group]: event.choice },
      } as Partial<GenerationData>)
      break
    case 'setEmotion':
      patch({ emotion: event.emotion ?? undefined } as Partial<GenerationData>)
      /**
       * 选中情绪 = 情绪面板打开 —— **此刻就在后台认脸**，让框在「生成之前」就出现在预览上
       * （用户 2026-10-06）。关掉情绪（null）时什么都不做。
       */
      if (event.emotion) void detectFaceInBackground(node.id, { platform, store, exec, channels })
      break
    /**
     * 「手动框脸」：不走生成，只开框选灯箱（确认后写 `data.faceBox`，见 `LightboxLayer`）。
     * 开灯箱是**宿主**的事 —— 面板只上报意图，与其它面板事件同一条口径。
     */
    case 'reframeFace':
      store.openFaceLightbox(node.id, { sourceRect: lightboxSourceRectForNode(node.id, (node.data as GenerationData).assetHash) })
      break
    case 'cancel':
      exec.cancel(node.id)
      break
    case 'close':
      store.setSelection([])
      break
    case 'openSettings':
      // 不派发任何命令：这是导航，交回页面容器处理
      onOpenSettings?.()
      break
  }
}
