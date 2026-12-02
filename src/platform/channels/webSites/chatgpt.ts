import { buildChatProbe, buildChatSiteRuntime, type ChatSiteSpec } from './chatCommon'
import { CHATGPT_RESOLVE_IMAGE_ASSET_JS } from './chatOriginalImage'
import type { WebSiteDriver } from './types'

/**
 * ChatGPT（chatgpt.com）驱动：对话 + 生图。
 * 选择器：#prompt-textarea / send-button / stop-button / assistant-message .markdown（codex-chatgpt-web / cmd-ai-dev / chatgpt-bridge）。
 */
export const CHATGPT_SPEC: ChatSiteSpec = {
  name: 'ChatGPT',
  editor: ['#prompt-textarea[contenteditable="true"]', '[data-testid="prompt-textarea"]', '#prompt-textarea', 'form [contenteditable="true"][role="textbox"]'],
  send: ['button[data-testid="send-button"]', '#composer-submit-button', 'button[aria-label*="Send" i]', 'button[aria-label*="发送"]', 'form button[type="submit"]'],
  sendFallback: true,
  sendIgnore: 'attach|添加|upload|上传|voice|语音|dictate|听写|mic|麦克风|think|思考|search|搜索|plus|more|更多',
  busy: ['button[data-testid="stop-button"]'],
  stopText: '^(stop streaming|stop generating|停止流式传输|停止生成)$',
  assistant: ['[data-message-author-role="assistant"], [data-turn="assistant"]', '[data-message-id]', 'section[data-testid^="conversation-turn"], article[data-testid^="conversation-turn"]'],
  markdown: '.markdown, .prose, [class*="markdown"], [data-testid*="canvas"] .ProseMirror, .cm-content',
  turn: 'article, section[data-testid^="conversation-turn"], [data-testid^="conversation-turn"]',
  imageHost: 'oaiusercontent[.]com|chatgpt[.]com/backend-api|openai',
  signedOut: ['[data-testid="login-button"]'],
  signInText: '^(log in|登录|sign up for free|免费注册)$',
  errorText: "reached our limit|you've hit|limit for image|达到.{0,8}限制",
  attachLabel: 'attach|添加照片|add photos|附件|上传',
}

