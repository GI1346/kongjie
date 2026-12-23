import { useMemo, useState, useSyncExternalStore } from 'react'
import type {
  Dispatch,
  KeyboardEvent as ReactKeyboardEvent,
  MutableRefObject,
  PointerEvent as ReactPointerEvent,
  SetStateAction,
} from 'react'
import type { AgentDeliveryMode } from '../../../../domain/agent/delivery'
import type { Channel } from '../../../../domain/project/channel'
import type { SkillEntity } from '../../../../domain/prompt/skill'
import type { PresetVendor } from '../../../../domain/project/modelVendor'
import { openGlobalSettings } from '../../../../state/ui/globalSettings'
import type { AgentSession } from '../../../../state/agent/sessionStore'
import { getAgentContextWindow, subscribeAgentContextWindow } from '../../../../state/ui/agentContextWindow'
import {
  AGENT_COMPOSER_HEIGHT_MIN,
  agentComposerMaxHeight,
} from './agentComposerLayout'
import {
  LibraryThumb,
  statusIsBusy,
  type AgentPanelStatus,
} from './AgentActivityViews'
import {
  IconArrowUp,
  IconAuto,
  IconChat,
  IconClose,
  IconManual,
  IconModelCube,
  IconPlus,
  IconSettings,
  IconSkill,
} from '../../toolbar/icons'
import { AssetMenu } from '../AssetMenu'
import { ParamPicker } from '../ParamPicker'
import { channelIconFor, SourceModelMenu, vendorIconFor } from '../creation/SourceModelMenu'
import type { SourceMenuIcon, SourceSettingsAction } from '../creation/sourceMenuModel'
import { buildAgentCategoryTabs, resolveAgentChatMenuSelection } from './agentModelMenuTabs'
import { withModelIcons } from './agentPanelViewHelpers'
import {
  MentionEditor,
  type MentionEditorHandle,
  type MentionRef,
} from '../../text/MentionEditor'
import { AgentAssetMentionMenu } from './AgentAssetMentionMenu'
import { AgentWebResearchToggle } from './AgentWebResearchToggle'
import { ResearchSelectionChips } from './ResearchSelectionChips'
import { researchSelectionActions, useResearchSelection } from './researchSelection'
import baseStyles from './AgentPanel.module.css'
import composerStyles from './AgentComposerPane.module.css'

const styles = { ...baseStyles, ...composerStyles }

export interface AgentComposerPaneProps {
  current: AgentSession | null
  status: AgentPanelStatus
  deliveryMode: AgentDeliveryMode
  draft: string
  composerHeight: number
  composerResizing: boolean
  openPicker: string | null
  shownModel: string
  chatModelOptions: readonly string[]
  modelOptionsByKind: {
    image: readonly string[]
    video: readonly string[]
  }
  globalImageModels: readonly string[]
  globalVideoModels: readonly string[]
  mentionedModels: ReadonlySet<string>
  graph: {
    nodes: readonly { id: string; title?: string; type: string; data?: unknown }[]
  }
  onLocateNode?: (id: string) => void
  onOpenSettings?: () => void
  libraryAssets: readonly {
    hash: string
    prompt?: string
    mime: string
  }[]
  allSkills: readonly { id: string; name: string }[]
  skillLabel: string
  skillFavs: readonly string[]
  skills: {
    builtinSkills: readonly SkillEntity[]
    userSkills: readonly SkillEntity[]
  }
  thumbVersion: number
  editorRef: MutableRefObject<MentionEditorHandle | null>
  composerRef: MutableRefObject<HTMLDivElement | null>
  fileRef: MutableRefObject<HTMLInputElement | null>
  skillFileRef: MutableRefObject<HTMLInputElement | null>
  skillDirRef: MutableRefObject<HTMLInputElement | null>
  composerAvailableHeight(): number
  beginComposerResize(event: ReactPointerEvent<HTMLButtonElement>): void
  resizeComposerWithKeyboard(event: ReactKeyboardEvent<HTMLButtonElement>): void
  replaceDraft(next: string): void
  send(mode?: AgentDeliveryMode): void
  stop(): void
  attachFiles(files: FileList | null): void
  addFromLibrary(hash: string): void
  pickModel(name: string, channelId?: string): void
  setModelKind(kind: 'imageModel' | 'videoModel', value: string): void
  setSkill(id: string): void
  toggleSkillFavorite(id: string): void
  openSkillLibrary(): void
  importSkills(files: FileList | null): void
  patchSession(patch: { contextWindow?: number }): void
  setAutoRun(value: boolean): void
  insertMention(kind: MentionRef['kind'], id: string, label: string): void
  setDraft: Dispatch<SetStateAction<string>>
  setOpenPicker: Dispatch<SetStateAction<string | null>>
  thumbOf(id: string): string | null
  channels: {
    globalModelOf(name: string): { vendor?: PresetVendor; protocol?: string; channelIcon?: string | null } | undefined
    enabledChannels?: () => readonly Channel[]
  }
  library: {
    load(): Promise<unknown>
  }
}

