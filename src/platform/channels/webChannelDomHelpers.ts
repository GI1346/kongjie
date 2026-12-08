/**
 * 注入目标网页端执行脚本的通用 DOM 辅助片段（各站点驱动共用；站点专属逻辑在 `webSites/*`）。
 *
 * 依赖同一 IIFE 里先拼入的 `sleep` 与桥接运行时（`nativeCall / tClick`，见 webChannelBridge）。
 * 绝不绕过登录墙或验证码：遇到未登录或人机验证弹窗时立刻中止并交给用户窗口处理。
 */
export const WEB_CAPTCHA_CHECK = `
  const hasVisibleCaptchaChallenge = () => {
    const els = document.querySelectorAll('iframe[src*="captcha"], iframe[src*="turnstile"], iframe[src*="recaptcha"], iframe[src*="hcaptcha"], [id*="captcha"]');
    for (const el of els) {
      if (el.closest('.grecaptcha-badge, [class*="grecaptcha-badge"]')) continue;
      const src = (el.getAttribute('src') || '').toLowerCase();
      if (src.includes('recaptcha') && !src.includes('bframe')) continue;
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity || '1') < 0.5) continue;
      const r = el.getBoundingClientRect();
      if (r.width >= 180 && r.height >= 120) return true;
    }
    return false;
  };
`

import { WEB_SUBMIT_GATE } from './webSubmitGate'

