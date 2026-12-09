/** 回读 Flow 的当前设置（只读检查，不再在发送门禁中重复点开关闭面板）。 */
export const FLOW_VERIFY_CONFIG = String.raw`
  const verifyFlowConfig = async (cfg, editor) => {
    const chip = flowSettingsChip(editor);
    if (!chip) throw new Error('发送前校验失败：找不到 Flow 设置按钮');
    const panel = flowPanel(chip);
    const controls = panel
      ? [...panel.querySelectorAll('button, [role="button"], [role="radio"], [role="option"], [role="tab"], [role="combobox"], [aria-pressed], [aria-selected], [aria-checked], [aria-current]')].filter(visible)
      : [];
    const on = el => isOn(el) || el.matches('.selected,.active,.mdc-tab--active,[data-selected="true"],[aria-current="true"]');
    const label = el => [normText(el), el.getAttribute('aria-label'), el.title].filter(Boolean).join(' ').normalize('NFKC').toLowerCase();
    const ratioTriggerSel = '[role="combobox"],[aria-haspopup="listbox"],[aria-haspopup="menu"],[aria-haspopup="true"],flow-aspect-ratio-menu button,button.aspect-ratio-menu-trigger';
    const selected = [label(chip), ...controls.filter(el => on(el) || el.matches(ratioTriggerSel)).map(label)].join(' | ');
    const check = (name, pattern, extra = false) => {
      if (!extra && !pattern.test(selected)) throw new Error('发送前校验失败：Flow 未确认' + name);
    };
    const exact = value => new RegExp('(?:^|[^a-z0-9])' + escRe(String(value)) + '(?:$|[^a-z0-9])', 'i');
    check('模型 ' + cfg.modelLabel, exact(cfg.modelLabel));
    const image = cfg.kind === 'image';
    check('生成模式', image ? /图片|image|nano banana|imagen/i : /视频|video|omni|veo/i);
    if (cfg.count) check('数量 ' + cfg.count, new RegExp('(?:x|×)\\s*' + cfg.count + '(?![0-9])', 'i'));
    if (panel) {
      if (cfg.ratio) check('比例 ' + cfg.ratio, exact(cfg.ratio),
        [chip, ...controls.filter(el => on(el) || el.matches(ratioTriggerSel))].some(el => flowRatioOf(el) === cfg.ratio));
      if (image && cfg.modelId === 'nano-banana-3' && cfg.resolution) check('分辨率 ' + cfg.resolution, exact(cfg.resolution));
      if (cfg.thinkingLevel) check('思考等级', { low: /低|\blow\b/, medium: /中|\bmedium\b/, high: /高|\bhigh\b/ }[cfg.thinkingLevel]);
      if (!image && cfg.videoMode) check('参考模式', cfg.videoMode === 'frames' ? /帧|frames/i : /素材|ingredients/i);
      if (!image && cfg.size) check('视频基础分辨率', exact(cfg.size === '360p' ? '360p' : '720p'));
      if (!image && cfg.durationSec) check('视频时长', new RegExp('(?:^|[^0-9])' + cfg.durationSec + '\\s*(?:s|秒)', 'i'),
        [...panel.querySelectorAll('input[type="range"],[role="slider"]')].some(el => Number(el.getAttribute('aria-valuenow') ?? el.value) === cfg.durationSec));
      await flowCloseLayers(chip);
    }
  };
`
