import { lazy, Suspense, useEffect, useState, useSyncExternalStore, type ComponentType } from 'react'
import { useChannels } from './providers/ChannelStoreProvider'
import { ArrowLeft, ArrowRight, Icon, Search } from '../ui/icon'
import { IconClose } from './AppSidebarIcons'
import { CatLogo } from './CatLogo'
import {
  IconAbout,
  IconAppearance,
  IconBackup,
  IconChannels,
  IconCli,
  IconWebChannels,
  IconMcpLink,
  IconDefaults,
  IconHelp,
  IconHosting,
  IconKeyboard,
  IconLogs,
  IconMemory,
  IconNotify,
  IconPacks,
  IconPalette,
  IconSnapshot,
  IconStorage,
  IconTypography,
} from './SettingsIcons'
import type { IconSize } from '../ui/icon'
import { getAgentBridgeState, subscribeAgentBridge } from '../state/ui/agentBridgeState'
import {
  GLOBAL_SETTINGS_BRIDGE_KEY,
  GLOBAL_SETTINGS_SECTIONS,
  backGlobalSettings,
  closeGlobalSettings,
  getGlobalSettings,
  matchSettingsSections,
  openGlobalSettings,
  subscribeGlobalSettings,
  type GlobalSettingsSection,
} from '../state/ui/globalSettings'
import styles from './GlobalSettingsOverlay.module.css'

const HostingPage = lazy(() =>
  import('../pages/HostingPage/HostingPage').then((m) => ({ default: m.HostingPage })),
)
const SettingsPage = lazy(() =>
  import('../pages/SettingsPage/SettingsPage').then((m) => ({ default: m.SettingsPage })),
)
const StoragePanel = lazy(() =>
  import('../features/settings/StoragePanel').then((m) => ({ default: m.StoragePanel })),
)
const CliPanel = lazy(() =>
  import('../features/settings/CliPanel').then((m) => ({ default: m.CliPanel })),
)
const WebChannelsPanel = lazy(() =>
  import('../features/settings/WebChannelsPanel').then((m) => ({ default: m.WebChannelsPanel })),
)
const CanvasMcpPanel = lazy(() =>
  import('../features/settings/CanvasMcpPanel').then((m) => ({ default: m.CanvasMcpPanel })),
)
const AgentBridgeModal = lazy(() =>
  import('../features/settings/agentBridge/AgentBridgeModal').then((m) => ({
    default: m.AgentBridgeModal,
  })),
)
const FontManagerPanel = lazy(() =>
  import('../features/settings/FontManagerPanel').then((m) => ({
    default: m.FontManagerPanel,
  })),
)
const CanvasLookPanel = lazy(() =>
  import('../features/settings/CanvasLookPanel').then((m) => ({
    default: m.CanvasLookPanel,
  })),
)
const ThemePanel = lazy(() =>
  import('../features/settings/ThemePanel').then((m) => ({ default: m.ThemePanel })),
)
const ShortcutsPanel = lazy(() =>
  import('../features/settings/ShortcutsPanel').then((m) => ({
    default: m.ShortcutsPanel,
  })),
)
const SnapshotsPanel = lazy(() =>
  import('../features/settings/SnapshotsPanel').then((m) => ({
    default: m.SnapshotsPanel,
  })),
)
const PackPanel = lazy(() =>
  import('../features/settings/PackPanel').then((m) => ({ default: m.PackPanel })),
)
const HelpPanel = lazy(() =>
  import('../features/settings/HelpPanel').then((m) => ({ default: m.HelpPanel })),
)
const AboutPanel = lazy(() =>
  import('../features/settings/AboutPanel').then((m) => ({ default: m.AboutPanel })),
)
const DefaultParamsPanel = lazy(() =>
  import('../features/settings/DefaultParamsPanel').then((m) => ({
    default: m.DefaultParamsPanel,
  })),
)
const AgentMemoryPanel = lazy(() =>
  import('../features/settings/AgentMemoryPanel').then((m) => ({
    default: m.AgentMemoryPanel,
  })),
)
const AgentSettingsPanel = lazy(() =>
  import('../features/settings/AgentSettingsPanel').then((m) => ({
    default: m.AgentSettingsPanel,
  })),
)
const AllLogsPanel = lazy(() =>
  import('../features/settings/AllLogsPanel').then((m) => ({
    default: m.AllLogsPanel,
  })),
)
const NotifyPanel = lazy(() =>
  import('../features/settings/NotifyPanel').then((m) => ({ default: m.NotifyPanel })),
)
const BackupPanel = lazy(() =>
  import('../features/settings/BackupPanel').then((m) => ({ default: m.BackupPanel })),
)