export const WEB_CHANNEL_DOM_HELPERS = `
  ${WEB_SUBMIT_GATE}
  const perfLen = () => (performance && performance.getEntriesByType) ? performance.getEntriesByType('resource').length : 0;
  const countPerfReqsSince = (since) => (performance && performance.getEntriesByType)
    ? performance.getEntriesByType('resource').slice(since || 0).filter((e) => e.initiatorType === 'fetch' || e.initiatorType === 'xmlhttprequest').length
    : 0;
  const blobToDataUrl = (blob) => new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => resolve('');
    r.readAsDataURL(blob);
  });

  const fetchAsDataUrl = async (url, credentials) => {
    try {
      const resp = credentials ? await fetch(url, { credentials }) : await fetch(url);
      if (!resp.ok) return null;
      const blob = await resp.blob();
      if (blob.type === 'image/svg+xml' || (blob.size > 0 && blob.size < 6000 && !blob.type.includes('gif') && !blob.type.startsWith('video/'))) return null;
      const dataUrl = await blobToDataUrl(blob);
      return dataUrl ? { dataUrl, mime: blob.type || '' } : null;
    } catch { return null; }
  };

  const isCanvasBlank = (imgEl) => {
    try {
      const c = document.createElement('canvas'); c.width = 32; c.height = 32;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) return false;
      ctx.drawImage(imgEl, 0, 0, 32, 32);
      const { data } = ctx.getImageData(0, 0, 32, 32);
      let firstR = -1, firstG = -1, firstB = -1, opaque = 0, varied = false;
      for (let i = 0; i < data.length; i += 16) {
        if (data[i + 3] < 10) continue;
        opaque += 1;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        if (firstR < 0) { firstR = r; firstG = g; firstB = b; }
        else if (Math.abs(r - firstR) > 3 || Math.abs(g - firstG) > 3 || Math.abs(b - firstB) > 3) { varied = true; break; }
      }
      return opaque === 0 || !varied;
    } catch { return false; }
  };

  ${WEB_CAPTCHA_CHECK}

  const isFinishedResultImage = (img, seenImgs, flowGallery) => {
    if (!img || img.closest('nav, header, aside, footer, [role="dialog"], [role="tooltip"], [class*="modal"], [class*="popover"], [class*="banner"], [class*="guide"], [class*="drag"]')) return false;
    const u = img.currentSrc || img.src || '';
    if (!u || seenImgs.has(u)) return false;
    if (/^data:image[/]svg|[.]svg([?]|#|$)/i.test(u)) return false;
    if (u.startsWith('data:image/') && u.length < 4096) return false;
    if (!u.startsWith('data:') && !u.startsWith('blob:')) {
      const pathOnly = u.split('?')[0] || u;
      if (/(?:^|[/._-])(avatar|favicon|placeholder|skeleton|loading|icon|logo|banner|guide|empty|onboarding|download|upload)(?:[/._-]|$)|web-cdn|[/]static[/]/i.test(pathOnly)) return false;
    }
    if (!img.complete) return false;
    if (flowGallery) {
      if (img.closest('[contenteditable], [role="menu"]')) return false;
      if (Math.max(img.naturalWidth, img.naturalHeight) < 512 || Math.min(img.naturalWidth, img.naturalHeight) < 96) return false;
    } else if (img.naturalWidth < 512 || img.naturalHeight < 512) return false;
    const r = img.getBoundingClientRect();
    if (flowGallery ? (Math.max(r.width, r.height) < 80 || Math.min(r.width, r.height) < 20) : (r.width < 120 || r.height < 120)) return false;
    const st = window.getComputedStyle(img);
    if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity || '1') < 0.85) return false;
    if (st.filter && st.filter !== 'none' && /blur/i.test(st.filter)) return false;
    let p = img.parentElement;
    for (let i = 0; i < 4 && p; i += 1) {
      const pr = p.getBoundingClientRect();
      if (pr.height > 0 && pr.height < 950 && /生成中|绘制中|创作中|排队中|正在生成|Generating|Creating/i.test(p.innerText || '')) {
        return false;
      }
      p = p.parentElement;
    }
    return !isCanvasBlank(img);
  };

  const toDataUrl = async (url, imgEl) => {
    try {
      if (!url) return null;
      if (imgEl && typeof imgEl.decode === 'function') await imgEl.decode().catch(() => {});
      if (url.startsWith('data:')) {
        if (/^data:image[/]svg/i.test(url) || url.length < 4096) return null;
        return { dataUrl: url, mime: '' };
      }
      const withCreds = await fetchAsDataUrl(url, 'include');
      if (withCreds) return withCreds;
      const noCreds = await fetchAsDataUrl(url, '');
      if (noCreds) return noCreds;
      if (imgEl && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0 && !isCanvasBlank(imgEl)) {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = imgEl.naturalWidth;
          canvas.height = imgEl.naturalHeight;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(imgEl, 0, 0);
            const dataUrl = canvas.toDataURL('image/png');
            if (dataUrl && dataUrl.startsWith('data:image/') && dataUrl.length >= 4096) return { dataUrl, mime: 'image/png' };
          }
        } catch { /* tainted canvas fallback ignored; caller falls back to url + Rust fetch */ }
      }
      return null;
    } catch { return null; }
  };

  const normText = (el) => ((el && el.textContent) || '').replace(/\\s+/g, ' ').trim();
  const visible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const escRe = (s) => String(s).replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
  const findText = (selector, patterns, minTop = 0, root = document) => {
    const list = [...root.querySelectorAll(selector)].filter((el) => visible(el) && el.getBoundingClientRect().top >= minTop);
    for (const pat of patterns) {
      const re = pat instanceof RegExp ? pat : new RegExp('^' + escRe(pat) + '$', 'i');
      const hit = list.find((el) => re.test(normText(el)));
      if (hit) return hit;
    }
    for (const pat of patterns) {
      const re = pat instanceof RegExp ? pat : new RegExp(escRe(pat), 'i');
      const hit = list.find((el) => re.test(normText(el)));
      if (hit) return hit;
    }
    return null;
  };
  /** 可信路径：找到后用原生点击。 */
  const tClickText = async (selector, patterns, minTop = 0, root = document) => {
    const hit = findText(selector, patterns, minTop, root);
    if (hit) await tClick(hit);
    return hit;
  };
  const pickFileInput = (root = document, multi = false) => {
    const all = [...root.querySelectorAll('input[type="file"]')];
    const isMulti = (i) => Boolean(i.multiple || i.hasAttribute?.('multiple'));
    const isImage = (i) => /image/i.test(i.accept || '');
    return all.find((i) => isMulti(i) && isImage(i)) || (multi && all.find(isMulti)) || all.find(isImage) || all[all.length - 1] || null;
  };
  const isOn = (el) => Boolean(el) && (el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-selected') === 'true' || el.getAttribute('data-state') === 'on' || el.getAttribute('data-state') === 'active' || el.getAttribute('data-state') === 'checked');
  const pickEditor = () => [...document.querySelectorAll('textarea, div[contenteditable="true"], [role="textbox"][contenteditable="true"]')].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 80 && r.height > 18;
  }).sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top)[0] || null;

  /** 在输入框附近找「发送 / 生成」按钮（排除模型 / 比例 / 上传 / 开关等），返回按钮与诊断串。 */
  const findSendButtonNear = (editor, extraIgnore) => {
    const edRect = editor.getBoundingClientRect();
    let container = editor.parentElement;
    for (let i = 0; i < 8 && container && container.parentElement; i += 1) {
      if (container.parentElement.getBoundingClientRect().height > 320) break;
      container = container.parentElement;
    }
    const isClickableBtn = (b) => visible(b) && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
    const metaOf = (b) => ((b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('title') || '') + ' ' + (b.getAttribute('data-testid') || '') + ' ' + normText(b)).trim();
    const isIgnoredBtn = (b) => {
      if (b.getAttribute('role') === 'switch' || b.hasAttribute('aria-checked')) return true;
      const t = normText(b); const m = metaOf(b);
      if (extraIgnore && extraIgnore.test(m)) return true;
      return /^(模型|比例|图片生成|视频生成|深度思考|对话|快速|专家|[+]|×|x|add|close|clear)$/i.test(t)
        || /upload|attach|voice|mic|clear|close|remove|delete|settings|tune|filter|enhance|magic|expand|fullscreen|新建项目|创建工具|语音|上传|清除|关闭|设置|优化|展开|放大|收起|全屏|Nano Banana|Omni|Veo/i.test(m);
    };
    const byRightDesc = (a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right;
    const scopeBtns = [...(container || document).querySelectorAll('button, [role="button"], input[type="submit"]')];
    const rowBtns = [...document.querySelectorAll('button, [role="button"], input[type="submit"]')].filter((b) => {
      if (!visible(b)) return false;
      const r = b.getBoundingClientRect();
      return r.left >= edRect.left - 40 && r.right <= edRect.right + 460 && r.top >= edRect.top - 70 && r.bottom <= edRect.bottom + 90;
    });
    const pickSubmit = (list) => {
      const ok = list.filter((b) => isClickableBtn(b) && !isIgnoredBtn(b));
      const exact = ok.filter((b) => /chat_input_send_button|flow-end-msg-send|arrow_forward|arrow_upward|^(send|submit|generate|create|发送|生成|创作|创建|提交)$/i.test(metaOf(b))).sort(byRightDesc);
      return exact[0] || ok.sort(byRightDesc)[0] || null;
    };
    const allNear = [...new Set([...scopeBtns, ...rowBtns])];
    const diagBtns = allNear.slice(-8).map((b) => (metaOf(b) || b.tagName) + (b.disabled ? '[dis]' : '') + (b.getAttribute('role') === 'switch' ? '[sw]' : '')).join(' | ');
    return { sendBtn: pickSubmit(scopeBtns) || pickSubmit(rowBtns), diagBtns, metaOf };
  };

`
