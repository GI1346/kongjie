import {
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  useState,
} from 'react'
import { useChannels } from '../../app/providers/ChannelStoreProvider'
import {
  type CategoryFilter,
} from '../../domain/project/modelSelection'
import { drawerTabFocus } from './settingsPageOverlayRules'
import {
  ROUTE_PLAN_STRATEGIES,
  type RoutePlanStrategy,
} from '../../domain/project/routePlan'
import {
  measureProfileDrawerBounds,
  type ChannelFilterKey,
} from './settingsPageConstants'
import { isBuiltinChannelId } from '../../domain/project/builtinChannels'
import { usePlatform } from '../../app/providers/PlatformProvider'
import {
  createChannelActions,
  type ChannelActionPorts,
  type ChannelActionState,
  type ChannelFormState,
} from './settingsPage/channelActionCoordinator'
import * as actionDelegates from './settingsPage/settingsActionDelegates'
import * as channelPresentation from './settingsPage/settingsChannelPresentation'
import * as interactionLifecycle from './settingsPage/settingsInteractionLifecycle'
import * as routingInteractions from './settingsPage/settingsRoutingActions'
import * as statusPresentation from './settingsPage/settingsStatusPresentation'
import { settingsPageStyles as styles } from './settingsPage/settingsPageStyles'
import { SettingsGlobalRouteView } from './settingsPage/SettingsGlobalRouteView'
import { SettingsChannelSidebarView } from './settingsPage/SettingsChannelSidebarView'
import { SettingsChannelConnectionCard } from './settingsPage/SettingsChannelConnectionCard'
import { SettingsChannelGroupWorkspaceCard } from './settingsPage/SettingsChannelGroupWorkspaceCard'
import { SettingsWorkflowManager } from '../../features/settings/SettingsWorkflowManager'
import { SettingsChannelQuickTest } from '../../features/settings/SettingsChannelQuickTest'
import { initialSelectedChannelId, useWorkflowsPageOpener } from './settingsPage/workflowsPageLink'
import { SettingsChannelOverlays } from './settingsPage/SettingsChannelOverlays'

const settingsTimerPorts: interactionLifecycle.TimerPorts = {
  setTimeout: (handler, delay) => window.setTimeout(handler, delay),
  clearTimeout: (timer) => window.clearTimeout(timer),
}

function listenPointerDown(listener: (target: unknown) => void, capture: boolean): () => void {
  const handler = (event: PointerEvent) => listener(event.target)
  document.addEventListener('pointerdown', handler, capture)
  return () => document.removeEventListener('pointerdown', handler, capture)
}

function listenKeyDown(
  listener: (event: { key: string; shiftKey: boolean; preventDefault(): void }) => void,
): () => void {
  const handler = (event: KeyboardEvent) => listener(event)
  document.addEventListener('keydown', handler)
  return () => document.removeEventListener('keydown', handler)
}

function listenResize(listener: () => void): () => void {
  window.addEventListener('resize', listener)
  return () => window.removeEventListener('resize', listener)
}

function listenScroll(listener: () => void): () => void {
  window.addEventListener('scroll', listener, true)
  return () => window.removeEventListener('scroll', listener, true)
}

function profileFocusSetter(ref: { current: HTMLElement | null }): (value: HTMLElement | null) => void {
  return (value) => {
    ref.current = value
  }
}

