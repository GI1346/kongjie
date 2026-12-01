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
      if (verifyInputs && !(await verifyInputs(ed))) { lastBlocker = '参考图仍在上传或预览未完成'; await sleep(250); continue; }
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
        const inputsOk = !verifyInputs || await verifyInputs(current);
        const stillSameSend = send === getSend(current) && canSend(send) && clearAtCenter(send);
        if (!inputsOk || !stillSameSend) {
          lastBlocker = !inputsOk ? '参数确认后参考图状态未就绪' : '参数确认后发送按钮发生变化';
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
  const chatComposer = ed => {
    const direct = ed.closest('form, [data-testid="composer"], [data-testid="chat-input"], [data-testid="dropzone"], .agent-chat__input-box, input-area-v2, [data-creation-input-area], [class*="composer" i], [class*="input-box" i]');
    if (direct) return direct;
    let cur = ed.parentElement;
    for (let i = 0; i < 6 && cur && !cur.matches('body,main,article'); i++, cur = cur.parentElement) {
      if (cur.getBoundingClientRect().height > 360) break;
      if (cur.querySelector('img, input[type="file"], [data-file-id], [data-attachment-id]')) return cur;
    }
    return ed.parentElement?.parentElement;
  };
  const chatAttachmentState = ed => {
    const scope = chatComposer(ed);
    if (!scope) return { ready: false, images: [] };
    const busy = [scope, ...scope.querySelectorAll('[aria-busy="true"], [role="progressbar"], [data-status="uploading"], [data-state="uploading"], [class*="uploading" i], [class*="spinner" i]')]
      .some(el => el !== scope ? visible(el) : el.getAttribute('aria-busy') === 'true');
    const images = new Map();
    const attachContainer = '[data-file-id],[data-attachment-id],[data-creation-reference-tile],[data-creation-reference-image],[data-testid*="attachment" i],[data-testid*="file-preview" i],[data-testid*="image-preview" i],[class*="attachment" i],[class*="preview-image" i],[class*="thumbnail" i]';
    for (const img of scope.querySelectorAll('img')) {
      if (!visible(img)) continue;
      if (img.closest('nav,aside,[class*="avatar" i],[data-testid*="avatar" i],[role="menu"],[role="listbox"]')) continue;
      const inAttach = Boolean(img.closest(attachContainer));
      const box = img.getBoundingClientRect();
      if (!inAttach && (box.width < 24 || box.height < 24)) continue;
      const card = img.closest(attachContainer) || img.closest('button') || img;
      images.set(card, images.get(card) || Boolean(img.complete && img.naturalWidth > 0 && img.naturalHeight > 0));
    }
    for (const tile of scope.querySelectorAll(attachContainer)) {
      if (!visible(tile) || images.has(tile) || tile.querySelector('img')) continue;
      if (tile.closest('nav,aside,[class*="avatar" i],[data-testid*="avatar" i],[role="menu"],[role="listbox"]')) continue;
      const bg = tile.style?.backgroundImage || window.getComputedStyle?.(tile)?.backgroundImage || '';
      if (/url\(/i.test(bg)) images.set(tile, true);
    }
    return { ready: !busy && [...images.values()].every(Boolean), images: [...images.keys()] };
  };
`
