/**
 * Gemini 与腾讯元宝网页生图结果的「原图提取」运行时片段。
 *
 * 严格遵守原生可信输入：绝不使用 dispatchEvent( / execCommand / 合成 .click()，
 * 所有悬停、点击、按键与下载接管均走 window.__qhBridge + CDP 原生能力。
 */

/** 卡片原生下载 + 灯箱回退公共模板：Gemini 与 ChatGPT 共用（纯原生可信输入）。 */
const CARD_DOWNLOAD_RESOLVE_TEMPLATE = String.raw`async (img, orig) => {
  if (typeof BRIDGE_MODE !== 'string' || BRIDGE_MODE !== 'bridge' || typeof tDownloadArm !== 'function') return null;
  const metaOf = (el) => [el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('data-tooltip'), normText(el)].filter(Boolean).join(' ');
  const findDownloadBtn = (scope) => {
    if (!scope) return null;
    const btns = [...scope.querySelectorAll('button, [role="button"], a')].filter(visible);
    return btns.find((b) => /__PRIMARY__/i.test(metaOf(b)))
      || btns.find((b) => /__FALLBACK__/i.test(metaOf(b)))
      || null;
  };
  const takeViaBtn = async (btn) => {
    try {
      await tDownloadArm();
      await tClick(btn);
      const token = await tDownloadTake(35000);
      return token ? { nativeFile: token, url: orig, dataUrl: '', mime: 'image/png' } : null;
    } catch { return null; }
  };
  try { await tMove(img); await sleep(300); } catch {}
  let cardBtn = null;
  let card = img.parentElement;
  for (let i = 0; i < 6 && card && card !== document.body; i += 1) {
    if ([...card.querySelectorAll('img')].filter((el) => (el.naturalWidth || 0) >= 256).length > 1) break;
    if (card.getBoundingClientRect().width > window.innerWidth * 0.85) break;
    cardBtn = findDownloadBtn(card);
    if (cardBtn) break;
    card = card.parentElement;
  }
  if (cardBtn) {
    const dl = await takeViaBtn(cardBtn);
    if (dl) return dl;
  }
  const viewerSel = '[role="dialog"], [class*="lightbox" i], [class*="preview" i], [class*="viewer" i], [class*="overlay" i]';
  const beforeViewers = new Set([...document.querySelectorAll(viewerSel)].filter(visible));
  const findViewer = () => [...document.querySelectorAll(viewerSel)]
    .find((el) => !beforeViewers.has(el) && visible(el) && el.getBoundingClientRect().width >= 160 && findDownloadBtn(el)) || null;
  let opened = false;
  try {
    await tClick(img);
    await sleep(500);
    const viewer = findViewer();
    if (viewer) {
      opened = true;
      const viewerBtn = findDownloadBtn(viewer);
      if (viewerBtn) {
        const dl = await takeViaBtn(viewerBtn);
        if (dl) return dl;
      }
    }
  } catch { /* 回落通用提取 */ } finally {
    if (opened) {
      const viewer = findViewer();
      const closeBtn = viewer && [...viewer.querySelectorAll('button, [role="button"]')].filter(visible)
        .find((b) => /关闭|close|返回|back/i.test(metaOf(b)));
      if (closeBtn) { try { await tClick(closeBtn); } catch {} }
      else { try { await tEscape(); } catch {} }
      await sleep(250);
    }
  }
  return null;
}`

const buildCardDownloadResolveJs = (primaryRe: string, fallbackRe: string): string =>
  CARD_DOWNLOAD_RESOLVE_TEMPLATE.replace('__PRIMARY__', () => primaryRe).replace('__FALLBACK__', () => fallbackRe)

/** Gemini：优先悬停结果卡片点击「下载完整尺寸的图片」，找不到时点开灯箱点击下载并自动关闭。 */
export const GEMINI_RESOLVE_IMAGE_ASSET_JS = buildCardDownloadResolveJs(
  String.raw`下载完整尺寸|download\s*full\s*size|下载原图|download\s*original`,
  String.raw`下载图片|download\s*image|^(?:下载|download)$`,
)

