import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { NodeViewProps, PromptUpstreamRef } from '../registry'
import type { PromptData } from '../../../../domain/canvas/model/node'
import { useCanvasExecution } from '../../execution/CanvasExecutionProvider'
import { useAsset } from '../../../../features/shared/assets/index'
import { usePromptTools } from '../../../../features/shared/promptTools/usePromptTools'
import type { PromptToolAction } from '../../../../features/shared/promptTools/promptTools'
import { MarkdownBlocks } from '../../text/MarkdownBlocks'
import { usePresetTextOptional } from '../../../../app/providers/PresetTextProvider'
import { useChannels } from '../../../../app/providers/ChannelStoreProvider'
import { Icon, PenLine } from '../../../../ui/icon'
import { IconPrompt, IconStop } from '../../toolbar/icons'
import { resolveTextRoute } from '../../execution/textRoute'
import styles from './PromptNodeView.module.css'

export function promptOwnsWheel(renderedHeight: number, overflowing: boolean): boolean {
  return renderedHeight >= 80 && overflowing
}

function PromptRefImageChip({
  item,
  index,
  onFocus,
}: {
  item: PromptUpstreamRef
  index: number
  onFocus: (id: string) => void
}) {
  const url = useAsset(item.assetHash)
  const label = `图${index}`
  const hoverTitle = item.title.trim()
    ? `${label} · ${item.title.trim()}（双击跳转定位）`
    : `${label}（双击跳转定位）`
  return (
    <button
      type="button"
      className={`${styles.refImage} nodrag`}
      data-prompt-ref-image={item.id}
      title={hoverTitle}
      aria-label={`双击定位上游图片：${item.title.trim() || label}`}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation()
        onFocus(item.id)
      }}
    >
      <span className={styles.refThumb}>
        {url ? <img src={url} alt="" draggable={false} /> : null}
      </span>
      <span className={styles.refImageLabel}>{label}</span>
    </button>
  )
}

/**
 * 提示词节点视图（M0-5 全链路的核心节点）。
 *
 * **显示层**：正文按 Markdown 渲染（标题变大、粗体加粗），**符号不显示**
 * ——用户看到的是格式效果，不是 `##` `**`（用户 2026-09-21）。
 *
 * **编辑入口**（2026-09-21 改）：
 * - 双击正文 = **全选**，不再进节点内编辑态（用户明确要求）。
 * - 正文的编辑走两处：**节点跟随栏的格式工具栏**（整段处理）与
 *   **文本编辑灯箱**（按光标精细编辑，右键「全屏编辑」或工具栏最右按钮打开）。
 *
 * 文本变更经 emit(updateData) 上抛，由页面装配层翻译成 node.updateData 命令。
 * 底部栏（§6.7）：左字数裸放，右「优化 / 翻译」浅灰圆角容器；
 * LLM 结果覆盖文本且 transient:false 进撤销栈；失败保留原文显示可重试原因。
 */
