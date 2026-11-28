/**
 * 注入目标网页端执行脚本的 DOM 交互与下载拦截辅助模块（从 webChannelScripts 拆出以严控模块行数）。
 *
 * 绝不绕过登录墙或验证码：遇到未登录或人机验证弹窗时立刻中止并交给用户窗口处理。
 */
export const WEB_CHANNEL_DOM_HELPERS = `
  const blobUrls = new Map();
  const capturedDownloads = [];
  const origCreateObjectURL = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (obj) => {
    const u = origCreateObjectURL(obj);
    if (obj instanceof Blob) blobUrls.set(u, obj);
    return u;
  };
  let netPostCount = 0;
  let lastNetStatus = 0;
  const origFetch = window.fetch.bind(window);
  window.fetch = async (...args) => {
    const [req, init] = args;
    const method = String((init && init.method) || (req && typeof req === 'object' && req.method) || 'GET').toUpperCase();
    if (method === 'POST') netPostCount += 1;
    const resp = await origFetch(...args);
    if (method === 'POST') lastNetStatus = resp.status;
    return resp;
  };
  const origXhrOpen = XMLHttpRequest.prototype.open;
  const origXhrSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, ...rest) { this.__qhMethod = String(method || 'GET').toUpperCase(); return origXhrOpen.call(this, method, ...rest); };
  XMLHttpRequest.prototype.send = function (...args) { if (this.__qhMethod === 'POST') netPostCount += 1; return origXhrSend.apply(this, args); };
  let captureDownloads = false;
  const origAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (...args) {
    if (captureDownloads && (this.hasAttribute('download') || (this.href && (this.href.startsWith('blob:') || /download|storage[.]googleapis|googleusercontent|byteimg/i.test(this.href))))) {
      capturedDownloads.push({ href: this.href || '', download: this.download || '' });
      return;
    }
    return origAnchorClick.apply(this, args);
  };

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

  const hasVisibleCaptchaChallenge = () => {
    const els = document.querySelectorAll('iframe[src*="captcha"], iframe[src*="turnstile"], iframe[src*="recaptcha"], iframe[src*="hcaptcha"], [id*="captcha"]');
    for (const el of els) {
      if (el.closest('.grecaptcha-badge, [class*="grecaptcha-badge"]')) continue;
      const src = (el.getAttribute('src') || '').toLowerCase();
      // Google Flow 常驻不可见 reCAPTCHA v3/Enterprise anchor iframe，仅可见的 bframe 交互挑战弹窗才算人机校验
      if (src.includes('recaptcha') && !src.includes('bframe')) continue;
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity || '1') < 0.5) continue;
      const r = el.getBoundingClientRect();
      if (r.width >= 180 && r.height >= 120) return true;
    }
    return false;
  };

  const isFinishedResultImage = (img, seenImgs) => {
    if (!img || img.closest('nav, header, aside, footer, [role="dialog"], [role="tooltip"], [class*="modal"], [class*="popover"], [class*="banner"], [class*="guide"], [class*="drag"]')) return false;
    const u = img.currentSrc || img.src || '';
    if (!u || seenImgs.has(u)) return false;
    if (/^data:image[/]svg|[.]svg([?]|#|$)/i.test(u)) return false;
    if (u.startsWith('data:image/') && u.length < 4096) return false;
    if (!u.startsWith('data:') && !u.startsWith('blob:')) {
      const pathOnly = u.split('?')[0] || u;
      if (/(?:^|[/._-])(avatar|favicon|placeholder|skeleton|loading|icon|logo|banner|guide|empty|onboarding|download|upload)(?:[/._-]|$)|web-cdn|[/]static[/]/i.test(pathOnly)) return false;
    }
    if (!img.complete || img.naturalWidth < 512 || img.naturalHeight < 512) return false;
    const r = img.getBoundingClientRect();
    if (r.width < 120 || r.height < 120) return false;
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
      const cached = blobUrls.get(url);
      if (cached) {
        if (cached.type === 'image/svg+xml' || (cached.size > 0 && cached.size < 6000 && !cached.type.includes('gif') && !cached.type.startsWith('video/'))) return null;
        const dataUrl = await blobToDataUrl(cached);
        return dataUrl ? { dataUrl, mime: cached.type || '' } : null;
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
  const clickText = (selector, patterns, minTop = 0) => {
    const list = [...document.querySelectorAll(selector)].filter((el) => visible(el) && el.getBoundingClientRect().top >= minTop);
    for (const pat of patterns) {
      const re = pat instanceof RegExp ? pat : new RegExp('^' + escRe(pat) + '$', 'i');
      const hit = list.find((el) => re.test(normText(el)));
      if (hit) { hit.click(); return hit; }
    }
    for (const pat of patterns) {
      const re = pat instanceof RegExp ? pat : new RegExp(escRe(pat), 'i');
      const hit = list.find((el) => re.test(normText(el)));
      if (hit) { hit.click(); return hit; }
    }
    return null;
  };

  const setRangeInput = (val) => {
    const sliders = [...document.querySelectorAll('input[type="range"]')].filter(visible);
    const slider = sliders[sliders.length - 1];
    if (!slider) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    if (setter) setter.call(slider, String(val)); else slider.value = String(val);
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };

  const pickEditor = () => [...document.querySelectorAll('textarea, div[contenteditable="true"], [role="textbox"][contenteditable="true"]')].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 80 && r.height > 18;
  }).sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top)[0] || null;

  const ensureFlowProjectEditor = async () => {
    let ed = pickEditor();
    if (ed) return ed;
    const card = [...document.querySelectorAll('a[href*="/project/"], [role="link"]')].find(visible);
    if (card) card.click();
    else clickText('button, [role="button"]', [/新建项目|新项目|New project|Create project|Get started/i]);
    for (let i = 0; i < 20; i += 1) { await sleep(400); ed = pickEditor(); if (ed) return ed; }
    return null;
  };

  const applyFlowConfig = async (cfg) => {
    const minTop = Math.floor(window.innerHeight * 0.42);
    const summary = [...document.querySelectorAll('button, [role="button"]')].filter((el) => visible(el) && el.getBoundingClientRect().top >= minTop).find((el) => {
      const t = normText(el);
      return cfg.kind === 'video' ? /视频|Video|360p|720p/i.test(t) : /图片|Image|Nano Banana|x[1-4]/i.test(t);
    });
    if (summary) { summary.click(); await sleep(350); }
    if (cfg.kind === 'image') {
      clickText('button, [role="tab"], [role="radio"]', ['图片', 'Image'], minTop);
      await sleep(220);
      if (cfg.modelLabel) {
        if (!clickText('button, [role="radio"], [role="option"], label, div[tabindex]', [cfg.modelLabel])) {
          const dd = [...document.querySelectorAll('button, [role="combobox"]')].filter(visible).find((el) => /Nano Banana|模型/i.test(normText(el)));
          if (dd) { dd.click(); await sleep(250); clickText('[role="option"], [role="menuitem"], button, li', [cfg.modelLabel]); }
        }
        await sleep(220);
      }
      if (cfg.ratio) { clickText('button, [role="radio"], label', [cfg.ratio]); await sleep(120); }
      if (cfg.count) { clickText('button, [role="radio"]', ['x' + cfg.count, String(cfg.count)]); await sleep(120); }
      if (cfg.modelId === 'nano-banana-2.1' && cfg.thinkingLevel) {
        const map = { low: ['低', 'Low'], medium: ['中', 'Medium'], high: ['高', 'High'] };
        clickText('button, [role="radio"]', map[cfg.thinkingLevel] || ['高', 'High']);
        await sleep(120);
      }
    } else if (cfg.kind === 'video') {
      clickText('button, [role="tab"]', ['视频', 'Video'], minTop);
      await sleep(220);
      if (cfg.videoMode) { clickText('button, [role="tab"], [role="radio"]', cfg.videoMode === 'frames' ? ['帧', 'Frames'] : ['素材', 'Ingredients']); await sleep(180); }
      if (cfg.ratio) { clickText('button, [role="radio"]', [cfg.ratio]); await sleep(120); }
      if (cfg.modelLabel) {
        const dd = [...document.querySelectorAll('button, [role="combobox"]')].filter(visible).find((el) => /Omni|Veo/i.test(normText(el)));
        if (dd) { dd.click(); await sleep(220); }
        clickText('[role="option"], [role="menuitem"], button, li, div[tabindex]', [cfg.modelLabel]);
        await sleep(220);
      }
      clickText('button, [role="radio"]', [cfg.size === '360p' ? '360p' : '720p']);
      await sleep(120);
      if (cfg.durationSec && !setRangeInput(cfg.durationSec)) {
        clickText('button, [role="radio"]', [cfg.durationSec + ' 秒', cfg.durationSec + '秒', cfg.durationSec + 's']);
      }
      if (cfg.count) { clickText('button, [role="radio"]', ['x' + cfg.count]); await sleep(120); }
    }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
    await sleep(180);
    if (summary && (summary.getAttribute('aria-expanded') === 'true' || summary.getAttribute('data-state') === 'open')) { summary.click(); await sleep(180); }
    if (document.querySelector('[data-radix-popper-content-wrapper]')) {
      const bg = document.elementFromPoint(12, 12);
      if (bg && bg !== summary) bg.click();
      await sleep(160);
    }
    const ed = pickEditor();
    if (ed) ed.focus();
    await sleep(150);
  };

  const triggerFlowDownload = async (mediaEl, tierValue, fallbackMime) => {
    const tierKey = tierValue === '270p-gif' ? '270p' : tierValue;
    const card = mediaEl.closest('[data-testid], article, figure, section, div') || mediaEl.parentElement;
    captureDownloads = true;
    capturedDownloads.length = 0;
    try {
      const btns = card ? [...card.querySelectorAll('button, [role="button"]')].filter(visible) : [];
      const more = btns.find((b) => /下载|download|more|更多|⋯|⋮/i.test((b.getAttribute('aria-label') || '') + ' ' + normText(b))) || btns[btns.length - 1];
      if (more) { more.click(); await sleep(350); }
      clickText('[role="menuitem"], button', ['下载', 'Download']);
      await sleep(300);
      const opt = [...document.querySelectorAll('[role="menuitem"], [role="option"], button, li, div[tabindex]')].filter(visible).find((el) => new RegExp('\\\\b' + escRe(tierKey) + '\\\\b', 'i').test(normText(el)));
      if (!opt) throw new Error('未能打开 Google Flow 的 ' + tierValue + ' 下载菜单，请在弹窗页面确认界面布局');
      if (/升级|Upgrade/i.test(normText(opt)) || opt.getAttribute('aria-disabled') === 'true' || opt.disabled) {
        throw new Error('当前 Google Flow 账号未解锁 ' + tierValue + ' 高清重塑下载（需升级会员），请切换至 2K / 720p 或 1K');
      }
      opt.click();
      const dlDeadline = Date.now() + 90000;
      while (Date.now() < dlDeadline) {
        if (capturedDownloads.length > 0) {
          const item = capturedDownloads[capturedDownloads.length - 1];
          const media = await toDataUrl(item.href);
          if (media && media.dataUrl) return { url: item.href, dataUrl: media.dataUrl, mime: media.mime || fallbackMime };
        }
        await sleep(500);
      }
      throw new Error('等待 Google Flow ' + tierValue + ' 重塑下载超时');
    } finally { captureDownloads = false; }
  };

  const findDoubaoChip = (re) => [...document.querySelectorAll('button, [role="button"], div[tabindex], span')].filter((el) => visible(el) && el.getBoundingClientRect().top > window.innerHeight * 0.35 && normText(el).length < 40).find((el) => re.test(normText(el))) || null;

  const applyDoubaoConfig = async (cfg) => {
    if (cfg.kind === 'chat') {
      const chip = findDoubaoChip(/^(图片生成|图像生成|视频生成)\\s*[×x]?$/i);
      const closeIcon = chip && chip.querySelector('svg, button');
      if (closeIcon) { closeIcon.dispatchEvent(new MouseEvent('click', { bubbles: true })); await sleep(200); }
      const thinkBtn = [...document.querySelectorAll('button, [role="switch"]')].filter(visible).find((b) => /深度思考|Think/i.test(normText(b)));
      if (thinkBtn) {
        const wantOn = cfg.modelId === 'chat-thinking';
        const isOn = thinkBtn.getAttribute('aria-checked') === 'true' || thinkBtn.getAttribute('aria-pressed') === 'true' || /active|checked|selected/i.test(thinkBtn.className || '');
        if (wantOn !== isOn) { thinkBtn.click(); await sleep(200); }
      }
      return;
    }
    const modeRe = cfg.kind === 'video' ? /视频生成|做视频|Seedance/i : /图片生成|图像生成|帮我画|Seedream/i;
    if (!findDoubaoChip(/^模型/)) {
      if (!clickText('button, [role="button"], [role="menuitem"], span, div[tabindex]', [modeRe])) {
        const plus = findDoubaoChip(/^\\+$|^添加$/);
        if (plus) { plus.click(); await sleep(250); clickText('button, [role="menuitem"], li, div', [modeRe]); }
      }
      for (let i = 0; i < 10; i += 1) { await sleep(250); if (findDoubaoChip(/^模型/) || findDoubaoChip(/^比例/)) break; }
    }
    if (cfg.modelLabel) {
      const modelChip = findDoubaoChip(/^模型/);
      if (modelChip) {
        modelChip.click();
        await sleep(320);
        const candidates = [...document.querySelectorAll('[role="option"], [role="menuitem"], li, button, div')].filter((el) => visible(el) && normText(el).length < 60 && el.getBoundingClientRect().height <= 80);
        const hit = candidates.find((el) => new RegExp('^' + escRe(cfg.modelLabel) + '(\\\\s|$|·|升)').test(normText(el)));
        if (hit) {
          if (/升级/.test(normText(hit)) && !normText(hit).includes('Seedream 5.5')) {
            throw new Error('当前豆包账号未解锁 ' + cfg.modelLabel + '（需升级会员），请改选 Seedream 5.5 / 5.0 Flash');
          }
          hit.click();
          await sleep(250);
        }
      }
    }
    if (cfg.ratio) {
      const ratioChip = findDoubaoChip(/^比例/);
      if (ratioChip) {
        ratioChip.click();
        await sleep(320);
        const tile = [...document.querySelectorAll('[role="option"], button, div')].filter((el) => visible(el) && el.getBoundingClientRect().height <= 90).find((el) => normText(el) === cfg.ratio);
        if (tile) { tile.click(); await sleep(220); }
      }
    }
    if (cfg.kind === 'video' && cfg.durationSec) {
      clickText('button, [role="option"]', [cfg.durationSec + '秒', cfg.durationSec + 's']);
      await sleep(150);
    }
  };

  const fillAndSubmitPrompt = async (editor, promptText) => {
    const readVal = () => (editor.tagName === 'TEXTAREA' ? editor.value : normText(editor));
    editor.focus();
    if (editor.tagName === 'TEXTAREA') {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) setter.call(editor, promptText); else editor.value = promptText;
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      editor.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (readVal() !== promptText) {
      const sel = window.getSelection();
      if (sel) { const r = document.createRange(); r.selectNodeContents(editor); sel.removeAllRanges(); sel.addRange(r); }
      document.execCommand('selectAll', false);
      document.execCommand('delete', false);
      let ok = document.execCommand('insertText', false, promptText) && readVal().includes(promptText.slice(0, Math.min(6, promptText.length)));
      if (!ok) {
        try {
          const dt = new DataTransfer(); dt.setData('text/plain', promptText);
          editor.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
          await sleep(120);
          ok = readVal().includes(promptText.slice(0, Math.min(6, promptText.length)));
        } catch { ok = false; }
      }
      if (!ok) {
        editor.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, data: promptText, inputType: 'insertText' }));
        editor.textContent = promptText;
        editor.dispatchEvent(new InputEvent('input', { bubbles: true, data: promptText, inputType: 'insertText' }));
      }
    }
    await sleep(360);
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
      return /^(模型|比例|图片生成|视频生成|深度思考|[+]|×|x|add|close|clear)$/i.test(t)
        || /upload|attach|voice|mic|clear|close|remove|delete|settings|tune|filter|enhance|magic|新建项目|创建工具|语音|上传|清除|关闭|设置|优化|Nano Banana|Omni|Veo/i.test(m);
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
      const exact = ok.filter((b) => /arrow_forward|arrow_upward|^(send|submit|generate|create|发送|生成|创作|创建|提交)$/i.test(metaOf(b))).sort(byRightDesc);
      return exact[0] || ok.sort(byRightDesc)[0] || null;
    };
    const allNear = [...new Set([...scopeBtns, ...rowBtns])];
    const diagBtns = allNear.slice(-8).map((b) => (metaOf(b) || b.tagName) + (b.disabled ? '[dis]' : '') + (b.getAttribute('role') === 'switch' ? '[sw]' : '')).join(' | ');
    const perfLen = () => (performance && performance.getEntriesByType) ? performance.getEntriesByType('resource').length : 0;
    const sendBtn = pickSubmit(scopeBtns) || pickSubmit(rowBtns);
    if (!sendBtn) {
      const form = editor.closest('form');
      if (form && typeof form.requestSubmit === 'function') { form.requestSubmit(); return { btn: 'form.requestSubmit', diagBtns, postBefore: netPostCount, perfBefore: perfLen(), nativeClicked: false, nativeErr: '', topHit: 'form' }; }
      throw new Error('未找到可点击的网页发送按钮（vis=' + document.visibilityState + '，按钮：' + (diagBtns || '无') + '）');
    }
    sendBtn.scrollIntoView({ block: 'center', inline: 'center' });
    const r0 = sendBtn.getBoundingClientRect();
    const cx = Math.round(r0.left + r0.width / 2), cy = Math.round(r0.top + r0.height / 2);
    let hitEl = document.elementFromPoint(cx, cy);
    if (hitEl && !sendBtn.contains(hitEl) && !hitEl.contains(sendBtn)) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
      const bg = document.elementFromPoint(12, 12); if (bg) bg.click();
      await sleep(220); hitEl = document.elementFromPoint(cx, cy);
    }
    const topHit = hitEl ? (sendBtn.contains(hitEl) || hitEl.contains(sendBtn) ? 'self' : (hitEl.tagName + (hitEl.getAttribute('role') ? '[' + hitEl.getAttribute('role') + ']' : ''))) : 'none';
    const postBefore = netPostCount, perfBefore = perfLen();
    const hasNewReq = () => (performance && performance.getEntriesByType) ? performance.getEntriesByType('resource').slice(perfBefore).some((e) => e.initiatorType === 'fetch' || e.initiatorType === 'xmlhttprequest') : false;
    const sendNative = async (reqObj) => {
      window.__qhNativeClickDone = false; window.__qhNativeClickErr = ''; window.__qhNeedClick = JSON.stringify(reqObj);
      const waitEnd = Date.now() + 1400;
      while (!window.__qhNativeClickDone && Date.now() < waitEnd) await sleep(80);
      return Boolean(window.__qhNativeClickDone && !window.__qhNativeClickErr);
    };
    const nativeClicked = await sendNative({ kind: 'click', x: cx, y: cy });
    if (nativeClicked) await sleep(550);
    if (nativeClicked && netPostCount === postBefore && !hasNewReq() && readVal().includes(promptText)) {
      editor.focus(); await sleep(120); await sendNative({ kind: 'enter' }); await sleep(450);
    }
    if (!nativeClicked || (netPostCount === postBefore && !hasNewReq() && readVal().includes(promptText))) {
      for (const [Ctor, t, extra] of [[PointerEvent, 'pointerdown', { pointerId: 1 }], [MouseEvent, 'mousedown', {}], [PointerEvent, 'pointerup', { pointerId: 1 }], [MouseEvent, 'mouseup', {}]]) {
        sendBtn.dispatchEvent(new Ctor(t, { bubbles: true, cancelable: true, ...extra }));
      }
      sendBtn.click();
      await sleep(450);
      if (netPostCount === postBefore && !hasNewReq() && readVal().includes(promptText)) {
        editor.focus();
        for (const type of ['keydown', 'keypress', 'keyup']) editor.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      }
    }
    return { btn: metaOf(sendBtn) || sendBtn.tagName, diagBtns, postBefore, perfBefore, nativeClicked, nativeErr: String(window.__qhNativeClickErr || ''), topHit };
  };
`
