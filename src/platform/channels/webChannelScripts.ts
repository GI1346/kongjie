import type { WebChannelId } from '../../domain/shared/webChannels'
import { WEB_CAPTCHA_CHECK } from './webChannelDomHelpers'
import { parseWebAccountIdentity, webAccountIdentityExpression } from './webChannelAccountProbe'
import { getWebSiteDriver } from './webSites'

export interface WebChannelProbeResult {
  loggedIn: boolean
  status?: 'logged-in' | 'logged-out' | 'needs-verify' | 'unknown'
  identity?: string
  reason?: string
  discoveredModels?: string[]
}

/** 同步登录态与页内模型探测脚本：在不刷新页面的前提下读取当前状态与可用模型（站点规则见 `webSites/*`）。 */
export function webChannelProbeScript(siteId: WebChannelId, siteUrl?: string): string {
  const driver = getWebSiteDriver(siteId)
  const expectedHost = siteUrl ? new URL(siteUrl).hostname.toLowerCase().replace(/^www\./, '') : ''
  return `(() => {
    const host = (location.hostname || '').toLowerCase();
    const path = (location.pathname || '/').toLowerCase();
    const discover = (pats) => {
      const text = (document.body ? document.body.innerText : '') || '';
      return pats.filter((p) => text.includes(p));
    };
    const visibleEl = (el) => { const r = el.getBoundingClientRect(); return !el.closest('[hidden],[aria-hidden="true"]') && r.width > 0 && r.height > 0; };
    const hasPw = [...document.querySelectorAll('input[type="password"]')].some(visibleEl);
    const hasEditor = [...document.querySelectorAll('textarea, [contenteditable="true"]')].some(visibleEl);
    const domain = ${JSON.stringify(expectedHost)};
    const flowAlias = ${siteId === 'flow'} && (host === 'flow.google.com' || host.endsWith('.flow.google.com'));
    if (domain && !flowAlias && host !== domain && !host.endsWith('.' + domain)) {
      const auth = /^(?:accounts\\.google\\.com|auth\\.openai\\.com|sso\\.x\\.ai|open\\.weixin\\.qq\\.com|xui\\.ptlogin2\\.qq\\.com)$/.test(host);
      return JSON.stringify({ loggedIn: false, status: auth ? 'logged-out' : 'unknown', reason: auth ? '正在登录' : '当前页面不属于这个网页渠道' });
    }
    ${WEB_CAPTCHA_CHECK}
    if (hasVisibleCaptchaChallenge()) return JSON.stringify({loggedIn:false,status:'needs-verify',reason:'网页正在等待人机验证'});
    const probe = () => {
      ${driver.probe}
    };
    const result = probe();
    const identity = result.loggedIn ? ${webAccountIdentityExpression(siteId)} : null;
    const status = result.loggedIn ? 'logged-in' : result.status || (hasPw || /尚未登录|登录页|正在登录/.test(result.reason || '') ? 'logged-out' : 'unknown');
    return JSON.stringify({ ...result, identity, status });
  })()`
}

export function parseWebChannelProbe(raw: string): WebChannelProbeResult {
  const parsed = JSON.parse(raw) as Record<string, unknown>
  const status = parsed.status
  const identity = parseWebAccountIdentity(parsed.identity)
  const discoveredModels = Array.isArray(parsed.discoveredModels)
    ? parsed.discoveredModels.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : undefined
  return {
    loggedIn: Boolean(parsed.loggedIn),
    ...(status === 'logged-in' || status === 'logged-out' || status === 'unknown' || status === 'needs-verify' ? { status } : {}),
    ...(identity ? { identity } : {}),
    ...(typeof parsed.reason === 'string' && parsed.reason.trim() ? { reason: parsed.reason.trim() } : {}),
    ...(discoveredModels?.length ? { discoveredModels } : {}),
  }
}

export {
  buildWebChannelRunScript,
  webChannelWindowId,
  type WebChannelInputImage,
  type WebChannelRunPayload,
} from './webChannelRunScript'
