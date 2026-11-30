/** Flow 素材选择器的列表、详情确认与文件上传入口。 */
export const FLOW_REFERENCE_PICKER = `
  const flowFileInput = (editor) => {
    const ownsInput = (el) => flowComposerScope(editor)?.contains(el) || flowPicker()?.contains(el);
    const inputs = [...document.querySelectorAll('input[type="file"]')].filter((el) => !el.disabled);
    const acceptsImage = (el) => /image|\\.(png|jpe?g|webp)/i.test(el.accept || el.getAttribute('accept') || '');
    return inputs.find((el) => ownsInput(el) && (acceptsImage(el) || !el.accept))
      || (inputs.length === 1 && acceptsImage(inputs[0]) ? inputs[0] : null);
  };
  const flowPicker = () => [...document.querySelectorAll('flow-add-menu-popover-content')].find(visible)
    || [...document.querySelectorAll('.cdk-overlay-pane')].find((pane) => visible(pane) && pane.querySelector('button.asset-item'));
  const flowUploadButton = (picker) => picker && [...picker.querySelectorAll('button.upload-button, flow-add-menu-side-nav button')]
    .find((button) => {
      if (!visible(button) || button.disabled) return false;
      if (button.matches('.sidebar-upload-btn, .upload-button')) return true;
      const label = button.getAttribute('aria-label') || normText(button.querySelector('.upload-text'));
      return /^(上传媒体|上传文件|upload media|upload files?)$/i.test(label);
    });
  const flowAddButton = (editor) => [...flowComposerScope(editor).querySelectorAll('button.add-ingredient-button')].find(visible) || flowComposerButtons(editor).find((b) =>
    /^([+]|add|add_2|add_circle|添加)$/i.test(normText(b)) ||
    /添加|Add|上传|Upload|attach/i.test([b.getAttribute('aria-label'), b.title].join(' ')));
  const uploadThroughFlowPicker = async (editor, addBtn, file) => {
    if (!flowFileInput(editor) && !flowPicker() && addBtn) await tClick(addBtn);
    let input, upload;
    for (let n = 0; n < 12; n++) {
      input = flowFileInput(editor);
      upload = flowUploadButton(flowPicker());
      if (input || upload) break;
      await sleep(200);
    }
    if (!input && !upload) throw new Error('Google Flow 素材选择器未显示这张参考图或上传按钮，已停止提交');
    if (input) return tSetFiles(input, [file]);
    await bringIntoView(upload);
    return nativeCall({ kind: 'chooseFiles', ...centerOf(upload), files: [file] }, 65000);
  };
  const selectFlowOption = async (editor, picker, option, ref) => {
    const selected = '[role="option"][aria-selected="true"], button.asset-item-active';
    if (!option.matches(selected)) await tClick(option);
    if (picker) {
      for (let n = 0; n < 32 && visible(picker) && picker.isConnected; n++) {
        if (hasFlowRef(flowAttachments(editor), ref)) break;
        const detail = picker.querySelector('flow-add-menu-detail-pane') || picker;
        const confirm = detail?.querySelector('button.detail-add-to-prompt-btn');
        const checked = [...picker.querySelectorAll(selected)];
        if (checked.some((el) => el !== option)) throw new Error('Flow 选择器同时选中了其他素材，已停止提交');
        const preview = ref && detail !== picker && matchFlowImage([...detail.querySelectorAll('img')], ref);
        if (confirm && visible(confirm) && !confirm.disabled && (checked.includes(option) || preview)) {
          await tClick(confirm);
          break;
        }
        await sleep(200);
      }
    }
  };
  const pickKnownFlowImage = async (editor, addBtn, ref) => {
    const existing = new Set(document.querySelectorAll('img'));
    if (!flowPicker()) await tClick(addBtn);
    for (let n = 0; n < 12; n++) {
      await sleep(200);
      const picker = flowPicker();
      const layer = picker || flowOpenLayer();
      const list = layer?.querySelector('flow-add-menu-asset-list') || layer;
      const candidates = [...(list || document).querySelectorAll('img')].filter((img) => visible(img) && (layer || !existing.has(img)));
      const hit = matchFlowImage(candidates, ref);
      if (hit) {
        await selectFlowOption(editor, picker, hit.closest('button, [role="option"], [role="button"]') || hit, ref);
        return true;
      }
    }
    return false;
  };
  const uploadedOption = (picker, name = 'ref.png') => {
    const stem = name.replace(/\\.[^.]+$/, '');
    const titles = [name, stem, '0-' + name, '0-' + stem];
    const matches = [...picker.querySelectorAll('flow-add-menu-asset-list [role="option"], button.asset-item')].filter((el) => {
      const title = el.querySelector('.asset-title');
      const lines = title ? [normText(title)] : (el.innerText || '').split('\\n').map((line) => line.trim());
      return visible(el) && !el.disabled && lines.some((line) => titles.includes(line));
    });
    return matches.length === 1 ? matches[0] : null;
  };
`
