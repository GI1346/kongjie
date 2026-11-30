/**
 * 旧版（2026-11-29 及之前）的合成事件交互片段：合成 `.click()`、`execCommand` 填字、合成 Enter、
 * 改 `HTMLInputElement.prototype.click` 拦截文件框、合成 paste / drop 参考图。
 *
 * 只拼进**非严格**站点（豆包）的脚本，保持豆包原行为；Google Flow / Gemini 等严格站点的脚本里**完全不含**这段代码
 * （见 webSites/webSites.test.ts 的断言），避免 reCAPTCHA 把会话判为异常活动。
 * 依赖同一 IIFE 里的 `sleep / visible / normText / findText / pickFileInput / findSendButtonNear / perfLen / nativeCall / tClick`。
 */
export const WEB_CHANNEL_LEGACY_HELPERS = `
  /** 旧路径（合成 .click()）：只给非严格站点（豆包）用。 */
  const clickText = (selector, patterns, minTop = 0) => {
    const hit = findText(selector, patterns, minTop);
    if (hit) hit.click();
    return hit;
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

  /** 旧提交路径（豆包）：合成填字 + 原生点击优先，失败才退回合成点击 / Enter。行为与 2026-11-29 版一致。 */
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
    const { sendBtn, diagBtns, metaOf } = findSendButtonNear(editor);
    if (!sendBtn) {
      const form = editor.closest('form');
      if (form && typeof form.requestSubmit === 'function') { form.requestSubmit(); return { btn: 'form.requestSubmit', diagBtns, perfBefore: perfLen(), nativeClicked: false, nativeErr: '', topHit: 'form' }; }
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
    const perfBefore = perfLen();
    const hasNewReq = () => countPerfReqsSince(perfBefore) > 0;
    const clickRes = await nativeCall({ kind: 'click', x: cx, y: cy });
    const nativeClicked = clickRes.ok;
    if (nativeClicked) await sleep(550);
    if (nativeClicked && !hasNewReq() && readVal().includes(promptText)) {
      editor.focus(); await sleep(120); await nativeCall({ kind: 'key', key: 'Enter' }); await sleep(450);
    }
    if (!nativeClicked || (!hasNewReq() && readVal().includes(promptText))) {
      for (const [Ctor, t, extra] of [[PointerEvent, 'pointerdown', { pointerId: 1 }], [MouseEvent, 'mousedown', {}], [PointerEvent, 'pointerup', { pointerId: 1 }], [MouseEvent, 'mouseup', {}]]) {
        sendBtn.dispatchEvent(new Ctor(t, { bubbles: true, cancelable: true, ...extra }));
      }
      sendBtn.click();
      await sleep(450);
      if (!hasNewReq() && readVal().includes(promptText)) {
        editor.focus();
        for (const type of ['keydown', 'keypress', 'keyup']) editor.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      }
    }
    return { btn: metaOf(sendBtn) || sendBtn.tagName, diagBtns, perfBefore, nativeClicked, nativeErr: clickRes.err || '', topHit };
  };
  const attachReferenceInputs = async (editor, inputs) => {
    if (!Array.isArray(inputs) || inputs.length === 0) return;
    let composer = editor.parentElement;
    for (let i = 0; i < 8 && composer && composer.parentElement; i += 1) {
      if (composer.parentElement.getBoundingClientRect().height > 320) break;
      composer = composer.parentElement;
    }
    const scope = composer || document.body;
    const snapCount = () => scope.querySelectorAll('img, canvas, [data-testid*="attachment"], [data-testid*="asset"], [aria-label*="移除"], [aria-label*="Remove"], [aria-label*="删除"]').length;
    const toUpload = [...inputs];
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
      await tClick(addBtn);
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

`
