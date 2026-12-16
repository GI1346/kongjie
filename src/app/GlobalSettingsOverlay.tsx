import { lazy, Suspense, useDeferredValue, useEffect, useState, useSyncExternalStore, type ComponentType } from 'react'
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

/**
 * 全局设置浮层（用户 2026-10-06 定，对账 #259）。
 *
 * ## 为什么直接复用两个页面组件，而不是重写一份"设置内容"
 *
 * `SettingsPage` / `HostingPage` 本来就是这个业务（渠道、图床）的**唯一实现**，
 * 而且它们都只依赖 `platform` 端口与 store，**不吃 props、不认路由**。
 * 在这里重写一份"浮层版"等于把同一套表单维护两遍 —— 那正是仓库里反复记过的教训
 * （"两处各写一遍必然分叉"）。所以浮层只负责**外壳**：遮罩、面板、子菜单、关闭。
 *
 * ## 交互三条
 *
 * - **模态**：遮罩铺满整窗，点击遮罩即关闭（用户："需要关掉才能点击其他的功能"）；
 * - **Esc 关闭**（浮层的通行约定）；
 * - 打开时**滚动锁在浮层内**：面板自己滚，底下的页面收不到滚轮（遮罩挡住了指针）。
 *
 * ## 布局：左侧一列导航 + 右侧内容（用户 2026-10-06，对账 #284）
 *
 * 原来是一排顶部标签（图四），用户给了参考图五：**左侧一列**，右侧是具体区域。
 * 同时修掉「素材传输无法下拉」—— 病根是那一栏的内容**没有滚动容器**：
 * `HostingPage` 是照"整页工作区"写的（自己没有 `overflow`，靠外层壳滚），
 * 而浮层里它的外层是 `overflow: hidden` 的 flex 列 ⇒ 多出来的字段被直接裁掉、
 * 滚轮无处可滚。现在右栏**自带 `overflow-y: auto`**，两页各按自己的方式滚：
 * `HostingPage` 交给这层滚，`SettingsPage` 内部两栏自己滚（它本来就是这么写的）。
 */
export function GlobalSettingsOverlay() {
  const { open, section, agentTab } = useSyncExternalStore(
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
  const activeSection = useDeferredValue(section)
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
      if (e.key === 'Escape') closeGlobalSettings()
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
          {/*
            左：空界双栏设置导航（品牌头 + 搜索框 + 三组能力域导航）。
            `data-global-settings-tab` 这个锚点**没变** —— 它是"栏目切换"的既有接口，
            冒烟与页内跳转（画布里那处"去后台设置"）都按它找人，换布局不该换锚点。
          */}
          <nav className={styles.nav} aria-label="设置栏目">
            <div className={styles.brandHead}>
              <CatLogo size={22} className={styles.brandLogo} />
              <span className={styles.title}>空界</span>
              <span className={styles.brandBadge}>全局设置</span>
            </div>
            {/*
              搜索框（对账 #385）。用户找设置时想的是"事情"不是栏目名，
              所以每个栏目都带了一组用户可能敲的词（见 `state/ui/globalSettings`）。
            */}
            <div className={styles.search}>
              <input
                className={styles.searchInput}
                data-global-settings-search
                type="search"
                value={query}
                placeholder="搜索设置..."
                aria-label="搜索设置"
                onChange={(e) => setQuery(e.target.value)}
              />
              {query ? (
                <button
                  type="button"
                  className={styles.searchClear}
                  data-global-settings-search-clear
                  aria-label="清空搜索"
                  title="清空"
                  onClick={() => setQuery('')}
                >
                  <IconClose size="sm" />
                </button>
              ) : null}
            </div>
            <div className={styles.navList}>
              {/*
                按**能力域**分段渲染（用户 2026-10-09，参考 Cherry 的组织逻辑）：
                分组顺序与栏目归属都在 `state/ui/globalSettings` 里定义，
                这里只负责画出来 —— 菜单顺序与搜索、路由共用同一份数据，不会漂移。
              */}
              {(['模型与渠道', '数据与存储', '外观与系统'] as const).map((group) => {
                const items = visible.filter((item) => group === '模型与渠道' ? item.group === '连接' || item.group === '生成' : group === '数据与存储' ? item.group === '数据' : item.group === '外观' || item.group === '系统')
                if (items.length === 0) return null
                return (
                  <div key={group} className={styles.navGroup}>
                    <div className={styles.navGroupTitle} data-global-settings-group={group}>
                      {group}
                    </div>
                    {items.map((item) => {
                      /* 栏目图标（用户 2026-10-10 #8）：与标签同一行、跟随选中态着色 —— 映射见文件顶部 */
                      const Icon = SECTION_ICONS[item.id]
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className={
                            currentSection?.id === item.id
                              ? `${styles.navItem} ${styles.navItemOn}`
                              : styles.navItem
                          }
                          data-global-settings-tab={item.id}
                          aria-pressed={currentSection?.id === item.id}
                          onClick={() => openGlobalSettings(item.id)}
                        >
                          <span className={styles.navIcon} aria-hidden>
                            <Icon size="md" />
                          </span>
                          {item.label}
                        </button>
                      )
                    })}
                  </div>
                )
              })}
              {/* 搜不到时给一句话，而不是留一片空白菜单（用户会以为界面坏了） */}
              {visible.length === 0 && (
                <p className={styles.searchEmpty} data-global-settings-search-empty>
                  没有匹配的设置项
                </p>
              )}
            </div>
          </nav>
          {/*
            右：具体内容。**这一层是滚动容器**（`overflow-y: auto`）—— 没有它，
            `HostingPage` 那段"靠外层滚"的内容就会被裁掉（用户报的无法下拉）。
            顶栏合并栏目主标题、简介与关闭操作，释放更多垂直工作空间。
          */}
          <div className={styles.content} data-global-settings-content>
            <header className={styles.sectionHead} data-settings-section-head>
              <div className={styles.sectionHeadMain}>
                <h2 className={styles.sectionTitle} data-settings-section-title>
                  {currentSection?.label ?? '全局设置'}
                </h2>
                <p className={styles.sectionIntro} data-settings-section-intro>
                  {SECTION_INTROS[currentSection?.id ?? section]}
                </p>
              </div>
              <div className={styles.headActions}>
                <kbd className={styles.escHint} aria-hidden="true">ESC</kbd>
                <button
                  type="button"
                  className={styles.close}
                  data-global-settings-close
                  aria-label="关闭全局设置"
                  title="关闭 (Esc)"
                  onClick={() => closeGlobalSettings()}
                >
                  <IconClose size="md" />
                </button>
              </div>
            </header>
            <div className={styles.sectionBody} data-settings-section-body>
              <Suspense fallback={null}>
                <div key={activeSection} className={styles.sectionPane}>
                  {activeSection === 'channels' && <SettingsPage key="channels" embedded />}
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
              </Suspense>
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
