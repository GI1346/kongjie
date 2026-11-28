import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { openUrl } from '@tauri-apps/plugin-opener'
import { usePlatform } from '../../../app/providers/PlatformProvider'
import type { PinterestBoard, PinterestPin } from '../../../domain/inspiration/pinterest'
import { pinterestOAuthUrl } from '../../../domain/inspiration/pinterest'
import { activeCanvasId } from '../../../state/project/activeCanvas'
import {
  clearPinterestConnection,
  clearPinterestSession,
  loadPinterestConnection,
  savePinterestApp,
  savePinterestSession,
  type PinterestConnection,
} from '../../../state/project/pinterestConnectionStore'
import { createId } from '../../../shared/id'
import { createPinterestApi } from './pinterestApi'
import { pinterestBoardStatus, pinterestImportStatus, pinterestPinStatus, resolvePinterestImportTargets, runPinterestImports, summarizePinterestImportResults, summarizePinterestPinLoads } from './pinterestImportSummary'
import { openPinterestSession } from './pinterestSession'
import { isPinterestLoopbackRedirect, parsePinterestCallbackInput, type PinterestOAuthCallback } from './pinterestOAuth'
import { loadPinterestBrowserOverview, loadSelectedPinterestBrowserPins, PINTEREST_LOGIN_URL } from './pinterestBrowserSession'
import { PinterestAccountBar, PinterestSetupView } from './PinterestSetupView'
import { PinterestImportView } from './PinterestImportView'
import styles from './PinterestPanel.module.css'

