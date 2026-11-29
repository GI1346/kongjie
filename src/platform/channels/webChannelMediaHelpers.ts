/**
 * 网页渠道注入脚本的原生可信交互、参考图上传与 Google Flow 高清重塑下载辅助片段。
 *
 * 与 `WEB_CHANNEL_DOM_HELPERS` 拼入同一 IIFE 作用域：复用 `sleep / visible / normText / escRe / toDataUrl /
 * blobToDataUrl / blobSeq / capturedDownloads / setCaptureDownloads / netPostCount`。
 */
export const WEB_CHANNEL_MEDIA_HELPERS = `
  const sendNativeInput = async (reqObj) => {
    window.__qhNativeClickDone = false;
    window.__qhNativeClickErr = '';
    window.__qhNeedClick = JSON.stringify(reqObj);
    const waitEnd = Date.now() + 1600;
    while (!window.__qhNativeClickDone && Date.now() < waitEnd) await sleep(80);
    return Boolean(window.__qhNativeClickDone && !window.__qhNativeClickErr);
  };

  const centerOf = (el) => {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  };

  const nativeHoverEl = async (el) => {
    if (!el || !visible(el)) return false;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const { x, y } = centerOf(el);
    const ok = await sendNativeInput({ kind: 'move', x, y });
    el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, clientX: x, clientY: y }));
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: x, clientY: y }));
    el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false, clientX: x, clientY: y }));
    return ok;
  };

  const nativeClickEl = async (el) => {
    if (!el || !visible(el)) return false;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const { x, y } = centerOf(el);
    const ok = await sendNativeInput({ kind: 'click', x, y });
    if (!ok) {
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1 }));
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 1 }));
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      el.click();
    }
    return ok;
  };

  const openFlowCardMenu = async (mediaEl) => {
    await nativeHoverEl(mediaEl);
    await sleep(260);
    let card = mediaEl.parentElement;
    let more = null;
    for (let i = 0; i < 6 && card && card !== document.body; i += 1) {
      const cr = card.getBoundingClientRect();
      if (cr.width > window.innerWidth * 0.85 && cr.height > window.innerHeight * 0.85) break;
      const btns = [...card.querySelectorAll('button, [role="button"]')].filter(visible);
      more = btns.find((b) => /more_vert|更多|more|下载|download|⋯|⋮/i.test(((b.getAttribute('aria-label') || '') + ' ' + normText(b)).trim()));
      if (more) break;
      card = card.parentElement;
    }
    if (!more && card) {
      const btns = [...card.querySelectorAll('button, [role="button"]')].filter(visible);
      more = btns[btns.length - 1] || null;
    }
    if (!more) return false;
    await nativeClickEl(more);
    await sleep(380);
    return true;
  };

  const listFlowGalleryImages = () => [...document.querySelectorAll('img')].filter((img) => {
    if (!visible(img) || img.closest('[contenteditable], [role="menu"], [role="dialog"]')) return false;
    const r = img.getBoundingClientRect();
    return r.width >= 80 && r.height >= 80;
  });

  const findFlowCardMedia = (ref) => {
    if (!ref) return null;
    const refUrl = typeof ref === 'string' ? ref : String(ref.cardUrl || '');
    const stripQuery = (u) => (u && u.startsWith('http') ? u.split('?')[0].split('#')[0] : '');
    const pathKey = stripQuery(refUrl);
    const uuidMatch = refUrl.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    const uuidToken = uuidMatch ? uuidMatch[0].toLowerCase() : '';
    const imgs = listFlowGalleryImages();
    if (refUrl) {
      const exact = imgs.find((i) => (i.currentSrc || i.src) === refUrl);
      if (exact) return exact;
      if (pathKey && pathKey.length > 20) {
        const byPath = imgs.find((i) => stripQuery(i.currentSrc || i.src || '') === pathKey);
        if (byPath) return byPath;
      }
      if (uuidToken) {
        const byUuid = imgs.find((i) => (i.currentSrc || i.src || '').toLowerCase().includes(uuidToken));
        if (byUuid) return byUuid;
      }
    }
    if (typeof ref === 'object' && typeof ref.fromEndIndex === 'number' && ref.fromEndIndex >= 0) {
      const idx = imgs.length - 1 - ref.fromEndIndex;
      if (idx >= 0 && idx < imgs.length) return imgs[idx];
    }
    return null;
  };

  const attachFlowCardToPrompt = async (scope, snapCount, ref) => {
    const mediaEl = findFlowCardMedia(ref);
    if (!mediaEl) return false;
    const before = snapCount();
    if (!(await openFlowCardMenu(mediaEl))) return false;
    const item = [...document.querySelectorAll('[role="menuitem"], [role="option"], button, li')]
      .filter((el) => visible(el) && normText(el).length > 0 && normText(el).length < 32 && /添加到提示|Add to prompt|Use as ingredient|用作素材/i.test(normText(el)))
      .sort((a, b) => normText(a).length - normText(b).length)[0] || null;
    if (!item) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
      await sleep(180);
      return false;
    }
    await nativeClickEl(item);
    const end = Date.now() + 1800;
    while (Date.now() < end) {
      if (snapCount() > before || !visible(item)) break;
      await sleep(180);
    }
    await sleep(320);
    return snapCount() > before;
  };

  const attachReferenceInputs = async (editor, inputs, siteId) => {
    if (!Array.isArray(inputs) || inputs.length === 0) return;
    let composer = editor.parentElement;
    for (let i = 0; i < 8 && composer && composer.parentElement; i += 1) {
      if (composer.parentElement.getBoundingClientRect().height > 320) break;
      composer = composer.parentElement;
    }
    const scope = composer || document.body;
    const snapCount = () => scope.querySelectorAll('img, canvas, [data-testid*="attachment"], [data-testid*="asset"], [aria-label*="移除"], [aria-label*="Remove"], [aria-label*="删除"]').length;
    const toUpload = [];
    if (siteId === 'flow') {
      for (const item of inputs) {
        const ref = item.flowRef || (item.flowCardUrl ? { cardUrl: item.flowCardUrl } : null);
        if (ref && await attachFlowCardToPrompt(scope, snapCount, ref)) continue;
        toUpload.push(item);
      }
    } else {
      toUpload.push(...inputs);
    }
    if (toUpload.length === 0) return;
    const makeDt = () => {
      const dt = new DataTransfer();
      for (const item of toUpload) {
        const bin = atob(item.base64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
        dt.items.add(new File([arr], item.name || 'ref.png', { type: item.mime || 'image/png' }));
      }
      return dt;
    };
    const beforeCount = snapCount();
    const hasAttached = () => snapCount() > beforeCount;
    const feedInput = (inp) => {
      if (!inp) return false;
      const dt = makeDt();
      try { inp.files = dt.files; } catch {
        const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files');
        if (desc && desc.set) desc.set.call(inp, dt.files);
      }
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    };
    const pickFileInput = () => {
      const all = [...document.querySelectorAll('input[type="file"]')];
      return all.find((i) => /image/i.test(i.accept || '')) || all[all.length - 1] || null;
    };
    const waitAttach = async (ms) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (hasAttached()) return true;
        await sleep(220);
      }
      return hasAttached();
    };

    const existing = pickFileInput();
    if (existing && feedInput(existing) && await waitAttach(2000)) {
      await sleep(900);
      return;
    }

    const btns = [...scope.querySelectorAll('button, [role="button"]')].filter(visible);
    const addBtn = btns.find((b) => {
      const m = ((b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('title') || '') + ' ' + normText(b)).trim();
      return /添加素材|添加参考|上传图片|参考图|add_photo|add_circle|^add$|^[+]$|attach|upload/i.test(m);
    });
    if (addBtn) {
      await nativeClickEl(addBtn);
      await sleep(450);
      const fresh = pickFileInput();
      if (fresh && fresh !== existing) {
        feedInput(fresh);
        await waitAttach(2400);
      }
      if (!hasAttached()) {
        const uploadBtn = [...document.querySelectorAll('[role="menuitem"], [role="option"], button, label')].filter(visible).find((el) => {
          const t = ((el.getAttribute('aria-label') || '') + ' ' + normText(el)).trim();
          return t.length < 36 && /上传|Upload|从设备|本地图片|选择文件/i.test(t) && !/添加素材/.test(t);
        });
        if (uploadBtn) {
          const origInputClick = HTMLInputElement.prototype.click;
          let intercepted = false;
          HTMLInputElement.prototype.click = function (...args) {
            if (this.type === 'file') { intercepted = true; feedInput(this); return; }
            return origInputClick.apply(this, args);
          };
          try {
            uploadBtn.click();
            await sleep(450);
            if (!intercepted) {
              const afterClick = pickFileInput();
              if (afterClick && afterClick !== existing) feedInput(afterClick);
            }
          } finally {
            HTMLInputElement.prototype.click = origInputClick;
          }
          await waitAttach(2600);
        }
      }
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
      await sleep(220);
    }

    if (!hasAttached()) {
      editor.focus();
      const dtPaste = makeDt();
      editor.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dtPaste }));
      if (!(await waitAttach(1400))) {
        const dtDrop = makeDt();
        scope.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dtDrop }));
        scope.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dtDrop }));
        scope.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dtDrop }));
        await waitAttach(1400);
      }
    }
    if (!hasAttached()) {
      throw new Error('参考图未能挂入网页输入框，已中止本次生成以防漏带参考图（fileInputs=' + document.querySelectorAll('input[type="file"]').length + '）');
    }
    await sleep(900);
  };

  const triggerFlowDownload = async (mediaEl, tierValue, fallbackMime) => {
    const tierKey = tierValue === '270p-gif' ? '270p' : tierValue;
    const capturedDownloads = [];
    const capturedBlobs = [];
    const origAnchorClick = HTMLAnchorElement.prototype.click;
    const origCreateObjectURL = URL.createObjectURL;
    HTMLAnchorElement.prototype.click = function (...args) {
      if (this.hasAttribute('download') || (this.href && (this.href.startsWith('blob:') || /download|storage[.]googleapis|googleusercontent|byteimg/i.test(this.href)))) {
        capturedDownloads.push({ href: this.href || '', download: this.download || '' });
        return;
      }
      return origAnchorClick.apply(this, args);
    };
    URL.createObjectURL = function (obj) {
      const u = origCreateObjectURL.call(URL, obj);
      if (obj instanceof Blob) capturedBlobs.push({ url: u, blob: obj });
      return u;
    };
    try {
      await openFlowCardMenu(mediaEl);
      const dlTrigger = [...document.querySelectorAll('[role="menuitem"], [role="option"], button, li')]
        .filter((el) => {
          if (!visible(el)) return false;
          const t = normText(el);
          return t.length > 0 && t.length < 32 && /(?:^|[^a-z])(下载|Download)(?:$|[^a-z])/i.test(t) && !/1K|2K|4K|720p|1080p/i.test(t);
        })
        .sort((a, b) => normText(a).length - normText(b).length)[0] || null;
      if (dlTrigger) {
        await nativeHoverEl(dlTrigger);
        await sleep(320);
      }
      const tierRe = new RegExp('(?:^|[^a-z0-9])' + escRe(tierKey) + '(?:$|[^a-z0-9])', 'i');
      const startsRe = new RegExp('^' + escRe(tierKey) + '(?:$|[^a-z0-9])', 'i');
      const findTierOpt = () => {
        const raw = [...document.querySelectorAll('[role="menuitem"], [role="option"], button, li')].filter((el) => {
          if (!visible(el)) return false;
          const r = el.getBoundingClientRect();
          const t = normText(el);
          return r.height > 0 && r.height <= 96 && t.length > 0 && t.length < 48 && tierRe.test(t);
        });
        const leaves = raw.filter((el) => !raw.some((other) => other !== el && el.contains(other)));
        const starts = leaves.filter((el) => startsRe.test(normText(el)));
        return (starts.length ? starts : leaves).sort((a, b) => normText(a).length - normText(b).length)[0] || null;
      };
      let opt = findTierOpt();
      if (!opt && dlTrigger) {
        await nativeClickEl(dlTrigger);
        await sleep(380);
        opt = findTierOpt();
      }
      if (!opt) throw new Error('未能打开 Google Flow 的 ' + tierValue + ' 下载菜单，请在项目浏览器标签页确认界面布局');
      const optText = normText(opt);
      if (/升级|Upgrade/i.test(optText) || opt.getAttribute('aria-disabled') === 'true' || opt.disabled) {
        throw new Error('当前 Google Flow 账号未解锁 ' + tierValue + ' 高清重塑下载（需升级会员），请切换至 2K / 720p 或 1K');
      }
      await nativeClickEl(opt);
      const dlDeadline = Date.now() + 90000;
      while (Date.now() < dlDeadline) {
        if (capturedDownloads.length > 0) {
          const item = capturedDownloads[capturedDownloads.length - 1];
          const matchedBlob = capturedBlobs.find((b) => b.url === item.href);
          if (matchedBlob) {
            const dataUrl = await blobToDataUrl(matchedBlob.blob);
            if (dataUrl) return { url: item.href, dataUrl, mime: matchedBlob.blob.type || fallbackMime };
          }
          const media = await toDataUrl(item.href);
          if (media && media.dataUrl) return { url: item.href, dataUrl: media.dataUrl, mime: media.mime || fallbackMime };
          if (item.href && /^https?:[/]{2}/i.test(item.href)) return { url: item.href, dataUrl: '', mime: fallbackMime };
        }
        for (let i = capturedBlobs.length - 1; i >= 0; i -= 1) {
          const entry = capturedBlobs[i];
          if (entry && entry.blob && entry.blob.size >= 50000 && (entry.blob.type.startsWith('image/') || entry.blob.type.startsWith('video/') || entry.blob.type === 'application/octet-stream')) {
            const dataUrl = await blobToDataUrl(entry.blob);
            if (dataUrl) return { url: entry.url, dataUrl, mime: entry.blob.type || fallbackMime };
          }
        }
        await sleep(500);
      }
      throw new Error('等待 Google Flow ' + tierValue + ' 重塑下载超时');
    } finally {
      HTMLAnchorElement.prototype.click = origAnchorClick;
      URL.createObjectURL = origCreateObjectURL;
    }
  };
`
