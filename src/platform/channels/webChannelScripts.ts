import type { WebChannelCapability, WebChannelId } from '../../domain/shared/webChannels'

export interface WebChannelProbeResult {
  loggedIn: boolean
  reason?: string
}

export interface WebChannelInputImage {
  name: string
  mime: string
  base64: string
}

export interface WebChannelRunPayload {
  siteId: WebChannelId
  kind: WebChannelCapability
  modelId: string
  prompt: string
  ratio?: string
  inputs: WebChannelInputImage[]
  timeoutMs: number
}

export function webChannelWindowId(siteId: WebChannelId): string {
  return `web-channel-${siteId}`
}

/** 同步登录态探测脚本：判断当前页面是否已进入可用工作区。 */
export function webChannelProbeScript(siteId: WebChannelId): string {
  return `(() => {
    const host = (location.hostname || '').toLowerCase();
    const path = (location.pathname || '/').toLowerCase();
    const text = (document.body ? document.body.innerText : '') || '';
    const hasPw = Boolean(document.querySelector('input[type="password"]'));
    const hasEditor = Boolean(document.querySelector('textarea, [contenteditable="true"]'));
    if (${JSON.stringify(siteId)} === 'flow') {
      if (host.includes('accounts.google') || path.includes('servicelogin')) {
        return JSON.stringify({ loggedIn: false, reason: '当前停留在 Google 登录页，请先登录 Google 账号。' });
      }
      const signInBtn = [...document.querySelectorAll('a, button')].find((el) => /^(sign in|登录)$/i.test((el.textContent || '').trim()));
      if (signInBtn && !hasEditor) {
        return JSON.stringify({ loggedIn: false, reason: 'Google Flow 尚未登录，请点「打开登录窗口」登录后重试。' });
      }
      return JSON.stringify({ loggedIn: !hasPw && (hasEditor || text.length > 80) });
    }
    if (hasPw || path.includes('/login')) {
      return JSON.stringify({ loggedIn: false, reason: '豆包尚未登录，请先在登录窗口完成登录。' });
    }
    const loginBtn = [...document.querySelectorAll('button')].find((el) => /^(登录|立即登录|注册\\/登录)$/.test((el.textContent || '').trim()));
    if (loginBtn && !hasEditor) {
      return JSON.stringify({ loggedIn: false, reason: '豆包尚未登录，请先点击「打开登录窗口」完成登录。' });
    }
    return JSON.stringify({ loggedIn: hasEditor || text.length > 100 });
  })()`
}

