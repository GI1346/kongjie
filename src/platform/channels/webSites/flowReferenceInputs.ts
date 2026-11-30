/** Flow 站内素材选择与上传，拼入同一个网页驱动作用域。 */
export const FLOW_REFERENCE_INPUTS = `
  const flowMediaKey = (src) => {
    try {
      const u = new URL(src, location.href);
      // Flow 的 /asb/ 签名路径标识素材；画廊和选择器可请求不同尺寸。
      if (u.hostname === 'flow.google.com' && u.pathname.startsWith('/asb/')) return u.origin + u.pathname.replace(/=s[0-9]+(?:-[a-z0-9-]+)?$/i, '');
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
    return typeof ref.fromEndIndex === 'number' ? imgs[imgs.length - 1 - ref.fromEndIndex] : null;
  };
  const flowComposerScope = (editor) => {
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
    const selector = 'img, canvas, [style*="background-image"], [data-testid*="attachment"], [aria-label*="移除"], [aria-label*="Remove"], [aria-label*="删除"]';
    return [...scope.querySelectorAll(selector)].filter((el) => {
      const layer = el.closest('[role="dialog"], [role="listbox"], [role="menu"], [data-radix-popper-content-wrapper]');
      return visible(el) && (!layer || layer.contains(current));
    });
  };
  const hasFlowRef = (attachments, ref) => Boolean(ref?.cardUrl && attachments.some((el) => {
    const bg = el.style?.backgroundImage || '';
    const src = el.currentSrc || el.src || bg.match(/^url\\(["']?(.*?)["']?\\)$/)?.[1];
    return src && flowMediaKey(src) === flowMediaKey(ref.cardUrl);
  }));
  const waitForFlowAttachment = async (editor, before, ref) => {
    for (let i = 0; i < 32; i += 1) {
      const attachments = flowAttachments(editor);
      if (hasFlowRef(attachments, ref) || attachments.length > before) return;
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
    const before = flowAttachments(editor).length;
    await tClick(item);
    await waitForFlowAttachment(editor, before, ref);
    return true;
  };
  const attachFlowInputs = async (editor, inputs) => {
    for (const item of inputs || []) {
      if (!editor.isConnected) editor = flowPickEditor();
      if (!editor) throw new Error('未找到 Google Flow 提示词输入框');
      const ref = item.flowRef || (item.flowCardUrl ? { cardUrl: item.flowCardUrl } : null);
      if (hasFlowRef(flowAttachments(editor), ref)) continue;
      if (ref && await attachFlowCardToPrompt(editor, ref)) continue;
      const before = flowAttachments(editor).length;
      const existing = new Set(document.querySelectorAll('img'));
      const addBtn = flowComposerButtons(editor).find((b) =>
        /^([+]|add|add_2|add_circle|添加)$/i.test(normText(b)) ||
        /添加|Add|上传|Upload|attach/i.test([b.getAttribute('aria-label'), b.title].join(' ')));
      let input = pickFileInput();
      let selected = false;
      if (addBtn && (ref || !input)) {
        await tClick(addBtn);
        for (let i = 0; i < 12; i += 1) {
          await sleep(200);
          const layer = flowOpenLayer();
          const candidates = [...(layer || document).querySelectorAll('img')].filter((img) => visible(img) && (layer || !existing.has(img)));
          const hit = ref && matchFlowImage(candidates, ref);
          if (hit) {
            await tClick(hit.closest('button, [role="option"], [role="button"]') || hit);
            selected = true;
            break;
          }
          input = pickFileInput();
          if (input && !ref) break;
        }
      }
      if (!selected) {
        if (!input) {
          await flowCloseLayers(null);
          throw new Error('Google Flow 页面里没找到图片上传入口（为避免触发异常活动，不会模拟系统选文件），请在项目浏览器里手动把参考图加入提示后重试');
        }
        const r = await tSetFiles(input, [item]);
        if (!r.ok) throw new Error('参考图上传失败：' + r.err);
      }
      await waitForFlowAttachment(editor, before, ref);
      await flowCloseLayers(null);
    }
  };

`
