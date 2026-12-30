import {
  useCallback, useEffect, useMemo, useRef, useState,
  type ClipboardEvent, type DragEvent, type KeyboardEvent, type RefObject,
} from 'react'
import { useNavigate } from 'react-router-dom'
import { usePlatform } from '../../app/providers/PlatformProvider'
import { useSkillsOptional } from '../../app/providers/SkillStoreContext'
import { channelIdForLogical, selectedModelCatalog } from '../../domain/project/modelCatalog'
import { sendPromptToAgent } from '../../features/canvas/agentHandoff'
import { mentionToken, parseMentions } from '../../shared/mentionTokens'
import { createPresetStore } from '../../state/project/presetStore'
import { createProjectRepository } from '../../state/project/repository'
import { getAgentWebResearch, setAgentWebResearch, subscribeAgentWebResearch } from '../../state/ui/agentWebResearch'
import { openGlobalSettings } from '../../state/ui/globalSettings'
import type { SourceSettingsAction } from '../../workbenches/canvas/panels/creation/sourceMenuModel'
import { MentionEditor, type MentionEditorHandle } from '../../workbenches/canvas/text/MentionEditor'
import { HomeAgentAssetsStrip, HomeAgentMentionMenu, type HomeAttachedFileItem } from './HomeAgentAssetsStrip'
import { HomeAgentToolsRow, type HomeOpenMenuKind } from './HomeAgentToolsRow'
import { HomePixelCatPet } from './HomePixelCatPet'
import {
  HOME_AUTO_EXAMPLES,
  HOME_PROMPT_SCENES,
  useHomeComposerExample,
} from './useHomeComposerExample'
import {
  buildHomeAgentSubmission,
  nextHomeMentionGridIndex,
  useHomeComposerModels,
} from './homeComposerHelpers'
import {
  extractHomeMediaFiles,
  mentionKindForHomeMedia,
  useHomeAgentAttachments,
} from './useHomeAgentAttachments'
import styles from './HomeAgentComposer.module.css'

export interface HomeAgentComposerProps {
  scrollContainerRef?: RefObject<HTMLElement | null>
}

/**
 * 首页工作室 Agent 启动框：左上缩略图参考条 + MentionEditor（@ 引用与缩略图）+ 统一参数工具条。
 */