/**
 * 栏目 → 图标（用户 2026-10-10 #8）。
 *
 * 用**显式映射**而不是给每个栏目挂一个 React 节点：栏目表（`GLOBAL_SETTINGS_SECTIONS`）
 * 是数据、`state/ui` 里不该出现 JSX；映射放在这里，新增栏目忘了配图标会被 TS 立刻指出
 * （`Record<GlobalSettingsSection, …>` 少一个键就报错）。
 */
const SECTION_ICONS: Record<GlobalSettingsSection, ComponentType<{ size?: IconSize }>> = {
  channels: IconChannels,
  cli: IconCli,
  webChannels: IconWebChannels,
  hosting: IconHosting,
  canvasMcp: IconMcpLink,
  storage: IconStorage,
  allLogs: IconLogs,
  appearance: IconPalette,
  typography: IconTypography,
  canvasLook: IconAppearance,
  backup: IconBackup,
  snapshots: IconSnapshot,
  defaults: IconDefaults,
  agent: IconMemory,
  agentMemory: IconMemory,
  packs: IconPacks,
  notify: IconNotify,
  help: IconHelp,
  shortcuts: IconKeyboard,
  about: IconAbout,
}

const SECTION_INTROS: Record<GlobalSettingsSection, string> = {
  channels: '配置模型服务与密钥。',
  cli: '管理本机 CLI。',
  webChannels: '用网页账号在画布里生成，登录一次自动记住。',
  hosting: '设置素材上传与公网访问。',
  canvasMcp: '连接外部 MCP harness 到当前画布。',
  storage: '管理数据与缓存。',
  allLogs: '查看全部运行记录。',
  appearance: '设置主题与动效。',
  typography: '调整界面与节点字体。',
  canvasLook: '设置当前项目画布。',
  backup: '导出、导入与恢复数据。',
  snapshots: '保存和还原项目结构。',
  defaults: '设置新建节点默认值。',
  agent: '配置 Agent 的模型、工具、技能、记忆与运行偏好。',
  agentMemory: '管理 Agent 记忆与运行偏好。',
  packs: '管理扩展包。',
  notify: '设置完成与失败提醒。',
  help: '查看帮助与新手引导。',
  shortcuts: '查看快捷键。',
  about: '版本、更新与隐私。',
}

const summaries: Partial<Record<GlobalSettingsSection, string>> = {
  defaults: '生成参数与锁定', agentMemory: '对话记忆',
  cli: '本机命令行', webChannels: '浏览器账号', hosting: '上传与直链', storage: '本机目录与占用',
  allLogs: '全部工作台', appearance: '明暗模式与动效', typography: '界面与节点', canvasLook: '当前项目',
  backup: '导入与导出', snapshots: '项目历史', agent: '模型与工具', packs: '技能与平台规则',
  notify: '任务提醒', help: '常见问题', shortcuts: '键盘操作', about: '版本与隐私',
}

function ChannelSummary() {
  const store = useChannels()
  const snapshot = () => store.getState().channels
  const list = useSyncExternalStore(store.subscribe, snapshot, snapshot)
  const total = list.reduce((sum, ch) => sum + new Set(ch.credentialGroups?.length
    ? ch.credentialGroups.flatMap(group => group.models.map(m => m.id)) : ch.models.map(m => m.id)).size, 0)
  return <>{list.filter(ch => ch.enabled).length} 个渠道已启用 · 已选 {total} 个模型</>
}