export function SettingsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const channels = useChannels()
  const channelsList = useSyncExternalStore(
    channels.subscribe,
    () => channels.getState().channels,
    () => channels.getState().channels,
  )
  const verify = useSyncExternalStore(
    channels.subscribe,
    () => channels.getState().verify,
    () => channels.getState().verify,
  )
  const modelsResult = useSyncExternalStore(
    channels.subscribe,
    () => channels.getState().models,
    () => channels.getState().models,
  )
  const detect = useSyncExternalStore(
    channels.subscribe,
    () => channels.getState().detect,
    () => channels.getState().detect,
  )
  const hiddenBuiltinProtocolIds = useSyncExternalStore(
    channels.subscribe,
    () => channels.getState().hiddenBuiltinProtocolIds,
    () => channels.getState().hiddenBuiltinProtocolIds,
  )
  const hiddenBuiltinProtocolSet = useMemo(
    () => new Set(hiddenBuiltinProtocolIds),
    [hiddenBuiltinProtocolIds],
  )
  const referencedProtocolIds = useMemo(
    () => new Set(channelsList.map((channel) => channel.protocol)),
    [channelsList],
  )
  /** 全局路由策略：与选中的渠道无关，跨三个工作台共用。 */
  const routingPolicy = useSyncExternalStore(
    channels.subscribe,
    () => channels.getState().routingPolicy,
    () => channels.getState().routingPolicy,
  )

  const [requestedId, setSelectedId] = useState<string | null>(initialSelectedChannelId)
  const [quickId, setQuickId] = useState<string | null>(null)
  const selectedId = channelsList.find((c) => c.id === requestedId)?.id
    ?? channelsList.find((c) => c.enabled)?.id ?? channelsList[0]?.id ?? requestedId
  useEffect(() => {
    if (selectedId && selectedId !== requestedId) setSelectedId(selectedId)
  }, [requestedId, selectedId])
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null)
  const [channelMenu, setChannelMenu] = useState<{
    channelId: string
    x: number
    y: number
  } | null>(null)
  const [menuConfirmDelete, setMenuConfirmDelete] = useState(false)
  const channelMenuRef = useRef<HTMLDivElement | null>(null)
  const [channelSearch, setChannelSearch] = useState('')
  const [channelFilter, setChannelFilter] = useState<ChannelFilterKey>('all')
  const [routingScopeOpen, setRoutingScopeOpen] = useState(false)
  const [expandedRoutingChannels, setExpandedRoutingChannels] = useState<Set<string>>(
    () => new Set(),
  )
  const [profileDrawerOpen, setProfileDrawerOpen] = useState(false)
  const [profileDrawerBounds, setProfileDrawerBounds] = useState<{
    left: number
    top: number
    width: number
    height: number
  } | null>(null)
  const [profileNameDraft, setProfileNameDraft] = useState('')
  const [profileIconDraft, setProfileIconDraft] = useState<string | null>(null)
  const [profileSaving, setProfileSaving] = useState(false)
  const profileFileRef = useRef<HTMLInputElement | null>(null)
  const profileReturnFocusRef = useRef<HTMLElement | null>(null)
  const [form, setForm] = useState<ChannelFormState>({
    formChannelId: null, name: '', protocol: 'mock', baseUrl: '', enabled: false,
  })
  /** 令牌的输入 / 显示 / 已存状态都在 `ChannelTokenField` 里（一行一份，见上面的组件） */
  const [busy, setBusy] = useState(false)
  /**
   * 图标那一行的**结果话术**（对账 #396）：抓成功说抓到哪儿了，失败说为什么、
   * 下一步做什么。失败时不弹窗 —— 用户就在这一行上，话就该留在这儿。
   */
  /**
   * 上一次「验证地址 / 拉取模型 / 验证协议」是对**哪条渠道、哪个协议**做的。
   * 状态行据此显示协议名——否则「✓ 验证通过」在 mock 下与在真实中转下
   * 长得一模一样，用户根本无法判断这次到底出没出网（这正是把他坑住的那句话）。
   */
  const [verifiedFor, setVerifiedFor] = useState<{
    channelId: string
    protocol: string
    source: 'verify' | 'models' | 'detect'
  } | null>(null)

  // —— 选择模型面板（§7.4）——
  // 面板是**草稿态**：勾选先记在本地，点「应用到模型列表」才落库。
  // 这样中途取消（或点遮罩外）不会把半成品状态写进渠道——与画布「编辑中不落库」同一口径。
  const [panelOpen, setPanelOpen] = useState(false)
  /** 「AI 应用和工作流」由连接区的动作按钮控制展开（图一的按钮位） */
  const [draftChecked, setDraftChecked] = useState<ReadonlySet<string>>(new Set())
  const [draftCategory, setDraftCategory] = useState<CategoryFilter>('all')

  /** 正在被拖动的渠道 id（§7.2 拖动排序） */
  const [dragId, setDragId] = useState<string | null>(null)
  /**
   * 协议目录版本号。`protocolCatalog()` 每次返回**新对象**，但 useSyncExternalStore
   * 只在 store 快照变化时重渲染；自建协议增删后靠这个计数把目录重算一遍，
   * 让新协议立刻出现在下拉里（不必刷新页面）。
   */
  const [catalogVersion, setCatalogVersion] = useState(0)
  const catalog = useMemo(() => channels.protocolCatalog(), [channels, catalogVersion])
  const platform = usePlatform()
  const openWorkflowsPage = useWorkflowsPageOpener(embedded)
  /** 桌面壳里才有本机命令（对账 #308）：状态行文案据此区分"本机命令"与"地址" */
  const hasLocalCli = platform.cli != null
  const {
    candidates: routingCandidates, groups: routingChannelGroups, selectedKeys: selectedRoutingCandidateKeys,
  } = useMemo(
    () => routingInteractions.routingPresentationFor(
      channelsList,
      hasLocalCli,
      routingPolicy.allowedCandidates,
    ),
    [channelsList, hasLocalCli, routingPolicy.allowedCandidates],
  )

  const routingActions = routingInteractions.createRoutingActions(
    routingCandidates,
    selectedRoutingCandidateKeys,
    (next) => void channels.setRoutingPolicy(next),
  )
  const toggleRoutingCandidate = routingActions.toggleCandidate
  const toggleRoutingChannel = routingActions.toggleChannel

  const toggleRoutingChannelExpanded = (channelId: string) => {
    setExpandedRoutingChannels((current) =>
      routingInteractions.toggleRoutingChannelExpanded(current, channelId),
    )
  }
  /** 抓站点图标要原生 HTTP（对账 #396）：浏览器里跨域读不到，按钮据此如实禁用 */
  /**
   * 协议下拉、Key 槽位与协议草稿态（导入面板 / 回执）都随连接卡一起搬进了
   * `SettingsChannelConnectionCard`（2026-11-18「从连接卡开始」）。
   * 旧协议（`openai-images` / `openai-chat`）的过滤规则仍在
   * `settingsChannelPresentation.protocolOptionsFor`：它们只在渠道本身就是它时才出现。
   */

  useEffect(() => {
    void channels.load()
  }, [channels])

  const selected = channelsList.find((channel) => channel.id === selectedId) ?? null
  const visibleChannels = useMemo(
    () => channelPresentation.visibleChannelsFor(
      channelsList,
      channelFilter,
      channelSearch,
      catalog,
    ),
    [catalog, channelFilter, channelSearch, channelsList],
  )
  const selectedKeyGroups = useMemo(() => channelPresentation.credentialGroupsFor(selected), [selected])
  const activeGroup = channelPresentation.activeCredentialGroupFor(selectedKeyGroups, activeGroupId)
  useEffect(() => { setPanelOpen(false) }, [selectedId, activeGroup?.id])
  const activeModels = activeGroup?.models ?? selected?.models ?? []
  const activeModelCache = activeGroup?.modelCache ?? selected?.modelCache ?? []

  // 深链接的渠道可能在第一次渲染后才加载；普通保存不得重置表单草稿。
  const selectedLoaded = selected !== null
  const { name, protocol, baseUrl, enabled } = form.formChannelId === selectedId ? form : selected ?? form
  const patchForm: ChannelActionPorts['setForm'] = (channelId, patch, expected) => {
    setForm((current) => current.formChannelId === channelId && (!expected || current === expected)
      ? { ...current, ...patch }
      : current)
  }
  useEffect(() => {
    const ch = channels.getState().channels.find((c) => c.id === selectedId) ?? null
    interactionLifecycle.applySelectedChannelChange(ch, {
      resetPanel: () => setPanelOpen(false),
      resetChannelMenu: () => {
        setChannelMenu(null)
        setMenuConfirmDelete(false)
      },
      setActiveGroupId,
      setForm,
    })
  }, [selectedId, selectedLoaded, channels])

  useEffect(
    () =>
      interactionLifecycle.watchChannelMenu(Boolean(channelMenu), {
        ...settingsTimerPorts,
        onPointerDown: listenPointerDown,
        onKeyDown: listenKeyDown,
        onResize: listenResize,
        onScroll: listenScroll,
        close: () => {
          setChannelMenu(null)
          setMenuConfirmDelete(false)
        },
        focusFirstButton: () =>
          channelMenuRef.current?.querySelector<HTMLButtonElement>('button')?.focus(),
        isInsideMenu: (target) =>
          target instanceof Element && Boolean(target.closest('[data-channel-context-menu]')),
      }),
    [channelMenu, menuConfirmDelete],
  )

  useEffect(
    () =>
      interactionLifecycle.watchProfileDrawer(profileDrawerOpen, {
        ...settingsTimerPorts,
        onKeyDown: listenKeyDown,
        onResize: listenResize,
        syncBounds: () => setProfileDrawerBounds(measureProfileDrawerBounds()),
        focusNameInput: () =>
          document.querySelector<HTMLInputElement>('[data-settings-profile-name]')?.focus(),
        close: () => setProfileDrawerOpen(false),
        trapTabFocus: (event) =>
          drawerTabFocus(
            event as KeyboardEvent,
            document.querySelector<HTMLElement>('[data-settings-profile-drawer]'),
          ),
        restoreFocus: () => profileReturnFocusRef.current?.focus(),
      }),
    [profileDrawerOpen],
  )

  const channelPorts: ChannelActionPorts = {
    channels,
    getChannels: () => channels.getState().channels,
    setSelectedId,
    setActiveGroupId,
    setChannelFilter,
    setChannelSearch,
    setForm: patchForm,
    setBusy,
    setVerifiedFor,
    setChannelMenu,
    setMenuConfirmDelete,
    setProfileDrawerBounds,
    setProfileNameDraft,
    setProfileIconDraft,
    setProfileDrawerOpen,
    setProfileSaving,
    profileReturnFocus: profileFocusSetter(profileReturnFocusRef),
    setPanelOpen,
    setDraftChecked,
    setDraftCategory,
    setDragId,
    alert: (message) => window.alert(message),
    confirm: (message) => window.confirm(message),
  }
  const channelState = (): ChannelActionState => ({
    selectedId,
    form,
    selected,
    selectedKeyGroups,
    activeGroup,
    activeModels,
    activeModelCache,
    channelList: channelsList,
    catalog,
    hiddenBuiltinProtocolIds: hiddenBuiltinProtocolSet,
    draftChecked,
    dragId,
    profileNameDraft,
    profileIconDraft,
    platform,
  })
  const channelActions = createChannelActions(channelPorts)
  const {
    handleCreate, handleEnableChange, handleProfileIconFile, saveProfileDrawer,
    persistForm, handleVerify, handleDetect, handleRefresh,
    openChannelMenu, openChannelMenuFromButton, editChannel, handleRemove,
    handleAddKeyGroup, handleRemoveKeyGroup,
    openPanel,
    toggleDraft, applyDraft, dropSelectedModel, dropOnChannel,
  } = actionDelegates.createSettingsActionDelegates({
    channelActions,
    channelState,
  })
  const action = verifiedFor?.channelId === selectedId ? verifiedFor.source : null

  const {
    line: statusLine,
    tone: statusTone,
    showMockNote,
  } = statusPresentation.settingsStatusPresentation({
    action,
    verifiedFor,
    verify,
    modelsResult,
    detect,
    catalog,
    hasLocalCli,
  })

  // mock 提示只在**真的拿 mock 验了地址**时出现（探测的候选表不含 mock，故不受其影响）。
  /**
   * 这条协议**要几把钥匙**（用户第 22 批 #358）：协议目录声明（RunningHub 两把），
   * 没声明的协议回落到"一把"，见下面令牌区的渲染。
   */
  /**
   * 这一条协议官网的**取令牌页**（用户第 19 批 #2：「需要有点击就跳转到官网，获取令牌的选项」）。
   * 地址来自协议目录的 `docUrl`（唯一来源）—— 没写就**不出现**这个链接，不猜地址。
   */
  /**
   * 选中的是不是**内置渠道**（用户第 20 批：三条常驻渠道「固定字段」= 名称 + 协议）。
   * 界面据此禁用名称 / 协议与删除；命令层（仓储）另有一道同样的拦截，
   * 所以"禁不掉"这件事不靠界面自觉。
   */
  const builtinSelected = !!selectedId && isBuiltinChannelId(selectedId)
  return (
    <div className={styles.page} data-settings-page>
      <div className={embedded ? styles.layoutEmbedded : styles.layout} data-settings-card>
        <div className={styles.workarea} data-settings-workarea>
        <section className={styles.editor} data-settings-editor>
          <div className={styles.form} data-settings-form>
            {selected && (
              <SettingsChannelConnectionCard
                channel={selected}
                name={name}
                protocol={protocol}
                baseUrl={baseUrl}
                enabled={enabled}
                busy={busy}
                builtinSelected={builtinSelected}
                catalog={catalog}
                hiddenBuiltinProtocolIds={hiddenBuiltinProtocolIds}
                referencedProtocolIds={referencedProtocolIds}
                activeGroup={activeGroup}
                selectedKeyGroups={selectedKeyGroups}
                statusLine={statusLine}
                statusTone={statusTone}
                showMockNote={showMockNote}
                setProtocol={(protocol) => patchForm(selected.id, { protocol })}
                setBaseUrl={(baseUrl) => patchForm(selected.id, { baseUrl })}
                setCatalogVersion={setCatalogVersion}
                onPersistForm={persistForm}
                onEnabledChange={(next) => void handleEnableChange(next)}
                onEditProfile={editChannel}
                onPriorityChange={(priority) =>
                  void channels.setRouteTuning(selected.id, { priority })
                }
                onWeightChange={(weight) =>
                  void channels.setRouteTuning(selected.id, { weight })
                }
                onDetect={handleDetect}
                onVerify={handleVerify}
              />

            )}
          <SettingsChannelSidebarView
            catalog={catalog}
            channels={channelsList}
            visibleChannels={visibleChannels}
            selectedId={selectedId}
            channelSearch={channelSearch}
            channelFilter={channelFilter}
            dragId={dragId}
            openChannelId={channelMenu?.channelId ?? null}
            onSearchChange={setChannelSearch}
            onFilterChange={setChannelFilter}
            onSelectChannel={(id) => { setQuickId(null); setSelectedId(id) }}
            onQuickTest={(id) => { setSelectedId(id); setQuickId(selectedId === id && quickId === id ? null : id) }}
            onOpenChannelMenu={openChannelMenu}
            onOpenChannelMenuFromButton={openChannelMenuFromButton}
            onDragStart={setDragId}
            onDragEnd={() => setDragId(null)}
            onDropOnChannel={(channelId) => void dropOnChannel(channelId)}
            onCreate={() => void handleCreate()}
          />

          {selected && selected.id === quickId && (
            <div>
              <button className={styles.ghostBtn} onClick={() => setQuickId(null)}>关闭快速测试</button>
              <SettingsChannelQuickTest
                channel={selected}
                groupId={activeGroup?.id}
                channels={channels}
                platform={platform}
              />
            </div>
          )}
        <details className={styles.disclosure} data-settings-routing-disclosure>
          <summary>选路策略 · {ROUTE_PLAN_STRATEGIES.find((item) => item.value === routingPolicy.strategy)?.label ?? routingPolicy.strategy} · 最多尝试 {routingPolicy.maxAttempts} 次 · 路由范围 {selectedRoutingCandidateKeys.size}/{routingCandidates.length}</summary>
        <SettingsGlobalRouteView
          strategy={routingPolicy.strategy}
          strategyOptions={ROUTE_PLAN_STRATEGIES.map((strategy) => ({ value: strategy.value, label: strategy.label, hint: strategy.hint }))}
          maxAttempts={routingPolicy.maxAttempts}
          scopeOpen={routingScopeOpen}
          allowedCandidatesCount={routingPolicy.allowedCandidates.length}
          routingCandidatesCount={routingCandidates.length}
          selectedRoutingCandidateKeys={selectedRoutingCandidateKeys}
          routingChannelGroups={routingChannelGroups}
          expandedRoutingChannels={expandedRoutingChannels}
          onStrategyChange={(value) => void channels.setRoutingPolicy({ strategy: value as RoutePlanStrategy })}
          onMaxAttemptsChange={(value) => void channels.setRoutingPolicy({ maxAttempts: Number(value) })}
          onToggleScope={() => setRoutingScopeOpen((open) => !open)}
          onResetScope={() => void channels.setRoutingPolicy({ allowedCandidates: [] })}
          onToggleRoutingChannel={toggleRoutingChannel}
          onToggleRoutingChannelExpanded={toggleRoutingChannelExpanded}
          onToggleRoutingCandidate={toggleRoutingCandidate}
        />
        </details>

          {selected && (
            <>
              <SettingsChannelGroupWorkspaceCard
                key={JSON.stringify([selected.id, activeGroup?.id])}
                channel={selected}
                activeGroup={activeGroup}
                selectedKeyGroups={selectedKeyGroups}
                busy={busy}
                activeModelCache={activeModelCache}
                panelOpen={panelOpen}
                draftCategory={draftCategory}
                draftChecked={draftChecked}
                onAddKeyGroup={handleAddKeyGroup}
                onRemoveKeyGroup={(groupId) => handleRemoveKeyGroup({ groupId, skipConfirm: true })}
                onActiveGroupChange={setActiveGroupId}
                onRenameKeyGroup={(groupId, nextName) => void channels.renameCredentialGroup(selected.id, groupId, nextName)}
                onSetKeyGroupPriority={(groupId, priority) => void channels.setCredentialGroupPriority(selected.id, groupId, priority)}
                onRefresh={() => void handleRefresh()}
                onOpenPanel={() => { if (!panelOpen) openPanel() }}
                onClosePanel={() => setPanelOpen(false)}
                onDraftCategoryChange={setDraftCategory}
                onToggleDraft={(id, checked) => {
                  if (!panelOpen) openPanel()
                  toggleDraft(id, checked)
                }}
                onModelCategoryChange={(modelId, category) => void channels.setModelCategory(selected.id, modelId, category, activeGroup?.id)}
                onDropSelectedModel={(modelId) => void dropSelectedModel(modelId)}
                onApplyDraft={() => void applyDraft()}
                onSaveModelDisplayName={(modelId, label) => channels.setModelDisplayName(modelId, label, selected.id)}
                onResetChannelModelDisplayNames={() => channels.resetChannelModelDisplayNames(selected.id)}
              />

              {/* AI 应用 / 工作流在独立页管理（#1131）：渠道页只留连接、Key 和这条入口 */}
              {selected.protocol === 'runninghub-api' ? (
                <SettingsWorkflowManager channel={selected} platform={platform} onOpen={() => openWorkflowsPage(selected.id)} />
              ) : null}

            </>
          )}
          </div>
        </section>
        </div>
      </div>
      <SettingsChannelOverlays
        channel={selected}
        channelsList={channelsList}
        profileDrawerOpen={profileDrawerOpen}
        profileDrawerBounds={profileDrawerBounds}
        profileNameDraft={profileNameDraft}
        profileIconDraft={profileIconDraft}
        profileSaving={profileSaving}
        profileFileRef={profileFileRef}
        channelMenu={channelMenu}
        channelMenuRef={channelMenuRef}
        menuConfirmDelete={menuConfirmDelete}
        busy={busy}
        onProfileClose={() => setProfileDrawerOpen(false)}
        onProfileIconFile={(file) => void handleProfileIconFile(file)}
        onProfileUseBuiltin={() => setProfileIconDraft(null)}
        onProfileResetIcon={() => setProfileIconDraft(selected?.icon ?? null)}
        onProfileNameChange={setProfileNameDraft}
        onProfileSave={() => void saveProfileDrawer()}
        onMenuEdit={editChannel}
        onMenuRequestDelete={() => setMenuConfirmDelete(true)}
        onMenuConfirmDelete={(channelId) => void handleRemove(channelId)}
        onMenuCancelDelete={() => setMenuConfirmDelete(false)}
      />
    </div>
  )
}


