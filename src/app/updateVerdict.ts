import type { UpdateStatus } from '../platform/ports'

/** 这次检查是谁发起的（决定"要不要打扰用户"，见 `shouldNotify`） */
export type UpdateSource = 'auto' | 'manual'

/** 界面要用的一句话，外加"要不要给更新按钮"和更新轨道类型 */
export interface UpdateVerdict {
  tone: 'info' | 'ok' | 'warn' | 'error'
  text: string
  action: 'install' | null
  kind?: 'full' | 'hot' | null
}

function formatSizeMb(bytes: number | null | undefined): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return null
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * 把 Rust 侧那四档状态翻成**一句人话**（方案 §5 / 双轨更新）。
 */
export function describeUpdate(status: UpdateStatus): UpdateVerdict {
  if (status.state === 'available') {
    if (status.kind === 'hot') {
      const sizeText = formatSizeMb(status.size)
      const suffix = sizeText ? `约 ${sizeText}，免重装` : '免重装'
      return {
        tone: 'info',
        text: `有轻量热更新 ${status.version}（${suffix}）`,
        action: 'install',
        kind: 'hot',
      }
    }
    return {
      tone: 'info',
      text: `有新版本 ${status.version}（当前 ${status.current}）`,
      action: 'install',
      kind: 'full',
    }
  }
  if (status.state === 'up-to-date') {
    const suffix = status.hotVersion ? `（热更 ${status.hotVersion}）` : ''
    return { tone: 'ok', text: `已是最新版本 ${status.current}${suffix}`, action: null, kind: null }
  }
  if (status.state === 'not-configured') {
    return { tone: 'warn', text: '在线更新未配置，请手动获取安装包', action: null, kind: null }
  }
  return {
    tone: 'error',
    text: `检查更新失败：${status.error ?? '原因未知'}`,
    action: null,
    kind: null,
  }
}

/**
 * 这条结果该不该弹出来。
 *
 * - 启动时**静默**查（`auto`）：只有"真有新版"才值得打扰 —— 每次开应用都弹一句
 *   "已是最新"，用户三天就会烦；
 * - 用户**自己点**的（`manual`）：四档都要给说法 —— 点了没反应，人会以为按钮坏了。
 */
export function shouldNotify(verdict: UpdateVerdict, source: UpdateSource): boolean {
  if (source === 'manual') return true
  return verdict.action === 'install'
}