/** ChatGPT：优先悬停/预览卡片点击「下载此图像 / Download this image」原生接管下载原图。 */
export const CHATGPT_RESOLVE_IMAGE_ASSET_JS = buildCardDownloadResolveJs(
  String.raw`下载此图像|下载图片|download\s*this\s*image|download\s*image`,
  String.raw`^(?:下载|download)$`,
)

/** 腾讯元宝：聊天卡片默认为 480×270 缩略图，依次走卡片下载按钮、放大灯箱提取原图与无签名参数剥离。 */
export const YUANBAO_RESOLVE_IMAGE_ASSET_JS = String.raw`async (img, _orig, rawUrl) => {
  const src = rawUrl || img.currentSrc || img.src || '';
  const hasBridge = typeof BRIDGE_MODE === 'string' && BRIDGE_MODE === 'bridge';
  const metaOf = (el) => [el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('data-tooltip'), String(el.className || ''), normText(el)].filter(Boolean).join(' ');
  const tryNativeDownload = async (trigger, fallbackUrl, waitMs) => {
    if (!hasBridge || typeof tDownloadArm !== 'function' || !trigger) return null;
    await tDownloadArm();
    await tClick(trigger);
    await sleep(350);
    const popMenu = [...document.querySelectorAll('[role="menu"], [role="listbox"], .t-popup__content, .yb-dropdown, [class*="popover" i]')].filter(visible);
    for (const menu of popMenu) {
      const opt = [...menu.querySelectorAll('button, [role="button"], [role^="menuitem"], [role="option"], li')]
        .filter(visible)
        .find((el) => /无水印|下载原图|原图|下载图片|download\s*original/i.test(metaOf(el)));
      if (opt) { await tClick(opt); break; }
    }
    const token = await tDownloadTake(waitMs);
    return token ? { nativeFile: token, url: fallbackUrl, dataUrl: '', mime: 'image/png' } : null;
  };
  if (hasBridge) {
    try { await tMove(img); await sleep(350); } catch {}
    const imgRect = img.getBoundingClientRect();
    let cardBtn = null;
    let card = img.parentElement;
    for (let i = 0; i < 5 && card && card !== document.body; i += 1) {
      if ([...card.querySelectorAll('img')].filter((el) => (el.naturalWidth || 0) >= 256).length > 1) break;
      if (card.getBoundingClientRect().width > window.innerWidth * 0.85) break;
      const btns = [...card.querySelectorAll('button, [role="button"], a, [class*="download" i], [class*="save" i], [aria-label*="下载"], [title*="下载"]')].filter(visible);
      cardBtn = btns.find((b) => /下载|保存|download|save/i.test(metaOf(b)))
        || btns.find((b) => {
          const r = b.getBoundingClientRect();
          return r.width >= 14 && r.width <= 56 && r.height >= 14 && r.height <= 56
            && r.right <= imgRect.right + 16 && r.bottom <= imgRect.bottom + 16
            && r.left >= imgRect.left + imgRect.width * 0.5 && r.top >= imgRect.top + imgRect.height * 0.5
            && !/关闭|close|删除|delete|赞|踩/i.test(metaOf(b));
        })
        || null;
      if (cardBtn) break;
      card = card.parentElement;
    }
    if (cardBtn) {
      try { const dl = await tryNativeDownload(cardBtn, src, 20000); if (dl) return dl; } catch {}
    }
    const beforeImgs = new Set([...document.querySelectorAll('img')]);
    const thumbMax = Math.max(img.naturalWidth || 0, img.naturalHeight || 0);
    const viewerSel = '[role="dialog"], .t-image-viewer, [class*="image-viewer" i], [class*="viewer" i], [class*="preview" i], [class*="lightbox" i], [class*="modal" i]';
    const beforeViewers = new Set([...document.querySelectorAll(viewerSel)].filter(visible));
    const findViewerState = () => {
      for (const box of document.querySelectorAll(viewerSel)) {
        if (beforeViewers.has(box) || !visible(box) || box.contains(img)) continue;
        const br = box.getBoundingClientRect();
        if (br.width < 160 || br.height < 60) continue;
        const imgs = [...box.querySelectorAll('img')].filter(visible).sort((a, b) => (b.naturalWidth || 0) - (a.naturalWidth || 0));
        if (imgs.length) return { scope: box, img: imgs[0] };
      }
      const extraImg = [...document.querySelectorAll('img')].find((el) => {
        if (beforeImgs.has(el) || !visible(el) || !el.complete || !el.naturalWidth) return false;
        const u = el.currentSrc || el.src || '';
        return Math.max(el.naturalWidth, el.naturalHeight) > thumbMax || (u && u !== src);
      });
      return extraImg ? { scope: extraImg.closest(viewerSel) || extraImg.parentElement || document.body, img: extraImg } : null;
    };
    const closeViewer = async (scope) => {
      const root = scope || document;
      const closeBtn = [...root.querySelectorAll('[aria-label*="关闭"], [title*="关闭"], .t-image-viewer__modal-close-bt, [class*="close" i], button, [role="button"]')]
        .filter(visible)
        .find((el) => el.matches('.t-image-viewer__modal-close-bt, [aria-label*="关闭"], [title*="关闭"]') || /关闭|close/i.test(metaOf(el)));
      if (closeBtn) { try { await tClick(closeBtn); } catch {} }
      else { try { await tEscape(); } catch {} }
      await sleep(250);
      if (findViewerState()) { try { await tEscape(); } catch {} await sleep(200); }
    };
    let opened = false;
    let viewerScope = null;
    try {
      await tClick(img);
      let st = null;
      for (let i = 0; i < 4; i += 1) { await sleep(150); st = findViewerState(); if (st) break; }
      if (!st) {
        await tClick(img);
        for (let i = 0; i < 4; i += 1) { await sleep(150); st = findViewerState(); if (st) break; }
      }
      if (st) {
        opened = true;
        viewerScope = st.scope;
        let sameWait = 0;
        let viewerImg = st.img;
        for (let i = 0; i < 20; i += 1) {
          const cur = findViewerState();
          if (cur) { viewerScope = cur.scope; viewerImg = cur.img; }
          if (viewerImg && viewerImg.complete && viewerImg.naturalWidth > 0) {
            if (Math.max(viewerImg.naturalWidth, viewerImg.naturalHeight) <= thumbMax && sameWait < 2) { sameWait += 1; await sleep(300); continue; }
            break;
          }
          await sleep(300);
        }
        const viewerSrc = (viewerImg && (viewerImg.currentSrc || viewerImg.src)) || '';
        const viewerDlBtn = viewerScope && [...viewerScope.querySelectorAll('button, [role="button"], a, [class*="download" i], .t-image-viewer__modal-icon')]
          .filter(visible)
          .find((el) => /下载|保存|download|save/i.test(metaOf(el)));
        if (viewerDlBtn) {
          try { const dl = await tryNativeDownload(viewerDlBtn, viewerSrc || src, 25000); if (dl) return dl; } catch {}
        }
        if (viewerImg && viewerImg.complete && viewerImg.naturalWidth > 0) {
          const viewerMax = Math.max(viewerImg.naturalWidth || 0, viewerImg.naturalHeight || 0);
          if (viewerMax > thumbMax || (viewerSrc && viewerSrc !== src)) {
            const media = await toDataUrl(viewerSrc, viewerImg);
            if (media?.dataUrl || /^https?:[/]{2}/i.test(viewerSrc)) {
              return { url: viewerSrc, dataUrl: media?.dataUrl || '', mime: media?.mime || 'image/png', width: viewerImg.naturalWidth || undefined, height: viewerImg.naturalHeight || undefined };
            }
          }
        }
      }
    } catch { /* 回落无签名原图或默认采集 */ } finally {
      if (opened) await closeViewer(viewerScope);
    }
  }
  if (/imageMogr2|imageView2/i.test(src) && !/q-signature=|q-sign-algorithm=|sign=/i.test(src)) {
    const cleanUrl = src.replace(/[?&](?:imageMogr2|imageView2)[^&]*/gi, '').replace(/[?]+&/, '?').replace(/[?&]$/, '');
    if (cleanUrl && cleanUrl !== src) {
      const media = await toDataUrl(cleanUrl, null);
      if (media?.dataUrl) return { url: cleanUrl, dataUrl: media.dataUrl, mime: media.mime || 'image/png' };
    }
  }
  return null;
}`

