/** 所有驱动在实际发送前共用。网页原生参数未选中时严格中止，发送按钮与编辑器在复核后重新定位。 */
export const WEB_SUBMIT_GATE = String.raw`
  const normalizePrompt = value => String(value ?? '').normalize('NFC').replace(/\u200B/g, '').replace(/\s+/g, ' ').trim();
  const samePrompt = (left, right) => normalizePrompt(left) === normalizePrompt(right);
  const promptState = (actual, expected) => {
    const normalizedActual = normalizePrompt(actual);
    const normalizedExpected = normalizePrompt(expected);
    const core = normalizePrompt(String(expected || '').split('\n\n生成要求：')[0]);
    return { exact: normalizedActual === normalizedExpected, core: Boolean(core) && normalizedActual.includes(core), actual: normalizedActual };
  };
  const canSend = el => Boolean(el && el.isConnected && visible(el) && !el.matches(':disabled,[disabled],[aria-disabled="true"],[data-disabled="true"]') &&
    !/(?:^|\s)SendButton_(?:disabled|sendNot)_/.test(el.className || ''));
  const clearAtCenter = el => {
    if (typeof document.elementFromPoint !== 'function') return true;
    const rect = el.getBoundingClientRect();
    const hit = document.elementFromPoint(Math.max(0, Math.round(rect.left + rect.width / 2)),
      Math.max(0, Math.round(rect.top + rect.height / 2)));
    return !hit || el.contains(hit) || hit.contains(el);
  };
  const verifyWebSubmission = async (getEditor, prompt, getSend, verifyConfig, verifyInputs) => {
    let sawPromptMismatch = false;
    let sawConfigChange = false;
    let lastActual = '';
    let lastBlocker = '';
    const warnings = [];
    for (let i = 0; i < 160; i++) {
      const ed = getEditor();
      if (!ed || !ed.isConnected) { lastBlocker = '未定位到网页输入框'; await sleep(250); continue; }
      const initial = promptState(editorText(ed), prompt);
      lastActual = initial.actual;
      if (!initial.core) { sawPromptMismatch = true; await sleep(250); continue; }
      if (!initial.exact) {
        const warning = '网页正文与最终提示词存在非核心差异，已使用可见文本继续';
        if (!warnings.includes(warning)) warnings.push(warning);
      }
      if (verifyInputs) {
        const inputCheck = await verifyInputs(ed);
        const inputOk = typeof inputCheck === 'object' ? Boolean(inputCheck?.ok) : Boolean(inputCheck);
        if (!inputOk) {
          if (typeof inputCheck === 'object' && inputCheck?.fatal) throw new Error(inputCheck.reason || '参考图上传失败');
          lastBlocker = (typeof inputCheck === 'object' && inputCheck?.reason) || '参考图仍在上传或预览未完成';
          await sleep(250);
          continue;
        }
      }
      const send = getSend(ed);
      const sendReady = canSend(send);
      const sendClear = sendReady && clearAtCenter(send);
      if (sendReady && sendClear) {
        if (verifyConfig) await verifyConfig();
        const current = getEditor();
        if (!current?.isConnected) {
          sawConfigChange = true;
          lastBlocker = '参数确认后输入框重绘';
          await sleep(250);
          continue;
        }
        const currentPrompt = promptState(editorText(current), prompt);
        lastActual = currentPrompt.actual;
        if (!currentPrompt.core) {
          sawPromptMismatch = true;
          sawConfigChange = true;
          await sleep(250);
          continue;
        }
        const inputCheck = verifyInputs ? await verifyInputs(current) : true;
        const inputsOk = typeof inputCheck === 'object' ? Boolean(inputCheck?.ok) : Boolean(inputCheck);
        const stillSameSend = send === getSend(current) && canSend(send) && clearAtCenter(send);
        if (!inputsOk || !stillSameSend) {
          lastBlocker = !inputsOk ? ((typeof inputCheck === 'object' && inputCheck?.reason) || '参数确认后参考图状态未就绪') : '参数确认后发送按钮发生变化';
          await sleep(250);
          continue;
        }
        if (typeof armDailySession === 'function') armDailySession();
        return { send, warnings };
      }
      lastBlocker = !send ? '未找到发送按钮' : !sendReady ? '发送按钮仍处于禁用状态' : '发送按钮被浮层遮挡';
      await sleep(250);
    }
    if (sawConfigChange) throw new Error('发送前校验失败：提示词在参数确认期间发生变化');
    if (sawPromptMismatch) throw new Error(
      '发送前校验失败：网页输入框不含核心提示词。期望「' + normalizePrompt(prompt).slice(0, 120)
      + '」实际「' + lastActual.slice(0, 120) + '」',
    );
    throw new Error('发送前校验超时：' + (lastBlocker || '参考图预览、上传状态或发送按钮尚未就绪'));
  };
  const chatMsgScope = '[data-message-author-role],[data-testid="assistant-message"],[data-testid="receive_message"],model-response,.agent-chat__list__item--ai';
  const chatAttachScope = 'form,input-area-v2,[data-creation-input-area],.agent-chat__input-box,[data-testid="composer"],[data-testid="dropzone"],[data-testid="chat_input"]';
  const hasAttachMedia = el => Boolean(el && [...el.querySelectorAll('img,input[type="file"],[data-file-id],[data-attachment-id],[data-testid*="attachment" i],[data-testid*="file-preview" i],[data-testid*="image-preview" i]')].some(n => {
    if (n.tagName === 'INPUT') return true;
    if (!visible(n)) return false;
    if (n.tagName === 'IMG') return !/^data:image\/svg|\.svg(?:$|\?)/i.test(n.currentSrc || n.getAttribute('src') || '');
    return true;
  }));
  const chatComposer = ed => {
    const form = ed.closest('form');
    if (form && form.getBoundingClientRect().height <= 620 && !form.querySelector(chatMsgScope)) return form;
    const direct = ed.closest(chatAttachScope);
    if (direct && !direct.querySelector(chatMsgScope)) {
      if (hasAttachMedia(direct)) return direct;
      let cur = direct.parentElement;
      for (let i = 0; i < 4 && cur && !cur.matches('body,main,article,[role="main"]'); i++, cur = cur.parentElement) {
        if (cur.getBoundingClientRect().height > 560 || cur.querySelector(chatMsgScope)) break;
        if (hasAttachMedia(cur)) return cur;
      }
      return direct;
    }
    let cur = ed.parentElement;
    for (let i = 0; i < 6 && cur && !cur.matches('body,main,article,[role="main"]'); i++, cur = cur.parentElement) {
      if (cur.getBoundingClientRect().height > 560 || cur.querySelector(chatMsgScope)) break;
      if (hasAttachMedia(cur)) return cur;
    }
    return ed.closest('[data-testid="chat-input"],[class*="composer" i],[class*="input-box" i]') || ed.parentElement?.parentElement;
  };
  const chatAttachmentState = ed => {
    const scope = chatComposer(ed);
    if (!scope) return { ready: false, images: [] };
    const busy = [scope, ...scope.querySelectorAll('[aria-busy="true"], [role="progressbar"], [data-status="uploading"], [data-state="uploading"], [class*="uploading" i], [class*="spinner" i]')]
      .some(el => el !== scope ? visible(el) : el.getAttribute('aria-busy') === 'true');
    const mediaMap = new Map();
    const isSvg = src => /^data:image\/svg|\.svg(?:$|\?)/i.test(String(src || ''));
    const attachContainer = 'uploader-file-preview,gem-media-attachment,[data-file-id],[data-attachment-id],[data-creation-reference-tile],[data-creation-reference-image],[data-testid*="attachment" i],[data-testid*="file-preview" i],[data-testid*="image-preview" i],[class*="attachment" i],[class*="preview-image" i],[class*="thumbnail" i]';
    const withinScope = (el, sel) => {
      const m = el.closest(sel);
      return Boolean(m && m !== scope && scope.contains(m));
    };
    const skipOverlay = (el, inAttach) => Boolean(
      withinScope(el, 'nav,aside,[class*="avatar" i],[data-testid*="avatar" i]') ||
      (!inAttach && !el.closest('uploader-file-preview,gem-media-attachment,mat-chip-listbox') && withinScope(el, '[role="menu"],[role="listbox"]'))
    );
    const recordMedia = (card, src, decoded) => {
      const key = src || card;
      const prev = mediaMap.get(key);
      if (prev) prev.ready = prev.ready && decoded;
      else mediaMap.set(key, { el: card, ready: decoded });
    };
    for (const img of scope.querySelectorAll('img')) {
      if (!visible(img)) continue;
      const inAttach = Boolean(img.closest(attachContainer));
      if (skipOverlay(img, inAttach)) continue;
      const src = img.currentSrc || img.getAttribute('src') || '';
      if (isSvg(src)) continue;
      const box = img.getBoundingClientRect();
      if (!inAttach && (box.width < 24 || box.height < 24)) continue;
      const card = img.closest(attachContainer) || img.closest('button') || img;
      recordMedia(card, src, Boolean(img.complete && img.naturalWidth > 0 && img.naturalHeight > 0));
    }
    for (const tile of scope.querySelectorAll('div, span, button, figure, a, li')) {
      if (!visible(tile) || tile.querySelector('img')) continue;
      const inAttach = tile.matches(attachContainer) || Boolean(tile.closest(attachContainer));
      if (skipOverlay(tile, inAttach)) continue;
      const bg = tile.style?.backgroundImage || window.getComputedStyle?.(tile)?.backgroundImage || '';
      const bgMatch = String(bg).match(/url\(["']?(.*?)["']?\)/i);
      const bgUrl = bgMatch?.[1] || '';
      if (!bgUrl || isSvg(bgUrl)) continue;
      const box = tile.getBoundingClientRect();
      if (!inAttach && (box.width < 32 || box.height < 32)) continue;
      const card = tile.closest(attachContainer) || tile.closest('button') || tile;
      recordMedia(card, bgUrl, true);
    }
    const entries = [...mediaMap.values()];
    const errRe = /上传未成功|上传失败|目前处理上传内容时遇到问题|upload failed|failed to upload|trouble processing/i;
    const alertHit = [...document.querySelectorAll('[role="alert"],[class*="toast" i]')].find(el => visible(el) && errRe.test(normalizePrompt(el.textContent || '')));
    const scopeErrEl = [...scope.querySelectorAll('div,span,p,button')].find(el =>
      visible(el) && !el.closest('[contenteditable="true"],textarea') && errRe.test(normalizePrompt(el.textContent || '')));
    const uploadError = (alertHit && normalizePrompt(alertHit.textContent || '')) || (scopeErrEl && normalizePrompt(scopeErrEl.textContent || '')) || '';
    return { ready: !busy && entries.every(v => v.ready), images: entries.map(v => v.el), uploadError: uploadError.slice(0, 80) };
  };
`