export function parseWebChannelProbe(raw: string): WebChannelProbeResult {
  const parsed = JSON.parse(raw) as Record<string, unknown>
  return {
    loggedIn: Boolean(parsed.loggedIn),
    ...(typeof parsed.reason === 'string' && parsed.reason.trim() ? { reason: parsed.reason.trim() } : {}),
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
        finish({ status: 'needs-auth', message: '网页渠道尚未登录，请在弹出的窗口中完成登录' });
        return;
      }
      const challenge = document.querySelector('iframe[src*="captcha"], iframe[src*="turnstile"], iframe[src*="recaptcha"], [id*="captcha"]');
      if (challenge) {
        finish({ status: 'needs-verify', message: '网页触发人机校验，请在弹出的窗口中完成验证' });
        return;
      }

      const pickEditor = () => {
        const list = [...document.querySelectorAll('textarea, div[contenteditable="true"], [role="textbox"][contenteditable="true"]')];
        return list.find((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 80 && r.height > 20;
        }) || null;
      };
      let editor = null;
      for (let i = 0; i < 20; i += 1) {
        editor = pickEditor();
        if (editor) break;
        await sleep(300);
      }
      if (!editor) {
        finish({ status: 'needs-auth', message: '未检测到网页输入框，请确认已登录并进入创作界面' });
        return;
      }

      if (cfg.kind === 'video' || cfg.kind === 'image') {
        const want = cfg.kind === 'video' ? ['视频', 'Video', 'Veo'] : ['图片', '图像', 'Image', 'Imagen', '帮我画'];
        const modeBtns = [...document.querySelectorAll('button, [role="tab"]')];
        const targetBtn = modeBtns.find((b) => want.some((k) => (b.textContent || '').includes(k)) && b.getBoundingClientRect().width > 0);
        if (targetBtn && targetBtn.getAttribute('aria-selected') !== 'true') {
          targetBtn.click();
          await sleep(250);
        }
      }

      if (Array.isArray(cfg.inputs) && cfg.inputs.length > 0) {
        const fileInput = document.querySelector('input[type="file"]');
        if (fileInput) {
          const dt = new DataTransfer();
          for (const item of cfg.inputs) {
            const bin = atob(item.base64);
            const arr = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
            dt.items.add(new File([arr], item.name || 'ref.png', { type: item.mime || 'image/png' }));
          }
          fileInput.files = dt.files;
          fileInput.dispatchEvent(new Event('change', { bubbles: true }));
          await sleep(600);
        }
      }

      const promptText = cfg.ratio && cfg.ratio !== '跟随素材' && cfg.kind !== 'chat'
        ? (cfg.prompt + ' (aspect ratio ' + cfg.ratio + ')').trim()
        : cfg.prompt;
      editor.focus();
      if (editor.tagName === 'TEXTAREA') {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
        if (setter) setter.call(editor, promptText);
        else editor.value = promptText;
        editor.dispatchEvent(new Event('input', { bubbles: true }));
        editor.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        editor.textContent = promptText;
        editor.dispatchEvent(new InputEvent('input', { bubbles: true, data: promptText, inputType: 'insertText' }));
      }

      const seenImgs = new Set([...document.querySelectorAll('img')].map((i) => i.currentSrc || i.src).filter(Boolean));
      const seenVideos = new Set([...document.querySelectorAll('video, video source')].map((v) => v.currentSrc || v.src).filter(Boolean));
      const seenTexts = new Set([...document.querySelectorAll('[data-testid*="message"], article, .markdown-body')].map((n) => (n.textContent || '').trim()).filter(Boolean));

      await sleep(250);
      const sendBtn = [...document.querySelectorAll('button')].find((b) => {
        if (b.disabled) return false;
        const label = ((b.getAttribute('aria-label') || '') + ' ' + (b.textContent || '')).toLowerCase();
        return /send|submit|generate|create|发送|生成|创作/.test(label) && b.getBoundingClientRect().width > 0;
      });
      if (sendBtn) sendBtn.click();
      else editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));

      const toDataUrl = async (url) => {
        try {
          const resp = await fetch(url, { credentials: 'include' });
          if (!resp.ok) return null;
          const blob = await resp.blob();
          const dataUrl = await new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => resolve('');
            reader.readAsDataURL(blob);
          });
          return dataUrl ? { dataUrl, mime: blob.type || '' } : null;
        } catch {
          return null;
        }
      };

      const deadline = Date.now() + Math.max(15000, Number(cfg.timeoutMs) || 100000);
      let lastChat = '';
      let stableTicks = 0;
      while (Date.now() < deadline) {
        await sleep(700);
        const wall = document.querySelector('input[type="password"], iframe[src*="captcha"], iframe[src*="turnstile"]');
        if (wall) {
          finish({ status: 'needs-verify', message: '网页请求期间弹出登录或人机验证，请在窗口中完成' });
          return;
        }
        if (cfg.kind === 'video') {
          const vids = [...document.querySelectorAll('video, video source')].map((v) => v.currentSrc || v.src).filter((u) => u && !seenVideos.has(u));
          if (vids.length > 0) {
            const media = await toDataUrl(vids[vids.length - 1]);
            finish({ status: 'ok', assets: [{ url: vids[vids.length - 1], dataUrl: media?.dataUrl || '', mime: media?.mime || 'video/mp4' }] });
            return;
          }
        } else if (cfg.kind === 'image') {
          const imgs = [...document.querySelectorAll('img')].filter((img) => {
            const u = img.currentSrc || img.src || '';
            if (!u || seenImgs.has(u) || u.includes('avatar') || u.includes('favicon')) return false;
            return u.startsWith('blob:') || u.startsWith('data:image/') || (img.naturalWidth >= 256 && img.naturalHeight >= 256);
          });
          if (imgs.length > 0) {
            const assets = [];
            for (const img of imgs.slice(-4)) {
              const u = img.currentSrc || img.src;
              const media = u.startsWith('data:') ? { dataUrl: u, mime: '' } : await toDataUrl(u);
              assets.push({ url: u, dataUrl: media?.dataUrl || '', mime: media?.mime || 'image/png', width: img.naturalWidth || undefined, height: img.naturalHeight || undefined });
            }
            finish({ status: 'ok', assets });
            return;
          }
        } else {
          const blocks = [...document.querySelectorAll('[data-testid*="message"], article, .markdown-body')].map((n) => (n.textContent || '').trim()).filter((t) => t && !seenTexts.has(t));
          const candidate = blocks[blocks.length - 1] || '';
          if (candidate && candidate !== cfg.prompt) {
            if (candidate === lastChat) stableTicks += 1;
            else { lastChat = candidate; stableTicks = 0; }
            if (stableTicks >= 3) {
              finish({ status: 'ok', text: candidate });
              return;
            }
          }
        }
      }
      if (cfg.kind === 'chat' && lastChat) {
        finish({ status: 'ok', text: lastChat });
        return;
      }
      finish({ status: 'error', message: '等待网页生成结果超时，请打开对应网页确认状态' });
    } catch (err) {
      finish({ status: 'error', message: String(err && err.message ? err.message : err) });
    }
  })();`
}
