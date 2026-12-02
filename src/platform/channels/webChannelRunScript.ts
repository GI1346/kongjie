import type { WebChannelCapability, WebChannelId } from '../../domain/shared/webChannels'
import type { FlowCardRef } from './webChannelFlowRefs'
import { buildBridgeRuntime, type WebChannelBridgeMode } from './webChannelBridge'
import { WEB_CHANNEL_DOM_HELPERS } from './webChannelDomHelpers'
import { WEB_CHANNEL_LEGACY_HELPERS } from './webChannelLegacyHelpers'
import { WEB_CHANNEL_MEDIA_HELPERS } from './webChannelMediaHelpers'
import { getWebSiteDriver } from './webSites'
import type { DailyPage } from './webChannelDailyRun'
import { buildDailySessionRuntime } from './webSites/dailySession'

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
  indexUrl?: string
  dailyName?: string
  dailyAccount?: string
  dailyPage?: DailyPage
  background?: string
  ratio?: string
  resolution?: string
  size?: string
  count?: number
  thinkingLevel?: string
  quality?: string
  deepThinking?: boolean
  smartSearch?: boolean
  answerMode?: string
  videoMode?: string
  durationSec?: number
  forceNewWebSession?: boolean
  inputs: WebChannelInputImage[]
  timeoutMs: number
  bridgeMode?: WebChannelBridgeMode
}

export function webChannelWindowId(siteId: WebChannelId): string {
  return `web-channel-${siteId}`
}

/** Inject the common page flow and the current site driver into one project-browser tab. */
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
      ${buildDailySessionRuntime(payload.siteId)}
      if (hasVisibleCaptchaChallenge()) {
        complete({ status: 'needs-verify', message: '网页触发人机校验，请在项目浏览器标签页完成验证' });
        return;
      }
      const early = await site.prepare(cfg);
      if (early) { complete(early); return; }
      const transition = await prepareDailySession();
      if (transition) { complete(transition); return; }
      let editor = await site.findEditor(cfg);
      if (!editor) { complete({ status: 'needs-auth', message: '未检测到网页输入框，请确认已登录并进入创作界面' }); return; }
      const hasInputs = Array.isArray(cfg.inputs) && cfg.inputs.length > 0;
      const uploadFirst = hasInputs && typeof site.prepareUpload === 'function';
      if (uploadFirst) {
        editor = (await site.findEditor(cfg)) || editor;
        await site.prepareUpload?.(cfg, editor);
        await site.attachInputs(editor, cfg.inputs, cfg, inputRefs);
      }
      await site.applyConfig(cfg, editor);
      if (hasInputs && !uploadFirst) {
        editor = (await site.findEditor(cfg)) || editor;
        await site.attachInputs(editor, cfg.inputs, cfg, inputRefs);
      }
      if (site.afterInputs) await site.afterInputs(cfg);
      const snap = site.snapshot(cfg);
      editor = (await site.findEditor(cfg)) || editor;
      const ctx = { editor, submitInfo: null, submittedAt: 0, sawActivity: false, deadline: 0 };
      ctx.submitInfo = await site.submit(editor, cfg.prompt, cfg);
      recordDailySession();
      ctx.submittedAt = Date.now();
      ctx.deadline = Date.now() + Math.max(20000, Number(cfg.timeoutMs) || 120000);
      while (Date.now() < ctx.deadline) {
        await sleep(750);
        recordDailySession();
        if (document.querySelector('input[type="password"]') || hasVisibleCaptchaChallenge()) {
          complete({ status: 'needs-verify', message: '网页请求期间弹出登录或人机验证，请在项目浏览器中完成' });
          return;
        }
        const failed = site.failure(snap, cfg, ctx);
        if (failed) { complete(failed); return; }
        const out = await site.collect(cfg, snap, ctx);
        if (out) { await completeDailyResult(out); return; }
      }
      const late = await site.onTimeout(cfg, snap, ctx);
      if (late) { await completeDailyResult(late); return; }
      const s = ctx.submitInfo || {};
      const diag = typeof site.diag === 'function' ? '，' + site.diag(snap) : '';
      complete({ status: 'error', message: '等待网页生成结果超时（已点：' + s.btn + '，RES=' + countPerfReqsSince(s.perfBefore) + diag + '）' });
    } catch (err) {
      const status = err && err.qhStatus ? err.qhStatus : 'error';
      complete({ status, message: String(err && err.message ? err.message : err) });
    }
  })();`
}
