import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from 'react'
import {
  getPixelCatPrefs,
  setPixelCatSkin,
  subscribePixelCatPrefs,
} from '../../state/ui/pixelCatStore'
import {
  CAT_GRID_H,
  CAT_GRID_W,
  CAT_PIXEL_SCALE,
  clampCatMenuPosition,
  PixelCatBubble,
  PixelCatWardrobeGrid,
  useDraggableCatMenu,
} from '../../ui/pixelCat/pixelCatSprites'
import type { Channel } from '../../domain/project/channel'
import { buildAgentCategoryTabs, resolveAgentChatMenuSelection } from '../../workbenches/canvas/panels/AgentPanel/agentModelMenuTabs'
import { SourceModelMenu } from '../../workbenches/canvas/panels/creation/SourceModelMenu'
import { homeModelIcon, type HomeModelLookup } from './homeModelIcon'
import { usePixelCatPhysics } from './usePixelCatPhysics'
import styles from './HomePixelCatPet.module.css'

export interface HomePixelCatModelItem {
  id: string
  label: string
}

export interface HomePixelCatPetProps {
  anchorRef: RefObject<HTMLElement | null>
  scrollContainerRef?: RefObject<HTMLElement | null>
  modelLabel: string
  chatModels: readonly HomePixelCatModelItem[]
  activeModelId: string | null
  typingPulseCount?: number
  enabledChannels: readonly Channel[]
  channelId?: string
  globalModelOf?: HomeModelLookup
  onSelectModel: (modelId: string, channelId?: string) => void
  onManageChannels: () => void
}

/**
 * 首页 Agent 输入框右上沿像素猫宠物（方案 A 墨白剪影猫 + 气泡 1 经典白底阶梯像素气泡）。
 * 负责绘制承载、气泡模型播报、右键与气泡点击切换对话模型菜单。
 */
