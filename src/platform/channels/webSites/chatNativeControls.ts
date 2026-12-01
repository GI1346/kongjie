/** 网页原生参数，仅在编辑区与其弹层中查找。点击与复核共用相同的选中态读法。 */
export const CHAT_NATIVE_CONTROLS = String.raw`
  const controlSelector = 'button, [role="button"], [role="tab"], [role="radio"], [role="switch"], [role="combobox"], [role^="menuitem"], [role="option"], [data-application-id], .ds-toggle-button';
  const menuSelector = '[role="menu"], [role="listbox"], [popover], [data-radix-popper-content-wrapper], [data-creation-option-menu-open="true"]';
  const compact = value => String(value ?? '').trim().toLowerCase().replace(/\s+/g, '').replace(/[×✕]/g, 'x');
  const buttons = root => root ? [...root.querySelectorAll(controlSelector)].filter(visible) : [];
  const menus = () => [...document.querySelectorAll(menuSelector)].filter(visible);
  const controlRoot = ed => {
    const form = ed.closest('form, .agent-chat__input-box, .app-search-bar, [data-testid*="composer"], [class*="composer" i]');
    if (form) return form;
    let ancestor = ed.parentElement;
    for (let i = 0; ancestor && !ancestor.matches('body,main,article') && i < 8; i++, ancestor = ancestor.parentElement) {
      if (buttons(ancestor).length >= 2) return ancestor;
    }
    return ed.parentElement;
  };
  const words = el => el ? [el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('data-value'), el.getAttribute('data-ratio'), el.value, normText(el),
    ...[...el.querySelectorAll('span, [data-ratio]')].flatMap(node => [node.getAttribute('data-ratio'), normText(node)])].filter(Boolean) : [];
  const labelled = (el, choices) => words(el).some(s => choices.some(c => compact(c) === compact(s)));
  const labelledButton = (root, names) => buttons(root).find(b => labelled(b, names));
  const active = el => Boolean(el && (isOn(el) || el.checked === true || el.hasAttribute('data-selected') && el.getAttribute('data-selected') !== 'false'
    || el.getAttribute('data-active') === 'true' || /(?:^|[\s_-])(?:selected|active|checked)(?:$|[\s_-])/i.test(String(el.className))
    || el.querySelector('[data-creation-option-selected], [data-state="checked"]')));
  const disabledControl = el => !el || el.disabled || el.getAttribute('aria-disabled') === 'true' || el.getAttribute('data-disabled') === 'true';
  const waitControl = async read => { for (let i = 0; i < 24; i++) { const value = read(); if (value) return value; await sleep(100); } return null; };
  const configError = label => { throw new Error(SPEC.name + '：无法确认网页参数「' + label + '」，已停止发送'); };
  const pressControl = async (el, label) => { if (disabledControl(el)) configError(label); await tClick(el); };
  const closePicker = async (trigger, layers) => {
    if (!layers.some(el => el.isConnected && visible(el))) return;
    if (trigger?.isConnected && trigger.getAttribute('aria-expanded') === 'true') await tClick(trigger);
    else await tEscape();
    if (!await waitControl(() => layers.every(el => !el.isConnected || !visible(el)))) configError('收起参数面板');
  };
  const menuFor = (before, trigger) => {
    const owned = trigger.getAttribute('aria-controls');
    const controlled = owned && document.getElementById(owned);
    if (controlled && visible(controlled)) return [controlled];
    const shown = menus().filter(el => !before.has(el) || trigger.contains(el));
    return shown.length ? shown : null;
  };
  const currentPicker = (root, names) => labelledButton(root, names) || buttons(root).find(b =>
    words(b).some(text => names.some(name => compact(text).startsWith(compact(name) + ':') || compact(text).startsWith(compact(name) + '：'))));
  const pickerValue = async ({root, names, values, triggers, group, verify, optional}) => {
    const label = names[0] + ' ' + values[0];
    const opener = () => (triggers?.() || currentPicker(root(), names));
    const chosenInGroup = () => {
      const scope = group?.();
      return scope && labelledButton(scope, values);
    };
    const read = () => {
      const btn = opener();
      return Boolean(btn && (labelled(btn, values) || words(btn).some(text => names.some(n =>
        values.some(v => [':','：'].some(c => compact(text) === compact(n+c+v))))))) || active(chosenInGroup());
    };
    if (read()) return;
    const inGroup = chosenInGroup();
    if (inGroup) {
      if (!verify) await pressControl(inGroup, label);
      if (!await waitControl(read)) configError(label);
      return;
    }
    const trigger = opener();
    if (!trigger) { if (optional) return; configError(label); }
    const before = new Set(menus());
    await pressControl(trigger, label);
    const layers = await waitControl(() => menuFor(before, trigger));
    if (!layers) configError(label);
    try {
      const choice = () => layers.filter(l => l.isConnected && visible(l)).map(l => labelledButton(l, values)).find(Boolean);
      const target = await waitControl(choice);
      if (!target) configError(label);
      if (active(target)) return;
      if (verify) configError(label);
      await pressControl(target, label);
      if (await waitControl(() => read() || active(choice()))) return;
      // 部分弹层选中后立即卸载，压根不显示值的入口必须重新展开读取选中项。
      if (layers.some(el => el.isConnected && visible(el))) configError(label);
      await pickerValue({root, names, values, triggers, group, verify:true});
    } finally { await closePicker(trigger, layers); }
  };
  const configGroup = (root, names) => [...root.querySelectorAll('[role="group"],[role="radiogroup"],fieldset')].find(el =>
    visible(el) && (labelled(el, names) || names.some(n => compact(el.querySelector('legend')?.textContent) === compact(n))));
  const selectImageMode = async (root, names, ready, verify) => {
    if (ready()) return;
    if (verify) configError(names[0]);
    let option = labelledButton(root(), names);
    if (!option) {
      const trigger = currentPicker(root(), ['工具', '更多工具', 'Tools', 'Mode', '模式', '添加', 'Add']);
      await pressControl(trigger, names[0]);
      option = await waitControl(() => [...menus(), root()].map(el => labelledButton(el, names)).find(Boolean));
    }
    await pressControl(option, names[0]);
    if (!await waitControl(ready)) configError(names[0]);
  };
`
