import { useSyncExternalStore } from 'react'
import { APP_VERSION } from '../../app/appVersion'
import { usePlatformOptional } from '../../app/providers/PlatformProvider'
import {
  checkForUpdate,
  getUpdateState,
  startInstallUpdate,
  startRollbackHotUpdate,
  subscribeUpdate,
} from '../../app/updateState'
import styles from './AboutPanel.module.css'

/**
 * 「系统 → 关于与隐私」面板（对账 #386 的 E6 / 双轨热更新入口）。
 */
const BLOCKS: { title: string; body: string }[] = [
  {
    title: '数据存放在哪',
    body: '项目、素材、生成记录默认写入本机的 shared-store 权威库；桌面壳和开发网页连的是这一份库，具体数据目录以「设置 → 存储」显示为准。没有服务器替你保存项目。',
  },
  {
    title: '什么时候会联网',
    body: '只有你做这些事时才发请求：生成（发给你自己配置的渠道）、拉取模型清单、上传到图床，以及桌面端向 GI1346/kongjie Releases 检查双轨更新（前端热更包与安装包均经内置 Ed25519 公钥验签）。没有账号体系、没有埋点，应用不会上报你的数据。',
  },
  {
    title: '令牌怎么存',
    body: '只存在本机的凭据表里，日志不会写令牌明文。导出的备份刻意不含凭据 —— 换机器要重填一次，这是有意的边界，不是漏了。',
  },
  {
    title: '卸载 / 清数据会怎样',
    body: '项目在共享权威库里，不再跟着浏览器站点数据或 WebView profile 走。卸载桌面程序不会自动删共享库；要彻底清掉得打开设置里的共享库目录手动删除。删除前先用「备份与恢复」导出一份。',
  },
  {
    title: '第三方组件与开源许可',
    body: '运行时主要依赖：React / React DOM / React Router / React Flow(xyflow) / zustand 为 MIT，桌面壳 Tauri 为 MIT 或 Apache-2.0。Dexie 仅用于读取旧浏览器库迁移。当前安装包单独附带 FFmpeg 的 LICENSE / NOTICE；其他第三方许可仍以各自依赖包中的 LICENSE 为准。',
  },
]

export function AboutPanel() {
  const platform = usePlatformOptional()
  const updater = platform?.updater
  const updateState = useSyncExternalStore(subscribeUpdate, getUpdateState, getUpdateState)
  const verdict = updateState.verdict
  const isHotAvailable = verdict?.action === 'install' && verdict.kind === 'hot'

  return (
    <div className={styles.panel} data-about-panel data-settings-panel>
      <section className={styles.block}>
        <div className={styles.headRow}>
          <h3 className={styles.title}>关于空界</h3>
          <span className={styles.versionPill}>v{APP_VERSION}</span>
          {updateState.hotVersion ? (
            <span className={styles.hotPill} data-about-hot-version>
              热更 {updateState.hotVersion}
            </span>
          ) : null}
        </div>
        <p className={styles.caption} data-about-version>
          当前壳版本 {APP_VERSION}
          {updateState.hotVersion ? `（前端热更 ${updateState.hotVersion}）` : ''}
          。本地优先的 AI 出图 / 出视频工作台：用你自己的渠道，数据留在你自己的机器上。
        </p>
        <p className={styles.caption} data-about-update>
          {updater
            ? verdict?.text ??
              '已接入双轨在线更新：界面与前端改动支持轻量热更新（免重装），底层壳升级走签名安装包。'
            : '当前为浏览器模式；在线双轨热更新仅在空界桌面应用内可用。'}
        </p>
        {updateState.notes && verdict?.action === 'install' ? (
          <p className={styles.notes} data-about-update-notes>
            更新内容：{updateState.notes}
          </p>
        ) : null}
        {updater ? (
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.btn}
              data-about-check-update
              disabled={updateState.busy}
              onClick={() => void checkForUpdate(updater, 'manual')}
            >
              {updateState.busy ? '检查中…' : '检查更新'}
            </button>
            {verdict?.action === 'install' ? (
              <button
                type="button"
                className={styles.btnPrimary}
                data-about-install-update
                disabled={updateState.busy}
                onClick={() => void startInstallUpdate(updater)}
              >
                {updateState.busy
                  ? isHotAvailable
                    ? '热更新中…'
                    : '安装中…'
                  : isHotAvailable
                    ? '立即热更新'
                    : '重启并更新'}
              </button>
            ) : null}
            {updateState.hotVersion && updater.rollbackHotUpdate ? (
              <button
                type="button"
                className={styles.btn}
                data-about-rollback-hot
                disabled={updateState.busy}
                onClick={() => void startRollbackHotUpdate(updater)}
              >
                回退到内置版本
              </button>
            ) : null}
          </div>
        ) : null}
      </section>

      {BLOCKS.map((b, i) => (
        <section key={b.title} className={styles.block} data-about-block data-about-index={i}>
          <h4 className={styles.blockTitle}>{b.title}</h4>
          <p className={styles.body}>{b.body}</p>
        </section>
      ))}

      <section className={styles.block} data-about-privacy>
        <h4 className={styles.blockTitle}>隐私声明</h4>
        <p className={styles.body}>
          这份说明本身就是隐私政策：空界不收集、不上传你的数据，没有账号，也没有遥测。
        </p>
        <p className={styles.body}>
          但请留意<b>边界</b>：你配置的第三方渠道和图床有它们各自的隐私政策 ——
          经它们处理的内容适用它们的规则。想完全不外发，就不要点生成，或者只连你自己的本地服务。
        </p>
      </section>
    </div>
  )
}
