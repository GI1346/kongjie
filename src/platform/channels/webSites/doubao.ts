import { formatDoubaoImagePrompt } from '../../../domain/shared/webChannels'
import { DOUBAO_CONTROLS } from './doubaoControls'
import type { WebSiteDriver } from './types'

/** 豆包配置、发送与结果回收。 */
const DOUBAO_PROBE = `
  if (hasPw || path.includes('/login')) {
    return { loggedIn: false, reason: '豆包尚未登录，请先在项目浏览器中完成登录。' };
  }
  const loginBtn = [...document.querySelectorAll('button')].find((el) => /^(登录|立即登录|注册\\/登录)$/.test((el.textContent || '').trim()));
  if (loginBtn && !hasEditor) {
    return { loggedIn: false, reason: '豆包尚未登录，请先点击「在项目浏览器中打开」完成登录。' };
  }
  const discoveredModels = discover(['Seedream 5.5', 'Seedream 5.0 Pro', 'Seedream 5.0 Flash', 'Seedream 4.5', 'Seedream 4.0', 'Seedance 2.0']);
  return { loggedIn: hasEditor || text.length > 100, discoveredModels };
`

const DOUBAO_RUNTIME = `
  ${DOUBAO_CONTROLS}
  const replyBodies = () => {
    const selector = '.flow-markdown-body, .markdown-body, [class*="markdown-body"], [data-testid="message_text_content"], [data-testid="message-text-content"]';
    const excluded = 'button, [role="button"], [role="toolbar"], [data-testid="send_message"], [data-message-author-role="user"], [data-testid*="suggest"], [data-testid*="action"], [data-testid*="recommend"], aside, nav';
    return [...document.querySelectorAll(selector)].filter((el) => visible(el) && !el.closest(excluded) && !el.querySelector(selector));
  };
  const collectReply = (cfg, snap, ctx) => {
    const bodies = replyBodies();
    const last = bodies[bodies.length - 1];
    if (!last || bodies.length <= snap.replyCount) return null;
    const text = (last.innerText || last.textContent || '').trim();
    if (!text || text === cfg.prompt) return null;
    if (text !== ctx.lastChat) { ctx.lastChat = text; ctx.stableTicks = 0; }
    if ([...document.querySelectorAll('[data-testid="stop_button"], [aria-label*="停止生成"], [aria-label*="停止回答"]')].some(visible)) return null;
    ctx.stableTicks += 1;
    return ctx.stableTicks >= 4 ? { status: 'ok', text } : null;
  };
  let confirmInputs;
  const site = {
    prepare: async () => null,
    findEditor: async () => {
      for (let i = 0; i < 100; i += 1) { const ed = pickEditor(); if (ed && !ed.disabled && !ed.readOnly) return ed; await sleep(300); }
      throw new Error('豆包页面准备阶段超时：未找到可编辑的输入框，请检查页面加载或登录状态');
    },
    applyConfig: async cfg => {
      await chooseMode(cfg.kind);
      await fillDoubaoPrompt(await site.findEditor(), cfg.prompt);
    },
    afterInputs: async cfg => {
      if (modeOf() !== cfg.kind) throw new Error('豆包挂图后模式发生变化，已停止发送');
      await applyDoubaoConfig(cfg);
    },
    attachInputs: async (editor, inputs) => { confirmInputs = await attachReferenceInputs(editor, inputs); },
    snapshot: () => ({ ...baseSnapshot(), replyCount: replyBodies().length }),
    submit: (editor, prompt, cfg) => submitDoubaoPrompt(editor, prompt, async () => {
      if (confirmInputs) await confirmInputs();
      if (modeOf() !== cfg.kind) throw new Error('豆包发送前模式发生变化，已停止发送');
      if (cfg.kind !== 'chat') await applyDoubaoConfig(cfg);
    }),
    failure: () => null,
    collect: async (cfg, snap, ctx) => {
      const notSubmitted = checkSubmitted(cfg, ctx);
      if (notSubmitted) return notSubmitted;
      if (cfg.kind === 'video') {
        const target = collectNewVideo(snap);
        if (!target) return null;
        const u = videoUrlOf(target);
        const media = await toDataUrl(u);
        return { status: 'ok', assets: [{ url: u, dataUrl: media?.dataUrl || '', mime: media?.mime || 'video/mp4' }] };
      }
      if (cfg.kind === 'image') {
        const picked = collectStableImages(cfg, snap, ctx);
        if (!picked) return null;
        const assets = [];
        for (const img of picked) {
          const u = img.currentSrc || img.src || '';
          const media = await toDataUrl(u, img);
          if (media?.dataUrl || (u && /^https?:[/]{2}/i.test(u))) {
            assets.push({ url: u, dataUrl: media?.dataUrl || '', mime: media?.mime || 'image/png', width: img.naturalWidth || undefined, height: img.naturalHeight || undefined });
          }
        }
        return assets.length > 0 ? { status: 'ok', assets } : null;
      }
      return collectReply(cfg, snap, ctx);
    },
    onTimeout: () => null,
  };
`

export const DOUBAO_DRIVER: WebSiteDriver = {
  id: 'doubao',
  newChatUrl: 'https://www.doubao.com/chat/',
  strictTrusted: false,
  legacyHelpers: true,
  probe: DOUBAO_PROBE,
  runtime: DOUBAO_RUNTIME,
  formatPrompt: (kind, prompt, opts) => (kind === 'image' ? formatDoubaoImagePrompt(prompt, opts.count) : prompt),
}