export function GlobalSettingsOverlay() {
  const { open, section, agentTab, channelId } = useSyncExternalStore(
    subscribeGlobalSettings,
    getGlobalSettings,
    getGlobalSettings,
  )
  const bridge = useSyncExternalStore(
    subscribeAgentBridge,
    getAgentBridgeState,
    getAgentBridgeState,
  )
  /**
   * 搜索词（对账 #385 的"搜索基线"）。
   *
   * 搜索结果**复用同一份栏目表**（`matchSettingsSections`）—— 不另建一套索引，
   * 也就不会出现"菜单里有、搜不到"或反之。每次**重新打开**浮层清空：
   * 上一次搜的词留在框里、下次一进来只剩一栏，会让人以为设置丢了。
   */
  const [query, setQuery] = useState('')
  const [rendered, setRendered] = useState(open)
  const [closing, setClosing] = useState(false)
  const activeSection = section
  const visible = matchSettingsSections(query)
  const currentSection = GLOBAL_SETTINGS_SECTIONS.find((item) => item.id === section) ?? null

  useEffect(() => {
    if (open) {
      setRendered(true)
      setClosing(false)
      return
    }
    if (!rendered) return
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      setRendered(false)
      setClosing(false)
      return
    }
    setClosing(true)
    const timer = window.setTimeout(() => {
      setRendered(false)
      setClosing(false)
    }, 160)
    return () => window.clearTimeout(timer)
  }, [open, rendered])

  useEffect(() => {
    Object.assign(window, { [GLOBAL_SETTINGS_BRIDGE_KEY]: openGlobalSettings })
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.repeat || e.isComposing || e.defaultPrevented || getAgentBridgeState().open) return
      if (document.querySelector('[data-settings-profile-drawer], [data-channel-context-menu], [data-key-group-menu]')) return
      backGlobalSettings()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  useEffect(() => {
    if (open) setQuery('')
  }, [open])

  if (!rendered) {
    return bridge.open ? (
      <Suspense fallback={null}>
        <AgentBridgeModal />
      </Suspense>
    ) : null
  }

  return (
    <>
    <div
      className={closing ? `${styles.scrim} ${styles.scrimClosing}` : styles.scrim}
      data-global-settings
      data-global-settings-closing={closing ? 'true' : undefined}
      role="dialog"
      aria-modal="true"
      aria-label="全局设置"
      /*
       * 只有点在遮罩**本身**上才关（`e.target === e.currentTarget`）——
       * 不判这一下的话，面板内部的点击会冒泡到遮罩、把浮层自己关掉。
       */
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeGlobalSettings()
      }}
    >
      <div
        className={closing ? `${styles.panel} ${styles.panelClosing}` : styles.panel}
        data-global-settings-panel
      >
        <div className={styles.body} data-global-settings-body>
          <div className={styles.content} data-global-settings-content>
            <header className={styles.sectionHead} data-settings-section-head>
              {section ? <div className={styles.brandHead}>
                <button type="button" className={styles.back} data-global-settings-back onClick={backGlobalSettings}>
                  <Icon icon={ArrowLeft} size="md" />返回全局设置
                </button>
                <span className={styles.crumb}>全局设置 /</span>
                <h2 className={styles.sectionTitle} data-settings-section-title>{currentSection?.label ?? '默认参数'}</h2>
              </div> : <div className={styles.brandHead}>
                <CatLogo size={24} /><strong>空界</strong><span className={styles.brandBadge}>全局设置</span>
              </div>}
              <div className={styles.headActions}>
                {!section && <div className={styles.search}>
                  <Icon icon={Search} size="md" />
                  <input type="search" data-global-settings-search value={query} placeholder="搜索设置" aria-label="搜索设置"
                    onChange={e => setQuery(e.target.value)} />
                  {query && <button type="button" data-global-settings-search-clear aria-label="清空搜索" onClick={() => setQuery('')}>
                    <IconClose size="sm" />
                  </button>}
                </div>}
                <kbd className={styles.escHint} aria-hidden="true">ESC</kbd>
                <button type="button" className={styles.close} data-global-settings-close
                  aria-label="关闭全局设置" title="关闭" onClick={closeGlobalSettings}><IconClose size="md" /></button>
              </div>
            </header>
            <div key={section ?? 'home'} className={styles.sectionBody} data-settings-section-body>
              {!section ? <nav aria-label="设置栏目" data-settings-overview>
                {(['模型与渠道', '数据与存储', '外观与系统'] as const).map(group => {
                  const items = visible.filter(item => group === '模型与渠道' ? ['连接','生成'].includes(item.group)
                    : group === '数据与存储' ? item.group === '数据' : ['外观','系统'].includes(item.group))
                  return items.length ? <section key={group} className={styles.domain}>
                    <h2>{group}</h2>
                    <div className={styles.cards}>
                      {items.map(item => {
                        const Glyph = SECTION_ICONS[item.id]
                        return <button type="button" className={styles.card} key={item.id} data-global-settings-tab={item.id}
                          onClick={() => openGlobalSettings(item.id)}>
                          <span className={styles.heading}><Glyph size="lg" />{item.label}<Icon icon={ArrowRight} size="md" /></span>
                          <span>{SECTION_INTROS[item.id]}</span>
                          <span className={styles.summary}>{item.id === 'channels' ? <ChannelSummary />
                            : item.id === 'canvasMcp' ? bridge.mcpAllowWriteAndGenerate ? '全能力操控' : '只读观察' : summaries[item.id]}</span>
                        </button>
                      })}
                    </div>
                  </section> : null
                })}
                {!visible.length && <p data-global-settings-search-empty>没有匹配的设置项</p>}
              </nav> :
              <Suspense fallback={null}>
                <div key={activeSection} className={styles.sectionPane}>
                  {activeSection === 'channels' && <SettingsPage key={channelId ?? "channels"} embedded />}
                  {activeSection === 'cli' && <CliPanel key="cli" />}
                  {activeSection === 'webChannels' && <WebChannelsPanel key="webChannels" />}
                  {activeSection === 'hosting' && <HostingPage key="hosting" />}
                  {activeSection === 'canvasMcp' && <CanvasMcpPanel key="canvasMcp" />}
                  {activeSection === 'storage' && <StoragePanel key="storage" />}
                  {activeSection === 'allLogs' && <AllLogsPanel key="allLogs" />}
                  {activeSection === 'appearance' && <ThemePanel key="appearance" />}
                  {activeSection === 'typography' && <FontManagerPanel key="typography" />}
                  {activeSection === 'canvasLook' && <CanvasLookPanel key="canvasLook" />}
                  {/* 「备份与恢复」（对账 #378）：全量备份导出 / 导入。
                      与「存储」分栏：一个回答"在哪"，一个回答"出事怎么办"。 */}
                  {activeSection === 'backup' && <BackupPanel key="backup" />}
                  {activeSection === 'snapshots' && <SnapshotsPanel key="snapshots" />}
                  {/* 「扩展包」（对账 #386 阶段一）：只装数据（技能 + 电商平台规则），不执行代码 */}
                  {activeSection === 'packs' && <PackPanel key="packs" />}
                  {/* 「默认参数」（对账 #386 的 E4）：默认模型 / 比例 / 画质 / 张数 + 记住上次参数 */}
                  {activeSection === 'defaults' && <DefaultParamsPanel key="defaults" />}
                  {activeSection === 'agent' && (
                    <AgentSettingsPanel
                      key="agent"
                      tab={agentTab}
                      onTabChange={(tab) => openGlobalSettings('agent', tab)}
                    />
                  )}
                  {activeSection === 'agentMemory' && <AgentMemoryPanel key="agentMemory" />}
                  {/* 「通知」（对账 #386 的 E5）：完成 / 失败 / 批量进度三档 + 系统通知能力说明 */}
                  {activeSection === 'notify' && <NotifyPanel key="notify" />}
                  {/* 「帮助」（对账 #388 / E7）：快捷键 / 常见问题 / 版本 + 重看新手引导 */}
                  {activeSection === 'help' && <HelpPanel key="help" />}
                  {activeSection === 'shortcuts' && <ShortcutsPanel key="shortcuts" />}
                  {/* 「关于与隐私」（对账 #386 的 E6）：五段如实说明 + 隐私声明 */}
                  {activeSection === 'about' && <AboutPanel key="about" />}
                </div>
              </Suspense>}
            </div>
          </div>
        </div>
      </div>
    </div>
    {bridge.open ? (
      <Suspense fallback={null}>
        <AgentBridgeModal />
      </Suspense>
    ) : null}
    </>
  )
}
