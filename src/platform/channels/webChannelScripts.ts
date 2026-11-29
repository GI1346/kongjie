import type { WebChannelCapability, WebChannelId } from '../../domain/shared/webChannels'
import type { FlowCardRef } from './webChannelFlowRefs'
import { WEB_CHANNEL_DOM_HELPERS } from './webChannelDomHelpers'
import { WEB_CHANNEL_MEDIA_HELPERS } from './webChannelMediaHelpers'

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
  ratio?: string
  resolution?: string
  size?: string
  count?: number
  thinkingLevel?: string
  videoMode?: string
  durationSec?: number
  inputs: WebChannelInputImage[]
  timeoutMs: number
}

export function webChannelWindowId(siteId: WebChannelId): string {
  return `web-channel-${siteId}`
}

/** 同步登录态与页内模型探测脚本：在不刷新页面的前提下读取当前状态与可用模型。 */
export function webChannelProbeScript(siteId: WebChannelId): string {
  return `(() => {
    const host = (location.hostname || '').toLowerCase();
    const path = (location.pathname || '/').toLowerCase();
    const text = (document.body ? document.body.innerText : '') || '';
    const hasPw = Boolean(document.querySelector('input[type="password"]'));
    const hasEditor = Boolean(document.querySelector('textarea, [contenteditable="true"]'));
    const discover = (pats) => pats.filter((p) => text.includes(p));
    if (${JSON.stringify(siteId)} === 'flow') {
      if (host.includes('accounts.google') || path.includes('servicelogin')) {
        return JSON.stringify({ loggedIn: false, reason: '当前停留在 Google 登录页，请先登录 Google 账号。' });
      }
      const signInBtn = [...document.querySelectorAll('a, button')].find((el) => /^(sign in|登录)$/i.test((el.textContent || '').trim()));
      if (signInBtn && !hasEditor) {
        return JSON.stringify({ loggedIn: false, reason: 'Google Flow 尚未登录，请点「在项目浏览器中打开」登录后重试。' });
      }
      const discoveredModels = discover(['Nano Banana Pro', 'Nano Banana 2 Lite', 'Nano Banana 2.1', 'Omni 1.2 Flash', 'Omni 1.1 Flash', 'Veo 3.1']);
      const loggedIn = !hasPw && (hasEditor || text.length > 80);
      return JSON.stringify({
        loggedIn,
        discoveredModels,
        ...(loggedIn && !hasEditor ? { reason: '已登录 Google Flow，请在打开的标签页进入或新建一个项目以便生图。' } : {}),
      });
    }
    if (hasPw || path.includes('/login')) {
      return JSON.stringify({ loggedIn: false, reason: '豆包尚未登录，请先在项目浏览器中完成登录。' });
    }
    const loginBtn = [...document.querySelectorAll('button')].find((el) => /^(登录|立即登录|注册\\/登录)$/.test((el.textContent || '').trim()));
    if (loginBtn && !hasEditor) {
      return JSON.stringify({ loggedIn: false, reason: '豆包尚未登录，请先点击「在项目浏览器中打开」完成登录。' });
    }
    const discoveredModels = discover(['Seedream 5.5', 'Seedream 5.0 Pro', 'Seedream 5.0 Flash', 'Seedream 4.5', 'Seedream 4.0', 'Seedance 2.0']);
    return JSON.stringify({ loggedIn: hasEditor || text.length > 100, discoveredModels });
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
 * 注入常驻 WebView 的异步执行脚本（最终将结果写入 `window.__qhWebAsync = JSON.stringify(...)`）。
 * 绝不尝试任何验证码/人机校验绕过：遇到登录墙或校验弹窗立即停止并上报 `needs-auth` / `needs-verify`。
 */
export function buildWebChannelRunScript(payload: WebChannelRunPayload): string {
  const serialized = JSON.stringify(payload)
  return `(async () => {
    const cfg = ${serialized};
    const finish = (obj) => { window.__qhWebAsync = JSON.stringify(obj); };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    try {
      const host = (location.hostname || '').toLowerCase();
      const path = (location.pathname || '/').toLowerCase();
      if (host.includes('accounts.google') || path.includes('servicelogin') || path.includes('/login') || document.querySelector('input[type="password"]')) {
        finish({ status: 'needs-auth', message: '网页渠道尚未登录，请在项目浏览器标签页完成登录' });
        return;
      }
      ${WEB_CHANNEL_DOM_HELPERS}
      ${WEB_CHANNEL_MEDIA_HELPERS}
      if (hasVisibleCaptchaChallenge()) {
        finish({ status: 'needs-verify', message: '网页触发人机校验，请在项目浏览器标签页完成验证' });
        return;
      }
      let editor = cfg.siteId === 'flow' ? await ensureFlowProjectEditor(cfg.preferredProjectUrl) : null;
      if (!editor) {
        for (let i = 0; i < 20; i += 1) { editor = pickEditor(); if (editor) break; await sleep(300); }
      }
      if (!editor) { finish({ status: 'needs-auth', message: '未检测到网页输入框，请确认已登录并进入创作界面' }); return; }

      if (cfg.siteId === 'flow') await applyFlowConfig(cfg);
      else if (cfg.siteId === 'doubao') await applyDoubaoConfig(cfg);

      if (Array.isArray(cfg.inputs) && cfg.inputs.length > 0) {
        editor = pickEditor() || editor;
        await attachReferenceInputs(editor, cfg.inputs, cfg.siteId);
      }

      const wantCount = Math.max(1, Math.min(4, Number(cfg.count) || 1));
      const seenImgs = new Set([...document.querySelectorAll('img')].map((i) => i.currentSrc || i.src).filter(Boolean));
      const seenVideos = new Set([...document.querySelectorAll('video, video source')].map((v) => v.currentSrc || v.src).filter(Boolean));
      const seenTexts = new Set([...document.querySelectorAll('[data-testid*="message"], article, .markdown-body')].map((n) => (n.textContent || '').trim()).filter(Boolean));
      const seenFailCount = cfg.siteId === 'flow' ? listFlowFailCards().length : 0;

      editor = pickEditor() || editor;
      const submitInfo = await fillAndSubmitPrompt(editor, cfg.prompt);
      const submittedAt = Date.now();
      let sawActivity = false;

      const deadline = Date.now() + Math.max(20000, Number(cfg.timeoutMs) || 120000);
      let lastChat = '';
      let stableTicks = 0;
      let firstImgAt = 0;
      const imgStableTicks = new Map();
      while (Date.now() < deadline) {
        await sleep(750);
        if (document.querySelector('input[type="password"]') || hasVisibleCaptchaChallenge()) {
          finish({ status: 'needs-verify', message: '网页请求期间弹出登录或人机验证，请在项目浏览器中完成' });
          return;
        }
        if (cfg.siteId === 'flow') {
          const curFails = listFlowFailCards();
          if (curFails.length > seenFailCount) {
            const needsRefresh = /异常活动|unusual activity|扩展程序|cookie|会话|session/i.test(curFails[0] || '');
            finish({
              status: needsRefresh ? 'needs-verify' : 'error',
              message: needsRefresh
                ? 'Google Flow 提示异常活动或 Cookie/会话需刷新（本次不计费），请在项目浏览器刷新页面或重新登录后重试'
                : 'Google Flow 本次生成失败（不计费），请在项目浏览器标签页查看详情后重试',
            });
            return;
          }
        }
        const curEdText = editor.tagName === 'TEXTAREA' ? editor.value : normText(editor);
        const newReqCount = countPerfReqsSince(submitInfo.perfBefore);
        if (newReqCount > 0 || !curEdText.includes(cfg.prompt.slice(0, Math.min(6, cfg.prompt.length)))) {
          sawActivity = true;
        }
        if (!sawActivity && Date.now() - submittedAt > 12000) {
          finish({
            status: 'error',
            message: '网页未触发提交（vis=' + document.visibilityState + '，native=' + submitInfo.nativeClicked + (submitInfo.nativeErr ? '[' + submitInfo.nativeErr + ']' : '') + '，top=' + submitInfo.topHit + '，已点：' + submitInfo.btn + '，RES=' + newReqCount + '，候选：' + (submitInfo.diagBtns || '无') + '）',
          });
          return;
        }
        if (cfg.kind === 'video') {
          const vids = [...document.querySelectorAll('video')].filter((v) => {
            const u = v.currentSrc || (v.querySelector('source') && v.querySelector('source').src) || '';
            return u && !seenVideos.has(u);
          });
          if (vids.length > 0) {
            const target = vids[vids.length - 1];
            const u = target.currentSrc || (target.querySelector('source') && target.querySelector('source').src) || '';
            if (cfg.siteId === 'flow' && (cfg.size === '1080p' || cfg.size === '4K' || cfg.size === '270p-gif')) {
              const dl = await triggerFlowDownload(target, cfg.size, cfg.size === '270p-gif' ? 'image/gif' : 'video/mp4');
              finish({ status: 'ok', assets: [dl] });
              return;
            }
            const media = await toDataUrl(u);
            finish({ status: 'ok', assets: [{ url: u, dataUrl: media?.dataUrl || '', mime: media?.mime || 'video/mp4' }] });
            return;
          }
        } else if (cfg.kind === 'image') {
          const readyImgs = [...document.querySelectorAll('img')].filter((img) => isFinishedResultImage(img, seenImgs));
          const readyKeys = new Set();
          const stableImgs = [];
          for (const img of readyImgs) {
            const key = img.currentSrc || img.src || '';
            readyKeys.add(key);
            const ticks = (imgStableTicks.get(key) || 0) + 1;
            imgStableTicks.set(key, ticks);
            if (ticks >= 2) stableImgs.push(img);
          }
          for (const k of [...imgStableTicks.keys()]) {
            if (!readyKeys.has(k)) imgStableTicks.delete(k);
          }
          if (stableImgs.length > 0 && !firstImgAt) firstImgAt = Date.now();
          const settledMulti = stableImgs.length > 0 && firstImgAt > 0 && (Date.now() - firstImgAt >= 6000 || Date.now() > deadline - 12000);
          if (stableImgs.length >= wantCount || settledMulti) {
            if (stableImgs.length >= wantCount) await sleep(400);
            const finalImgs = [...document.querySelectorAll('img')].filter((img) => isFinishedResultImage(img, seenImgs));
            const picked = (finalImgs.length >= stableImgs.length ? finalImgs : stableImgs).slice(-wantCount);
            const assets = [];
            const needsFlowUpscale = cfg.siteId === 'flow' && (cfg.resolution === '2K' || cfg.resolution === '4K');
            const galleryImgs = cfg.siteId === 'flow' ? listFlowGalleryImages() : [];
            const projectUrl = cfg.siteId === 'flow' && /[/]project[/]/i.test(location.pathname || '') ? location.href : undefined;
            for (const img of picked) {
              const cardUrl = img.currentSrc || img.src || '';
              const domIdx = galleryImgs.indexOf(img);
              const fromEndIndex = domIdx >= 0 ? (galleryImgs.length - 1 - domIdx) : undefined;
              const flowMeta = {
                ...(cardUrl ? { cardUrl } : {}),
                ...(projectUrl ? { projectUrl } : {}),
                ...(fromEndIndex !== undefined ? { fromEndIndex } : {}),
              };
              if (needsFlowUpscale) {
                const dl = await triggerFlowDownload(img, cfg.resolution, 'image/png');
                assets.push({ ...dl, ...flowMeta });
              } else {
                const u = cardUrl;
                const media = await toDataUrl(u, img);
                if (media?.dataUrl || (u && /^https?:[/]{2}/i.test(u))) {
                  assets.push({ url: u, ...flowMeta, dataUrl: media?.dataUrl || '', mime: media?.mime || 'image/png', width: img.naturalWidth || undefined, height: img.naturalHeight || undefined });
                }
              }
            }
            if (assets.length > 0) {
              finish({ status: 'ok', assets });
              return;
            }
          }
        } else {
          const blocks = [...document.querySelectorAll('[data-testid*="message"], article, .markdown-body')].map((n) => (n.textContent || '').trim()).filter((t) => t && !seenTexts.has(t));
          const candidate = blocks[blocks.length - 1] || '';
          if (candidate && candidate !== cfg.prompt) {
            if (candidate === lastChat) stableTicks += 1;
            else { lastChat = candidate; stableTicks = 0; }
            if (stableTicks >= 3) { finish({ status: 'ok', text: candidate }); return; }
          }
        }
      }
      if (cfg.kind === 'chat' && lastChat) { finish({ status: 'ok', text: lastChat }); return; }
      finish({ status: 'error', message: '等待网页生成结果超时（已点：' + submitInfo.btn + '，RES=' + countPerfReqsSince(submitInfo.perfBefore) + '）' });
    } catch (err) {
      finish({ status: 'error', message: String(err && err.message ? err.message : err) });
    }
  })();`
}