export function AgentComposerPane({
  current,
  status,
  deliveryMode,
  draft,
  composerHeight,
  composerResizing,
  openPicker,
  shownModel,
  chatModelOptions,
  modelOptionsByKind,
  mentionedModels,
  graph,
  libraryAssets,
  skillLabel,
  thumbVersion,
  editorRef,
  composerRef,
  fileRef,
  skillFileRef,
  skillDirRef,
  composerAvailableHeight,
  beginComposerResize,
  resizeComposerWithKeyboard,
  replaceDraft,
  send,
  stop,
  attachFiles,
  addFromLibrary,
  pickModel,
  setModelKind,
  openSkillLibrary,
  importSkills,
  patchSession,
  setAutoRun,
  insertMention,
  setOpenPicker,
  thumbOf,
  channels,
  library,
  onLocateNode,
  onOpenSettings,
}: AgentComposerPaneProps) {
  const defaultWindow = useSyncExternalStore(subscribeAgentContextWindow, getAgentContextWindow, getAgentContextWindow)
  const selectionSessionId = current?.id ?? ''
  const researchSelection = useResearchSelection(selectionSessionId)
  const hasResearchSelection = researchSelection.selected.length > 0

  const openMenuSettings = (action: SourceSettingsAction) => {
    if (action === 'channels') {
      if (onOpenSettings) onOpenSettings()
      else openGlobalSettings('channels')
    } else if (action === 'cli') {
      openGlobalSettings('cli')
    } else {
      openGlobalSettings('channels')
    }
  }

  const [genMode, setGenMode] = useState<'image' | 'video'>('image')
  const enabledChannels = channels.enabledChannels?.() ?? []

  /** 对话模型双栏菜单（对齐画布提示词节点：API + 各中转站页签 + 右侧厂商分组排序） */
  const chatTabs = useMemo(
    () =>
      buildAgentCategoryTabs({
        category: 'chat',
        enabledChannels,
        fallbackModels: chatModelOptions,
        currentModel: shownModel,
      }),
    [chatModelOptions, enabledChannels, shownModel],
  )
  const chatSelection = useMemo(
    () =>
      resolveAgentChatMenuSelection({
        shownModel,
        channelId: current?.channelId,
        enabledChannels,
      }),
    [current?.channelId, enabledChannels, shownModel],
  )

  /** 生成模型双栏菜单（对齐画布生成节点：图片 / 视频切换 + 各中转站页签 + 右侧厂商分组排序） */
  const genTabs = useMemo(
    () =>
      buildAgentCategoryTabs({
        category: genMode,
        enabledChannels,
        fallbackModels: genMode === 'video' ? modelOptionsByKind.video : modelOptionsByKind.image,
      }),
    [enabledChannels, genMode, modelOptionsByKind.image, modelOptionsByKind.video],
  )
  const genImageCount = useMemo(
    () =>
      buildAgentCategoryTabs({
        category: 'image',
        enabledChannels,
        fallbackModels: modelOptionsByKind.image,
      })[0]?.count ?? modelOptionsByKind.image.length,
    [enabledChannels, modelOptionsByKind.image],
  )
  const genVideoCount = useMemo(
    () =>
      buildAgentCategoryTabs({
        category: 'video',
        enabledChannels,
        fallbackModels: modelOptionsByKind.video,
      })[0]?.count ?? modelOptionsByKind.video.length,
    [enabledChannels, modelOptionsByKind.video],
  )

  const iconForSource = (item: SourceMenuIcon) =>
    item.kind === 'model'
      ? withModelIcons([item.name], undefined, channels.globalModelOf)[0]?.icon
      : item.kind === 'vendor'
        ? vendorIconFor(item.vendor)
        : channelIconFor(item.protocol)

  return (
    <>
      <div className={styles.llmRow} data-agent-llm-row>
        <SourceModelMenu
          name="agent-chat-model"
          size="compact"
          tabs={chatTabs}
          ariaLabel={`对话模型（agent 自己的 LLM，当前：${shownModel || '未选'}）`}
          source="api"
          activeTabId={chatSelection.activeTabId}
          selected={chatSelection.selected}
          label={shownModel || '选择对话模型'}
          channelId={current?.channelId || undefined}
          providerLabel={chatSelection.providerLabel}
          modelId={shownModel || undefined}
          icon={<IconChat size={16} />}
          iconFor={iconForSource}
          open={openPicker === 'agent-chat-model'}
          onToggle={() =>
            setOpenPicker(openPicker === 'agent-chat-model' ? null : 'agent-chat-model')
          }
          onClose={() => setOpenPicker(null)}
          onPick={(row) => void pickModel(row.pick.model, row.pick.channelId || undefined)}
          onSettings={openMenuSettings}
        />
      </div>

      {/*
        输入区：一个圆角盒子，**上正文、下工具条**（参考产品 liblib.tv 的对话框形态）。

        正文用 `MentionEditor`（contenteditable）而不是 `textarea`：用户 2026-10-02
        要「@ 引用的节点 / 模型在输入框里呈现为一个矩形、作为文本内容的一部分」，
        而 `textarea` 只能显示纯文本，做不到「一个矩形夹在文字中间」。
        素材标签也收在盒子里 —— 它们是「这次要说出去的东西」，不是面板参数。
      */}
      <div
        ref={composerRef}
        id="canvas-agent-composer"
        className={styles.composer}
        data-agent-composer
        data-agent-composer-height={composerHeight}
        data-agent-composer-resizing={composerResizing ? 'true' : 'false'}
        data-agent-delivery-mode={deliveryMode}
        data-agent-research-staged={researchSelection.selected.length > 0 ? 'true' : undefined}
        style={{
          ['--agent-composer-height' as string]: `${composerHeight}px`,
        }}
      >
        <button
          type="button"
          className={styles.composerResizeHandle}
          role="separator"
          aria-orientation="horizontal"
          aria-controls="canvas-agent-composer-editor"
          aria-label="调整 Agent 输入框高度"
          aria-valuemin={AGENT_COMPOSER_HEIGHT_MIN}
          aria-valuemax={agentComposerMaxHeight(composerAvailableHeight())}
          aria-valuenow={composerHeight}
          title="向上拖动加高输入框；方向键微调"
          data-agent-composer-resize
          onPointerDown={beginComposerResize}
          onKeyDown={resizeComposerWithKeyboard}
        />
        {/*
          **没有独立的 chip 行了**（用户 2026-10-02：「agent 的 skill 选择后不要出现在
          图三的地方……点击节点后出现的把选中的节点当作此次的素材的时候都会出现在那里，
          我需要全部出现在正文里面，全部保持和艾特的出现的地方一样」）。

          技能 / 生成模型 / 取选中素材现在**一律落成正文里的引用 chip**（`skill:` /
          `model:` / `node:` 三种 token），与 @ 引用同一套锚点与呈现：
          · 插入：`insertMention(...)`（见上面各处的 onSelect / attachFiles）；
          · 会话字段仍然照写（技能、图片 / 视频模型、素材 id），因为提示词与落地配方
            读的是它们 —— 正文是**看得见的记录**，会话行是**真正生效的设置**；
          · 进一个会话时只把素材 chip 补回正文（见下面那个 `restoredSessionRef` 的
            effect）；技能设置照常生效，但必须由用户主动选择后才显示 chip。
        */}

        {/*
          G-R2：调研勾选的图片是「待发送的附件」，不进正文：它们发送时才存进参考台账，
          此前没有 reference id，不能落成正文里的 `reference:` chip。
        */}
        <ResearchSelectionChips
          items={researchSelection.selected}
          onRemove={researchSelectionActions(selectionSessionId).remove}
        />
        <MentionEditor
          ref={editorRef}
          value={draft}
          onChange={replaceDraft}
          className={styles.composerEditor}
          /** 语义锚点：冒烟按 `[data-agent-input]` 定位这个输入框 */
          anchorAttr={{
            'data-agent-input': '',
            id: 'canvas-agent-composer-editor',
          }}
          placeholder="开始你的创作，或者 @ 引用工作流 / 节点 / 资源"
          onEnter={(modifiers) => {
            const opposite = deliveryMode === 'queue' ? 'steer' : 'queue'
            void send(
              modifiers.ctrlKey || modifiers.metaKey ? opposite : deliveryMode,
            )
          }}
          /** 刚打出 `@` → 直接开引用菜单（参考产品就是「打 @ 就出」） */
          onMentionTrigger={() => setOpenPicker('agent-mention')}
          /** 节点引用的缩略图：宿主取图，编辑器就地补进 chip 的槽位 */
          thumbOf={thumbOf}
          thumbVersion={thumbVersion}
        />

        <div className={styles.bar}>
          <div className={styles.barPills}>
            {/*
              加素材：**两条路**（用户 2026-10-03：「加素材是要的，他分两个功能，
              点击后本地上传和素材库添加，也是要有图标」）。

              菜单复用画布既有的 `AssetMenu`（图标 + 文案）—— 与节点素材右上角那个
              是同一个组件，只是这次朝**上**展开（工具条在面板底部）。
            */}
            <span className={styles.addWrap}>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => setOpenPicker(openPicker === 'agent-asset' ? null : 'agent-asset')}
                title="加素材（本地上传 / 素材库）"
                data-agent-add-asset
              >
                <IconPlus size={16} />
              </button>
              {openPicker === 'agent-asset' && (
                <AssetMenu
                  anchor="above"
                  onClose={() => setOpenPicker(null)}
                  items={[
                    {
                      id: 'upload',
                      label: '本地上传',
                      hint: '从这台电脑选图片或视频',
                      icon: 'upload',
                      onSelect: () => fileRef.current?.click(),
                    },
                    {
                      id: 'library',
                      label: '素材库添加',
                      hint: '从「我的素材」里挑一个',
                      icon: 'library',
                      onSelect: () => {
                        setOpenPicker('agent-library')
                        void library.load()
                      },
                    },
                  ]}
                />
              )}
              {openPicker === 'agent-library' && (
                <div
                  className={styles.library}
                  data-agent-library
                  role="dialog"
                  aria-label="从素材库添加"
                >
                  {libraryAssets.length === 0 ? (
                    <span className={styles.libraryEmpty}>
                      素材库还是空的：去「我的素材」收藏几张再用
                    </span>
                  ) : (
                    libraryAssets.map((a) => (
                      <button
                        key={a.hash}
                        type="button"
                        className={styles.libraryItem}
                        title={a.prompt ?? a.mime}
                        data-agent-library-item={a.hash}
                        onClick={() => {
                          void addFromLibrary(a.hash)
                          setOpenPicker(null)
                        }}
                      >
                        <LibraryThumb hash={a.hash} />
                      </button>
                    ))
                  )}
                  <button
                    type="button"
                    className={styles.libraryClose}
                    onClick={() => setOpenPicker(null)}
                    aria-label="关闭素材库"
                    data-agent-library-close
                  >
                    <IconClose size={12} />
                  </button>
                </div>
              )}
            </span>
            {/*
              工具条剩下的四件事（用户 2026-10-02 第二轮）：
              **@ 引用 / 模型 / 技能 / 手动·自动**。

              三处形态上的决定都是用户点名的：
              ① 「模型用一个 3d 建模的图标展示，立体的方形」「skill 也是用一个图标展示」
                 ⇒ 这两枚 chip **只显示图标、不写字**（`triggerIcon` + `label=""`），
                 名字进 `aria-label`（悬停 / 读屏可见），列表里照旧带名字与厂商 logo；
              ② 「参数去掉，只保留模型的选项」⇒ 比例 / 画质 / 质量那一枚**整个撤掉**
                 （会话字段与提示词那段仍留着，见 §8：入口先撤、口径不撤，
                 免得下次要加回来时又得从提示词一路重接）；
              ③ 「手动和自动用图标进行替换，选中能替换」⇒ 图标本身跟着**当前档位**换
                 （手 / 循环箭头），不是只在菜单里高亮。
            */}

            <AgentAssetMentionMenu
              nodes={graph.nodes}
              open={openPicker === 'agent-mention'}
              onToggle={() => setOpenPicker(openPicker === 'agent-mention' ? null : 'agent-mention')}
              onClose={() => setOpenPicker(null)}
              onInsert={(id, label) => insertMention('node', id, label)}
              onLocate={onLocateNode}
            />

            <SourceModelMenu
              name="agent-model"
              size="compact"
              tabs={genTabs}
              ariaLabel={`这次用哪些模型生成（已放进对话 ${mentionedModels.size} 枚）`}
              source="api"
              selected={{}}
              selectedValues={mentionedModels}
              label=""
              icon={<IconModelCube size={16} />}
              iconFor={iconForSource}
              headerSlot={
                <div className={styles.genModeSwitch} role="group" aria-label="生成模型模态">
                  <button
                    type="button"
                    className={`${styles.genModeBtn} ${genMode === 'image' ? styles.genModeBtnOn : ''}`}
                    aria-pressed={genMode === 'image'}
                    data-agent-gen-mode="image"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setGenMode('image')}
                  >
                    图片 ({genImageCount})
                  </button>
                  <button
                    type="button"
                    className={`${styles.genModeBtn} ${genMode === 'video' ? styles.genModeBtnOn : ''}`}
                    aria-pressed={genMode === 'video'}
                    data-agent-gen-mode="video"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setGenMode('video')}
                  >
                    视频 ({genVideoCount})
                  </button>
                </div>
              }
              open={openPicker === 'agent-model'}
              onToggle={() => setOpenPicker(openPicker === 'agent-model' ? null : 'agent-model')}
              onClose={() => setOpenPicker(null)}
              onPick={(row) => {
                const kind = genMode === 'video' ? 'videoModel' : 'imageModel'
                void setModelKind(kind, row.pick.model)
                if (row.pick.model) insertMention('model', row.pick.model, row.pick.model)
              }}
              onSettings={openMenuSettings}
            />

            {/*
              技能：图标按钮 → **画布居中的技能库浮层**（用户 2026-11-12：「外面我有一个 skill
              面板了，请把内容也加在 agent 的 skill 弹出的面板里面，点击 agent 的 skill 面板是
              调用一个居中画布的浮层面板」）。浮层与技能页共用 SkillLibraryView；在里面「使用」
              的技能经技能 handoff 落成正文里的技能 chip（可多枚，可删）。
              原先的下拉技能菜单（2026-10-03）由浮层取代；不在画布页时回落到技能页。
            */}
            <span className={styles.addWrap}>
              <button
                type="button"
                className={styles.iconBtn}
                title={current?.skillId ? `技能：${skillLabel}` : '选择技能'}
                aria-label={`这份技能决定 agent 把哪些阶段建到画布上（当前：${skillLabel}）`}
                aria-haspopup="dialog"
                data-agent-skill-open
                onClick={openSkillLibrary}
              >
                <IconSkill size={16} />
              </button>
              <input
                ref={skillFileRef}
                type="file"
                accept=".md,.markdown,.txt,text/markdown"
                multiple
                hidden
                data-agent-skill-file
                onChange={(e) => {
                  void importSkills(e.target.files)
                  e.target.value = ''
                }}
              />
              {/*
                文件夹导入用 `webkitdirectory`：它与 `accept` 互斥（设了它就只能选目录），
                所以和上面那个文件输入**分成两个**，而不是硬塞进一个。
              */}
              <input
                ref={skillDirRef}
                type="file"
                multiple
                hidden
                data-agent-skill-dir
                {...({ webkitdirectory: '' } as Record<string, string>)}
                onChange={(e) => {
                  void importSkills(e.target.files)
                  e.target.value = ''
                }}
              />
            </span>

            {/*
              回读轮数（用户 2026-10-14 参考产品图二）：发给模型的**上下文窗口**。
              只影响「这一次给模型看多少」—— 更早的历史仍全量留在库里与界面上，
              省掉的那段在结果回来时拼回去（见 `sendText` 的 `hidden`）。
            */}
            <ParamPicker
              name="agent-context"
              ariaLabel={`回读 ${current?.contextWindow ?? defaultWindow} 条`}
              label=""
              triggerIcon={<IconSettings size={16} />}
              size="compact"
              variant="list"
              options={[3, 5, 10, 20, 50, 100, 150, 200].map((n) => ({
                value: String(n),
                label: `回读 ${n} 条`,
              }))}
              value={String(current?.contextWindow ?? defaultWindow)}
              open={openPicker === 'agent-context'}
              onToggle={() =>
                setOpenPicker(openPicker === 'agent-context' ? null : 'agent-context')
              }
              onClose={() => setOpenPicker(null)}
              onSelect={(v) => void patchSession({ contextWindow: Number(v) })}
            />

            {/*
              手动 / 自动生成（参考产品图一那一档）：两个候选各带一句后果说明。
              图标跟着当前档位换 —— 「选中能替换」指的就是这一枚。
            */}
            <ParamPicker
              name="agent-autorun"
              ariaLabel={
                current?.autoRun
                  ? '自动生成：计划需你确认，之后自动执行'
                  : '手动生成：每次生成前问你一句'
              }
              label=""
              triggerIcon={current?.autoRun ? <IconAuto size={16} /> : <IconManual size={16} />}
              size="compact"
              variant="list"
              options={[
                {
                  value: 'manual',
                  label: '手动生成',
                  hint: '每次生成前询问',
                  icon: <IconManual size={16} />,
                },
                {
                  value: 'auto',
                  label: '自动生成',
                  hint: '计划需你确认，之后自动执行并扣费',
                  icon: <IconAuto size={16} />,
                },
              ]}
              value={current?.autoRun ? 'auto' : 'manual'}
              open={openPicker === 'agent-autorun'}
              onToggle={() =>
                setOpenPicker(openPicker === 'agent-autorun' ? null : 'agent-autorun')
              }
              onClose={() => setOpenPicker(null)}
              onSelect={(v) => void setAutoRun(v === 'auto')}
            />

            {/* 联网开关（用户 2026-11-11）：关掉后 Agent 不搜索、不读网页。 */}
            <AgentWebResearchToggle />
          </div>

          {/*
            发送钮的形态与**内容**有关（像参考产品：没写字就只是个圆点，写了才是可点的上箭头），
            与「是否在执行」无关 —— 执行中它变成停止，这一层含义独立表达。
          */}
          {(status.kind === 'thinking' ||
            status.kind === 'toolRunning' ||
            status.kind === 'executing') && (
            <button
              type="button"
              className={`${styles.send} ${styles.sendBusy}`}
              onClick={() => void stop()}
              title="停止"
              data-agent-stop
            >
              <IconClose size={16} />
            </button>
          )}
          {draft.trim() || hasResearchSelection ? (
            <button
              type="button"
              className={`${styles.send} ${styles.sendActive}`}
              onClick={() => void send(deliveryMode)}
              title={
                statusIsBusy(status)
                  ? deliveryMode === 'steer'
                    ? '引导当前任务'
                    : '加入队列'
                  : '发送'
              }
              data-agent-send
            >
              <IconArrowUp size={16} />
            </button>
          ) : !statusIsBusy(status) ? (
            <span className={styles.sendIdle} data-agent-send-idle aria-hidden="true" />
          ) : null}
        </div>

        <input
          ref={fileRef}
          type="file"
          accept="image/*,video/*"
          multiple
          hidden
          data-agent-file
          onChange={(e) => {
            void attachFiles(e.target.files)
            e.target.value = ''
          }}
        />
      </div>
    </>
  )
}
