import { buildChatProbe, buildChatSiteRuntime, type ChatSiteSpec } from './chatCommon'
import { GROK_RESOLVE_IMAGE_ASSET_JS } from './chatOriginalImage'
import type { WebSiteDriver } from './types'

/**
 * Grok（grok.com）驱动：对话 + 生图。
 * 选择器来源：ProseMirror 编辑器、chat-submit 发送、assistant-message / response-<uuid>（OpenCLI / grok-brain）。
 */
export const GROK_SPEC: ChatSiteSpec = {
  name: 'Grok',
  editor: ['.tiptap.ProseMirror[contenteditable="true"]', '[data-testid="chat-input"] [contenteditable="true"]', '.ProseMirror[contenteditable="true"]', 'textarea[aria-label*="Grok"]:not([aria-hidden="true"])'],
  send: ['button[data-testid="chat-submit"]', 'button[aria-label="Submit"]', 'button[aria-label="提交"]', 'button[aria-label*="Send" i]', 'button[aria-label*="发送"]', 'button[aria-label*="Generate" i]', 'button[aria-label*="生成"]', 'form button[type="submit"]'],
  sendFallback: true,
  sendIgnore: 'attach|附加|upload|上传|model|模型|image|图片|ratio|比例|voice|语音|mic|麦克风|search|搜索|deepsearch|think|思考',
  busy: ['button[aria-label*="Stop" i]', 'button[aria-label*="停止"]', 'button[aria-label*="Cancel" i]', 'button[aria-label*="取消生成"]', '[role="progressbar"]', '[data-testid="assistant-message"] [class*="animate-pulse"]', '[data-testid="assistant-message"] [class*="shimmer" i]'],
  stopText: 'stop|停止|中断|cancel\\s*generat',
  assistant: ['[data-testid="assistant-message"]', 'div.message-bubble'],
  strip: '.sr-only, .thinking-container',
  turn: '[id^="response-"]',
  collectAllImages: true,
  signedOut: ['[data-testid="anon-paywall-sign-up-card"]'],
  signInText: '^(sign in|log in|登录|注册)$',
  errorText: 'rate limit|limit reached|达到.{0,6}上限',
  attachLabel: '添加文件、技能和连接器|添加文件|附加|attach|上传|upload',
}

