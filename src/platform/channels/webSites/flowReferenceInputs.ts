import { FLOW_REFERENCE_PICKER } from './flowReferencePicker'

/** Flow 站内素材选择与上传，拼入同一个网页驱动作用域。 */
export const FLOW_REFERENCE_INPUTS = `
  const flowMediaKey = (src) => {
    try {
      const u = new URL(src, location.href);
      // Flow 的 /asb/ 签名路径标识素材；画廊和选择器可请求不同尺寸。
      if (u.hostname === 'flow.google.com' && u.pathname.startsWith('/asb/')) {
        u.pathname = u.pathname.replace(/=s[0-9]+(?:-[a-z0-9-]+)?$/i, '');
        for (const param of ['w', 'h', 'width', 'height', 'sz']) u.searchParams.delete(param);
        u.searchParams.sort();
        return u.origin + u.pathname + u.search;
      }
      if (u.hostname === 'storage.googleapis.com') return u.origin + u.pathname;
    } catch { /* 本地 URL 仍可精确匹配 */ }
    return src;
  };
  const matchFlowImage = (images, ref) => {
    if (!ref.cardUrl) return null;
    const key = flowMediaKey(ref.cardUrl);
    return images.find((img) => flowMediaKey(img.currentSrc || img.src) === key) || null;
  };
  const findFlowCardMedia = (ref) => {
    if (!ref || (ref.projectUrl && new URL(ref.projectUrl).pathname !== location.pathname)) return null;
    const imgs = listFlowGalleryImages();
    if (ref.cardUrl) return matchFlowImage(imgs, ref);
    return null; // A gallery position can point to a different image after a new generation.
  };
  const flowComposerScope = (editor) => {
    const box = editor.closest('flow-base-prompt-box, flow-prompt-box');
    if (box) return box;
    let composer = editor.parentElement;
    while (composer && composer.parentElement) {
      const parent = composer.parentElement;
      if (parent.matches('body, html, main, [role="main"]') || parent.getBoundingClientRect().height > 320) break;
      composer = parent;
    }
    return composer;
  };
  const flowAttachments = (editor) => {
    const current = editor.isConnected ? editor : flowPickEditor();
    const scope = current && flowComposerScope(current);
    if (!scope) return [];
    const selector = 'img, canvas, [style*="background-image"]';
    return [...scope.querySelectorAll(selector)].filter((el) => {
      const layer = el.closest('flow-add-menu-popover-content, .cdk-overlay-pane, [role="dialog"], [role="listbox"], [role="menu"], [data-radix-popper-content-wrapper]');
      return visible(el) && (!layer || layer.contains(current));
    });
  };
  const attachmentSrc = (el) => el.currentSrc || el.src || (el.style?.backgroundImage || '').match(/^url\\(["']?(.*?)["']?\\)$/)?.[1] || '';
  const hasFlowRef = (attachments, ref) => Boolean(ref?.cardUrl && attachments.some((el) => {
    const src = attachmentSrc(el);
    return src && flowMediaKey(src) === flowMediaKey(ref.cardUrl);
  }));
  const waitForFlowAttachment = async (editor, before, ref) => {
    for (let i = 0; i < 32; i += 1) {
      const attachments = flowAttachments(editor);
      if (hasFlowRef(attachments, ref)) return;
      const added = attachments.map(attachmentSrc).filter((src) => !before.includes(src));
      if (attachments.length > before.length && added.length === 1 &&
          (!ref?.cardUrl || !added[0].includes('flow.google.com/asb/'))) return added[0];
      await sleep(250);
    }
    throw new Error('参考图未能挂入 Google Flow 输入框，已中止本次生成以防漏带参考图');
  };
  const attachFlowCardToPrompt = async (editor, ref) => {
    const mediaEl = findFlowCardMedia(ref);
    if (!mediaEl || !(await openFlowCardMenu(mediaEl, true))) return false;
    const item = [...(flowOpenLayer() || document).querySelectorAll('[role="menuitem"], [role="option"], button, li, div[tabindex]')]
      .filter((el) => visible(el) && /(?:添加|加入|添加为).{0,5}(?:提示|参考|素材)|add to prompt|use as (?:an? )?(?:ingredient|reference)/i.test([normText(el), el.getAttribute('aria-label'), el.title].join(' ')))
      .sort((a, b) => normText(a).length - normText(b).length)[0];
    if (!item) { await tEscape(); await sleep(180); return false; }
    const before = flowAttachments(editor).map((el) => attachmentSrc(el));
    await tClick(item);
    await waitForFlowAttachment(editor, before, ref);
    return true;
  };
${FLOW_REFERENCE_PICKER}
  const attachFlowInputs = async (editor, inputs, cfg, learned = []) => {
    for (const [inputIndex, item] of (inputs || []).entries()) {
      if (!editor.isConnected) editor = flowPickEditor();
      if (!editor) throw new Error('未找到 Google Flow 提示词输入框');
      const ref = item.flowRef || (item.flowCardUrl ? { cardUrl: item.flowCardUrl } : null);
      if (hasFlowRef(flowAttachments(editor), ref)) continue;
      if (ref && await attachFlowCardToPrompt(editor, ref)) continue;
      const before = flowAttachments(editor).map((el) => attachmentSrc(el));
      const existing = new Set(document.querySelectorAll('img'));
      const addBtn = [...flowComposerScope(editor).querySelectorAll('button.add-ingredient-button')].find(visible) || flowComposerButtons(editor).find((b) =>
        /^([+]|add|add_2|add_circle|添加)$/i.test(normText(b)) ||
        /添加|Add|上传|Upload|attach/i.test([b.getAttribute('aria-label'), b.title].join(' ')));
      let input = flowFileInput(editor);
      let upload = null;
      let selected = false;
      let uploadedUrl = '';
      if (addBtn && (ref || !input)) {
        await tClick(addBtn);
        for (let i = 0; i < 12; i += 1) {
          await sleep(200);
          const picker = flowPicker();
          const layer = picker || flowOpenLayer();
          const list = layer?.querySelector('flow-add-menu-asset-list') || layer;
          const candidates = [...(list || document).querySelectorAll('img')].filter((img) => visible(img) && (layer || !existing.has(img)));
          const hit = ref && matchFlowImage(candidates, ref);
          if (hit) {
            const option = hit.closest('button, [role="option"], [role="button"]') || hit;
            await selectFlowOption(editor, picker, option, ref);
            selected = true;
            break;
          }
          input = flowFileInput(editor);
          upload = picker && [...picker.querySelectorAll('button.upload-button, flow-add-menu-side-nav button')]
            .find((el) => visible(el) && !el.disabled && (el.matches('.upload-button') || /^(上传媒体|上传文件|upload media|upload files?)$/i.test(el.getAttribute('aria-label') || '')));
          if ((input || upload) && !ref) break;
        }
      }
      if (!selected) {
        if (!input && !upload) {
          await flowCloseLayers(null);
          throw new Error('Google Flow 素材选择器未显示这张参考图或上传按钮，已停止提交');
        }
        if (!item.base64) throw new Error('缺少这张参考图的画布文件，已停止上传');
        const priorPicker = flowPicker();
        const uploadItem = priorPicker && uploadedOption(priorPicker, item.name)
          ? { ...item, name: Date.now() + '-' + item.name } : item;
        if (upload && !input) await bringIntoView(upload);
        const r = input ? await tSetFiles(input, [uploadItem]) : await nativeCall({
          kind: 'chooseFiles', ...centerOf(upload), files: [{ name: uploadItem.name || 'ref.png', base64: item.base64 }],
        }, 65000);
        if (!r.ok) throw new Error('参考图上传失败：' + r.err);
        for (let n = 0; n < 100; n++) {
          const picker = flowPicker();
          if (!picker || flowAttachments(editor).length > before.length) break;
          const uploaded = uploadedOption(picker, uploadItem.name);
          if (uploaded) {
            const preview = uploaded.querySelector('img');
            uploadedUrl = preview ? attachmentSrc(preview) : '';
            await selectFlowOption(editor, picker, uploaded, uploadedUrl ? { cardUrl: uploadedUrl } : null);
            break;
          }
          await sleep(250);
        }
      }
      const mounted = await waitForFlowAttachment(editor, before, selected ? ref : uploadedUrl ? { cardUrl: uploadedUrl } : null);
      const cardUrl = [uploadedUrl, mounted].find((url) => /^https?:[/][/]/i.test(url || ''));
      if (!selected && cardUrl) learned.push({ inputIndex, cardUrl, projectUrl: location.href });
      await flowCloseLayers(null);
    }
    return learned;
  };

`
