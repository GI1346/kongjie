import type { WebChannelCapability, WebChannelId } from '../../domain/shared/webChannels'
import type { FlowCardRef } from './webChannelFlowRefs'
import { buildBridgeRuntime, type WebChannelBridgeMode } from './webChannelBridge'
import { WEB_CHANNEL_DOM_HELPERS } from './webChannelDomHelpers'
import { WEB_CHANNEL_LEGACY_HELPERS } from './webChannelLegacyHelpers'
import { WEB_CHANNEL_MEDIA_HELPERS } from './webChannelMediaHelpers'
import { getWebSiteDriver } from './webSites'

export interface WebChannelProbeResult {
  loggedIn: boolean
  reason?: string
  discoveredModels?: string[]
}

export interface WebChannelInputImage {
  name: string
  mime: string
  base64: string
  flowCardUrl?: string
  flowRef?: FlowCardRef
}

export interface WebChannelRunPayload {
  siteId: WebChannelId
  kind: WebChannelCapability
  modelId: string
  modelLabel: string
  prompt: string
  preferredProjectUrl?: string
  background?: string
  ratio?: string
  resolution?: string
  size?: string
  count?: number
  thinkingLevel?: string
  videoMode?: string
  durationSec?: number
  inputs: WebChannelInputImage[]
  timeoutMs: number
  /** 结果回写方式：项目浏览器标签页 = bridge（默认，带原生可信输入）；老 Agent 隐藏窗口 = legacy */
  bridgeMode?: WebChannelBridgeMode
}

export function webChannelWindowId(siteId: WebChannelId): string {
  return `web-channel-${siteId}`
}

/** 同步登录态与页内模型探测脚本：在不刷新页面的前提下读取当前状态与可用模型（站点规则见 `webSites/*`）。 */
export function webChannelProbeScript(siteId: WebChannelId): string {
  const driver = getWebSiteDriver(siteId)
  return `(() => {
    const host = (location.hostname || '').toLowerCase();
    const path = (location.pathname || '/').toLowerCase();
    const text = (document.body ? document.body.innerText : '') || '';
    const hasPw = Boolean(document.querySelector('input[type="password"]'));
    const hasEditor = Boolean(document.querySelector('textarea, [contenteditable="true"]'));
    const discover = (pats) => pats.filter((p) => text.includes(p));
    const visibleEl = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const probe = () => {
      ${driver.probe}
    };
    return JSON.stringify(probe());
  })()`
}

export function parseWebChannelProbe(raw: string): WebChannelProbeResult {
  const parsed = JSON.parse(raw) as Record<string, unknown>
  const discoveredModels = Array.isArray(parsed.discoveredModels)
    ? parsed.discoveredModels.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : undefined
  return {
    loggedIn: Boolean(parsed.loggedIn),
    ...(typeof parsed.reason === 'string' && parsed.reason.trim() ? { reason: parsed.reason.trim() } : {}),
    ...(discoveredModels?.length ? { discoveredModels } : {}),
  }
}

/**
 * 注入项目浏览器标签页的异步执行脚本：通用流程 + 站点驱动（`webSites/*`）。
 * 结果写回不可枚举的 `window.__qhBridge.result`（老 Agent 窗口写 `window.__qhWebAsync`）。
 * 绝不尝试任何验证码/人机校验绕过：遇到登录墙或校验弹窗立即停止并上报 `needs-auth` / `needs-verify`。
 */
export function buildWebChannelRunScript(payload: WebChannelRunPayload): string {
  const driver = getWebSiteDriver(payload.siteId)
  const { bridgeMode = 'bridge', ...cfg } = payload
  return `(async () => {
    const cfg = ${JSON.stringify(cfg)};
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    ${buildBridgeRuntime({ mode: bridgeMode, strict: driver.strictTrusted })}
    const inputRefs = [];
    const complete = (obj) => finish(inputRefs.length ? { ...obj, inputRefs } : obj);
    try {
      const host = (location.hostname || '').toLowerCase();
      const path = (location.pathname || '/').toLowerCase();
      if (host.includes('accounts.google') || path.includes('servicelogin') || path.includes('/login') || document.querySelector('input[type="password"]')) {
        complete({ status: 'needs-auth', message: '网页渠道尚未登录，请在项目浏览器标签页完成登录' });
        return;
      }
      ${WEB_CHANNEL_DOM_HELPERS}
      ${WEB_CHANNEL_MEDIA_HELPERS}
      ${driver.legacyHelpers && !driver.strictTrusted ? WEB_CHANNEL_LEGACY_HELPERS : ''}
      ${driver.runtime}
      if (hasVisibleCaptchaChallenge()) {
        complete({ status: 'needs-verify', message: '网页触发人机校验，请在项目浏览器标签页完成验证' });
        return;
      }
      const early = await site.prepare(cfg);
      if (early) { complete(early); return; }
      let editor = await site.findEditor(cfg);
      if (!editor) { complete({ status: 'needs-auth', message: '未检测到网页输入框，请确认已登录并进入创作界面' }); return; }
      await site.applyConfig(cfg, editor);
      if (Array.isArray(cfg.inputs) && cfg.inputs.length > 0) {
        editor = (await site.findEditor(cfg)) || editor;
        await site.attachInputs(editor, cfg.inputs, cfg, inputRefs);
      }
      if (site.afterInputs) await site.afterInputs(cfg);
      const snap = site.snapshot(cfg);
      editor = (await site.findEditor(cfg)) || editor;
      const ctx = { editor, submitInfo: null, submittedAt: 0, sawActivity: false, deadline: 0 };
      ctx.submitInfo = await site.submit(editor, cfg.prompt, cfg);
      ctx.submittedAt = Date.now();
      ctx.deadline = Date.now() + Math.max(20000, Number(cfg.timeoutMs) || 120000);
      while (Date.now() < ctx.deadline) {
        await sleep(750);
        if (document.querySelector('input[type="password"]') || hasVisibleCaptchaChallenge()) {
          complete({ status: 'needs-verify', message: '网页请求期间弹出登录或人机验证，请在项目浏览器中完成' });
          return;
        }
        const failed = site.failure(snap, cfg, ctx);
        if (failed) { complete(failed); return; }
        const out = await site.collect(cfg, snap, ctx);
        if (out) { complete(out); return; }
      }
      const late = site.onTimeout(cfg, snap, ctx);
      if (late) { complete(late); return; }
      const s = ctx.submitInfo || {};
      complete({ status: 'error', message: '等待网页生成结果超时（已点：' + s.btn + '，RES=' + countPerfReqsSince(s.perfBefore) + '）' });
    } catch (err) {
      const status = err && err.qhStatus ? err.qhStatus : 'error';
      complete({ status, message: String(err && err.message ? err.message : err) });
    }
  })();`
}
