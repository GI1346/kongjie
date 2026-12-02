/**
 * 网页渠道注入脚本与 Rust 之间的「原生可信输入」桥（2026-11-30，Flow 异常活动修复）。
 *
 * 页面脚本只负责找元素、算坐标；点击 / 悬停 / 按键 / 打字 / 选文件 / 接管下载都通过
 * 唯一的不可枚举全局 `window.__qhBridge` 请 Rust 用 WebView2 CDP 发出（页面收到 isTrusted=true 的真实输入）。
 *
 * - `strict = true`（Google Flow / Gemini）：原生通道失败时**直接报错**，绝不退回合成事件 / execCommand / 改原型；
 * - `strict = false`（豆包等）：原生失败时才退回旧的合成事件路径，保持原行为。
 * - `mode = 'legacy'`：老的 Agent 隐藏窗口没有原生通道，结果写回 `window.__qhWebAsync`。
 */
export const WEB_CHANNEL_BRIDGE_NAME = '__qhBridge'

export type WebChannelBridgeMode = 'bridge' | 'legacy'

export interface WebChannelBridgeOptions {
  mode: WebChannelBridgeMode
  strict: boolean
}

/** 原生输入请求（与 Rust `browser_view_input::parse_input_request` 对齐）。 */
export type NativeInputRequest =
  | { kind: 'move' | 'click'; x: number; y: number }
  | { kind: 'key'; key: 'Enter' | 'Escape' | 'Backspace' | 'Tab' | 'Delete' | 'ArrowDown' | 'ArrowUp' | 'a'; modifiers?: number }
  | { kind: 'type'; text: string }
  | { kind: 'clear' }
  | { kind: 'files'; files: Array<{ name: string; base64: string }> }
  | { kind: 'chooseFiles' | 'dropFiles'; x: number; y: number; files: Array<{ name: string; base64: string }> }
  | { kind: 'downloadArm' }
  | { kind: 'downloadTake'; timeoutMs: number }

/** 纯函数：校验并序列化一个原生请求（测试与脚本共用同一套规则）。 */
export function serializeNativeRequest(req: NativeInputRequest): string {
  if ('x' in req && (!Number.isFinite(req.x) || !Number.isFinite(req.y) || req.x < 0 || req.y < 0)) {
    throw new Error('原生点击坐标无效')
  }
  if (req.kind === 'type' && !req.text) throw new Error('原生输入文字为空')
  if ('files' in req && (req.files.length === 0 || req.files.length > 8)) throw new Error('参考图数量无效（1–8 张）')
  return JSON.stringify(req)
}

