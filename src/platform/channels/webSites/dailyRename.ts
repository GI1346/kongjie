/** 每日会话重命名逻辑：Flow 项目页专走顶栏 `⋮ → 重命名`（绝不点侧栏「库 +」），其余站点走当前会话条目操作或页头菜单。 */
export const DAILY_RENAME_RUNTIME = String.raw`
  const dailyRenamePattern = /^(?:(?:edit|mode_edit|edit_square|edit_note|border_color|stylus|drive_file_rename_outline)\s*)?(?:edit(?: project)? (?:name|title)|rename(?: (?:chat|project|conversation|conversation title))?|重命名(?:项目|对话|会话|聊天)?|修改(?:名称|标题)|编辑(?:名称|标题|会话)|drive_file_rename_outline|edit)(?:\s*(?:ctrl|cmd|alt|shift|⌘|⌥|⇧).*)?$/i;
  const dailyActionsPattern = /^(?:(?:conversation actions|chat actions|conversation options|project options|more(?: (?:options|actions|project options))?|more_horiz|more_vert|open conversation options|open options|options|对话操作|会话操作|聊天操作|项目操作|菜单|更多(?:项目)?(?:操作|选项)?|…|\.\.\.)(?: 的操作)?|.+?(?:的更多选项|的更多操作))$/i;
  const dailyDialogSel = '[role="dialog"],dialog[open],[aria-modal="true"],.t-dialog';
  const dailyTextFieldSel = 'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="search"]):not(.search-input),[contenteditable="true"]:not(.ProseMirror):not(.ql-editor)';
  const dailyFindField = rowContainer => dailyAll(document, dailyDialogSel).flatMap(d => dailyAll(d, dailyTextFieldSel + ',textarea'))[0]
    || (dailyFlow ? dailyAll(document, 'input.editable-text-input.editing, input.editable-text-input')[0] : null)
    || dailyAll(rowContainer || document, dailyTextFieldSel).find(el => !el.closest('main form, flow-prompt-box, flow-base-prompt-box'))
    || (document.activeElement?.matches?.(dailyTextFieldSel) && !document.activeElement.closest('main form, flow-prompt-box, flow-base-prompt-box') ? document.activeElement : null);
  const dailyFindMenuRename = rowContainer => {
    const layers = dailyAll(document, '[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper],[data-radix-menu-content],.cdk-overlay-pane,[popover],[class*="popover" i],[class*="dropdown" i],.t-popup__content,.yb-dropdown');
    for (const layer of layers) {
      if (layer.querySelector('input[type="file"]') && !dailyText(layer)) continue;
      const hit = dailyControl(layer, dailyRenamePattern)
        || dailyAll(layer, 'li,[role^="menuitem"],[role="option"],button,[role="button"],[class*="dropdown__item" i]')
          .find(el => dailyLabels(el).some(s => dailyRenamePattern.test(s)) || dailyAll(el, 'span,div').some(n => dailyRenamePattern.test(dailyText(n))));
      if (hit) return hit;
    }
    return dailyControl(document, dailyRenamePattern) || dailyControl(rowContainer, dailyRenamePattern);
  };
  const dailyFlowHeaderMore = () => {
    const forbid = /库|集合|collection|folder|工具|tool|新建|create|home|首页|返回|back|media|image|video|download|下载|zoom|scale|aspect|\badd\b|add_2/i;
    const candidates = dailyAll(document, 'button,[role="button"]').filter(el => {
      if (el.closest('nav,aside,[role="menu"],[role="listbox"],form,flow-prompt-box,flow-base-prompt-box')) return false;
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.top > 120 || r.left < 60 || r.left > 720 || r.width > 72 || r.height > 72) return false;
      const label = dailyLabels(el).join(' ');
      if (forbid.test(label) || dailyCompact(label) === '+') return false;
      return dailyActionsPattern.test(label.trim())
        || el.getAttribute('aria-haspopup') === 'menu'
        || /more_vert|more_horiz|more|更多|选项|菜单/i.test(label + ' ' + (el.className || ''));
    });
    candidates.sort((a, b) => {
      const score = el => (/more_vert|more_horiz|更多|menu/i.test(dailyLabels(el).join(' ')) || el.getAttribute('aria-haspopup') === 'menu' ? 0 : 1);
      const d = score(a) - score(b);
      return d !== 0 ? d : a.getBoundingClientRect().top - b.getBoundingClientRect().top;
    });
    return candidates[0] || null;
  };
  const dailyApplyRenameField = async field => {
    if (!field) throw new Error('重命名失败：网页没有显示会话名称输入框');
    await tTypeInto(field, dailyName);
    if (String(field.value ?? field.textContent).trim() !== dailyName) throw new Error('网页会话名称没有完整写入');
    const save = dailyControl(field.closest(dailyDialogSel + ',form'), /^(save|rename|confirm|ok|保存|确认|确定|重命名)$/i);
    if (save) await tClick(save); else await tKey('Enter');
  };
  const dailyFlowProjectRename = async () => {
    if (dailyPageNamed()) return;
    let rename = dailyAll(document, 'button,[role="button"],[role^="menuitem"],[role="option"]').find(el =>
      !el.closest('nav,aside,form,flow-prompt-box,flow-base-prompt-box') &&
      el.getBoundingClientRect().top <= 120 &&
      dailyLabels(el).some(s => dailyRenamePattern.test(s)));
    if (!rename) {
      const more = await dailyWait(dailyFlowHeaderMore, 12);
      if (!more) throw new Error('重命名失败：未找到 Flow 项目顶栏菜单（已跳过侧栏集合按钮）');
      await tClick(more);
      rename = await dailyWait(() => dailyFindMenuRename(null), 12);
    }
    if (!rename) throw new Error('重命名失败：Flow 项目菜单中未找到重命名选项');
    await tClick(rename);
    const field = await dailyWait(() => dailyFindField(null));
    await dailyApplyRenameField(field);
  };
  const dailyRename = async row => {
    if (dailyNamed(row) || dailyPageNamed()) return;
    if (dailyFlow && dailyPath(location.href)) {
      await dailyFlowProjectRename();
      return;
    }
    const rowContainer = dailyResolveContainer(row);
    const isRowOptionFallback = el => {
      if (!el || el === row || el.contains(row)) return false;
      const text = dailyLabels(el).join(' ');
      if (/删除|delete|remove|trash|归档|archive|隐藏|hide|置顶|pin|收藏|star|分享|share|库|集合|新建|add/i.test(text) || dailyCompact(text) === '+') return false;
      return true;
    };
    const findRowOptions = () => dailyControl(rowContainer, dailyActionsPattern)
      || dailyAll(rowContainer, 'button[aria-haspopup="menu"],button[data-testid*="options" i],[data-test-id*="actions"],[data-testid*="more" i],[data-testid*="menu" i],[class*="more" i],[class*="action" i],[class*="operate" i],button,[role="button"]').find(isRowOptionFallback);
    if (rowContainer) {
      await tMove(rowContainer);
      await dailyWait(() => dailyControl(rowContainer, dailyRenamePattern) || findRowOptions(), 6);
    }
    let rename = dailyControl(rowContainer, dailyRenamePattern);
    if (!rename) {
      const options = findRowOptions()
        || (dailyFlow ? null : (
          dailyControl(document, dailyActionsPattern)
          || dailyAll(document, 'main button[aria-haspopup="menu"],main button[aria-label*="actions" i],main button[aria-label*="操作"]')[0]
        ));
      if (options) {
        options.scrollIntoView?.({ block: 'center' });
        await tMove(options);
        await sleep(120);
        await tClick(options);
        await sleep(180);
        rename = await dailyWait(() => dailyFindMenuRename(rowContainer), 12);
      }
    }
    let field = null;
    if (rename) {
      await tClick(rename);
      field = await dailyWait(() => dailyFindField(rowContainer));
    } else if (rowContainer && !rowContainer.matches('a[href]') && !rowContainer.querySelector('a[href]')) {
      await tClick(rowContainer);
      await sleep(180);
      field = await dailyWait(() => dailyFindField(rowContainer), 8);
      if (!field) {
        await tClick(rowContainer);
        field = await dailyWait(() => dailyFindField(rowContainer), 8);
      }
    }
    await dailyApplyRenameField(field);
  };
`
