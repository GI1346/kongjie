/** Flow 图片卡片先挂载，再加载媒体。拖入和最终提交共用卡片就绪条件。 */
export const FLOW_REFERENCE_READINESS = `
  const flowReferencesBusy = (scope) => Boolean(scope && (
    scope.querySelector('flow-ingredient-chip [aria-busy="true"], flow-ingredient-chip[aria-busy="true"], flow-ingredient-chip flow-soupy-overlay') ||
    [...scope.querySelectorAll('[role="progressbar"], mat-spinner, mat-progress-spinner')].some(visible)
  ));
  const flowImageChipsReady = (scope, expected) => {
    if (!scope) return false;
    const chips = [...scope.querySelectorAll('flow-ingredient-chip')];
    if (chips.some((chip) => chip.querySelector('.disabled-error-icon, .disabled-cancel-icon')))
      throw new Error('Flow 报告参考图加载失败，已停止提交');
    return chips.length === expected && chips.every((chip) => {
      const img = chip.querySelector('img.chip-image, img');
      if (!img || !visible(img) || !img.complete || !img.naturalWidth) return false;
      const style = window.getComputedStyle(img);
      return style.visibility !== 'hidden' && style.opacity !== '0' && !chip.querySelector('.chip-placeholder, .chip-container-disabled');
    });
  };
  const waitForFlowReferenceSubmit = async (editor, cfg) => {
    let stable = 0, previousButton = null, previousMedia = '';
    for (let n = 0; n < 360; n++) {
      const current = editor.isConnected ? editor : flowPickEditor();
      const scope = current && flowComposerScope(current);
      const modern = current?.closest('flow-base-prompt-box, flow-prompt-box');
      const button = scope && [...scope.querySelectorAll('button')].find((el) => visible(el) && (
        el.matches('button.generate-icon-button, button.submit-label-button, button[type="submit"]') ||
        /^(arrow_forward|开始生成|生成|generate|create)$/i.test(el.getAttribute('aria-label') || normText(el))
      ));
      const media = scope ? [...scope.querySelectorAll('flow-ingredient-chip img')].map(attachmentSrc).join('|') : '';
      if (button && !button.disabled && !button.hasAttribute('disabled') && button.getAttribute('aria-disabled') !== 'true' &&
          !flowReferencesBusy(scope) && (!modern || cfg.kind !== 'image' || flowImageChipsReady(scope, cfg.inputs.length))) {
        await bringIntoView(button);
        const point = centerOf(button);
        const hit = document.elementFromPoint(point.x, point.y);
        if (hit && button.contains(hit)) {
          stable = button === previousButton && media === previousMedia ? stable + 1 : 1;
          if (stable >= 3) return button;
          previousButton = button;
          previousMedia = media;
        } else stable = 0;
      } else stable = 0;
      await sleep(250);
    }
    throw new Error('Flow 参考图仍未加载完成或生成按钮不可用，已停止提交');
  };
`