/** 生成注入页面的桥接运行时片段（依赖外层已定义的 `sleep`）。 */
export function buildBridgeRuntime(opts: WebChannelBridgeOptions): string {
  // 严格站点的脚本里**完全不生成**合成事件 / execCommand 兜底代码（不是运行时跳过，而是根本不拼进去）
  const fallback = (code: string) => (opts.strict ? '/* 严格模式：无合成兜底 */' : code)
  return `
  const BRIDGE_MODE = ${JSON.stringify(opts.mode)};
  const STRICT_TRUSTED = ${opts.strict ? 'true' : 'false'};
  const bridge = (() => {
    const d = Object.getOwnPropertyDescriptor(window, ${JSON.stringify(WEB_CHANNEL_BRIDGE_NAME)});
    let b = d && d.value;
    if (!b || typeof b !== 'object') {
      b = {};
      try { Object.defineProperty(window, ${JSON.stringify(WEB_CHANNEL_BRIDGE_NAME)}, { value: b, enumerable: false, configurable: true, writable: false }); } catch { /* 定义失败时只在闭包里用 */ }
    }
    return b;
  })();
  const finish = (obj) => {
    const s = JSON.stringify(obj);
    if (BRIDGE_MODE === 'legacy') window.__qhWebAsync = s; else bridge.result = s;
  };
  const nativeCall = async (req, waitMs) => {
    if (BRIDGE_MODE === 'legacy') return { ok: false, err: '当前窗口没有原生输入通道', reply: null };
    bridge.done = false; bridge.err = ''; bridge.reply = null;
    bridge.need = JSON.stringify(req);
    const end = Date.now() + (waitMs || 2500);
    while (!bridge.done && Date.now() < end) await sleep(50);
    if (!bridge.done) { bridge.need = null; return { ok: false, err: '原生输入通道无响应', reply: null }; }
    return { ok: !bridge.err, err: String(bridge.err || ''), reply: bridge.reply };
  };
  const strictFail = (what, err) => {
    throw new Error('为避免被网站判定为异常活动，' + what + '只使用原生可信输入，但原生输入失败（' + (err || '未知原因') + '）。请在 Windows 桌面版中运行，或在项目浏览器中手动操作');
  };
  const centerOf = (el) => {
    const r = el.getBoundingClientRect();
    return { x: Math.max(0, Math.round(r.left + r.width / 2)), y: Math.max(0, Math.round(r.top + r.height / 2)) };
  };
  const bringIntoView = async (el) => {
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.left < 0 || r.bottom > window.innerHeight || r.right > window.innerWidth) {
      el.scrollIntoView({ block: 'center', inline: 'center' });
      await sleep(120);
    }
  };
  const tMove = async (el) => {
    if (!el) return false;
    await bringIntoView(el);
    const { x, y } = centerOf(el);
    const r = await nativeCall({ kind: 'move', x, y }, 8000);
    if (r.ok) return true;
    if (STRICT_TRUSTED) strictFail('悬停', r.err);
    ${fallback(`el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, clientX: x, clientY: y }));
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: x, clientY: y }));
    el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false, clientX: x, clientY: y }));`)}
    return false;
  };
  const tClick = async (el) => {
    if (!el) return false;
    await bringIntoView(el);
    const { x, y } = centerOf(el);
    // 桌面端顺序等待三个鼠标事件，每步最多 5 秒，另留桥接轮询时间。
    const r = await nativeCall({ kind: 'click', x, y }, 18000);
    if (r.ok) return true;
    if (STRICT_TRUSTED) strictFail('点击', r.err);
    ${fallback(`for (const [Ctor, t] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup']]) {
      el.dispatchEvent(new Ctor(t, { bubbles: true, cancelable: true, pointerId: 1, clientX: x, clientY: y }));
    }
    el.click();`)}
    return false;
  };
  const tKey = async (key, modifiers) => {
    const r = await nativeCall({ kind: 'key', key, modifiers: modifiers || 0 });
    if (r.ok) return true;
    if (STRICT_TRUSTED) strictFail('按键 ' + key, r.err);
    ${fallback(`const target = document.activeElement || document.body;
    const code = key === 'Enter' ? 13 : key === 'Escape' ? 27 : 0;
    for (const type of ['keydown', 'keyup']) target.dispatchEvent(new KeyboardEvent(type, { key, code: key, keyCode: code, which: code, bubbles: true, cancelable: true }));`)}
    return false;
  };
  const tEscape = () => tKey('Escape');
  const editorText = (ed) => (ed && (ed.tagName === 'TEXTAREA' || ed.tagName === 'INPUT') ? ed.value : ((ed && (ed.innerText || ed.textContent)) || ''));
  const squash = (s) => String(s || '').replace(/\\s+/g, '');
  const editorHas = (ed, text) => {
    const want = squash(text).slice(0, 12);
    return !want || squash(editorText(ed)).includes(want);
  };
  const legacyFill = (editor, text) => {
    ${fallback(`editor.focus();
    if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
      const fieldType = editor.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement : window.HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(fieldType.prototype, 'value')?.set;
      if (setter) setter.call(editor, text); else editor.value = text;
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    const sel = window.getSelection();
    if (sel) { const r = document.createRange(); r.selectNodeContents(editor); sel.removeAllRanges(); sel.addRange(r); }
    document.execCommand('insertText', false, text);`)}
  };
  const moveCaretToEnd = (editor) => {
    if (!editor || editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
      if (editor && typeof editor.setSelectionRange === 'function') {
        const len = String(editor.value || '').length;
        editor.setSelectionRange(len, len);
      }
      return;
    }
    const sel = window.getSelection?.();
    if (!sel || typeof document.createRange !== 'function') return;
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  };
  /** 点进输入框 → Ctrl+A / Backspace 清空 → CDP insertText 整段输入（等同输入法上屏）。 */
  const tTypeInto = async (editor, text, append) => {
    const targetNorm = squash(text);
    const currentNorm = squash(editorText(editor));
    if (append && targetNorm && currentNorm.includes(targetNorm) && currentNorm.indexOf(targetNorm) === currentNorm.lastIndexOf(targetNorm)) {
      return true;
    }
    await tClick(editor);
    await sleep(160);
    if (!append && squash(editorText(editor))) {
      const c = await nativeCall({ kind: 'clear' }, 3000);
      if (!c.ok && STRICT_TRUSTED) strictFail('清空输入框', c.err);
      await sleep(120);
    } else if (append) {
      moveCaretToEnd(editor);
      await sleep(40);
    }
    const r = await nativeCall({ kind: 'type', text }, 8000);
    if (!r.ok) {
      if (STRICT_TRUSTED) strictFail('输入提示词', r.err);
      legacyFill(editor, text);
    }
    await sleep(320);
    if (!editorHas(editor, text)) {
      if (STRICT_TRUSTED) throw new Error('提示词没能写入网页输入框（原生输入已发送但页面未接收），请在项目浏览器中点一下输入框后重试');
      legacyFill(editor, text);
      await sleep(200);
    }
    return true;
  };
  /** 把参考图交给 Rust 用 DOM.setFileInputFiles 塞进指定的 <input type=file>（不点开系统文件框、不改原型）。 */
  const tSetFiles = async (input, files) => {
    bridge.fileTarget = input;
    try {
      const r = await nativeCall({ kind: 'files', files: files.map((f) => ({ name: f.name || 'ref.png', base64: f.base64 })) }, 15000);
      return r;
    } finally {
      bridge.fileTarget = null;
    }
  };
  /** 先拦截 CDP Page.fileChooserOpened 再原生点击上传入口，防止弹出系统文件选择框。 */
  const tChooseFiles = async (el, files) => {
    if (!el) return { ok: false, err: '缺少上传按钮' };
    await bringIntoView(el);
    return nativeCall({ kind: 'chooseFiles', ...centerOf(el), files: files.map((f) => ({ name: f.name || 'ref.png', base64: f.base64 })) }, 20000);
  };
  const tDownloadArm = async () => {
    const r = await nativeCall({ kind: 'downloadArm' }, 5000);
    if (!r.ok) throw new Error('无法接管网页下载（' + r.err + '），高清下载只在 Windows 桌面版可用，请改选 1K / 720p');
  };
  const tDownloadTake = async (timeoutMs) => {
    const r = await nativeCall({ kind: 'downloadTake', timeoutMs }, timeoutMs + 6000);
    if (!r.ok || !r.reply) throw new Error('等待网页下载失败：' + (r.err || '没有收到文件'));
    return String(r.reply);
  };
`
}
