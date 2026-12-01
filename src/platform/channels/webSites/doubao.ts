import { DOUBAO_CONTROLS } from './doubaoControls'
import type { WebSiteDriver } from './types'

/** 豆包配置、发送与结果回收。 */
const DOUBAO_PROBE = `
  if (hasPw || path.includes('/login')) {
    return { loggedIn: false, reason: '豆包尚未登录，请先在项目浏览器中完成登录。' };
  }
  const loginBtn = [...document.querySelectorAll('button,[role="button"],a')].find((el) => visibleEl(el) && /^(登录|立即登录|登录\\/注册|注册\\/登录)$/.test((el.textContent || '').trim()));
  if (loginBtn) {
    return { loggedIn: false, reason: '豆包尚未登录，请先点击「在项目浏览器中打开」完成登录。' };
  }
  const discoveredModels = discover(['Seedream 5.5', 'Seedream 5.0 Pro', 'Seedream 5.0 Flash', 'Seedream 4.5', 'Seedream 4.0', 'Seedance 2.0']);
  return { loggedIn: hasEditor || Boolean(document.querySelector('[data-testid="chat_header_avatar_button"]')), discoveredModels };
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
  const replyMedia = '[data-testid="receive_message"], [data-message-author-role="assistant"]';
  const resultKey = img => {
    const clean = (img.currentSrc || img.src || '').split('?')[0];
    if (!clean) return '';
    const genPart = clean.split('/rc_gen_image/')[1];
    return (genPart ?? clean).split('~')[0];
  };
  const doubaoBusy = () => [...document.querySelectorAll('[data-testid="stop_button"], [aria-label*="停止生成"], [aria-label*="停止回答"]')].some(visible);
  const findDoubaoResultImages = snap => {
    const candidates = new Map();
    for (const img of document.querySelectorAll('img')) {
      const reply = img.closest(replyMedia);
      if (!reply || snap.replies.has(reply) || !isFinishedResultImage(img, snap.seenImgs, true)) continue;
      const url = img.currentSrc || img.src;
      if (/thumbnail|[~_-]thumb(?:[._-]|$)|[?&](?:w|width|resize)=/i.test(url)) continue;
      const key = resultKey(img);
      if (!key || snap.imageKeys.has(key)) continue;
      const previous = candidates.get(key);
      if (!previous || previous.naturalWidth < img.naturalWidth) candidates.set(key, img);
    }
    return [...candidates.values()];
  };
  const materializeDoubaoImages = async picked => {
    const assets = [];
    for (const img of picked) {
      const u = img.currentSrc || img.src || '';
      const media = await toDataUrl(u, img);
      if (media?.dataUrl || (u && /^https?:[/]{2}/i.test(u))) {
        assets.push({ url: u, dataUrl: media?.dataUrl || '', mime: media?.mime || 'image/png', width: img.naturalWidth || undefined, height: img.naturalHeight || undefined });
      }
    }
    return assets;
  };
  const collectImages = (cfg, snap, ctx) => {
    const images = findDoubaoResultImages(snap);
    const count = cfg.count || 1;
    const signature = images.map(i => i.currentSrc || i.src).join('|');
    if (signature && signature === ctx.imageSignature) ctx.imageStableTicks = (ctx.imageStableTicks || 0) + 1;
    else { ctx.imageSignature = signature; ctx.imageStableTicks = 0; }
    if (!images.length) return null;
    if (images.length >= count && ctx.imageStableTicks >= 1) return images.slice(0, count);
    if (!doubaoBusy() && ctx.imageStableTicks >= 6) return images;
    return null;
  };
  let confirmInputs;
  const site = {
    prepare: async () => null,
    prepareUpload: async cfg => { await chooseMode(cfg.kind); },
    findEditor: async () => {
      for (let i = 0; i < 100; i += 1) { const ed = pickEditor(); if (ed && !ed.disabled && !ed.readOnly) return ed; await sleep(300); }
      throw new Error('豆包页面准备阶段超时：未找到可编辑的输入框，请检查页面加载或登录状态');
    },
    applyConfig: async cfg => {
      await chooseMode(cfg.kind);
      await applyDoubaoConfig(cfg);
      await fillDoubaoPrompt(await site.findEditor(), cfg.prompt);
    },
    afterInputs: async cfg => {
      if (modeOf() !== cfg.kind) throw new Error('豆包挂图后模式发生变化，已停止发送');
      await applyDoubaoConfig(cfg);
    },
    attachInputs: async (editor, inputs) => { confirmInputs = await attachReferenceInputs(editor, inputs); },
    snapshot: () => ({ ...baseSnapshot(), replies: new Set(document.querySelectorAll(replyMedia)), imageKeys: new Set([...document.querySelectorAll('img')].map(resultKey).filter(Boolean)), replyCount: replyBodies().length }),
    submit: (editor, prompt, cfg) => submitDoubaoPrompt(
      editor,
      prompt,
      async () => {
        if (modeOf() !== cfg.kind) throw new Error('豆包发送前模式发生变化，已停止发送');
        await applyDoubaoConfig(cfg);
      },
      async () => {
        if (confirmInputs) return confirmInputs();
        if (chatAttachmentState(editor).images.length) throw new Error('豆包输入框中存在其他草稿图片');
        return true;
      },
    ),
    failure: () => null,
    collect: async (cfg, snap, ctx) => {
      const notSubmitted = checkSubmitted(cfg, ctx);
      if (notSubmitted) return notSubmitted;
      if (cfg.kind === 'video') {
        const target = [...document.querySelectorAll('video')].find(v => v.closest(replyMedia) && videoUrlOf(v) && !snap.seenVideos.has(videoUrlOf(v)));
        if (!target) return null;
        const u = videoUrlOf(target);
        const media = await toDataUrl(u);
        return { status: 'ok', assets: [{ url: u, dataUrl: media?.dataUrl || '', mime: media?.mime || 'video/mp4' }] };
      }
      if (cfg.kind === 'image') {
        const picked = collectImages(cfg, snap, ctx);
        if (!picked) return null;
        const assets = await materializeDoubaoImages(picked);
        return assets.length > 0 ? { status: 'ok', assets } : null;
      }
      return collectReply(cfg, snap, ctx);
    },
    onTimeout: async (cfg, snap) => {
      if (cfg.kind !== 'image') return null;
      const picked = findDoubaoResultImages(snap);
      if (!picked.length) return null;
      const assets = await materializeDoubaoImages(picked);
      return assets.length > 0 ? { status: 'ok', assets } : null;
    },
  };
`

export const DOUBAO_DRIVER: WebSiteDriver = {
  id: 'doubao',
  strictTrusted: false,
  legacyHelpers: true,
  probe: DOUBAO_PROBE,
  runtime: DOUBAO_RUNTIME,
}
