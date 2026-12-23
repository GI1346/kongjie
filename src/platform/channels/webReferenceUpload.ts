/** 选择网页上传控件，按控件能力分批并等候本轮附件。 */
export const WEB_REFERENCE_UPLOAD = `
  const pickFileInput = (root = document, multi = false) => {
    const all = [...root.querySelectorAll('input[type="file"]')];
    const isMulti = (i) => Boolean(i.multiple || i.hasAttribute?.('multiple'));
    const isImage = (i) => /image/i.test(i.accept || '');
    return all.find((i) => isMulti(i) && isImage(i)) || (multi && all.find(isMulti)) || all.find(isImage) || all[all.length - 1] || null;
  };
  // Single-file controls can append attachments across changes, but cannot receive a FileList of two.
  const uploadReferenceFiles = async (files, input, upload, attachmentState) => {
    if (files.length === 1 || input?.multiple || input?.hasAttribute?.('multiple')) {
      await upload(files);
      return;
    }
    for (let index = 0; index < files.length; index++) {
      await upload([files[index]]);
      if (index + 1 === files.length) break;
      let ready = false;
      for (let attempt = 0; attempt < 160; attempt++) {
        const state = attachmentState();
        if (state.ready && state.count === index + 1) { ready = true; break; }
        await sleep(250);
      }
      if (!ready) throw new Error('参考图 ' + (index + 1) + ' 未完成挂载，已停止上传');
    }
  };
`

/** 对话站点的文件选择器、附件菜单及草稿预览。 */
export const CHAT_REFERENCE_UPLOAD = `
  const uploadChatFiles = async (editor, inputs) => {
    const form = chatComposer(editor);
    const multi = inputs.length > 1;
    let input = pickFileInput(form, multi) || pickFileInput(document, multi);
    if (input) { const r = await tSetFiles(input, inputs); if (!r.ok) throw new Error(SPEC.name + ' 参考图上传失败：' + r.err); return; }
    const ATTACH_RE = reOf(SPEC.attachLabel);
    const pickAttachBtn = (scope) => scope ? [...scope.querySelectorAll('button, [role="button"]')].find((b) => visible(b) && (ATTACH_RE.test((b.getAttribute('aria-label') || '') + ' ' + normText(b)) || normText(b) === '+')) : null;
    const btn = ATTACH_RE && (pickAttachBtn(form) || pickAttachBtn(document));
    const tryChoose = async (el) => {
      const chosen = await tChooseFiles(el, inputs);
      if (!chosen.ok) return false;
      if (document.querySelector('[role="menu"]')) await tEscape();
      return true;
    };
    if (btn) {
      if (typeof tChooseFiles === 'function') { if (await tryChoose(btn)) return; }
      else await tClick(btn);
      await sleep(350);
      input = pickFileInput(form, multi) || pickFileInput(document, multi);
      if (!input && typeof tChooseFiles === 'function') {
        const MENU_RE = /上传图片|上传照片|上传参考图|上传文件|本地上传|从本地上传|添加参考图|添加图片|添加照片|添加文件|upload\\s*(?:image|photo|file)|add\\s*photos?/i;
        const menuItem = [...document.querySelectorAll('[role="menu"] button, [role="menu"] [role^="menuitem"], [role="listbox"] [role="option"], [data-radix-popper-content-wrapper] button, [popover] button, .t-popup__content button, .t-popup__content li, .yb-dropdown button, .yb-dropdown li, [class*="popover" i] button, [class*="dropdown" i] li')]
          .find((el) => visible(el) && MENU_RE.test((el.getAttribute('aria-label') || '') + ' ' + normText(el)));
        if (menuItem) { if (await tryChoose(menuItem)) return; await sleep(300); input = pickFileInput(form, multi) || pickFileInput(document, multi); }
      }
    }
    if (!input) throw new Error(SPEC.name + ' 页面里没找到图片上传入口（已尝试原生拦截），请在项目浏览器里手动添加参考图后重试');
    const r = await tSetFiles(input, inputs);
    if (!r.ok) throw new Error(SPEC.name + ' 参考图上传失败：' + r.err);
    if (document.querySelector('[role="menu"]')) await tEscape();
  };
  const attachChatInputs = async (editor, inputs) => {
    if (!inputs?.length) return;
    const current = () => chatEditor() || editor;
    if (chatAttachmentState(current()).images.length) throw new Error('参考图校验失败：输入框中存在其他草稿图片');
    const input = pickFileInput(chatComposer(current()), true) || pickFileInput(document, true);
    await uploadReferenceFiles(inputs, input, files => uploadChatFiles(current(), files), () => {
      const state = chatAttachmentState(current());
      return { count: state.images.length, ready: state.ready };
    });
  };
`