/** Grok：等待渐进式去噪/加载状态完全消失且像素与地址连续稳定后，再取回最终清晰原图。 */
export const GROK_RESOLVE_IMAGE_ASSET_JS = String.raw`async (img, orig) => {
  const turnScope = img.closest('[id^="response-"], [data-testid="assistant-message"], div.message-bubble') || img.parentElement;
  const initList = turnScope ? [...turnScope.querySelectorAll('img')].filter((el) => (el.naturalWidth || 0) >= 256) : [];
  const imgIdx = Math.max(0, initList.indexOf(img));
  const locateImg = () => {
    if (!turnScope || !turnScope.isConnected) return img;
    const list = [...turnScope.querySelectorAll('img')].filter((el) => (el.naturalWidth || 0) >= 256);
    return list[imgIdx] || list[list.length - 1] || img;
  };
  const isLoading = (el) => {
    if (!el || !el.isConnected || !el.complete || el.naturalWidth < 256 || el.naturalHeight < 256 || chatBusy()) return true;
    const st = window.getComputedStyle(el);
    if (parseFloat(st.opacity || '1') < 0.98 || (st.filter && st.filter !== 'none' && /blur/i.test(st.filter))) return true;
    let p = el.parentElement;
    for (let i = 0; i < 4 && p && p !== document.body; i += 1) {
      const pr = p.getBoundingClientRect();
      if (pr.height > 950) break;
      if (p.querySelector('[role="progressbar"], [aria-busy="true"], [class*="animate-pulse"], [class*="shimmer" i], [class*="loading" i], [class*="spinner" i]')) return true;
      if (/生成中|绘制中|正在生成|Generating|Creating/i.test(p.innerText || '')) return true;
      if (p === turnScope) break;
      p = p.parentElement;
    }
    return false;
  };
  const pixelSig = (el) => {
    const u = el.currentSrc || el.src || '';
    let hash = '';
    try {
      const c = document.createElement('canvas'); c.width = 16; c.height = 16;
      const cx = c.getContext('2d', { willReadFrequently: true });
      if (cx) {
        cx.drawImage(el, 0, 0, 16, 16);
        const d = cx.getImageData(0, 0, 16, 16).data;
        let h = 0;
        for (let i = 0; i < d.length; i += 8) h = (h * 31 + d[i] + d[i + 1] + d[i + 2]) >>> 0;
        hash = String(h);
      }
    } catch {}
    return u + '|' + (el.naturalWidth || 0) + 'x' + (el.naturalHeight || 0) + '|' + hash;
  };
  let lastSig = '';
  let stable = 0;
  for (let i = 0; i < 40; i += 1) {
    const cur = locateImg();
    if (isLoading(cur)) { stable = 0; lastSig = ''; await sleep(500); continue; }
    const sig = pixelSig(cur);
    if (sig === lastSig) stable += 1; else { lastSig = sig; stable = 1; }
    const needStable = /^(?:data|blob):/i.test(cur.currentSrc || cur.src || '') ? 8 : 5;
    if (stable >= needStable) break;
    await sleep(500);
  }
  const finalImg = locateImg();
  if (isLoading(finalImg)) return null;
  const finalSrc = upgradeImageUrl(finalImg.currentSrc || finalImg.src || orig) || orig;
  const media = await toDataUrl(finalSrc, finalImg);
  if (media?.dataUrl || /^https?:[/]{2}/i.test(finalSrc)) {
    return { url: finalSrc, dataUrl: media?.dataUrl || '', mime: media?.mime || 'image/png', width: finalImg.naturalWidth || undefined, height: finalImg.naturalHeight || undefined };
  }
  return null;
}`
