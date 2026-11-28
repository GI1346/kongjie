import { openUrl } from '@tauri-apps/plugin-opener'
import type { PinterestConnection } from '../../../state/project/pinterestConnectionStore'
import styles from './PinterestPanel.module.css'
import setupStyles from './PinterestSetupView.module.css'
export interface PinterestSetupViewProps {
  busy: string
  connection: PinterestConnection | null
  hasAgentBrowser: boolean
  clientId: string
  clientSecret: string
  redirectUri: string
  manualCallback: string
  onClientId: (value: string) => void
  onClientSecret: (value: string) => void
  onRedirectUri: (value: string) => void
  onManualCallback: (value: string) => void
  onBrowserLogin: () => void
  onBrowserSync: () => void
  onSave: () => void
  onAuthorize: () => void
  onManualSubmit: () => void
}
export function PinterestSetupView(props: PinterestSetupViewProps) {
  return (
    <div className={styles.setup}>
      <div className={setupStyles.setupIntro}>
        <strong>连接你的 Pinterest 账号</strong>
        <p>
          跳转到项目浏览器登录 Pinterest 账号后，即可在这里直接读取收藏板与收藏图片，保存到素材库或导入当前画布。
        </p>
      </div>
      <div className={setupStyles.browserActions}>
        <button
          type="button"
          className={styles.primary}
          data-pinterest-browser-login
          disabled={Boolean(props.busy)}
          onClick={props.onBrowserLogin}
        >
          去项目浏览器登录 Pinterest
        </button>
        {props.hasAgentBrowser ? (
          <button
            type="button"
            className={styles.secondary}
            data-pinterest-browser-sync
            disabled={Boolean(props.busy)}
            onClick={props.onBrowserSync}
          >
            {props.busy === 'browser-sync' ? '正在读取收藏…' : '我已登录，读取收藏'}
          </button>
        ) : null}
      </div>
      <details className={setupStyles.developerHint}>
        <summary>高级：使用 Pinterest 开发者 API 授权</summary>
        <p>在 Pinterest 开发者后台创建应用，并开通收藏板、收藏图片和账号信息读取权限。</p>
        <button
          type="button"
          className={styles.linkBtn}
          onClick={() => void openUrl('https://developers.pinterest.com/apps/')}
        >
          打开 Pinterest 开发者后台
        </button>
        <div className={styles.fields}>
          <label>
            <span>应用编号</span>
            <input
              value={props.clientId}
              data-pinterest-client-id
              placeholder="Pinterest 开发者后台中的应用编号"
              onChange={(event) => props.onClientId(event.target.value)}
            />
          </label>
          <label>
            <span>应用密钥</span>
            <input
              type="password"
              value={props.clientSecret}
              placeholder={props.connection?.hasClientSecret ? '已加密保存，留空保持不变' : '应用密钥只保存在本机'}
              data-pinterest-client-secret
              onChange={(event) => props.onClientSecret(event.target.value)}
            />
          </label>
          <label className={styles.wide}>
            <span>回调地址</span>
            <input
              value={props.redirectUri}
              data-pinterest-redirect-uri
              onChange={(event) => props.onRedirectUri(event.target.value)}
            />
          </label>
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.secondary}
            disabled={Boolean(props.busy)}
            onClick={props.onSave}
          >
            保存配置
          </button>
          <button
            type="button"
            className={styles.primary}
            data-pinterest-authorize
            disabled={
              Boolean(props.busy) ||
              !props.clientId.trim() ||
              (!props.clientSecret.trim() && !props.connection?.hasClientSecret)
            }
            onClick={props.onAuthorize}
          >
            {props.busy === 'authorize' ? '等待授权…' : '登录 Pinterest'}
          </button>
        </div>
        <details className={styles.manual}>
          <summary>手动粘贴回调地址</summary>
          <input
            value={props.manualCallback}
            data-pinterest-callback-url
            placeholder="http://127.0.0.1:53682/pinterest/callback?code=…&state=…"
            onChange={(event) => props.onManualCallback(event.target.value)}
          />
          <button
            type="button"
            className={styles.secondary}
            disabled={Boolean(props.busy) || !props.manualCallback.trim()}
            onClick={props.onManualSubmit}
          >
            完成授权
          </button>
        </details>
      </details>
    </div>
  )
}

export function PinterestAccountBar(props: {
  username: string
  browserMode: boolean
  onSwitchBrowser: () => void
  onExitBrowser: () => void
  onDisconnectOAuth: () => void
  onForgetOAuth: () => void
}) {
  return (
    <div className={styles.account}>
      <div>
        <strong>@{props.username}</strong>
        <span>{props.browserMode ? '通过项目浏览器连接 Pinterest' : 'Pinterest 账号已连接'}</span>
      </div>
      <div className={styles.actions}>
        {props.browserMode ? (
          <>
            <button type="button" className={styles.secondary} onClick={props.onSwitchBrowser}>
              切换账号
            </button>
            <button type="button" className={styles.secondary} onClick={props.onExitBrowser}>
              退出读取
            </button>
          </>
        ) : (
          <>
            <button type="button" className={styles.secondary} onClick={props.onDisconnectOAuth}>
              断开账号
            </button>
            <button type="button" className={styles.danger} onClick={props.onForgetOAuth}>
              清除配置
            </button>
          </>
        )}
      </div>
    </div>
  )
}
