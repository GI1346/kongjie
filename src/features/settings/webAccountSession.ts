import { webAccountViewId, type WebChannelAccount } from '../../domain/shared/webChannelAccounts'
import { defaultWebChannels, type WebChannelSite } from '../../domain/shared/webChannels'
import { parseWebChannelProbe, webChannelProbeScript } from '../../platform/channels/webChannelScripts'
import type { BrowserViewPort } from '../../platform/browserView'
import type { PlatformKit } from '../../platform/ports'
import { createWebChannelAccountStore } from '../../state/project/webChannelAccountStore'

type AccountBrowser = Pick<PlatformKit, 'storage' | 'browserView'>
type Site = Pick<WebChannelSite, 'id' | 'url'>

async function observe(
  view: BrowserViewPort,
  viewId: string,
  site: Site,
  openMissing: boolean,
) {
  const script = webChannelProbeScript(site.id, site.url)
  const read = async () => parseWebChannelProbe(await view.extract!(viewId, script))
  try {
    const result = await read()
    if (!openMissing || result.status !== 'unknown') return result
  } catch (error) {
    if (!openMissing) throw error
    await view.open(viewId, { url: site.url, bounds: { x: 0, y: 0, width: 1280, height: 800 }, visible: false, preserveIfExists: true })
  }
  // 手动检查冷启动时等待首个明确结果。页面尚在加载、当前在别的域名时不判为退出。
  for (let attempt = 0; attempt < 16; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 400))
    const result = await read().catch(() => null)
    if (result && result.status !== 'unknown') return result
  }
  throw new Error('暂时无法确认账号状态，请等待渠道网页加载后重试')
}

export async function refreshWebAccount(
  platform: AccountBrowser,
  site: Site,
  account: WebChannelAccount,
  manual = false,
) {
  if (!platform.browserView?.extract) throw new Error('当前浏览器不支持读取登录状态')
  const probe = await observe(platform.browserView, webAccountViewId(account), site, manual)
  const status = probe.status ?? (probe.loggedIn ? 'logged-in' : 'unknown')
  if (status !== 'unknown') {
    const store = createWebChannelAccountStore(platform.storage)
    await store.markStatus(account.id, status, { checked: true, automatic: !manual, ...(probe.identity ? { identity: probe.identity } : {}) })
  }
  return { status, identity: probe.identity }
}

/** 登录页轮询覆盖 SPA 登录，原生文档加载完成时立即检查。关闭/切标签时在原视图再读一次。 */
export function watchWebAccountView(platform: AccountBrowser, viewId: string, siteId: WebChannelSite['id']) {
  const site = defaultWebChannels().find((item) => item.id === siteId)
  const view = platform.browserView
  if (!site || !view?.extract) return { finish: async () => {} }
  let inflight: Promise<void> | undefined
  const check = () => {
    if (!inflight) {
      inflight = createWebChannelAccountStore(platform.storage).load().then(async (pool) => {
        const account = pool.accounts.find((item) => item.siteId === siteId && webAccountViewId(item) === viewId)
        if (account) await refreshWebAccount(platform, site, account)
      }).catch(() => undefined).finally(() => { inflight = undefined })
    }
    return inflight
  }
  void check()
  const off = view.subscribe(viewId, (event) => { if (event.kind === 'loadFinished') void check() })
  const timer = setInterval(() => void check(), 2500)
  let closing: Promise<void> | undefined
  return { finish() {
    if (!closing) {
      off()
      clearInterval(timer)
      closing = Promise.resolve(inflight).then(check)
    }
    return closing
  } }
}
