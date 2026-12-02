import { buildChatProbe, buildChatSiteRuntime, type ChatSiteSpec } from './chatCommon'
import { YUANBAO_RESOLVE_IMAGE_ASSET_JS } from './chatOriginalImage'
import type { WebSiteDriver } from './types'

/** 未登录公开页也有 Quill 编辑器，登录弹层和工具栏登录按钮优先。 */
export const YUANBAO_SPEC: ChatSiteSpec = {
  name: '腾讯元宝',
  editor: ['.agent-chat__input-box .ql-editor[contenteditable="true"]', '[data-input-editor-area] [contenteditable="true"]', '.app-search-bar [contenteditable="true"]'],
  send: ['[data-creation-submit-actions] [aria-label="发送"]', '[data-new-input-control="send"] [aria-label="发送"]', '.agent-chat__input-box [aria-label="发送"]'],
  busy: ['[aria-label="停止生成"]', '[aria-label="停止回答"]', '[class*="SendButton_sendStop"]'],
  assistant: ['.agent-chat__list__item--ai', '[data-message-author-role="assistant"]'],
  markdown: '.hyc-content-md, .agent-chat__bubble__content',
  strip: '[class*="think-content"], [class*="thinking-process"], [class*="recommendation"]',
  signedOut: ['.agent-dialogue__tool__login', '.hyc-login__close'],
  signInText: '^(登录|立即登录|未登录)$',
  errorText: '系统繁忙|生成失败|已达.{0,8}上限|当前版本过低',
  attachLabel: '添加图片|上传图片|添加|附件|上传',
}

