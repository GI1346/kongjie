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
    for (let i = 0; i < 8 && composer && composer.parentElement; i += 1) {
      if (composer.parentElement === document.body || composer.querySelectorAll('button, [role="button"]').length >= 3) break;
      if (composer.parentElement.getBoundingClientRect().height > 320) break;
      composer = composer.parentElement;
    }
    return composer || document.body;
  };
  const flowAttachmentCount = (editor) => [...flowComposerScope(editor).querySelectorAll('img, canvas, [data-testid*="attachment"], [aria-label*="移除"], [aria-label*="Remove"], [aria-label*="删除"]')]
    .filter((el) => visible(el) && !el.closest('[role="dialog"], [role="listbox"], [role="menu"], [data-radix-popper-content-wrapper]')).length;
  const waitForFlowAttachment = async (editor, before) => {
    for (let i = 0; i < 32; i += 1) {
      if (flowAttachmentCount(editor) > before) return;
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
    const before = flowAttachmentCount(editor);
    await tClick(item);
    await waitForFlowAttachment(editor, before);
    return true;
  };
  const attachFlowInputs = async (editor, inputs) => {
    for (const item of inputs || []) {
      const ref = item.flowRef || (item.flowCardUrl ? { cardUrl: item.flowCardUrl } : null);
      if (ref && await attachFlowCardToPrompt(editor, ref)) continue;
      const before = flowAttachmentCount(editor);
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
      await waitForFlowAttachment(editor, before);
      await flowCloseLayers(null);
    }
  };

`