export const GROK_DRIVER: WebSiteDriver = {
  id: 'grok',
  strictTrusted: false,
  probe: buildChatProbe(GROK_SPEC),
  runtime: buildChatSiteRuntime(GROK_SPEC, {
    resolveImageAssetJs: GROK_RESOLVE_IMAGE_ASSET_JS,
    prepareUploadJs: 'await enterGrokImageMode(false, editor);',
    controlsJs: String.raw`
    const grokModeNames = ['创建图像', '创建图片', '生成图片', 'Create image', 'Create images', 'Create Image', 'Image', '图片'];
    const grokRatioNames = ['Aspect ratio', '画面比例', '宽高比', '比例'];
    const grokRoot = ed => controlRoot(chatEditor() || ed);
    const grokFields = (root, names) => currentPicker(root(), names) || configGroup(root(), names);
    const findGrokImageOptions = r => r && [...r.querySelectorAll('button, [role="button"]')]
      .find(el => visible(el) && /image options/i.test(el.getAttribute('aria-label') || '')) || null;
    const findGrokSuggestion = () => [...document.querySelectorAll('button[data-slot="composer-suggestion"], button, [role="button"]')]
      .find(el => visible(el) && !el.closest('nav, aside, [role="dialog"]') && grokModeNames.some(n => {
        const t = compact(normText(el));
        return t === compact(n) || t.startsWith(compact(n));
      })) || null;
    let grokSlashSelected = false;
    const grokImageMode = ed => {
      const r = grokRoot(ed);
      const cur = chatEditor() || ed;
      if (grokSlashSelected || (typeof location !== 'undefined' && /\/imagine\b/i.test(location.pathname || ''))) return true;
      if (cur && grokModeNames.some(name => compact(editorText(cur)).startsWith(compact(name)))) return true;
      if (!r) return false;
      if (findGrokImageOptions(r) || active(labelledButton(r, grokModeNames)) || Boolean(grokFields(() => r, grokRatioNames))) return true;
      return [...r.querySelectorAll('button, [role="button"]')].some(el => visible(el) &&
        (/(?:移除|取消|退出).{0,4}(?:图像|图片)|remove.{0,8}image/i.test((el.getAttribute('aria-label') || '') + ' ' + normText(el))
          || (!el.closest('[role="menu"],[role="listbox"]') && /^(?:image|图像)$/i.test(normText(el)))));
    };
    const findGrokSlashImage = () => {
      const popups = '[role="menu"], [role="listbox"], [data-radix-popper-content-wrapper], [data-floating-ui-portal], [class*="popover" i], [class*="slash" i], [class*="suggestion" i], [class*="command" i], [class*="tippy" i], div, ul';
      const itemSel = '[role="menuitem"], [role="option"], [cmdk-item], [data-radix-collection-item], button, [role="button"], li, div[tabindex]';
      const cands = [...document.querySelectorAll(popups)].flatMap(p => [...p.querySelectorAll(itemSel)])
        .filter(el => visible(el) && !el.closest('nav, aside') && !el.querySelector(itemSel));
      return cands.find(el => /^(?:image|图像|图片|创建图像)\s*(?:create\s*and\s*edit\s*images|创建并?编辑图像|生成并?编辑图)/i.test(normText(el)))
        || [...document.querySelectorAll('[role="menu"], [role="listbox"], [data-radix-popper-content-wrapper], [data-floating-ui-portal], [class*="popover" i], [class*="slash" i], [class*="command" i], [class*="tippy" i]')]
          .flatMap(p => [...p.querySelectorAll(itemSel)]).filter(visible)
          .find(el => /^(?:image|创建图像|创建图片|生成图片|create\s*images?)$/i.test(normText(el)))
        || null;
    };
    const syncGrokAppendFlag = ed => {
      const cur = chatEditor() || ed;
      if (grokSlashSelected || (cur && grokModeNames.some(n => compact(editorText(cur)).startsWith(compact(n))))) appendPromptAfterMode = true;
    };
    const findGrokNewChat = () => [...document.querySelectorAll('button,a')].find(el => visible(el) &&
      /^(?:新建聊天|new chat)(?:\s*(?:ctrl|cmd|alt|shift|⌘|⌥|⇧).*)?$/i.test(normText(el) || el.getAttribute('aria-label') || '')) || null;
    const reusingDailyGrok = () => typeof dailyExpectedPath === 'string' && Boolean(dailyExpectedPath);
    const enterGrokImageMode = async (verify, ed) => {
      if (grokImageMode(ed)) { syncGrokAppendFlag(ed); return; }
      if (verify) { if (reusingDailyGrok()) return; configError('创建图像'); }
      if (!reusingDailyGrok() && typeof location !== 'undefined' && /\/(?:c|chat)\/[^/]+/i.test(location.pathname || '')) {
        const newBtn = findGrokNewChat();
        if (newBtn) {
          await pressControl(newBtn, '新建聊天');
          if (/\/(?:c|chat)\/[^/]+/i.test(location.pathname || '')) { await sleep(300); if (/\/(?:c|chat)\/[^/]+/i.test(location.pathname || '')) newBtn.click?.(); }
          await waitControl(() => !/\/(?:c|chat)\/[^/]+/i.test(location.pathname || ''), 20);
        }
      }
      const root = () => grokRoot(ed);
      await waitControl(() => labelledButton(root(), grokModeNames) || findGrokSuggestion() || grokImageMode(ed), 6);
      if (grokImageMode(ed)) { syncGrokAppendFlag(ed); return; }
      const direct = labelledButton(root(), grokModeNames) || findGrokSuggestion();
      if (direct) {
        await pressControl(direct, '创建图像');
        if (!await waitControl(() => grokImageMode(ed))) configError('创建图像');
        syncGrokAppendFlag(ed);
        return;
      }
      const cur = chatEditor() || ed;
      if (cur) {
        await tTypeInto(cur, '/', false);
        const slashItem = await waitControl(findGrokSlashImage, 12);
        if (slashItem) {
          await pressControl(slashItem, '创建图像');
          await waitControl(() => grokImageMode(ed) || !findGrokSlashImage(), 12);
          if (compact(editorText(chatEditor() || ed)) === '/' && typeof tKey === 'function') await tKey('Backspace');
          grokSlashSelected = true;
          appendPromptAfterMode = true;
          return;
        }
        if (typeof tEscape === 'function') await tEscape();
        if (compact(editorText(chatEditor() || ed)) === '/') {
          if (typeof nativeCall === 'function') await nativeCall({ kind: 'clear' }, 2000);
          else if (typeof tKey === 'function') await tKey('Backspace');
        }
      }
      if (reusingDailyGrok()) return;
      configError('创建图像');
    };
    let grokConfiguredKey = '';
    const pickGrokSubmenuOption = async (rowRe, values, label) => {
      const findRow = () => [...menus()].flatMap(m => [...m.querySelectorAll('[role^="menuitem"],button,[role="button"]')])
        .find(el => visible(el) && rowRe.test(normText(el)));
      const row = await waitControl(findRow, 10);
      if (!row) return false;
      if (values.some(v => compact(normText(row)).includes(compact(v)))) return true;
      await pressControl(row, label);
      await sleep(180);
      const item = await waitControl(() => [...menus()].flatMap(m => [...m.querySelectorAll('[role^="menuitem"],[role="option"],button,[role="button"]')])
        .find(el => visible(el) && !rowRe.test(normText(el)) && values.some(v => {
          const t = compact(normText(el));
          const k = compact(v);
          return t === k || t.endsWith(k);
        })), 10);
      if (!item) configError(label);
      await pressControl(item, label);
      return true;
    };
    const configureGrokImageOptions = async (imgOpts, cfg, verify) => {
      const wantRatio = cfg.ratio && cfg.ratio !== 'Auto' ? cfg.ratio : '';
      const wantCount = typeof cfg.count === 'number' && cfg.count >= 1 ? String(cfg.count) : '';
      const wantKey = wantRatio + '|' + wantCount;
      if (!wantRatio && !wantCount) return;
      if (verify && grokConfiguredKey === wantKey) return;
      if (verify) configError('Image options');
      await pressControl(imgOpts, 'Image options');
      if (!await waitControl(() => menus().length > 0, 10)) configError('Image options');
      await sleep(180);
      if (wantRatio) await pickGrokSubmenuOption(/aspect\s*ratio|画面比例|宽高比/i, [wantRatio], wantRatio);
      if (wantCount) {
        if (!menus().length) {
          await pressControl(imgOpts, 'Image options');
          await waitControl(() => menus().length > 0, 10);
        }
        await pickGrokSubmenuOption(/counts?|数量|张数/i, ['×' + wantCount, wantCount], wantCount + ' 张');
      }
      grokConfiguredKey = wantKey;
      try { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); } catch {}
    };
    const configureChatSite = async (cfg, editor, verify) => {
      const root = () => grokRoot(editor);
      if (cfg.kind !== 'image') {
        if (grokImageMode(editor)) await selectImageMode(root, ['Chat', '对话'], () => !grokImageMode(editor), verify);
        return;
      }
      await enterGrokImageMode(verify, editor);
      const imgOpts = findGrokImageOptions(root());
      if (imgOpts) {
        await configureGrokImageOptions(imgOpts, cfg, verify);
        return;
      }
      const hasRatio = Boolean(grokFields(root, grokRatioNames));
      if (hasRatio) {
        const wantAuto = !cfg.ratio || cfg.ratio === 'Auto';
        await pickerValue({
          root,
          names: grokRatioNames,
          values: wantAuto ? ['Auto', '自动'] : [cfg.ratio],
          group: () => configGroup(root(), grokRatioNames),
          verify,
          optional: wantAuto,
        });
      }
    };
  ` }),
}
