/**
 * 旧版（2026-11-29 及之前）的合成事件交互片段：合成 `.click()`、`execCommand` 填字、合成 Enter、
 * 豆包附件提交与缩略图确认。
 *
 * 只拼进**非严格**站点（豆包）的脚本，保持豆包原行为；Google Flow / Gemini 等严格站点的脚本里**完全不含**这段代码
 * （见 webSites/webSites.test.ts 的断言），避免 reCAPTCHA 把会话判为异常活动。
 * 依赖同一 IIFE 里的 `sleep / visible / normText / findText / pickFileInput / findSendButtonNear / perfLen / nativeCall / tClick`。
 */
export const WEB_CHANNEL_LEGACY_HELPERS = `
  const fillDoubaoPrompt = async (editor, promptText) => {
    const readVal = () => editorText(editor);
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
    if (squash(readVal()) !== squash(promptText)) throw new Error('豆包输入框未完整接收提示词');
  };
  const submitDoubaoPrompt = async (editor, promptText, confirmConfig, confirmInputs) => {
    const readVal = () => editorText(editor);
    if (squash(readVal()) !== squash(promptText)) await fillDoubaoPrompt(editor, promptText);

    if (!editor.isConnected || squash(readVal()) !== squash(promptText)) throw new Error('豆包输入框未完整接收提示词，已停止发送');
    const { diagBtns, metaOf } = findSendButtonNear(editor);
    const verified = await verifyWebSubmission(pickEditor, promptText, ed =>
      ed.closest('[data-testid="chat_input"], [data-testid="chat_input_container"], [data-testid="chat-input-container"], form')
        ?.querySelector('[data-testid="chat_input_send_button"], #flow-end-msg-send, [data-chat-action="send"], button[aria-label="发送"], [role="button"][aria-label="发送"]') ||
      findSendButtonNear(ed).sendBtn, confirmConfig, confirmInputs);
    const { send: sendBtn, warnings } = verified;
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
    if (topHit !== 'self') throw new Error('豆包发送按钮被遮挡，已停止提交');
    const sentBefore = document.querySelectorAll('[data-testid="send_message"]').length;
    await tClick(sendBtn);
    await sleep(700);
    if (
      editor.isConnected &&
      squash(readVal()) === squash(promptText) &&
      document.querySelectorAll('[data-testid="send_message"]').length === sentBefore &&
      ![...document.querySelectorAll('[data-testid="stop_button"], [aria-label*="停止生成"]')].some(visible)
    ) {
      sendBtn.click();
      await sleep(300);
      if (
        editor.isConnected &&
        squash(readVal()) === squash(promptText) &&
        document.querySelectorAll('[data-testid="send_message"]').length === sentBefore &&
        ![...document.querySelectorAll('[data-testid="stop_button"], [aria-label*="停止生成"]')].some(visible) &&
        typeof tKey === 'function'
      ) {
        editor.focus?.();
        await tKey('Enter');
      }
    }
    return { btn: metaOf(sendBtn) || sendBtn.tagName, diagBtns, perfBefore, nativeClicked: true, nativeErr: '', topHit, warnings };
  };
  const attachReferenceInputs = async (editor, inputs) => {
    if (!Array.isArray(inputs) || inputs.length === 0) return;
    const composerOf = (ed) => {
      const form = ed.closest('[data-testid="chat_input"], form, [data-testid="chat-input-container"], [data-testid="chat_input_container"]');
      if (form) return form;
      let root = ed.parentElement;
      while (root?.parentElement && root.parentElement !== document.body) {
        const parent = root.parentElement;
        if (parent.getBoundingClientRect().height > Math.max(400, window.innerHeight * 0.5)) break;
        root = parent;
      }
      return root;
    };
    const cardSelector = '[data-testid="attachment-image-card"], [data-testid="attachment-item"], [data-testid="upload-item"], [data-file-id], [data-attachment-id], [class*="upload-item"], [class*="attachment-item"]';
    const busySelector = '[aria-busy="true"], [role="progressbar"], [data-status="uploading"], [data-state="uploading"]';
    const backgrounds = new Map();
    const inspect = () => {
      const ed = pickEditor();
      const root = ed && composerOf(ed);
      const cards = new Map();
      if (!root) return { cards, busy: true };
      const editorBox = ed.getBoundingClientRect();
      const busy = [root, ...root.querySelectorAll(busySelector)].some((el) => el.matches(busySelector) && visible(el));
      for (const node of root.querySelectorAll('img, [style*="background-image"]')) {
        const box = node.getBoundingClientRect();
        if (box.width < 28 || box.height < 28 || node.closest('nav, aside, [role="menu"], [role="listbox"], [role="toolbar"], [data-testid*="avatar"], [class*="avatar" i], [data-testid="receive_message"], [data-testid="send_message"]')) continue;
        const card = node.closest(cardSelector);
        if (!card && (box.bottom < editorBox.top - 180 || box.top > editorBox.bottom + 16 || box.right < editorBox.left - 80 || box.left > editorBox.right + 80)) continue;
        const outer = card || node.parentElement?.closest('[style*="background-image"]') || node;
        let ready = node.complete && node.naturalWidth > 0;
        if (node.tagName !== 'IMG') {
          const match = /^url[(]["']?(.*?)["']?[)]$/.exec(window.getComputedStyle(node).backgroundImage || '');
          if (!match) continue;
          let img = backgrounds.get(match[1]);
          if (!img) { img = new Image(); img.src = match[1]; backgrounds.set(match[1], img); }
          ready = img.complete && img.naturalWidth > 0;
        }
        cards.set(outer, cards.get(outer) || ready);
      }
      return { cards, busy };
    };
    if (inspect().cards.size) throw new Error('豆包输入框中已有图片，请清空草稿参考图后重试');
    let input;
    for (let i = 0; i < 32; i += 1) {
      const ed = pickEditor();
      input = ed && (pickFileInput(composerOf(ed)) || pickFileInput());
      if (input) break;
      await sleep(250);
    }
    editor = pickEditor();
    if (!editor) throw new Error('豆包页面仍在初始化，未能取得参考图输入框');
    const upload = async files => {
      editor = pickEditor() || editor;
      input = pickFileInput(composerOf(editor)) || pickFileInput();
      if (input && BRIDGE_MODE !== 'legacy') {
        const result = await tSetFiles(input, files);
        if (!result.ok) throw new Error('豆包参考图上传失败：' + result.err);
      } else {
        const dt = new DataTransfer();
        for (const item of files) {
          const bytes = Uint8Array.from(atob(item.base64), (c) => c.charCodeAt(0));
          dt.items.add(new File([bytes], item.name || 'ref.png', { type: item.mime || 'image/png' }));
        }
        if (input) {
          input.files = dt.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          editor.focus();
          editor.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
        }
      }
    };
    await uploadReferenceFiles(inputs, input, upload, () => {
      const { cards, busy } = inspect();
      return { count: cards.size, ready: !busy && [...cards.values()].every(Boolean) };
    });
    const isReady = () => {
      const { cards, busy } = inspect();
      return !busy && cards.size === inputs.length && [...cards.values()].every(Boolean);
    };
    const waitReady = async () => {
      let steady = 0, count = 0;
      for (let i = 0; i < 240; i += 1) {
        const { cards, busy } = inspect();
        count = cards.size;
        steady = !busy && count === inputs.length && [...cards.values()].every(Boolean) ? steady + 1 : 0;
        if (steady >= 4) return;
        await sleep(250);
      }
      throw new Error('豆包参考图上传阶段超时：未等到全部参考图加载完成（预期 ' + inputs.length + '，当前 ' + count + '）');
    };
    await waitReady();
    return isReady;
  };
`
