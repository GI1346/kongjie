import { useEffect, useSyncExternalStore } from 'react'
import { usePlatform } from './providers/PlatformProvider'
import {
  checkForUpdate,
  dismissUpdate,
  getUpdateState,
  startInstallUpdate,
  subscribeUpdate,
} from './updateState'
import { shouldNotify, type UpdateVerdict } from './updateVerdict'
import { Icon, RefreshCw, type IconSize } from '../ui/icon'
import styles from './update.module.css'

/**
 * 自动更新的两块界面（《轻画-桌面封装方案.md》§5 / 对账 #223）。
 *
 * 分工：
 * - `UpdateNotice`（右下角一条）：**只在有话说的时候出现**。启动时静默查一次，
 *   查到新版才弹；用户自己点的「检查更新」则会如实报四档（含"已是最新""还没接地址"）。
 * - `UpdateButton`（侧栏底部）：随时能点的手动入口，与「主题」同一列。
 *
 * 浏览器里 `platform.updater` 不存在 —— 两块都**自动消失**，不是错误、也不占位。
 */

const TONE_CLASS: Record<UpdateVerdict['tone'], string> = {
  info: styles.toneInfo,
  ok: styles.toneOk,
  warn: styles.toneWarn,
  error: styles.toneError,
}

export function UpdateNotice() {
  const platform = usePlatform()
  const updater = platform.updater
  const state = useSyncExternalStore(subscribeUpdate, getUpdateState, getUpdateState)

  /** 启动时确认热更包健康 + 静默查一次更新：只查不下载，也不打扰（要不要显示由 `shouldNotify` 决定） */
  useEffect(() => {
    if (!updater) return
    void updater.confirmHotUpdate?.().catch(() => {})
    void checkForUpdate(updater, 'auto')
  }, [updater])

  if (!updater || !state.verdict || state.dismissed) return null
  if (!shouldNotify(state.verdict, state.source)) return null

  const verdict = state.verdict
  const installing = state.busy && verdict.action === 'install'
  const isHot = verdict.kind === 'hot'

  return (
    <div
      className={`${styles.bar} ${TONE_CLASS[verdict.tone]}`}
      role="status"
      data-update-notice
      data-update-tone={verdict.tone}
      data-update-kind={verdict.kind ?? undefined}
    >
      <span className={styles.text}>
        {verdict.text}
        {verdict.action === 'install' && state.busy
          ? isHot
            ? ' · 正在下载并热切换…'
            : ' · 正在下载并安装…'
          : ''}
      </span>
      {verdict.action === 'install' && (
        <button
          type="button"
          className={styles.action}
          data-update-install
          disabled={state.busy}
          onClick={() => void startInstallUpdate(updater)}
        >
          {installing ? (isHot ? '热更新中…' : '安装中…') : isHot ? '立即热更新' : '重启并更新'}
        </button>
      )}
      <button
        type="button"
        className={styles.close}
        data-update-dismiss
        aria-label="以后再说"
        title="以后再说"
        onClick={() => dismissUpdate()}
      >
        以后再说
      </button>
    </div>
  )
}

export function UpdateButton({ open }: { open: boolean }) {
  const platform = usePlatform()
  const updater = platform.updater
  const state = useSyncExternalStore(subscribeUpdate, getUpdateState, getUpdateState)

  if (!updater) return null

  const label = state.busy ? '正在检查…' : '检查更新'
  /*
   * `data-busy` 是给样式侧的钩子（对账 #323）：忙态由它启动"箭头转圈"。
   * 不留这个钩子的话，样式就只剩 `:disabled` 可认 —— 而 `:disabled` 天然
   * 诱导出"变灰表示不可用"的写法，那正是用户看到的"闪"。
   */
  return (
    <button
      type="button"
      className={open ? styles.sideBtn : `${styles.sideBtn} ${styles.sideBtnCollapsed}`}
      data-update-check
      data-busy={state.busy ? 'true' : undefined}
      aria-label={label}
      title={label}
      disabled={state.busy}
      onClick={() => void checkForUpdate(updater, 'manual')}
    >
      <span className={styles.sideIcon} aria-hidden="true">
        <IconUpdate />
      </span>
      {/*
        标签**常驻**（对账 #281）：收起时由 `data-sidebar-text` 那条规则淡出，
        不再瞬间卸载 —— 卸载会让图标在宽度动画里被重排（旧的 `justify-content:center`
        会把图标推到侧栏外）。`open` 只留给上面的类名切换。
      */}
      <span className={styles.sideLabel} data-sidebar-text data-sidebar-label>
        {label}
      </span>
    </button>
  )
}

/** 循环箭头：更新提示里的「重试 / 检查更新」 */
function IconUpdate({ size = 'lg' }: { size?: IconSize }) {
  return <Icon icon={RefreshCw} size={size} />
}
