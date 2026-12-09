import { FLOW_VERIFY_CONFIG } from './flowVerifyConfig'
import { FLOW_REFERENCE_INPUTS } from './flowReferenceInputs'
import { FLOW_UNUSUAL_ACTIVITY_CODE, type WebSiteDriver } from './types'
/**
 * Google Flow 驱动（2026-11-30 重写为纯原生可信输入）。
 *
 * 为什么：Flow 的 reCAPTCHA Enterprise 给「页面里合成的 pointer/mouse/keyboard 事件、execCommand、
 * 改 HTMLInputElement / HTMLAnchorElement 原型」打低分，结果是「我们发现了一些异常活动」，
 * 而且同一标签页之后连手动生成都失败。所以这里：
 * - 所有点击 / 悬停 / 按键 / 打字都走 Rust CDP（`tClick / tMove / tKey / tTypeInto`），失败直接报错；
 * - 参考图优先「站内卡片 → 添加到提示」，否则用 CDP `DOM.setFileInputFiles` 塞进页面已有的文件框；
 * - 2K/4K、1080p 下载用 WebView2 DownloadStarting 接管（`tDownloadArm / tDownloadTake`），不改任何原型；
 * - 一旦看到「异常活动」卡片，回传 `code = flow-unusual-activity`，适配器会刷新标签页自动重试一次。
 *
 * 新版输入条（2026-11）：「+」按钮、占位「您希望创作什么?」、模型芯片（如 Nano Banana 2.1 + 比例图标 + x1）、
 * 一个开关、箭头发送按钮；旧版「下方汇总按钮 + 弹层」选择器保留为兜底。
 */