export function HomePixelCatPet({
  anchorRef,
  scrollContainerRef,
  modelLabel,
  chatModels, enabledChannels, channelId, globalModelOf,
  activeModelId,
  typingPulseCount = 0,
  onSelectModel,
  onManageChannels,
}: HomePixelCatPetProps) {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuPos, setMenuPos] = useState({ left: 16, top: 16 })
  const tabs = useMemo(() => menuOpen ? buildAgentCategoryTabs({
    category: 'chat', enabledChannels, fallbackModels: chatModels.map(model => model.id),
    currentModel: activeModelId ?? '',
  }) : [], [menuOpen, enabledChannels, chatModels, activeModelId])
  const selection = useMemo(() => menuOpen ? resolveAgentChatMenuSelection({
    shownModel: activeModelId ?? '', channelId, enabledChannels,
  }) : undefined, [menuOpen, activeModelId, channelId, enabledChannels])

  useLayoutEffect(() => {
    const menu = menuRef.current
    const home = scrollContainerRef?.current
    if (!menuOpen || !home || !menu) return
    const measure = () => {
      const box = home.getBoundingClientRect()
      menu.style.setProperty('--home-left', box.left + 12 + 'px')
      menu.style.setProperty('--home-top', box.top + 12 + 'px')
      menu.style.setProperty('--home-right', box.right - 12 + 'px')
      menu.style.setProperty('--home-bottom', box.bottom - 12 + 'px')
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(home)
    return () => observer.disconnect()
  }, [menuOpen, scrollContainerRef])

  const closeMenu = useCallback(() => setMenuOpen(false), [])

  const prefs = useSyncExternalStore(
    subscribePixelCatPrefs,
    getPixelCatPrefs,
    getPixelCatPrefs,
  )

  const {
    catRef,
    canvasRef,
    modeState,
    hiddenByScroll,
    bubbleShow,
    hideBubble,
    triggerBounce,
    handlePointerDown,
    handlePointerMove,
    releaseDrag,
  } = usePixelCatPhysics({
    anchorRef,
    scrollContainerRef,
    skinId: prefs.skinId,
    typingPulseCount,
    menuOpen,
    closeMenu,
  })

  const { pos: dragMenuPos, dragging: menuDragging, dragHandleProps } = useDraggableCatMenu(
    menuOpen,
    menuPos,
    menuRef,
    { width: 522, height: 448 },
  )

  const openMenuAt = useCallback((clientX: number, clientY: number) => {
    window.getSelection?.()?.removeAllRanges()
    hideBubble()
    setMenuPos(clampCatMenuPosition(clientX, clientY, 522, 448, 12, 0.12))
    setMenuOpen(true)
  }, [hideBubble])

  useEffect(() => {
    if (!menuOpen || typeof window === 'undefined') return
    const onPointerDown = (event: Event) => {
      const target = event.target as Node | null
      if (target && (menuRef.current?.contains(target) || catRef.current?.contains(target))) return
      closeMenu()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu()
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [catRef, closeMenu, menuOpen])

  const handleContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    openMenuAt(event.clientX, event.clientY)
  }

  const handleBubbleClick = (event?: ReactMouseEvent<HTMLElement>) => {
    event?.stopPropagation()
    const rect = event?.currentTarget?.getBoundingClientRect?.()
    if (rect) openMenuAt(rect.left, rect.bottom + 8)
    else openMenuAt(24, 24)
  }

  const showBubble = bubbleShow && !menuOpen && modeState === 'perched'
  const hideHoverTip = showBubble || menuOpen || modeState === 'dragging'

  const petClass = [
    styles.catPet,
    modeState === 'dragging' ? styles.dragging : '',
    hiddenByScroll && modeState === 'perched' ? styles.catPetHidden : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <>
      <div
        ref={catRef}
        className={petClass}
        data-home-cat-pet
        data-home-cat-mode={modeState}
        data-home-cat-skin={prefs.skinId}
        data-global-tooltip-ignore={hideHoverTip ? 'true' : undefined}
        title={hideHoverTip ? undefined : '左键抓背拎起 · 右键换装与切换对话模型'}
        onContextMenu={handleContextMenu}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={releaseDrag}
        onPointerCancel={releaseDrag}
      >
        <PixelCatBubble
          open={showBubble}
          anchorClassName={styles.bubbleAnchor}
          anchorOpenClassName={styles.bubbleShow}
          anchorDataProps={{ 'data-home-cat-bubble': true }}
          buttonDataProps={{ 'data-home-model-picker': true }}
          ariaExpanded={menuOpen}
          title={hideHoverTip ? undefined : `当前对话模型：${modelLabel}（点击或右键小猫切换）`}
          onClick={handleBubbleClick}
        >
          <span data-home-agent-model>{modelLabel}</span>
        </PixelCatBubble>
        <canvas
          ref={canvasRef}
          className={styles.catCanvas}
          width={CAT_GRID_W * CAT_PIXEL_SCALE}
          height={CAT_GRID_H * CAT_PIXEL_SCALE}
        />
      </div>

      {menuOpen && (
        <div
          ref={menuRef}
          className={styles.ctxMenu}
          role="dialog"
          aria-label="选择 Agent 对话模型"
          data-home-model-menu
          data-cat-menu-dragging={menuDragging ? 'true' : undefined}
          style={{ '--drag-x': dragMenuPos.left + 'px', '--drag-y': dragMenuPos.top + 'px' } as CSSProperties}
        >
          <div
            className={menuDragging ? `${styles.dragBar} ${styles.dragBarActive}` : styles.dragBar}
            data-cat-menu-drag
            title="按住拖动菜单"
            {...dragHandleProps}
          >
            <span className={styles.dragGrip} aria-hidden="true" />
          </div>
          <details className={styles.wardrobe}>
            <summary>小猫皮肤</summary>
            <PixelCatWardrobeGrid
              compact
              selectedSkinId={prefs.skinId}
              itemAttrName="data-home-cat-skin"
              onSelectSkin={(id) => {
                setPixelCatSkin(id)
                triggerBounce()
              }}
            />
          </details>
          <SourceModelMenu
            embedded open size="compact" source="api" label={modelLabel} tabs={tabs}
            activeTabId={selection?.activeTabId} selected={selection?.selected ?? {}}
            iconFor={item => homeModelIcon(item, globalModelOf)}
            onToggle={closeMenu} onClose={closeMenu}
            onPick={({ pick }) => { onSelectModel(pick.model, pick.channelId || undefined); triggerBounce() }}
            onSettings={onManageChannels}
          />
        </div>
      )}
    </>
  )
}