export function PromptNodeView(props: NodeViewProps) {
  const data = props.node.data as PromptData
  const bodyRootRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const editRef = useRef<HTMLTextAreaElement>(null)
  /** 是否处于**节点内编辑态**（双击进入；Esc / 失焦退出） */
  const [editing, setEditing] = useState(false)
  const exec = useCanvasExecution()
  const channels = useChannels()
  const allChannels = useSyncExternalStore(
    channels.subscribe,
    () => channels.getState().channels,
    () => channels.getState().channels,
  )
  /** 功能预设词（后台中枢）：节点本体上的优化 / 翻译 / 反推也要按改过的指令跑 */
  const presetText = usePresetTextOptional()

  /** 进入编辑态即聚焦并把光标放到末尾（用户双击就是要接着写） */
  useEffect(() => {
    if (!editing) return
    const ta = editRef.current
    if (!ta) return
    ta.focus()
    ta.setSelectionRange(ta.value.length, ta.value.length)
    const frame = ta.closest('[data-node-id]')
    const leave = (event: PointerEvent) => {
      if (event.button === 0 && event.target instanceof Element && !frame?.contains(event.target)) {
        setEditing(false)
      }
    }
    document.addEventListener('pointerdown', leave, true)
    return () => document.removeEventListener('pointerdown', leave, true)
  }, [editing])

  /**
   * 提示词节点范围内的滚轮优先滚正文。
   *
   * React Flow 会在画布层吃掉滚轮并缩放视口；React 的 `onWheel` 又是 passive，
   * 无法取消默认行为。因此这里在节点根节点用原生 capture 监听，只有正文/编辑框
   * 确实溢出时才接收滚轮，手动滚动并阻止继续传向画布。
   *
   * 不调用 focus / select / setEditing：滚动不是单击，也不是双击，
   * 不应改变选中态或把节点带进编辑态。
   */
  useEffect(() => {
    const root = bodyRootRef.current
    if (!root) return
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return
      const scroller = editing ? editRef.current : bodyRef.current
      if (!scroller) return
      const overflowing = scroller.scrollHeight > scroller.clientHeight + 1
      if (!promptOwnsWheel(root.getBoundingClientRect().height, overflowing)) return

      event.preventDefault()
      event.stopPropagation()

      const lineHeight = Number.parseFloat(getComputedStyle(scroller).lineHeight) || 16
      const delta =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? event.deltaY * lineHeight
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? event.deltaY * scroller.clientHeight
            : event.deltaY
      const maxScrollTop = scroller.scrollHeight - scroller.clientHeight
      scroller.scrollTop = Math.max(0, Math.min(maxScrollTop, scroller.scrollTop + delta))
    }
    root.addEventListener('wheel', onWheel, { capture: true, passive: false })
    return () => root.removeEventListener('wheel', onWheel, true)
  }, [editing])

  /**
   * 上游图片素材（§6.7 反推）：由 画布表面 用 `promptSpec.collectInputs` 算好注入，
   * 与真正发出去的请求同源——不在这里另扫一遍图。
   */
  const imageInputs = props.upstreamImageInputs ?? []
  const route = resolveTextRoute(allChannels, data.channelId, data.model)

  const tools = usePromptTools({
    completeText: exec.completeText,
    subjectId: props.node.id,
    channelId: route?.channelId ?? '',
    model: route?.model ?? '',
    imageInputs,
    presetOverrides: presetText.overrides,
    onResult: (text) =>
      props.emit({ type: 'updateData', patch: { text }, transient: false }),
  })
  const [activeAction, setActiveAction] = useState<PromptToolAction | null>(null)
  useEffect(() => {
    if (tools.status !== 'running') setActiveAction(null)
  }, [tools.status])
  const busy = tools.status === 'running'
  const isRunning = (props.running === true && !props.queued) || busy
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (!isRunning) {
      setElapsed(0)
      return
    }
    const startedAt = Date.now()
    setElapsed(0)
    const timer = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt) / 1000))
    }, 500)
    return () => window.clearInterval(timer)
  }, [isRunning])

  const runTool = (action: PromptToolAction) => {
    // 运行中再点 = 取消（§6.7「请求期间进入进行中状态并可取消」）
    if (busy) {
      tools.cancel()
      return
    }
    setActiveAction(action)
    tools.run(data.text, action)
  }

  const toolButton = (action: PromptToolAction, label: string, idleTitle: string) => {
    const isActive = busy && activeAction === action
    // 反推的输入是**图**不是文本，所以它的禁用条件与其它两个动作相反：
    // 有图就能点（哪怕一个字都没有），没图点了也是空跑。
    // 与渲染处同一口径：`text` 按可选处理（缺字段时视作空文本，而不是崩）
    const lacksInput =
      action === 'describe' ? imageInputs.length === 0 : (data.text ?? '').length === 0
    return (
      <button
        type="button"
        data-prompt-tool={action}
        className={isActive ? styles.toolBtnBusy : styles.toolBtn}
        disabled={(lacksInput && !busy) || (busy && !isActive)}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => runTool(action)}
        title={isActive ? '取消' : tools.error ?? idleTitle}
      >
        {isActive ? <IconStop size={14} /> : label}
      </button>
    )
  }

  /**
   * 双击的**两态语义**（用户 2026-09-21 明确）。
   *
   * - **非编辑态** → 双击 = 进入编辑态（这是进入编辑的唯一入口，少了它节点没法输入）
   * - **编辑态 + 有文字** → 双击 = 全选正文（再点一次就是「改全部」，与浏览器
   *   地址栏、Word 的行为一致）
   *
   * ⚠️ 上一版把它写成「永远全选」并删掉了输入框，结果是**双击没反应、也打不了字**
   * ——功能被改坏。这条注释留着，避免以后又把它简化成单态。
   */
  const onBodyDoubleClick = () => {
    if (!editing) {
      setEditing(true)
      return
    }
    if (!data.text) return
    /*
     * 编辑态里全选**必须落在 textarea 自己的选区上**（`select()`），
     * 不能去动 window 的 Range——编辑时 `bodyRef` 指向的那个渲染层已经不在 DOM 里
     * （被 textarea 顶掉了），对它建 Range 会选中一个 0 尺寸的游离节点，
     * 实测表现为「双击只选了一个字」（浏览器默认的按词选中），而不是全选。
     */
    editRef.current?.select()
  }

  const upstreamRefs: PromptUpstreamRef[] =
    props.upstreamPromptRefs ??
    imageInputs
      .filter((input): input is Extract<typeof input, { kind: 'asset' }> => input.kind === 'asset')
      .map((input, idx) => ({
        id: input.nodeId,
        kind: 'image' as const,
        title: `图${idx + 1}`,
        assetHash: input.assetHash,
      }))
  const handleFocusUpstream = (id: string) => {
    props.emit({ type: 'focusNode', id })
  }

  return (
    <div ref={bodyRootRef} className={editing ? `${styles.body} nodrag` : styles.body} data-prompt-body
      onPointerDown={editing ? (e) => {
        // 容器内节点另有一套拖动控制，保留文本选择和工具点击。
        e.stopPropagation()
        if (e.button === 0 && !(e.target as Element).closest('textarea,button,a')) e.preventDefault()
      } : undefined}
    >
      {/* 上游引用栏：列出上游图片缩略图（图1/图2…）与上游提示词胶囊，双击跳转定位 */}
      {upstreamRefs.length > 0 ? (
        <div className={styles.linkedRow} data-prompt-linked>
          {(() => {
            let imageSeq = 0
            return upstreamRefs.map((ref) => {
              if (ref.kind === 'image') {
                imageSeq += 1
                return (
                  <PromptRefImageChip
                    key={`img:${ref.id}`}
                    item={ref}
                    index={imageSeq}
                    onFocus={handleFocusUpstream}
                  />
                )
              }
              const summary = ref.title.trim() || ref.text?.trim() || '提示词'
              const hoverTitle = ref.text?.trim()
                ? `${summary}：${ref.text.trim()}（双击跳转定位）`
                : `${summary}（双击跳转定位）`
              return (
                <button
                  key={`prompt:${ref.id}`}
                  type="button"
                  className={`${styles.linked} nodrag`}
                  data-prompt-ref-prompt={ref.id}
                  title={hoverTitle}
                  aria-label={`双击定位上游提示词：${summary}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => {
                    e.stopPropagation()
                    handleFocusUpstream(ref.id)
                  }}
                >
                  <span className={styles.linkedIcon} aria-hidden="true">
                    <IconPrompt size={12} />
                  </span>
                  <span className={styles.linkedText}>{summary}</span>
                </button>
              )
            })
          })()}
        </div>
      ) : (props.upstreamPromptCount ?? 0) > 0 ? (
        <span className={styles.linkedRow} data-prompt-linked>
          <span className={styles.linked}>
            <span className={styles.linkedIcon} aria-hidden="true">
              <IconPrompt size={14} />
            </span>
            <span>提示词</span>
          </span>
          <span className={styles.linkedMeta}>已链接 {props.upstreamPromptCount} 个</span>
        </span>
      ) : null}
      {editing ? (
        <textarea
          ref={editRef}
          className={`${styles.editArea} nodrag`}
          data-prompt-inline-input
          data-prompt-scroll
          value={data.text}
          placeholder="输入提示词…"
          onChange={(e) => props.emit({ type: 'updateData', patch: { text: e.target.value } })}
          onPointerDown={(e) => e.stopPropagation()}
          onBlur={(e) => {
            if (e.relatedTarget && !bodyRootRef.current?.contains(e.relatedTarget)) setEditing(false)
          }}
          onDoubleClick={onBodyDoubleClick}
          onKeyDown={(e) => {
            // 编辑态里 Esc 退出；其余按键不透传给画布快捷键
            if (e.key === 'Escape') {
              e.preventDefault()
              setEditing(false)
            }
            e.stopPropagation()
          }}
        />
      ) : (
        <div
          className={styles.text}
          ref={bodyRef}
          data-prompt-scroll
          onDoubleClick={onBodyDoubleClick}
        >
          {data.text ? (
            <MarkdownBlocks source={data.text} />
          ) : props.queued ? (
            <span className={styles.placeholder}>排队等待中…</span>
          ) : props.stopped ? (
            <span className={styles.placeholder}>已停止 · 可点击重试</span>
          ) : (
            <span className={styles.placeholder}>双击输入提示词…</span>
          )}
        </div>
      )}
      <div className={isRunning ? `${styles.footer} ${styles.footerBusy}` : styles.footer}>
        {isRunning ? (
          <span
            className={`${styles.count} ${styles.countRunning}`}
            data-prompt-count
            data-node-elapsed={elapsed}
          >
            <Icon icon={PenLine} px={13} />
            <span>撰写中 {elapsed}s</span>
          </span>
        ) : (
          <span className={styles.count} data-prompt-count>
            {/* 读长度前先用 ?? '' 兜底（同正文处，避免老数据 text 缺失引发整页黑屏）。 */}
            {(data.text ?? '').length} 字
          </span>
        )}
        {isRunning ? (
          busy && activeAction ? (
            <span className={styles.tools} data-prompt-tools>
              {toolButton(activeAction, '', '')}
            </span>
          ) : null
        ) : (
          <span className={styles.tools} data-prompt-tools>
            {toolButton('optimize', '优化', '用文本模型优化此提示词')}
            {toolButton('translate', '翻译', '中文 ⇄ 英文互译')}
            {toolButton(
              'describe',
              '反推',
              imageInputs.length > 0
                ? `把上游 ${imageInputs.length} 张图发给文本模型，反推出绘画提示词（覆盖当前文本）`
                : '反推需要上游图片：先把一个已出图的生成节点连到本节点',
            )}
          </span>
        )}
      </div>
      {(tools.error || props.error) && (
        <div className={styles.toolError} data-prompt-tool-error>
          {tools.error || props.error}
        </div>
      )}
      {isRunning && (
        <div className={styles.runningOverlay} data-node-status="running" data-node-running>
          <div className={styles.skelRow}>
            <span className={`${styles.skelBar} ${styles.skelW1}`} />
          </div>
          <div className={styles.skelRow}>
            <span className={`${styles.skelBar} ${styles.skelW2}`} />
          </div>
          <div className={styles.skelRow}>
            <span className={`${styles.skelBar} ${styles.skelW3}`} />
          </div>
          <div className={styles.skelRow}>
            <span className={`${styles.skelBar} ${styles.skelW4}`} />
            <span className={styles.caret} aria-hidden="true" />
          </div>
        </div>
      )}
    </div>
  )
}