const FLOW_PROBE = `
  if (host.includes('accounts.google') || path.includes('servicelogin')) {
    return { loggedIn: false, reason: '当前停留在 Google 登录页，请先登录 Google 账号。' };
  }
  const signInBtn = [...document.querySelectorAll('a, button')].find((el) => visibleEl(el) && /^(sign in|登录)$/i.test((el.textContent || '').trim()));
  if (signInBtn) {
    return { loggedIn: false, reason: 'Google Flow 尚未登录，请点「在项目浏览器中打开」登录后重试。' };
  }
  const discoveredModels = discover(['Nano Banana 2 Lite', 'Nano Banana 2.1', 'Nano Banana 3', 'Omni 1.2 Flash', 'Omni 1.1 Flash', 'Veo 3.1']);
  const hasProject = [...document.querySelectorAll('a[href*="/project/"],flow-project-card,[data-testid*="project-card"],button')].some((el) => visibleEl(el) && (el.matches('a[href*="/project/"],flow-project-card,[data-testid*="project-card"]') || /^(?:add(?:_2)?\\s*|新建\\s*)?(?:new project|create project|start a project|新建项目|新项目|创建项目)$/i.test((el.textContent || '').trim())));
  const hasGoogleAvatar = Boolean(document.querySelector('[aria-label*="Google Account" i],[aria-label*="Google 帐号"],[aria-label*="Google 账号"],header button[aria-label*="个人资料"],header img[src*="googleusercontent.com"]'));
  const loggedIn = !hasPw && (hasEditor || hasProject || path.includes('/project/') || hasGoogleAvatar);
  return {
    loggedIn,
    discoveredModels,
    ...(loggedIn && !hasEditor ? { reason: '已登录 Google Flow，请在打开的标签页进入或新建一个项目以便生图。' } : {}),
  };
`
const FLOW_RUNTIME = `
  const FLOW_FAIL_RE = /我们发现了一些异常活动|unusual activity|本次生成不计费|won't be charged|not charged/i;
  const FLOW_UNUSUAL_RE = /异常活动|unusual activity|扩展程序|browser extension/i;
  const FLOW_EDITOR_HINT = /您希望创作什么|想创作什么|What do you want to create|Describe your/i;
  const listFlowFailCards = () => [...document.querySelectorAll('div, section, article')].filter((el) => {
    if (!visible(el)) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 120 || r.height < 60 || r.height > 620) return false;
    const t = normText(el);
    return t.length > 8 && t.length < 240 && FLOW_FAIL_RE.test(t);
  }).map((el) => normText(el));
  /** 提交后新出现的失败卡（按文字做多重集合差，旧卡片无论排在前面还是后面都不算）。 */
  const newFlowFailCards = (before, now) => {
    const left = new Map();
    for (const t of before) left.set(t, (left.get(t) || 0) + 1);
    return now.filter((t) => { const n = left.get(t) || 0; if (n > 0) { left.set(t, n - 1); return false; } return true; });
  };
  const flowUnusualResult = () => ({
    status: 'needs-verify',
    code: ${JSON.stringify(FLOW_UNUSUAL_ACTIVITY_CODE)},
    message: 'Google Flow 提示「异常活动」（本次不计费）。已改为只用原生输入，刷新标签页后仍出现时请在项目浏览器里手动生成一次或重新登录',
  });

  const flowPickEditor = () => {
    const cands = [...document.querySelectorAll('textarea, div[contenteditable="true"], [role="textbox"][contenteditable="true"]')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 80 && r.height > 14 && el.getAttribute('aria-hidden') !== 'true';
    });
    const hintOf = (el) => {
      const ph = el.querySelector('[data-placeholder]');
      return [el.getAttribute('placeholder'), el.getAttribute('aria-label'), el.getAttribute('data-placeholder'), ph && ph.getAttribute('data-placeholder')].filter(Boolean).join(' ');
    };
    return cands.find((el) => FLOW_EDITOR_HINT.test(hintOf(el))) || pickEditor();
  };

  const ensureFlowProjectEditor = async () => {
    for (let i = 0; i < 55; i += 1) { const ed = flowPickEditor(); if (ed) return ed; await sleep(400); }
    return null;
  };

  const flowOpenLayer = () => [...document.querySelectorAll('[data-radix-popper-content-wrapper], .cdk-overlay-pane, .mat-mdc-menu-panel, .mat-mdc-select-panel, [role="dialog"], [role="menu"], [role="listbox"]')].filter(visible).pop() || null;
  const flowComposerButtons = (editor) => {
    let row = editor.parentElement;
    for (let i = 0; i < 7 && row && row.parentElement; i += 1) {
      if (row.querySelectorAll('button, [role="button"]').length >= 3) break;
      row = row.parentElement;
    }
    return row ? [...row.querySelectorAll('button, [role="button"]')].filter(visible) : [];
  };
  const FLOW_CHIP_RE = /Nano Banana|Imagen|Veo|Omni|\\bx[1-4]\\b|图片|视频|Image|Video|360p|720p/i;
  const flowSettingsChip = (editor) => {
    const label = (el) => [normText(el), el.getAttribute('aria-label'), el.title].join(' ');
    const model = (el) => /Nano Banana|Imagen|Veo|Omni/i.test(label(el));
    const trigger = [...(editor.closest('flow-prompt-box') || document).querySelectorAll('button.settings-trigger-button, button[aria-label="设置触发器"]')].find(visible);
    if (trigger) return trigger;
    const row = flowComposerButtons(editor);
    return row.find(model) || [...document.querySelectorAll('button, [role="button"]')]
      .find((el) => visible(el) && model(el) && el.getBoundingClientRect().top >= window.innerHeight * 0.42)
      || row.find((el) => el.hasAttribute('aria-haspopup') && FLOW_CHIP_RE.test(label(el))) || null;
  };
  /** 只做「整段文字完全相等」匹配，避免误点同样含有「x1」字样的模型芯片本身。 */
  const flowFindExact = (root, selector, labels, exclude) => {
    const want = labels.map((l) => String(l).toLowerCase());
    return [...root.querySelectorAll(selector)].filter((el) => visible(el) && el !== exclude && !(exclude && exclude.contains(el)))
      .find((el) => want.includes(normText(el).replace(/^[\\u{1F300}-\\u{1FAFF}\\uFE0F\\s]+/u, '').toLowerCase())) || null;
  };
  const flowPromptSettings = () => [...document.querySelectorAll('flow-prompt-box-settings')].find(visible);
  const flowPanel = (chip) => {
    const settings = flowPromptSettings();
    if (settings) return settings;
    const controlled = chip && document.getElementById(chip.getAttribute('aria-controls') || '');
    if (controlled && visible(controlled)) return controlled;
    return flowOpenLayer();
  };
  const waitFlowControl = async (find) => {
    for (let i = 0; i < 25; i++) {
      const el = find();
      if (el) return el;
      await sleep(160);
    }
    return null;
  };
  const ratioControls = 'button, [role="button"], [role="radio"], [role="option"], [role="tab"], [role="menuitem"], [role="menuitemradio"], [data-value], [tabindex], label';
  const ratioInteractive = 'button, [role="button"], [role="radio"], [role="option"], [role="tab"], [role="menuitem"], [role="menuitemradio"]';
  const FLOW_RATIO_LABELS = [['电影宽屏', '21:9'], ['宽横幅', '8:1'], ['摩天大楼', '1:8'], ['高横幅', '1:4'], ['全景', '4:1'], ['宽屏', '16:9'], ['照片', '3:2'], ['电视', '4:3'], ['印刷', '5:4'], ['故事', '9:16'], ['海报', '2:3'], ['纵向', '3:4'], ['社交', '4:5'], ['头像', '1:1']];
  const flowRatioOf = (el) => {
    const labels = [el.querySelector('.toggle-text'), el, ...el.querySelectorAll('[aria-label], [title], [data-value], svg title, i, span')];
    const texts = [];
    for (const label of labels.filter(Boolean)) {
      for (const value of [label.getAttribute('aria-label'), label.getAttribute('title'), label.getAttribute('data-value'), normText(label)]) {
        const text = (value || '').normalize('NFKC');
        if (!text) continue;
        texts.push(text);
        const match = text.match(/(?:crop_|aspect_ratio_)([0-9]+)_([0-9]+)(?![0-9])/i) || text.match(/(?:^|[^0-9])([0-9]+)\\s*[:∶]\\s*([0-9]+)(?![0-9])/);
        if (match) return match[1] + ':' + match[2];
      }
    }
    const named = texts.filter((t) => t.length <= 24).map((t) => FLOW_RATIO_LABELS.find(([zh]) => t === zh)).find(Boolean);
    return named ? named[1] : '';
  };
  const ratioTriggerSel = 'flow-aspect-ratio-menu button, button.aspect-ratio-menu-trigger, [aria-haspopup], [role="combobox"]';
  const isFlowRatioTrigger = (el) => Boolean(el && el.matches(ratioTriggerSel));
  const findFlowRatioTrigger = (panel, chip) => panel && [...panel.querySelectorAll(ratioTriggerSel)].find((el) => {
    if (!visible(el) || el === chip || chip.contains(el)) return false;
    const isMenuBtn = el.matches('flow-aspect-ratio-menu button, button.aspect-ratio-menu-trigger');
    const meta = [el.getAttribute('aria-label'), el.title, normText(el)].join(' ');
    if (!isMenuBtn && /Nano Banana|Imagen|Omni|Veo|模型|Model/i.test(meta)) return false;
    return isMenuBtn || /比例|宽高比|纵横比|aspect[\\s_-]*ratio/i.test(meta) || Boolean(flowRatioOf(el));
  }) || null;
  const findFlowRatio = (root, chip, target, excludeTriggers = false) => {
    if (!root) return null;
    const group = root.querySelector('flow-toggles[aria-label="宽高比"], flow-toggles[aria-label="Aspect ratio" i]');
    const matched = [...(group || root).querySelectorAll(ratioControls)].filter((el) => {
      if (!visible(el) || el === chip || chip.contains(el) || el.contains(chip)) return false;
      if (root === document && el.closest('aside, nav, [role="navigation"]')) return false;
      return (!excludeTriggers || !isFlowRatioTrigger(el)) && flowRatioOf(el) === target;
    });
    const interactive = matched.filter((el) => el.matches(ratioInteractive));
    const pool = interactive.length ? interactive : matched;
    return pool.find((el) => !pool.some((other) => other !== el && el.contains(other))) || null;
  };
  const flowPick = async (chip, selector, labels) => {
    const panel = flowPanel(chip);
    const hit = flowFindExact(panel || document, selector, labels, chip);
    if (!panel && hit?.closest('aside, nav, [role="navigation"]')) return null;
    if (hit && !isOn(hit)) { await tClick(hit); await sleep(240); }
    return hit;
  };
  const flowSetSlider = async (target) => {
    const root = flowOpenLayer() || document;
    const slider = [...root.querySelectorAll('input[type="range"], [role="slider"]')].filter(visible).pop();
    if (!slider) return false;
    const read = () => Number(slider.getAttribute('aria-valuenow') ?? slider.value);
    await tClick(slider);
    await sleep(150);
    for (let i = 0; i < 30; i += 1) {
      const v = read();
      if (!Number.isFinite(v) || v === target) break;
      await tKey(v < target ? 'ArrowUp' : 'ArrowDown');
      await sleep(90);
    }
    return read() === target;
  };
  const flowCloseLayers = async (chip) => {
    if (chip && flowPromptSettings()) { await tClick(chip); await sleep(200); }
    for (let i = 0; i < 3 && (flowOpenLayer() || flowPicker()); i += 1) { await tEscape(); await sleep(200); }
    if (chip && visible(chip) && (chip.getAttribute('aria-expanded') === 'true' || chip.getAttribute('data-state') === 'open')) { await tClick(chip); await sleep(200); }
  };

  const applyFlowConfig = async (cfg, editor) => {
    const chip = await waitFlowControl(() => flowSettingsChip(editor.isConnected ? editor : flowPickEditor() || editor));
    if (!chip) throw new Error('未找到 Google Flow 提示框旁的模型设置按钮');
    const settingsOpen = () => chip && (chip.getAttribute('aria-expanded') === 'true' || chip.getAttribute('data-state') === 'open');
    if (!flowPromptSettings() && !settingsOpen()) {
      try { await tClick(chip); }
      catch (err) {
        if (!String(err).includes('响应超时') || !(settingsOpen() || flowPromptSettings())) throw err;
      }
      await waitFlowControl(() => flowPanel(chip) || (cfg.ratio && findFlowRatio(document, chip, cfg.ratio)));
    }
    const opts = 'button, [role="tab"], [role="radio"], [role="option"], [role="menuitem"], [role="menuitemradio"], label, div[tabindex]';
    const btns = 'button, [role="radio"], [role="option"], [role="menuitemradio"], label';
    const chipText = normText(chip).toLowerCase();
    const selectModel = async (ddRe) => {
      if (!cfg.modelLabel || chipText.includes(String(cfg.modelLabel).toLowerCase())) return;
      let hit = flowFindExact(flowOpenLayer() || document, opts, [cfg.modelLabel], chip);
      if (!hit) {
        const dd = [...(flowOpenLayer() || document).querySelectorAll('button, [role="combobox"]')].filter((el) => visible(el) && el !== chip).find((el) => ddRe.test(normText(el)));
        if (dd) { await tClick(dd); await sleep(320); hit = flowFindExact(flowOpenLayer() || document, opts, [cfg.modelLabel], chip); }
      }
      if (hit) { await tClick(hit); await sleep(260); }
    };
    if (cfg.kind === 'image') {
      await flowPick(chip, 'button, [role="tab"], [role="radio"]', ['图片', 'Image']);
      await selectModel(/Nano Banana|Imagen|模型|Model/i);
      if (/^[0-9]+:[0-9]+$/.test(cfg.ratio || '')) {
        const findRatio = () => findFlowRatio(flowPanel(chip) || document, chip, cfg.ratio, true);
        let ratio = await waitFlowControl(findRatio);
        if (!ratio) {
          const picker = findFlowRatioTrigger(flowPanel(chip), chip);
          if (picker && flowRatioOf(picker) === cfg.ratio && picker.getAttribute('aria-expanded') !== 'true') {
            ratio = picker;
          } else if (picker) {
            if (picker.getAttribute('aria-expanded') !== 'true') await tClick(picker);
            ratio = await waitFlowControl(() => findFlowRatio(flowOpenLayer() || document, chip, cfg.ratio, true));
          }
        }
        if (!ratio) throw new Error('未在 Google Flow 参数面板找到比例 ' + cfg.ratio);
        if (!isFlowRatioTrigger(ratio) && !isOn(ratio)) {
          ratio.scrollIntoView({ block: 'nearest', inline: 'nearest' }); await sleep(80);
          try { await tClick(ratio); } catch (err) {
            if (!String(err).includes('响应超时') || !(isOn(findRatio()) || isOn(ratio))) throw err;
          }
          if (ratio.isConnected && ['aria-checked', 'aria-pressed', 'aria-selected'].some((key) => ratio.hasAttribute(key))
            && !(await waitFlowControl(() => !ratio.isConnected || isOn(findRatio()) || isOn(ratio)))) {
            throw new Error('Google Flow 未选中比例 ' + cfg.ratio);
          }
          await sleep(240);
        }
      }
      if (cfg.modelId === 'nano-banana-3' && (cfg.resolution === '1K' || cfg.resolution === '2K')) await flowPick(chip, btns, [cfg.resolution]);
      if (cfg.count) await flowPick(chip, btns, ['x' + cfg.count]);
      if (cfg.thinkingLevel) {
        const map = { low: ['低', 'Low'], medium: ['中', 'Medium'], high: ['高', 'High'] };
        await flowPick(chip, btns, map[cfg.thinkingLevel] || ['高', 'High']);
      }
    } else if (cfg.kind === 'video') {
      await flowPick(chip, 'button, [role="tab"], [role="radio"]', ['视频', 'Video']);
      if (cfg.videoMode) await flowPick(chip, 'button, [role="tab"], [role="radio"]', cfg.videoMode === 'frames' ? ['帧', 'Frames'] : ['素材', 'Ingredients']);
      if (cfg.ratio) await flowPick(chip, btns, [cfg.ratio]);
      await selectModel(/Omni|Veo|模型|Model/i);
      await flowPick(chip, btns, [cfg.size === '360p' ? '360p' : '720p']);
      if (cfg.durationSec && !(await flowPick(chip, btns, [cfg.durationSec + ' 秒', cfg.durationSec + '秒', cfg.durationSec + 's']))) {
        await flowSetSlider(Number(cfg.durationSec));
      }
      if (cfg.count) await flowPick(chip, btns, ['x' + cfg.count]);
    }
    await flowCloseLayers(chip);
  };

  const listFlowGalleryImages = () => [...document.querySelectorAll('img')].filter((img) => {
    if (!visible(img) || img.closest('[contenteditable], [role="menu"], [role="dialog"]')) return false;
    const r = img.getBoundingClientRect();
    return Math.max(r.width, r.height) >= 80 && Math.min(r.width, r.height) >= 20;
  });
  const openFlowCardMenu = async (mediaEl, exactMenu = false) => {
    await tMove(mediaEl);
    await sleep(300);
    let card = mediaEl.parentElement;
    let more = null;
    for (let i = 0; i < 6 && card && card !== document.body; i += 1) {
      const cr = card.getBoundingClientRect();
      if (exactMenu && card.querySelectorAll('img').length > 1) break;
      if (cr.width > window.innerWidth * 0.85 && cr.height > window.innerHeight * 0.85) break;
      const cardBtns = [...card.querySelectorAll('button, [role="button"]')].filter(visible);
      const menuPattern = exactMenu ? /更多|more|⋯|⋮/i : /更多|more|下载|download|⋯|⋮/i;
      more = cardBtns.find((b) => menuPattern.test([b.getAttribute('aria-label'), b.title, normText(b)].join(' ')));
      if (more) break;
      card = card.parentElement;
    }
    if (!more && card && !exactMenu) {
      const cardBtns = [...card.querySelectorAll('button, [role="button"]')].filter(visible);
      more = cardBtns[cardBtns.length - 1] || null;
    }
    if (!more) return false;
    await tClick(more);
    await sleep(380);
    return true;
  };
  ${FLOW_REFERENCE_INPUTS}

  /** 2K/4K、1080p/4K/GIF：原生点开卡片菜单 → 下载 → 档位，WebView2 接管下载文件，Rust 把文件内容填回结果。 */
  const triggerFlowDownload = async (mediaEl, tierValue, fallbackMime) => {
    const tierKey = tierValue === '270p-gif' ? '270p' : tierValue;
    await tDownloadArm();
    if (!(await openFlowCardMenu(mediaEl))) throw new Error('未能打开 Google Flow 作品卡片菜单，请在项目浏览器标签页确认界面布局');
    const dlTrigger = [...document.querySelectorAll('[role="menuitem"], [role="option"], button, li')]
      .filter((el) => {
        if (!visible(el)) return false;
        const t = normText(el);
        return t.length > 0 && t.length < 32 && /(?:^|[^a-z])(下载|Download)(?:$|[^a-z])/i.test(t) && !/1K|2K|4K|720p|1080p/i.test(t);
      })
      .sort((a, b) => normText(a).length - normText(b).length)[0] || null;
    if (dlTrigger) { await tMove(dlTrigger); await sleep(320); }
    const tierRe = new RegExp('(?:^|[^a-z0-9])' + escRe(tierKey) + '(?:$|[^a-z0-9])', 'i');
    const startsRe = new RegExp('^' + escRe(tierKey) + '(?:$|[^a-z0-9])', 'i');
    const findTierOpt = () => {
      const raw = [...document.querySelectorAll('[role="menuitem"], [role="option"], button, li')].filter((el) => {
        if (!visible(el)) return false;
        const r = el.getBoundingClientRect();
        const t = normText(el);
        return r.height > 0 && r.height <= 96 && t.length > 0 && t.length < 48 && tierRe.test(t);
      });
      const leaves = raw.filter((el) => !raw.some((other) => other !== el && el.contains(other)));
      const starts = leaves.filter((el) => startsRe.test(normText(el)));
      return (starts.length ? starts : leaves).sort((a, b) => normText(a).length - normText(b).length)[0] || null;
    };
    let opt = findTierOpt();
    if (!opt && dlTrigger) { await tClick(dlTrigger); await sleep(380); opt = findTierOpt(); }
    if (!opt) { await flowCloseLayers(null); throw new Error('未能打开 Google Flow 的 ' + tierValue + ' 下载菜单，请在项目浏览器标签页确认界面布局'); }
    if (/升级|Upgrade/i.test(normText(opt)) || opt.getAttribute('aria-disabled') === 'true' || opt.disabled) {
      await flowCloseLayers(null);
      throw new Error('当前 Google Flow 账号未解锁 ' + tierValue + ' 高清重塑下载（需升级会员），请切换至 2K / 720p 或 1K');
    }
    await tClick(opt);
    const token = await tDownloadTake(115000);
    return { nativeFile: token, url: '', dataUrl: '', mime: fallbackMime };
  };

  ${FLOW_VERIFY_CONFIG}
  const flowSubmit = async (editor, prompt, cfg) => {
    await tTypeInto(editor, prompt);
    const { diagBtns, metaOf } = findSendButtonNear(editor);
    const expected = cfg?.inputs?.length ?? 0;
    if (expected) await waitForFlowReferenceSubmit(editor, cfg);
    const readButton = ed => flowComposerScope(ed)?.querySelector('button.generate-icon-button, button.submit-label-button, button[type="submit"]') ||
      flowComposerButtons(ed).find(el => /^(arrow_forward|开始生成|生成|generate|create)$/i.test(el.getAttribute('aria-label') || normText(el))) || null;
    const verified = await verifyWebSubmission(flowPickEditor, prompt, readButton,
      cfg?.modelLabel ? () => verifyFlowConfig(cfg, flowPickEditor()) : null, ed => {
        if (!cfg) return true;
        const scope = flowComposerScope(ed);
        if (!scope || flowReferencesBusy(scope)) return false;
        if (ed.closest('flow-base-prompt-box, flow-prompt-box') && cfg.kind === 'image') return flowImageChipsReady(scope, expected);
        const media = flowAttachments(ed).filter(el => el.tagName === 'IMG');
        return media.length === expected && media.every(img => img.complete && img.naturalWidth > 0);
      });
    const { send: sendBtn, warnings } = verified;
    if (!clearAtCenter(sendBtn)) throw new Error('Flow 生成按钮被遮挡，已停止提交');
    const perfBefore = perfLen();
    const btn = metaOf(sendBtn) || sendBtn.tagName;
    await tClick(sendBtn);
    return { btn, diagBtns, perfBefore, nativeClicked: true, nativeErr: '', topHit: 'trusted', warnings };
  };

  const site = {
    // 失败卡片可能长期留在项目画廊里，所以开跑前不据此判断，只看提交后「新出现」的失败卡
    prepare: async () => null,
    findEditor: ensureFlowProjectEditor,
    applyConfig: applyFlowConfig,
    attachInputs: attachFlowInputs,
    snapshot: () => ({ ...baseSnapshot(), flowFails: listFlowFailCards() }),
    submit: flowSubmit,
    failure: (snap) => {
      const fresh = newFlowFailCards(snap.flowFails, listFlowFailCards());
      if (fresh.length === 0) return null;
      if (fresh.some((t) => FLOW_UNUSUAL_RE.test(t))) return flowUnusualResult();
      if (fresh.some((t) => /cookie|会话|session/i.test(t))) {
        return { status: 'needs-verify', message: 'Google Flow 提示 Cookie/会话需刷新（本次不计费），请在项目浏览器刷新页面或重新登录后重试' };
      }
      return { status: 'error', message: 'Google Flow 本次生成失败（不计费）：' + String(fresh[0] || '').slice(0, 80) };
    },
    collect: async (cfg, snap, ctx) => {
      const notSubmitted = checkSubmitted(cfg, ctx);
      if (notSubmitted) return notSubmitted;
      if (cfg.kind === 'video') {
        const targets = collectStableVideos(cfg, snap, ctx);
        if (!targets) return null;
        const assets = [];
        for (const target of targets) {
          if (cfg.size === '1080p' || cfg.size === '4K' || cfg.size === '270p-gif') {
            assets.push(await triggerFlowDownload(target, cfg.size, cfg.size === '270p-gif' ? 'image/gif' : 'video/mp4'));
            continue;
          }
          const u = videoUrlOf(target);
          const media = await toDataUrl(u);
          assets.push({ url: u, dataUrl: media?.dataUrl || '', mime: media?.mime || 'video/mp4' });
        }
        return { status: 'ok', assets };
      }
      const picked = collectStableImages(cfg, snap, ctx);
      if (!picked) return null;
      const assets = [];
      const nativeRes = cfg.modelId === 'nano-banana-3';
      const needsUpscale = !nativeRes && (cfg.resolution === '2K' || cfg.resolution === '4K');
      const galleryImgs = listFlowGalleryImages();
      const projectUrl = /[/]project[/]/i.test(location.pathname || '') ? location.href : undefined;
      const upgradeFlowFifeUrl = u => {
        if (!/googleusercontent[.]com/i.test(String(u || ''))) return u;
        const eq = u.lastIndexOf('=');
        const slash = u.lastIndexOf('/');
        return (eq > slash ? u.slice(0, eq) : u) + '=s0';
      };
      const measureDataUrl = dataUrl => new Promise(resolve => {
        if (!dataUrl) { resolve(null); return; }
        const probe = new Image();
        probe.onload = () => resolve({ w: probe.naturalWidth || 0, h: probe.naturalHeight || 0 });
        probe.onerror = () => resolve(null);
        probe.src = dataUrl;
      });
      for (const img of picked) {
        const cardUrl = img.currentSrc || img.src || '';
        const domIdx = galleryImgs.indexOf(img);
        const fromEndIndex = domIdx >= 0 ? (galleryImgs.length - 1 - domIdx) : undefined;
        const flowMeta = { ...(cardUrl ? { cardUrl } : {}), ...(projectUrl ? { projectUrl } : {}), ...(fromEndIndex !== undefined ? { fromEndIndex } : {}) };
        if (!needsUpscale) {
          const directUrl = upgradeFlowFifeUrl(cardUrl);
          let media = directUrl !== cardUrl ? await toDataUrl(directUrl, null) : null;
          let dims = media?.dataUrl ? await measureDataUrl(media.dataUrl) : null;
          if (!media?.dataUrl || !dims || Math.max(dims.w, dims.h) < 768) {
            if (Math.max(img.naturalWidth, img.naturalHeight) >= 768) {
              media = await toDataUrl(cardUrl, img);
              dims = media?.dataUrl ? await measureDataUrl(media.dataUrl) : { w: img.naturalWidth || 0, h: img.naturalHeight || 0 };
            }
          }
          if (media?.dataUrl && dims && Math.max(dims.w, dims.h) >= 768) {
            assets.push({ url: directUrl || cardUrl, ...flowMeta, dataUrl: media.dataUrl, mime: media.mime || 'image/png', width: dims.w || img.naturalWidth || undefined, height: dims.h || img.naturalHeight || undefined });
            continue;
          }
          assets.push({ ...(await triggerFlowDownload(img, nativeRes ? (cfg.resolution || '1K') : '1K', 'image/png')), ...flowMeta });
          continue;
        }
        assets.push({ ...(await triggerFlowDownload(img, cfg.resolution, 'image/png')), ...flowMeta });
      }
      return assets.length > 0 ? { status: 'ok', assets } : null;
    },
    onTimeout: () => null,
  };
`

export const FLOW_DRIVER: WebSiteDriver = {
  id: 'flow',
  strictTrusted: true,
  probe: FLOW_PROBE,
  runtime: FLOW_RUNTIME,
}
