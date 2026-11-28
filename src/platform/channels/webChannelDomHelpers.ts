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
  let captureDownloads = false;
  const origAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (...args) {
    if (captureDownloads && (this.hasAttribute('download') || (this.href && (this.href.startsWith('blob:') || /download|storage\\.googleapis|googleusercontent|byteimg/i.test(this.href))))) {
      capturedDownloads.push({ href: this.href || '', download: this.download || '' });
      return;
    }
    return origAnchorClick.apply(this, args);
  };

  const blobToDataUrl = (blob) => new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => resolve('');
    reader.readAsDataURL(blob);
  });

  const toDataUrl = async (url) => {
    try {
      if (!url) return null;
      if (url.startsWith('data:')) return { dataUrl: url, mime: '' };
      const cached = blobUrls.get(url);
      if (cached) {
        const dataUrl = await blobToDataUrl(cached);
        return dataUrl ? { dataUrl, mime: cached.type || '' } : null;
      }
      const resp = await fetch(url, { credentials: 'include' });
      if (!resp.ok) return null;
      const blob = await resp.blob();
      const dataUrl = await blobToDataUrl(blob);
      return dataUrl ? { dataUrl, mime: blob.type || '' } : null;
    } catch {
      return null;
    }
  };

  const normText = (el) => ((el && el.textContent) || '').replace(/\\s+/g, ' ').trim();
  const visible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const clickText = (selector, patterns) => {
    const list = [...document.querySelectorAll(selector)].filter(visible);
    for (const pat of patterns) {
      const re = pat instanceof RegExp ? pat : new RegExp('^' + String(pat).replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&') + '$', 'i');
      const hit = list.find((el) => re.test(normText(el)));
      if (hit) { hit.click(); return true; }
    }
    for (const pat of patterns) {
      const key = String(pat instanceof RegExp ? pat.source : pat).toLowerCase();
      const hit = list.find((el) => normText(el).toLowerCase().includes(key));
      if (hit) { hit.click(); return true; }
    }
    return false;
  };

  const setRangeInput = (val) => {
    const sliders = [...document.querySelectorAll('input[type="range"]')].filter(visible);
    const slider = sliders[sliders.length - 1];
    if (!slider) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    if (setter) setter.call(slider, String(val));
    else slider.value = String(val);
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };

  const openFlowPanel = async (kind) => {
    const summary = [...document.querySelectorAll('button, [role="button"]')].filter(visible).find((el) => {
      const t = normText(el);
      return kind === 'video' ? /视频|Video|360p|720p/i.test(t) : /图片|Image|Nano Banana|x[1-4]/i.test(t);
    });
    if (summary) { summary.click(); await sleep(350); }
  };

  const applyFlowConfig = async (cfg) => {
    await openFlowPanel(cfg.kind);
    if (cfg.kind === 'image') {
      clickText('button, [role="tab"], [role="radio"]', ['图片', 'Image']);
      await sleep(250);
      if (cfg.modelLabel) {
        const picked = clickText('button, [role="radio"], [role="option"], label, div[tabindex]', [cfg.modelLabel]);
        if (!picked) {
          const dd = [...document.querySelectorAll('button, [role="combobox"]')].filter(visible).find((el) => /Nano Banana|模型/i.test(normText(el)));
          if (dd) { dd.click(); await sleep(250); clickText('[role="option"], [role="menuitem"], button, li', [cfg.modelLabel]); }
        }
        await sleep(250);
      }
      if (cfg.ratio) { clickText('button, [role="radio"], label', [cfg.ratio]); await sleep(150); }
      if (cfg.count) { clickText('button, [role="radio"]', ['x' + cfg.count, String(cfg.count)]); await sleep(150); }
      if (cfg.modelId === 'nano-banana-2.1' && cfg.thinkingLevel) {
        const map = { low: ['低', 'Low'], medium: ['中', 'Medium'], high: ['高', 'High'] };
        clickText('button, [role="radio"]', map[cfg.thinkingLevel] || ['高', 'High']);
        await sleep(150);
      }
    } else if (cfg.kind === 'video') {
      clickText('button, [role="tab"]', ['视频', 'Video']);
      await sleep(250);
      if (cfg.videoMode) {
        const vm = cfg.videoMode === 'frames' ? ['帧', 'Frames'] : ['素材', 'Ingredients'];
        clickText('button, [role="tab"], [role="radio"]', vm);
        await sleep(200);
      }
      if (cfg.ratio) { clickText('button, [role="radio"]', [cfg.ratio]); await sleep(150); }
      if (cfg.modelLabel) {
        const dd = [...document.querySelectorAll('button, [role="combobox"]')].filter(visible).find((el) => /Omni|Veo/i.test(normText(el)));
        if (dd) { dd.click(); await sleep(250); }
        clickText('[role="option"], [role="menuitem"], button, li, div[tabindex]', [cfg.modelLabel]);
        await sleep(250);
      }
      const genSize = cfg.size === '360p' ? '360p' : '720p';
      clickText('button, [role="radio"]', [genSize]);
      await sleep(150);
      if (cfg.durationSec) {
        if (!setRangeInput(cfg.durationSec)) {
          clickText('button, [role="radio"]', [cfg.durationSec + ' 秒', cfg.durationSec + '秒', cfg.durationSec + 's']);
        }
        await sleep(150);
      }
      if (cfg.count) { clickText('button, [role="radio"]', ['x' + cfg.count]); await sleep(150); }
    }
    document.body.click();
    await sleep(180);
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
      const opt = [...document.querySelectorAll('[role="menuitem"], [role="option"], button, li, div[tabindex]')].filter(visible).find((el) => {
        const t = normText(el);
        return new RegExp('\\\\b' + tierKey + '\\\\b', 'i').test(t);
      });
      if (!opt) throw new Error('未能打开 Google Flow 的 ' + tierValue + ' 下载菜单，请在弹窗页面确认界面布局');
      const txt = normText(opt);
      if (/升级|Upgrade/i.test(txt) || opt.getAttribute('aria-disabled') === 'true' || opt.disabled) {
        throw new Error('当前 Google Flow 账号未解锁 ' + tierValue + ' 高清重塑下载（需升级会员），请切换至 2K / 720p 或 1K');
      }
      opt.click();
      const dlDeadline = Date.now() + 90000;
      while (Date.now() < dlDeadline) {
        if (capturedDownloads.length > 0) {
          const item = capturedDownloads[capturedDownloads.length - 1];
          const media = await toDataUrl(item.href);
          if (media && media.dataUrl) {
            return { url: item.href, dataUrl: media.dataUrl, mime: media.mime || fallbackMime };
          }
        }
        await sleep(500);
      }
      throw new Error('等待 Google Flow ' + tierValue + ' 重塑下载超时，请检查网络连接或弹窗状态');
    } finally {
      captureDownloads = false;
    }
  };

  const applyDoubaoConfig = async (cfg) => {
    if (cfg.kind === 'chat') {
      const thinkBtn = [...document.querySelectorAll('button, [role="switch"]')].filter(visible).find((b) => /深度思考|Think/i.test(normText(b)));
      if (thinkBtn) {
        const wantOn = cfg.modelId === 'chat-thinking';
        const isOn = thinkBtn.getAttribute('aria-checked') === 'true' || thinkBtn.getAttribute('aria-pressed') === 'true' || /active|checked|selected/i.test(thinkBtn.className || '');
        if (wantOn !== isOn) { thinkBtn.click(); await sleep(200); }
      }
      return;
    }
    const modeWords = cfg.kind === 'video' ? ['视频生成', '做视频', 'Video'] : ['图像生成', '帮我画', 'AI 生图', 'Image'];
    clickText('button, [role="tab"], span[role="button"]', modeWords);
    await sleep(300);
    if (cfg.ratio) { clickText('button, [role="option"], [role="radio"]', [cfg.ratio]); await sleep(120); }
    const res = cfg.kind === 'video' ? cfg.size : cfg.resolution;
    if (res) { clickText('button, [role="option"], [role="radio"]', [res]); await sleep(120); }
    if (cfg.kind === 'video' && cfg.durationSec) { clickText('button, [role="option"]', [cfg.durationSec + '秒', cfg.durationSec + 's']); await sleep(120); }
  };
`
