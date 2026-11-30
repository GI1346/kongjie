/** Flow 素材选择器的列表、详情确认与文件上传入口。 */
export const FLOW_REFERENCE_PICKER = `
  const flowFileInput = (editor) => {
    const ownsInput = (el) => flowComposerScope(editor)?.contains(el) || flowPicker()?.contains(el);
    const inputs = [...document.querySelectorAll('input[type="file"]')].filter((el) => !el.disabled);
    const acceptsImage = (el) => /image|\\.(png|jpe?g|webp)/i.test(el.accept || el.getAttribute('accept') || '');
    return inputs.find((el) => ownsInput(el) && (acceptsImage(el) || !el.accept))
      || (inputs.length === 1 && acceptsImage(inputs[0]) ? inputs[0] : null);
  };
  const flowPicker = () => [...document.querySelectorAll('flow-add-menu-popover-content')].find(visible);
  const flowUploadButton = (picker) => picker && [...picker.querySelectorAll('button.upload-button, flow-add-menu-side-nav button')]
    .find((button) => {
      if (!visible(button) || button.disabled) return false;
      if (button.matches('.sidebar-upload-btn, .upload-button')) return true;
      const label = button.getAttribute('aria-label') || normText(button.querySelector('.upload-text'));
      return /^(上传媒体|上传文件|upload media|upload files?)$/i.test(label);
    });
  const selectFlowOption = async (editor, picker, option, ref) => {
    if (option.getAttribute('aria-selected') !== 'true') await tClick(option);
    if (picker) {
      for (let n = 0; n < 32 && visible(picker) && picker.isConnected; n++) {
        if (hasFlowRef(flowAttachments(editor), ref)) break;
        const detail = picker.querySelector('flow-add-menu-detail-pane');
        const confirm = detail?.querySelector('button.detail-add-to-prompt-btn');
        const checked = [...picker.querySelectorAll('[role="option"][aria-selected="true"]')];
        if (checked.some((el) => el !== option)) throw new Error('Flow 选择器同时选中了其他素材，已停止提交');
        const preview = ref && detail && matchFlowImage([...detail.querySelectorAll('img')], ref);
        if (confirm && visible(confirm) && !confirm.disabled && (checked.includes(option) || preview)) {
          await tClick(confirm);
          break;
        }
        await sleep(200);
      }
    }
  };
  const uploadedOption = (picker, name = 'ref.png') => {
    const stem = name.replace(/\\.[^.]+$/, '');
    const titles = [name, stem, '0-' + name, '0-' + stem];
    const matches = [...picker.querySelectorAll('flow-add-menu-asset-list [role="option"]')].filter((el) => {
      const title = normText(el.querySelector('.asset-title'));
      return visible(el) && !el.disabled && titles.includes(title);
    });
    return matches.length === 1 ? matches[0] : null;
  };
`