// 网页公开组件的聊天模型是两层菜单：第一层「选择模型」行显示当前模型，第二层 radio 选具体模型。
// 2026-12 实测元宝线上 2.95.1 已把底部「AI 生图」按钮调整为左侧栏/入口「AI 创作」(/chat/ai-creation)。
const YUANBAO_CONTROLS = String.raw`
  const yuanbaoImageNames = ['AI 生图', 'AI 创作', '图片生成', '生成图片'];
  const yuanbaoImageToolbar = root => [...root().querySelectorAll('[data-creation-mini-toolbar],[data-input-toolbar-ai-creation]')]
    .find(el => visible(el) && !labelledButton(el, ['深度研究', 'PPT 生成', '写作', '解题']) &&
      Boolean(labelledButton(el, ['移除 AI 生图', '退出 AI 生图', '退出生图', '切换模型', '模型', '选择模型', '比例', '分辨率']) ||
        buttons(el).some(b => /hy\s*image|混元|^\d+:\d+$|1\.5k|2k/i.test(words(b).join(' ')))));
  const enterYuanbaoImageMode = async (root, imageToolbar, verify) => {
    if (imageToolbar()) return;
    if (verify) configError('AI 生图');
    const inRoot = labelledButton(root(), yuanbaoImageNames);
    if (inRoot) {
      await selectImageMode(root, yuanbaoImageNames, imageToolbar, verify);
      return;
    }
    const navEntry = [...document.querySelectorAll('[aria-label="AI 创作"], .yb-ai-creation-entry__item, button, [role="button"], a')]
      .find(el => visible(el) && labelled(el, yuanbaoImageNames));
    if (navEntry) {
      await pressControl(navEntry, 'AI 生图');
      if (await waitControl(imageToolbar)) return;
      configError('AI 生图');
    }
    await selectImageMode(root, yuanbaoImageNames, imageToolbar, verify);
  };
  const configureChatSite = async (cfg, editor, verify) => {
    const root = () => controlRoot(chatEditor() || editor);
    const imageToolbar = () => yuanbaoImageToolbar(root);
    if (cfg.kind === 'image') {
      await enterYuanbaoImageMode(root, imageToolbar, verify);
      const ratio = cfg.ratio || '智能比例';
      const res = cfg.resolution || '1.5K';
      const modelTrigger = () => currentPicker(imageToolbar(), ['切换模型', '模型', '选择模型', cfg.modelLabel])
        || buttons(imageToolbar()).find(b => /hy\s*image|混元|image\s*[\d.]/i.test(words(b).join(' ')));
      const ratioTrigger = () => currentPicker(imageToolbar(), ['比例', '画面比例', '图片比例', '宽高比', '智能比例', '智能', '自动', '1:1', '4:3', '3:4', '16:9', '9:16', '2:3', '3:2', ratio])
        || buttons(imageToolbar()).find(b => /(?:^|\s)(?:\d+:\d+|智能比例|自动比例)(?:\s|$)/i.test(words(b).join(' ')));
      const resTrigger = () => currentPicker(imageToolbar(), ['分辨率', '画质', '清晰度', '1.5K', '2K', '1K', '4K', '高清', '超清', res])
        || buttons(imageToolbar()).find(b => /(?:^|\s)(?:1\.5k|2k|1k|4k|高清|超清)(?:\s|$)/i.test(words(b).join(' ')));
      for (const [names, values, triggers] of [
        [['切换模型', '模型'], [cfg.modelLabel], modelTrigger],
        [['比例', '宽高比'], ratio === '智能比例' ? [ratio, '智能', '自动', '自动比例'] : [ratio], ratioTrigger],
        [['分辨率'], [res], resTrigger],
      ]) await pickerValue({root:imageToolbar, names, values, triggers, verify});
      return;
    }
    if (imageToolbar()) {
      if (verify) configError('对话模式');
      await pressControl(labelledButton(root(), ['移除 AI 生图', '退出 AI 生图', '退出生图']), '对话模式');
      if (!await waitControl(() => !imageToolbar())) configError('对话模式');
    }
    const trigger = () => root().querySelector('[data-thinking-mode-switcher-trigger]') || currentPicker(root(), ['切换模型']);
    const openModes = async () => {
      const btn = trigger();
      if (!btn) configError('切换模型');
      if (btn.getAttribute('aria-expanded') !== 'true') await pressControl(btn, '切换模型');
      const layers = await waitControl(() => menus().some(el => labelledButton(el, ['选择模型'])) && menus());
      if (!layers) configError('选择模型');
      return layers;
    };
    const layers = await openModes();
    try {
      const modelRow = () => menus().map(menu => labelledButton(menu, ['选择模型'])).find(Boolean);
      if (!labelled(modelRow(), [cfg.modelLabel])) {
        if (verify) configError(cfg.modelLabel);
        await pressControl(modelRow(), '选择模型');
        const radio = await waitControl(() => menus().map(el => labelledButton(el, [cfg.modelLabel]))
          .find(el => el?.getAttribute('role') === 'menuitemradio'));
        await pressControl(radio, cfg.modelLabel);
        await waitControl(() => labelled(modelRow(), [cfg.modelLabel]) || trigger()?.getAttribute('aria-expanded') !== 'true');
        const reopened = await openModes();
        if (!labelled(modelRow(), [cfg.modelLabel])) configError(cfg.modelLabel);
        await closePicker(trigger(), reopened);
      }
    } finally { await closePicker(trigger(), layers); }
    const answer = cfg.answerMode || '快速回答';
    await pickerValue({root, names:['切换模型'], values:[answer], triggers:trigger, verify});
  };
`

export const YUANBAO_DRIVER: WebSiteDriver = {
  id: 'yuanbao',
  strictTrusted: true,
  probe: buildChatProbe(YUANBAO_SPEC),
  runtime: buildChatSiteRuntime(YUANBAO_SPEC, {
    resolveImageAssetJs: YUANBAO_RESOLVE_IMAGE_ASSET_JS,
    prepareUploadJs: `
      if (cfg.kind === 'image') {
        const root = () => controlRoot(chatEditor() || editor);
        const imageToolbar = () => yuanbaoImageToolbar(root);
        await enterYuanbaoImageMode(root, imageToolbar, false);
      }
    `,
    controlsJs: YUANBAO_CONTROLS,
  }),
}