export const CHATGPT_DRIVER: WebSiteDriver = {
  id: 'chatgpt',
  strictTrusted: false,
  probe: buildChatProbe(CHATGPT_SPEC),
  runtime: buildChatSiteRuntime(CHATGPT_SPEC, {
    resolveImageAssetJs: CHATGPT_RESOLVE_IMAGE_ASSET_JS,
    prepareUploadJs: 'await selectChatgptImageMode(false, editor, cfg);',
    controlsJs: String.raw`
      let hadRatioPicker = false;
      const chatgptImageNames = ['创建图像', '创建图片', '生成图片', '图像生成', 'Create image', 'Create images', 'Image generation'];
      const chatgptImageMode = editor => {
        const ed = chatEditor() || editor;
        if (typeof location !== 'undefined' && location.pathname.startsWith('/images')) return true;
        if (ed && chatgptImageNames.some(name => compact(editorText(ed)).startsWith(compact(name)))) return true;
        const root = ed && controlRoot(ed);
        return Boolean(root && [...root.querySelectorAll('button, [role="button"]')].some(el =>
          visible(el) && /(移除|取消).{0,4}(图像|图片)|remove.{0,8}image/i.test(el.getAttribute('aria-label') || '')));
      };
      const selectChatgptImageMode = async (verify, editor, cfgObj) => {
        const curEd = chatEditor() || editor;
        const expectedPrompt = cfgObj && cfgObj.prompt ? cfgObj.prompt : '';
        if (!verify && curEd && compact(editorText(curEd))) {
          const curTxt = compact(editorText(curEd));
          const expectedCompact = compact(expectedPrompt);
          const isOnlyChip = chatgptImageNames.some(name => compact(name) === curTxt);
          const dupPrompt = expectedCompact && curTxt.includes(expectedCompact) && curTxt.indexOf(expectedCompact) !== curTxt.lastIndexOf(expectedCompact);
          if (!isOnlyChip && (!expectedCompact || !curTxt.includes(expectedCompact) || dupPrompt)) {
            await tClick(curEd);
            await sleep(100);
            if (typeof nativeCall === 'function') await nativeCall({ kind: 'clear' }, 3000);
            else await tTypeInto(curEd, '', false);
            await sleep(120);
          }
        }
        if (chatgptImageMode(editor)) { appendPromptAfterMode = true; return; }
        if (verify) configError('图像模式');
        const root = controlRoot(chatEditor() || editor);
        const named = el => visible(el) && chatgptImageNames.some(name => {
          const text = compact(normText(el));
          return text === compact(name) || text.startsWith(compact(name));
        });
        const findAction = scope => scope ? [...scope.querySelectorAll('button, [role="button"], [role^="menuitem"], [role="option"]')].find(named) : null;
        const overlayMenus = () => [...menus(), ...document.querySelectorAll('[data-composer-overlay-floating-ui="true"], .composer-home-top-menu')];
        let action = findAction(root)
          || overlayMenus().map(findAction).find(Boolean)
          || [...document.querySelectorAll('button, [role="button"]')].filter(el => !el.closest('nav, aside')).find(named);
        let tools = null;
        if (!action && root) {
          tools = currentPicker(root, ['工具', '更多工具', 'Tools', '添加', 'Add', '添加文件', '添加文件等', '添加文件等内容', 'Add files'])
            || [...root.querySelectorAll('button, [role="button"]')].find(el =>
              visible(el) && (
                el.getAttribute('data-testid') === 'composer-plus-btn' ||
                compact(normText(el)) === '+' ||
                /plus|add|attach|工具|添加/i.test((el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('data-testid') || ''))
              ) && !/send|voice|mic|语音|发送/i.test((el.getAttribute('aria-label') || '') + ' ' + normText(el)));
          if (tools) {
            await pressControl(tools, '图像模式');
            action = await waitControl(() => [...overlayMenus(), root].map(findAction).find(Boolean));
            if (!action) await tEscape();
          }
        }
        if (!action && !tools) action = document.querySelector('a[href="/images"]');
        if (!action) configError('图像模式');
        const actionTxt = normText(action);
        if (/还可生成\s*0\s*张|0\s*images?\s*(?:left|remaining)|limit\s*reached|已达.{0,6}上限/i.test(actionTxt) || action.disabled || action.getAttribute('aria-disabled') === 'true') {
          await tEscape().catch(() => {});
          throw new Error('ChatGPT 图像生成额度已用完（' + (actionTxt.replace(/^创建图像\s*/, '') || '请稍后重试') + '），请稍后重试或切换账号');
        }
        await pressControl(action, '图像模式');
        if (!await waitControl(() => chatgptImageMode(editor))) configError('图像模式');
        appendPromptAfterMode = true;
      };
      const configureChatSite = async (cfg, editor, verify) => {
        if (cfg.kind !== 'image') {
          if (chatgptImageMode(editor)) {
            if (verify) configError('对话模式');
            const r = controlRoot(chatEditor() || editor);
            const exitBtn = r && [...r.querySelectorAll('button, [role="button"]')].find(el =>
              visible(el) && /(移除|取消).{0,4}(图像|图片)|remove.{0,8}image/i.test((el.getAttribute('aria-label') || '') + ' ' + normText(el)));
            if (exitBtn) { await pressControl(exitBtn, '对话模式'); await waitControl(() => !chatgptImageMode(editor), 10); }
          }
          return;
        }
        await selectChatgptImageMode(verify, editor, cfg);
        if (!cfg.ratio) return;
        const names = ['Aspect ratio', '画面比例', '宽高比', '比例'];
        const root = () => controlRoot(chatEditor() || editor);
        const group = () => configGroup(root(), names);
        if (currentPicker(root(), names) || group()) hadRatioPicker = true;
        await pickerValue({root, names, values:[cfg.ratio], group, verify, optional: !hadRatioPicker});
      };
    `,
  }),
}