export function HomeAgentComposer({ scrollContainerRef }: HomeAgentComposerProps) {
  const platform = usePlatform()
  const navigate = useNavigate()
  const skillCtx = useSkillsOptional()

  const repoRef = useRef<ReturnType<typeof createProjectRepository> | null>(null)
  if (!repoRef.current) repoRef.current = createProjectRepository(platform.storage)
  const presetStoreRef = useRef<ReturnType<typeof createPresetStore> | null>(null)
  if (!presetStoreRef.current) presetStoreRef.current = createPresetStore(platform.storage)

  const [text, setText] = useState('')
  const [selectedSkillId, setSelectedSkillId] = useState('')
  const [savedChat, setSavedChat] = useState<{ model: string; channelId?: string } | null>(null)
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null)
  const {
    channelCtx,
    enabledChannels,
    availableChatModels,
    availableImageModels,
    availableVideoModels,
    activeModel,
  } = useHomeComposerModels(selectedModelId, savedChat?.model ?? null)
  const chatChannelId = activeModel && savedChat?.model === activeModel.id && savedChat.channelId
    ? selectedModelCatalog(enabledChannels, 'chat', savedChat.channelId).find(m => m.id === activeModel.id)?.channelId
    : undefined
  const [selectedImageModel, setSelectedImageModel] = useState('')
  const [selectedVideoModel, setSelectedVideoModel] = useState('')
  const [genMediaTab, setGenMediaTab] = useState<'image' | 'video'>('image')
  const [autoRun, setAutoRun] = useState(false)
  const [openMenu, setOpenMenu] = useState<HomeOpenMenuKind>(null)
  const [mentionOpen, setMentionOpen] = useState(false)
  const [mentionActiveIdx, setMentionActiveIdx] = useState(0)
  const [dragOver, setDragOver] = useState(false)
  const [skillModalOpen, setSkillModalOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [typingPulseCount, setTypingPulseCount] = useState(0)

  const cardRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<MentionEditorHandle>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const webLoadedValueRef = useRef<boolean | null>(null)
  const latestTextRef = useRef(text)
  latestTextRef.current = text

  const parsedMentions = useMemo(() => parseMentions(text), [text])
  const mentionedModels = useMemo(
    () => new Set(parsedMentions.filter((m) => m.kind === 'model').map((m) => m.id)),
    [parsedMentions],
  )
  const mentionedSkillIds = useMemo(
    () => new Set(parsedMentions.filter((m) => m.kind === 'skill').map((m) => m.id)),
    [parsedMentions],
  )

  const stripMentionRef = useCallback((id: string) => {
    setText((cur) => removeFromTextRef.current(cur, id))
  }, [])
  const {
    attachments,
    visibleAttachments,
    thumbVersion,
    thumbOf,
    addFileArray,
    handleAddFiles,
    handleToggleVisible,
    handleRemoveAttachment,
    removeFromText,
  } = useHomeAgentAttachments(stripMentionRef)
  const removeFromTextRef = useRef(removeFromText)
  removeFromTextRef.current = removeFromText

  const cleanText = text.replace(/\u200b/g, '').trim()
  const hasContent = cleanText.length > 0
  const exampleState = useHomeComposerExample(hasContent)


  useEffect(() => {
    let cancelled = false
    void presetStoreRef.current!.loadAgentDefault().then((saved) => {
      if (!cancelled && saved?.model) setSavedChat(current => current ?? saved)
    }).catch(() => {})
    void presetStoreRef.current!.loadAgentWebResearch().then((enabled) => {
      if (!cancelled) {
        webLoadedValueRef.current = enabled
        setAgentWebResearch(enabled)
      }
    }).catch(() => {})
    return () => { cancelled = true }
  }, [platform.storage])

  useEffect(() => {
    return subscribeAgentWebResearch(() => {
      const next = getAgentWebResearch()
      if (webLoadedValueRef.current === next) {
        webLoadedValueRef.current = null
        return
      }
      webLoadedValueRef.current = null
      void presetStoreRef.current!.saveAgentWebResearch(next)
    })
  }, [])

  const skills = skillCtx?.skills ?? []
  const selectedSkill = useMemo(
    () => skills.find((s) => s.id === selectedSkillId) ?? null,
    [skills, selectedSkillId],
  )

  useEffect(() => {
    if ((!openMenu && !mentionOpen) || typeof window === 'undefined') return
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenMenu(null)
        setMentionOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [mentionOpen, openMenu])

  const openMenuSettings = (action: SourceSettingsAction) => {
    if (action === 'webChannels') openGlobalSettings('webChannels')
    else if (action === 'cli') openGlobalSettings('cli')
    else openGlobalSettings('channels')
  }

  const insertImageChip = useCallback((item: HomeAttachedFileItem) => {
    if (!item.visible) return
    const token = mentionToken(mentionKindForHomeMedia(item.mediaKind), item.id, item.label)
    if (editorRef.current) editorRef.current.insertMention(token)
    else setText((cur) => (cur.trim() ? `${cur.trim()} ${token}` : token))
    setMentionOpen(false)
    setTypingPulseCount((n) => n + 1)
  }, [])

  const insertComposerMention = useCallback(
    (kind: 'model' | 'skill', id: string, label: string) => {
      const cleanId = id.trim()
      if (!cleanId) return
      if (parseMentions(latestTextRef.current).some((m) => m.kind === kind && m.id === cleanId)) return
      const token = mentionToken(kind, cleanId, label)
      if (editorRef.current) {
        editorRef.current.insertMention(token)
      } else {
        setText((cur) => {
          if (parseMentions(cur).some((m) => m.kind === kind && m.id === cleanId)) return cur
          const next = cur.trim() ? `${cur.trim()} ${token}` : token
          latestTextRef.current = next
          return next
        })
      }
      setTypingPulseCount((n) => n + 1)
    },
    [],
  )

  const handlePickModel = (modelId: string, channelId?: string) => {
    setSelectedModelId(modelId)
    setSavedChat({ model: modelId, channelId })
    const chId = channelId || channelIdForLogical(enabledChannels, modelId) || 'logical'
    void presetStoreRef.current!.saveAgentDefault({ channelId: chId, model: modelId })
  }

  const hasPayload = hasContent || visibleAttachments.length > 0

  const handleSubmit = async () => {
    if (submitting) return
    setSubmitting(true)
    try {
      const { projectName, handoff } = buildHomeAgentSubmission({
        cleanText,
        hasPayload,
        parsedMentions,
        selectedSkillId,
        hasSkillsLoaded: skills.length > 0,
        activeModelId: activeModel?.id,
        chatChannelId,
        selectedImageModel,
        selectedVideoModel,
        autoRun,
        attachments: visibleAttachments,
      })
      const project = await repoRef.current!.create({ name: projectName, workbench: 'canvas' })
      if (handoff) sendPromptToAgent(project.id, handoff)
      navigate(`/canvas/${project.id}`)
    } finally {
      setSubmitting(false)
    }
  }

  const handleEditorKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (mentionOpen && visibleAttachments.length > 0) {
      const len = visibleAttachments.length
      const nextIdx = nextHomeMentionGridIndex(event.key, mentionActiveIdx, len)
      if (nextIdx !== null) {
        event.preventDefault()
        setMentionActiveIdx(nextIdx)
        return
      }
      if (event.key === 'Enter' && !event.nativeEvent?.isComposing) {
        event.preventDefault()
        const picked = visibleAttachments[Math.min(mentionActiveIdx, len - 1)]
        if (picked) insertImageChip(picked)
        return
      }
      if (event.key === 'Escape') { event.preventDefault(); setMentionOpen(false); return }
    }
    if (event.key === 'Tab' && !hasContent) {
      event.preventDefault()
      setText(HOME_AUTO_EXAMPLES[exampleState.idx])
      setTypingPulseCount((n) => n + 1)
    }
  }

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const media = extractHomeMediaFiles(event.clipboardData?.files)
    if (media.length === 0) return
    event.preventDefault()
    addFileArray(media)
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    setDragOver(false)
    const media = extractHomeMediaFiles(event.dataTransfer?.files)
    if (media.length === 0) return
    event.preventDefault()
    addFileArray(media)
  }

  const modelLabel = activeModel ? activeModel.label : '未配对话模型'

  return (
    <div className={styles.wrap}>
      <HomePixelCatPet
        anchorRef={cardRef}
        scrollContainerRef={scrollContainerRef}
        modelLabel={modelLabel}
        chatModels={availableChatModels}
        enabledChannels={enabledChannels}
        globalModelOf={channelCtx?.globalModelOf}
        channelId={chatChannelId}
        activeModelId={activeModel?.id ?? null}
        typingPulseCount={typingPulseCount}
        onSelectModel={handlePickModel}
        onManageChannels={() => openGlobalSettings('channels')}
      />

      <div
        ref={cardRef}
        className={dragOver ? `${styles.card} ${styles.cardDragOver}` : styles.card}
        data-home-agent-composer
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes('Files')) {
            e.preventDefault()
            if (!dragOver) setDragOver(true)
          }
        }}
        onDragLeave={() => { if (dragOver) setDragOver(false) }}
        onDrop={handleDrop}
      >
        <input
          ref={fileInputRef}
          className={styles.hiddenInput}
          type="file"
          accept="image/*,video/*,audio/*"
          multiple
          data-home-agent-file-input
          onChange={(e) => { handleAddFiles(e.target.files); e.target.value = '' }}
        />

        <HomeAgentAssetsStrip
          attachments={attachments}
          onUploadClick={() => fileInputRef.current?.click()}
          onToggleVisible={handleToggleVisible}
          onRemove={handleRemoveAttachment}
          onPickThumb={insertImageChip}
        />

        <div className={styles.textareaStage} onKeyDownCapture={handleEditorKeyDown} onPasteCapture={handlePaste}>
          {!hasContent && (
            <div className={styles.exampleOverlay} data-home-example-overlay aria-hidden>
              <span>
                <span data-home-example-text>{exampleState.text}</span>
                <span className={styles.typeCursor} />
                <span className={styles.tabHint}>Tab 填入</span>
              </span>
            </div>
          )}
          <MentionEditor
            ref={editorRef}
            className={styles.editorInput}
            label="向 Agent 描述创作需求"
            value={text}
            anchorAttr={{ 'data-home-agent-input': 'true', 'data-home-agent-value': text }}
            thumbOf={thumbOf}
            thumbVersion={thumbVersion}
            onChange={(next) => { setText(next); setTypingPulseCount((n) => n + 1) }}
            onMentionTrigger={() => {
              if (visibleAttachments.length > 0) {
                setMentionActiveIdx(0)
                setMentionOpen(true)
              }
            }}
            onEnter={() => { if (hasPayload) void handleSubmit() }}
          />
          {mentionOpen && (
            <HomeAgentMentionMenu
              items={visibleAttachments}
              activeIdx={mentionActiveIdx}
              onHover={setMentionActiveIdx}
              onPick={insertImageChip}
            />
          )}
        </div>

        <HomeAgentToolsRow
          openMenu={openMenu}
          setOpenMenu={(next) => { setMentionOpen(false); setOpenMenu(next) }}
          enabledChannels={enabledChannels}
          globalModelOf={channelCtx?.globalModelOf}
          availableImageModels={availableImageModels}
          availableVideoModels={availableVideoModels}
          genMediaTab={genMediaTab}
          setGenMediaTab={setGenMediaTab}
          selectedImageModel={selectedImageModel}
          selectedVideoModel={selectedVideoModel}
          mentionedModels={mentionedModels}
          mentionedSkillIds={mentionedSkillIds}
          skills={skills}
          onPickGenModel={(value, label, siteLabel) => {
            if (genMediaTab === 'video') setSelectedVideoModel(value)
            else setSelectedImageModel(value)
            if (value) {
              const mentionLabel = siteLabel ? `${siteLabel} · ${label}` : label
              insertComposerMention('model', value, mentionLabel)
            }
          }}
          onOpenSettings={openMenuSettings}
          selectedSkill={selectedSkill}
          skillModalOpen={skillModalOpen}
          setSkillModalOpen={(next) => { setMentionOpen(false); setSkillModalOpen(next) }}
          onSelectSkill={(skillId) => {
            setSelectedSkillId(skillId)
            const picked = skills.find((s) => s.id === skillId)
            if (picked) {
              insertComposerMention('skill', picked.id, picked.name)
            }
          }}
          onOpenSkillsPage={() => { setSkillModalOpen(false); navigate('/skills') }}
          autoRun={autoRun}
          onChangeAutoRun={setAutoRun}
          submitting={submitting}
          onSubmit={() => void handleSubmit()}
        />
      </div>

      <div className={styles.chips}>
        {HOME_PROMPT_SCENES.map((scene) => (
          <button
            key={scene.label}
            type="button"
            className={styles.chip}
            data-home-prompt-chip
            onClick={() => { setText(scene.prompt); setTypingPulseCount((n) => n + 1); editorRef.current?.focus() }}
          >
            <span>{scene.label}</span>
            <span className={styles.chipTag}>{scene.tag}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