export function PinterestPanel({
  onClose,
  onOpenBrowser,
}: {
  onClose: () => void
  onOpenBrowser?: (url: string) => void
}) {
  const platform = usePlatform()
  const [connection, setConnection] = useState<PinterestConnection | null>(null)
  const [browserUser, setBrowserUser] = useState<string | null>(null)
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [redirectUri, setRedirectUri] = useState('http://127.0.0.1:53682/pinterest/callback')
  const [manualCallback, setManualCallback] = useState('')
  const [oauthState, setOauthState] = useState('')
  const [boards, setBoards] = useState<PinterestBoard[]>([])
  const [selectedBoards, setSelectedBoards] = useState<Set<string>>(new Set())
  const [pins, setPins] = useState<PinterestPin[]>([])
  const [selectedPins, setSelectedPins] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState('')
  const [status, setStatus] = useState('')
  const controllerRef = useRef<AbortController | null>(null)
  const activeOauthStateRef = useRef('')
  const probedBrowserRef = useRef(false)
  const canvasReady = Boolean(activeCanvasId())

  const refresh = useCallback(async () => {
    const next = await loadPinterestConnection(platform.storage, platform.credentials)
    setConnection(next)
    if (next) {
      setClientId(next.clientId)
      setRedirectUri(next.redirectUri)
    }
    return next
  }, [platform])

  const applyPins = useCallback((next: PinterestPin[]) => {
    setPins(next)
    setSelectedPins(new Set(next.filter((pin) => pin.imageUrl).map((pin) => pin.id)))
  }, [])

  const loadBrowserSaved = useCallback(async (silent = false) => {
    const browser = platform.agentBrowser
    if (!browser) {
      if (!silent) setStatus('请在桌面端通过项目浏览器登录 Pinterest。')
      return
    }
    if (!silent) {
      setBusy('browser-sync')
      setStatus('正在从项目浏览器读取 Pinterest 收藏…')
    }
    try {
      const overview = await loadPinterestBrowserOverview(browser)
      if (!overview.loggedIn) {
        if (!silent) setStatus('项目浏览器中尚未登录 Pinterest，请先点击「去项目浏览器登录 Pinterest」。')
        return
      }
      setBrowserUser(overview.username || 'pinterest')
      setBoards(overview.boards)
      setSelectedBoards(new Set(overview.boards.map((board) => board.id)))
      applyPins(overview.pins)
      if (!silent || overview.pins.length > 0 || overview.boards.length > 0) {
        const who = overview.username || 'pinterest'
        setStatus(
          overview.pins.length > 0
            ? `已从项目浏览器读取 @${who} 的 ${overview.boards.length} 个收藏板与 ${overview.pins.length} 张收藏图。`
            : `已连接 @${who}，请选择收藏板后点击「读取所选收藏」。`,
        )
      }
    } catch (error) {
      if (!silent) setStatus(`读取项目浏览器收藏失败：${errorText(error)}`)
    } finally {
      if (!silent) setBusy('')
    }
  }, [applyPins, platform.agentBrowser])

  useEffect(() => {
    void refresh().then((next) => {
      if (!next?.hasAccessToken && !probedBrowserRef.current && platform.agentBrowser) {
        probedBrowserRef.current = true
        void loadBrowserSaved(true)
      }
    })
  }, [loadBrowserSaved, platform.agentBrowser, refresh])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      controllerRef.current?.abort()
      const state = activeOauthStateRef.current
      if (state && isTauri()) void invoke('pinterest_oauth_cancel', { state }).catch(() => undefined)
    }
  }, [onClose])

  const newController = () => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    return controller
  }

  const saveApp = async () => {
    if (busy) return
    setBusy('save')
    setStatus('')
    try {
      const next = await savePinterestApp(platform.storage, platform.credentials, {
        clientId,
        clientSecret,
        redirectUri,
      })
      setConnection(next)
      setClientSecret('')
      setStatus('Pinterest 应用配置已加密保存在本机。')
    } catch (error) {
      setStatus(`保存失败：${errorText(error)}`)
    } finally {
      setBusy('')
    }
  }

  const exchangeCode = async (code: string) => {
    const stored = await loadPinterestConnection(platform.storage, platform.credentials)
    if (!stored?.hasClientSecret) throw new Error('请先保存应用密钥')
    const secret = await platform.credentials.load('oauth:pinterest:client-secret')
    if (!secret) throw new Error('应用密钥已丢失，请重新填写')
    const controller = newController()
    const api = createPinterestApi(platform.network)
    const token = await api.exchangeCode(
      { clientId: stored.clientId, clientSecret: secret, redirectUri: stored.redirectUri, code },
      controller.signal,
    )
    const user = await api.user(token.accessToken, controller.signal)
    const next = await savePinterestSession(platform.storage, platform.credentials, { token, user })
    setConnection(next)
    setStatus(`已连接 Pinterest 账号 @${user.username}`)
  }

  const authorize = async () => {
    if (busy) return
    setBusy('authorize')
    const state = createId('pinterest_oauth')
    activeOauthStateRef.current = state
    setOauthState(state)
    setStatus('正在准备 Pinterest 授权…')
    let listening = false
    let callbackUri = redirectUri.trim()
    try {
      if (isTauri() && isPinterestLoopbackRedirect(callbackUri)) {
        try {
          callbackUri = await invoke<string>('pinterest_oauth_listen', { state })
          listening = true
          setRedirectUri(callbackUri)
        } catch {
          setStatus('自动回调未启动；授权完成后可手动粘贴回调地址。')
        }
      }
      await savePinterestApp(platform.storage, platform.credentials, { clientId, clientSecret, redirectUri: callbackUri })
      const oauthUrl = pinterestOAuthUrl({ clientId: clientId.trim(), redirectUri: callbackUri, state })
      if (!isTauri()) {
        const opened = window.open(oauthUrl, '_blank', 'noopener,noreferrer')
        if (!opened) throw new Error('浏览器阻止了 Pinterest 授权窗口')
        setStatus('完成授权后，复制浏览器地址栏的完整回调地址并粘贴到下方。')
        return
      }
      await openUrl(oauthUrl)
      if (!listening) {
        setStatus('完成授权后，复制浏览器地址栏的完整回调地址并粘贴到下方。')
        return
      }
      setStatus('等待 Pinterest 授权完成…')
      const callback = await invoke<PinterestOAuthCallback>('pinterest_oauth_wait', { state, timeoutMs: 180_000 })
      await exchangeCode(callback.code)
      await refresh()
    } catch (error) {
      if (listening) await invoke('pinterest_oauth_cancel', { state }).catch(() => undefined)
      setStatus(`授权未完成：${errorText(error)}`)
    } finally {
      setBusy('')
    }
  }

  const submitManualCallback = async () => {
    if (busy) return
    setBusy('manual-callback')
    setStatus('')
    try {
      const callback = parsePinterestCallbackInput(manualCallback, oauthState)
      await savePinterestApp(platform.storage, platform.credentials, { clientId, clientSecret, redirectUri })
      await exchangeCode(callback.code)
      setManualCallback('')
    } catch (error) {
      setStatus(`回调处理失败：${errorText(error)}`)
    } finally {
      setBusy('')
    }
  }

  const openBrowserLogin = () => {
    if (onOpenBrowser) onOpenBrowser(PINTEREST_LOGIN_URL)
    else void openUrl(PINTEREST_LOGIN_URL)
    setStatus('请在项目浏览器中登录 Pinterest，完成后回到「我的素材 → Pinterest」点击「我已登录，读取收藏」。')
  }

  const oauthConnected = Boolean(connection?.hasAccessToken && connection.user)
  const browserConnected = Boolean(browserUser)
  const connected = oauthConnected || browserConnected

  const loadBoards = async () => {
    if (busy) return
    if (browserConnected && !oauthConnected) {
      await loadBrowserSaved(false)
      return
    }
    setBusy('boards')
    setStatus('正在读取 Pinterest 收藏板…')
    try {
      const controller = newController()
      const session = await openPinterestSession(platform, controller.signal)
      const page = await session.api.boardsDetailed(session.accessToken, controller.signal)
      setConnection(session.connection)
      setBoards(page.items)
      setSelectedBoards(new Set(page.items.map((board) => board.id)))
      applyPins([])
      setStatus(pinterestBoardStatus(page))
    } catch (error) {
      setStatus(`读取收藏板失败：${errorText(error)}`)
    } finally {
      setBusy('')
    }
  }

  const loadPins = async () => {
    if (busy) return
    if (selectedBoards.size === 0) {
      setStatus('先选择至少一个 Pinterest 收藏板。')
      return
    }
    setBusy('pins')
    setStatus('正在读取收藏图片…')
    try {
      if (browserConnected && !oauthConnected) {
        if (!platform.agentBrowser) return
        const collected = await loadSelectedPinterestBrowserPins(platform.agentBrowser, boards, selectedBoards)
        applyPins(collected)
        setStatus(`已读取 ${collected.length} 张收藏图片。`)
        return
      }
      const controller = newController()
      const session = await openPinterestSession(platform, controller.signal)
      const selected = boards.filter((board) => selectedBoards.has(board.id))
      const outcomes = await Promise.allSettled(
        selected.map((board) => session.api.pinsDetailed(session.accessToken, board.id, controller.signal)),
      )
      const summary = summarizePinterestPinLoads(outcomes.map((outcome, index) => ({ board: selected[index]!, outcome })))
      setConnection(session.connection)
      applyPins(summary.items)
      setStatus(pinterestPinStatus(summary))
    } catch (error) {
      setStatus(`读取收藏图片失败：${errorText(error)}`)
    } finally {
      setBusy('')
    }
  }

  const importSelected = async (toCanvas: boolean) => {
    if (busy) return
    const { targets, skipped } = resolvePinterestImportTargets(pins, selectedPins, boards)
    if (targets.length === 0) { setStatus('先选择要导入的 Pinterest 图片。'); return }
    if (toCanvas && !canvasReady) { setStatus('先打开一个画布项目，再导入。'); return }
    setBusy(toCanvas ? 'import-canvas' : 'import-library')
    try {
      const controller = newController()
      const { results, canceled } = await runPinterestImports({
        targets, toCanvas, platform, signal: controller.signal,
        onProgress: (done, total) => setStatus(`正在导入 ${done}/${total}…`),
      })
      setStatus(pinterestImportStatus(summarizePinterestImportResults(results, skipped, canceled), toCanvas, canceled))
    } catch (error) {
      setStatus(`导入中断：${errorText(error)}`)
    } finally {
      setBusy('')
    }
  }

  const resetOAuthAccount = async (clearAll: boolean) => {
    if (busy) return
    setBusy(clearAll ? 'forget' : 'disconnect')
    setStatus('')
    try {
      if (clearAll) {
        await clearPinterestConnection(platform.storage, platform.credentials)
        activeOauthStateRef.current = ''
        setOauthState('')
        setConnection(null)
        setClientId('')
        setClientSecret('')
      } else {
        await clearPinterestSession(platform.storage, platform.credentials)
        await refresh()
      }
      setBoards([])
      applyPins([])
      setStatus(clearAll ? '已清除 Pinterest 应用配置和本机令牌。' : '已断开 Pinterest 账号，应用配置仍保留。')
    } catch (error) {
      setStatus(`${clearAll ? '清除' : '断开'}失败：${errorText(error)}`)
    } finally {
      setBusy('')
    }
  }

  const selectedPinCount = useMemo(
    () => pins.filter((pin) => selectedPins.has(pin.id) && pin.imageUrl).length,
    [pins, selectedPins],
  )

  return (
    <div className={styles.scrim} role="dialog" aria-modal="true" aria-label="Pinterest 收藏">
      <section className={styles.panel} data-pinterest-panel>
        <header className={styles.head}>
          <div>
            <h2>Pinterest 收藏</h2>
            <p>通过项目浏览器连接账号并读取收藏板，把图片保存到素材库或当前画布。</p>
          </div>
        </header>

        {!connected ? (
          <PinterestSetupView
            busy={busy} connection={connection} hasAgentBrowser={Boolean(platform.agentBrowser)}
            clientId={clientId} clientSecret={clientSecret} redirectUri={redirectUri} manualCallback={manualCallback}
            onClientId={setClientId} onClientSecret={setClientSecret} onRedirectUri={setRedirectUri} onManualCallback={setManualCallback}
            onBrowserLogin={openBrowserLogin} onBrowserSync={() => void loadBrowserSaved(false)}
            onSave={() => void saveApp()} onAuthorize={() => void authorize()} onManualSubmit={() => void submitManualCallback()}
          />
        ) : (
          <PinterestAccountBar
            username={browserConnected && !oauthConnected ? (browserUser ?? 'pinterest') : (connection?.user?.username ?? '')}
            browserMode={browserConnected && !oauthConnected}
            onSwitchBrowser={openBrowserLogin}
            onExitBrowser={() => {
              setBrowserUser(null)
              setBoards([])
              applyPins([])
            }}
            onDisconnectOAuth={() => void resetOAuthAccount(false)}
            onForgetOAuth={() => void resetOAuthAccount(true)}
          />
        )}

        {connected ? (
          <PinterestImportView
            busy={busy} boards={boards} selectedBoards={selectedBoards} pins={pins} selectedPins={selectedPins}
            selectedPinCount={selectedPinCount} canvasReady={canvasReady} onBoards={setSelectedBoards} onPins={setSelectedPins}
            onLoadBoards={() => void loadBoards()} onLoadPins={() => void loadPins()}
            onImportLibrary={() => void importSelected(false)} onImportCanvas={() => void importSelected(true)}
          />
        ) : null}

        {status ? (
          <p className={styles.status} role="status" aria-live="polite">
            {status}
          </p>
        ) : null}
      </section>
    </div>
  )
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
