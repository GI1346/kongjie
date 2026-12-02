/** 豆包网页输入区的模式和参数选择。挂图与发送期间重新读取同一输入区。 */
export const DOUBAO_CONTROLS = String.raw`
  const modeNames = { chat: '对话', image: '图片生成', video: '视频生成' }, controls = 'button, [role="button"], [role="tab"], [role="combobox"], [tabindex], [data-testid], label, span, div';
  const popup = '[role="menu"], [role="listbox"], [role="dialog"], [data-radix-popper-content-wrapper], [class*="popover-content"]';
  const composer = () => {
    const ed = pickEditor();
    return ed?.closest('[data-testid="chat_input"], form, [data-testid="chat-input-container"], [data-testid="chat_input_container"]') || ed?.parentElement?.parentElement;
  };
  const labelOf = el => (normText(el) || el.getAttribute('aria-label') || el.title || '').trim().replace(/：/g, ':').replace(/\s*:\s*/g, ':');
  const items = (root, selector = controls) => [...(root?.querySelectorAll(selector) || [])].filter(visible), local = () => items(composer()).filter(el => !el.closest(popup) && !el.closest('textarea, [contenteditable="true"], [role="textbox"]'));
  const smallest = (list, test) => list.filter(test).find(el => !list.some(other => other !== el && el.contains(other) && test(other)));
  const press = el => tClick(el.closest('button, [role="button"], [role="option"], [role="menuitem"], [role="tab"]') || el);
  const waitFor = async (read, reason) => {
    for (let i = 0; i < 40; i++) { const result = read(); if (result) return result; await sleep(200); }
    throw new Error('豆包' + reason);
  };
  const modeOf = () => {
    const skill = items(composer(), '[data-testid="skill_input_exit_button"]').map(labelOf);
    if (skill.includes(modeNames.image)) return 'image';
    if (skill.includes(modeNames.video)) return 'video';
    const all = local();
    const active = all.filter(el => isOn(el) || el.getAttribute('data-testid') === 'chat_input_action_mode');
    const media = all.filter(el => !el.closest('[data-testid^="skill_bar_button"]'));
    for (const [kind, family] of [['video', /Seedance/i], ['image', /Seedream/i]]) {
      if (active.some(el => labelOf(el) === modeNames[kind]) ||
          media.some(el => /^(?:模型[: ]*)?(?:Seedream|Seedance)\b/i.test(labelOf(el)) && family.test(labelOf(el)) && labelOf(el).length < 45)) return kind;
    }
    return (active.some(el => labelOf(el) === '对话') || (!skill.length && local().some(el => /^(?:快速|深度思考|专家)$/.test(labelOf(el))))) ? 'chat' : null;
  };
  const chooseMode = async kind => {
    if (modeOf() === kind) return;
    const exit = items(composer(), '[data-testid="skill_input_exit_button"]')[0];
    if (exit) {
      await press(exit);
      await waitFor(() => modeOf() === 'chat', '未能返回对话模式');
      if (kind === 'chat') return;
    }
    const label = modeNames[kind];
    const entry = () => smallest(local(), el => labelOf(el) === label && (kind !== 'chat' || el.closest('button, [role="button"], [role="tab"]')));
    let target = entry();
    if (!target) {
      const more = smallest(local(), el => /^更多技能$/.test(labelOf(el)));
      if (more && kind !== 'chat') await press(more);
      target = await waitFor(() => entry() || smallest(items(document).filter(el => el.closest(popup)), el => labelOf(el) === label), '找不到「' + label + '」模式入口');
    }
    await press(target);
    if (modeOf() !== kind) {
      const option = smallest(items(document).filter(el => el.closest(popup)), el => labelOf(el) === label);
      if (option) await press(option);
    }
    await waitFor(() => modeOf() === kind, '未确认已切换到「' + label + '」模式');
  };
  const setChoice = async (name, value, field, matches) => {
    const trigger = () => {
      const all = local();
      return all.find(el => el.matches('button, [role="button"], [role="combobox"]') && field(labelOf(el))) || smallest(all, el => field(labelOf(el)));
    };
    const shows = el => el && matches(labelOf(el));
    let chip = await waitFor(trigger, '未找到' + name + '控件（请求 ' + value + '）');
    if (shows(chip)) return;
    const open = async () => {
      const before = new Set(items(document));
      await press(chip);
      return waitFor(() => smallest(items(document).filter(el => !chip.contains(el) && (el.closest(popup + ', [role="option"], [role="menuitem"]') || !before.has(el))), shows),
        '菜单中未找到' + name + '「' + value + '」');
    };
    const option = await open();
    const row = option.closest('[role="option"], [role="menuitem"], button, li') || option;
    if (row.matches(':disabled, [aria-disabled="true"]') || /升级/.test(labelOf(row))) throw new Error('豆包当前账号无法选择' + value);
    await press(option);
    await sleep(250);
    chip = await waitFor(trigger, '未找到' + name + '选择结果');
    if (shows(chip)) { if (option.isConnected && visible(option)) await tEscape(); return; }
    if (!visible(option) || !option.isConnected) {
      const chosen = await open();
      const selected = chosen.closest('[aria-selected="true"], [aria-checked="true"], [data-state="checked"], [data-state="on"], [class~="selected"], [class*="selected-"]');
      await tEscape();
      if (selected) return;
    }
    throw new Error('豆包未确认' + name + '「' + value + '」已选中');
  };
  const applyDoubaoConfig = async cfg => {
    if (cfg.kind === 'chat') {
      const want = cfg.modelId === 'chat-thinking', speedRe = /^(?:快速|深度思考|专家|极速|自动)$/;
      const think = local().find(el => el.matches('[role="switch"], [aria-pressed], [aria-checked]') && /深度思考|Think/i.test(labelOf(el)))
        || local().find(el => el.matches('button, [role="switch"]') && /深度思考|Think/i.test(labelOf(el)) && !el.getAttribute('aria-haspopup'));
      const speed = !think && local().find(el => el.matches('button, [role="button"], [role="combobox"]') && speedRe.test(labelOf(el)));
      if (speed) {
        if (want) await setChoice('思考模式', '深度思考', t => speedRe.test(t), t => /深度思考/i.test(t));
        else if (/深度思考/i.test(labelOf(speed))) await setChoice('思考模式', '快速', t => speedRe.test(t), t => /快速/i.test(t));
        return;
      }
      const enabled = () => Boolean(think && (isOn(think) || /(?:^|[ _-])(?:active|checked|selected)(?:$|[ _-])/i.test(think.className)));
      if (think && enabled() !== want) await press(think);
      if (enabled() !== want) throw new Error('豆包未确认对话思考模式，已停止发送');
      return;
    }
    if (cfg.modelLabel) {
      const model = cfg.modelLabel.toLowerCase();
      await setChoice('模型', cfg.modelLabel, t => /^(模型|Seedream|Seedance)/i.test(t),
        t => t.toLowerCase().replace(/^模型[: ]*/, '').trim() === model);
    }
    if (cfg.ratio) {
      const ratios = t => t.match(/\d+:\d+|自动/g) || [];
      await setChoice('比例', cfg.ratio, t => /^(?:(?:画面)?比例|自动比例|(?:\d+:\d+|自动)(?:$|\s*[·•]))/.test(t),
        t => { const values = ratios(t); return values.length === 1 && values[0] === cfg.ratio; });
    }
    if (cfg.kind === 'image' && cfg.background) {
      await setChoice('背景', cfg.background, t => /(?:保留|透明)背景$/.test(t), t => t === cfg.background || t.split(/[·•]/).at(-1).trim() === cfg.background);
    }
    if (cfg.kind === 'video' && cfg.durationSec) {
      const duration = new RegExp('(?:^|[·•]\\s*|时长[: ]*)' + cfg.durationSec + '\\s*(?:秒|s)$', 'i');
      const durationChip = () => local().find(el => el.matches('button, [role="button"]') && /(?:^|[·•]\s*)\d+\s*(秒|s)$/i.test(labelOf(el)));
      const chip = await waitFor(durationChip, '未找到视频时长控件');
      if (duration.test(labelOf(chip))) return;
      const from = Number(labelOf(chip).match(/(\d+)\s*(?:秒|s)$/i)[1]);
      await press(chip);
      const slider = await waitFor(() => items(document, '[role="slider"]').at(-1), '未找到时长滑块');
      slider.focus();
      for (let step = 0; step < Math.abs(cfg.durationSec - from); step++) { await tKey(cfg.durationSec > from ? 'ArrowRight' : 'ArrowLeft'); await sleep(50); }
      await tEscape();
      await waitFor(() => durationChip() && duration.test(labelOf(durationChip())), '未确认视频时长「' + cfg.durationSec + '秒」');
    }
  };
`
