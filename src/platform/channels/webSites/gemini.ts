import { buildChatProbe, buildChatSiteRuntime, type ChatSiteSpec } from './chatCommon'
import type { WebSiteDriver } from './types'

/**
 * Gemini（gemini.google.com）驱动：对话 + 生图。未在真实账号上实测。
 *
 * 选择器来源（2026-11 查阅的公开项目）：
 * - 输入框 `.ql-editor[contenteditable]` / `rich-textarea`、停止按钮「Stop response / 停止回答」、发送按钮排除词：
 *   jackwener/OpenCLI `clis/gemini/utils.js`；`button.send-button` / `aria-label="Send message"`：terrylica/cc-skills
 *   `plugins/gemini-deep-research/scripts/selectors.ts`、hongkongsa/tobyflow；
 * - 回复容器 `model-response` / `message-content .markdown`：ra0x3/gemx、sunnycho100/ai-hub、00bx/gemini-web-proxy；
 * - 结果图只认 googleusercontent / gstatic / google 域：halochamp/MCP-ChatBridge；
 * - 原图：预览地址末尾的尺寸参数换成 `=s2048-rj`（HanaokaYuzu/Gemini-API 的全尺寸兜底做法）。
 * Gemini 的输入框是 Quill，合成事件写不进去（gemx 说明），这里用 CDP Input.insertText 原生输入。
 */
export const GEMINI_SPEC: ChatSiteSpec = {
  name: 'Gemini',
  editor: ['rich-textarea .ql-editor[contenteditable="true"]', '.ql-editor[contenteditable="true"]', '[contenteditable="true"][aria-label*="Gemini"]', '[contenteditable="true"][role="textbox"]'],
  send: ['button.send-button', 'button[aria-label="Send message"]', 'button[aria-label="发送"]', 'button[aria-label*="发送"]'],
  sendFallback: true,
  sendIgnore: 'main menu|主菜单|microphone|麦克风|upload|上传|mode|模式|tools|工具|settings|设置|temporary|临时',
  busy: ['button[aria-label="Stop response"]', 'button[aria-label="停止回答"]'],
  stopText: 'stop response|停止回答|停止生成',
  assistant: ['model-response', '.model-response-text', 'div[id^="model-response-message-content"]'],
  markdown: 'message-content .markdown, .markdown',
  imageHost: 'googleusercontent[.]com|gstatic[.]com|google[.]com',
  signedOut: ['a[href*="accounts.google.com/ServiceLogin"]', 'a[href*="accounts.google.com/v3/signin"]'],
  signInText: '^(sign in|登录)$',
  attachLabel: '上传|upload|添加文件|add files',
}

/** 预览图 → 全尺寸：去掉末尾 `=…` 尺寸参数，换成 `=s2048-rj`。 */
export const GEMINI_UPGRADE_IMAGE_JS = `(src) => {
    if (!/googleusercontent[.]com/i.test(src)) return src;
    const eq = src.lastIndexOf('=');
    const slash = src.lastIndexOf('/');
    return (eq > slash ? src.slice(0, eq) : src) + '=s2048-rj';
  }`

export const GEMINI_DRIVER: WebSiteDriver = {
  id: 'gemini',
  strictTrusted: true,
  probe: buildChatProbe(GEMINI_SPEC),
  runtime: buildChatSiteRuntime(GEMINI_SPEC, {
    upgradeImageUrlJs: GEMINI_UPGRADE_IMAGE_JS,
    prepareUploadJs: 'await selectGeminiImageMode(false, editor);',
    controlsJs: String.raw`
      const geminiImageNames = ['制作图片', '创建图片', '生成图片', '图像生成', 'Create image', 'Create images', 'Image generation', 'Imagen', '图片', 'Images'];
      const geminiImageMode = editor => {
        const ed = chatEditor() || editor;
        if (!ed) return false;
        const text = compact(editorText(ed));
        if (geminiImageNames.some(name => text.startsWith(compact(name))) || text.includes('描述你的图片')) return true;
        const root = controlRoot(ed);
        return Boolean(root && [...root.querySelectorAll('button, [role="button"]')].some(el =>
          /(?:取消选择|移除).*图片|(?:deselect|remove).*image/i.test(el.getAttribute('aria-label') || '') || compact(normText(el)) === '图片'));
      };
      const selectGeminiImageMode = async (verify, editor) => {
        if (geminiImageMode(editor)) { appendPromptAfterMode = true; return; }
        if (verify) configError('制作图片');
        const triggerNames = ['工具', '更多工具', 'Tools', '添加文件、技能和连接器', '添加文件', '上传文件', '打开上传文件菜单', 'Add files and tools', 'Add files', 'Upload files', 'Add'];
        const findDirect = () => {
          const root = controlRoot(chatEditor() || editor);
          return root && [...root.querySelectorAll('button, [role="button"]')].find(el =>
            visible(el) && geminiImageNames.some(name => compact(normText(el)) === compact(name)));
        };
        const findTrigger = () => {
          const root = controlRoot(chatEditor() || editor);
          return labelledButton(root, triggerNames)
            || [...document.querySelectorAll('button, [role="button"]')].find(el => visible(el)
              && triggerNames.some(name => compact(normText(el)).includes(compact(name)) || compact(el.getAttribute('aria-label') || '') === compact(name)));
        };
        let direct = null;
        let trigger = null;
        for (let i = 0; i < 60; i++) {
          direct = findDirect();
          if (direct) break;
          trigger = findTrigger();
          if (trigger) break;
          await sleep(200);
        }
        if (direct) {
          await pressControl(direct, '制作图片');
          if (!await waitControl(() => geminiImageMode(editor))) configError('制作图片');
          appendPromptAfterMode = true;
          return;
        }
        await pressControl(trigger, '制作图片');
        const option = await waitControl(() => [...document.querySelectorAll('button, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="option"]')]
          .find(el => visible(el) && geminiImageNames.some(name => compact(normText(el)) === compact(name))));
        if (!option) configError('制作图片');
        await pressControl(option, '制作图片');
        if (!await waitControl(() => geminiImageMode(editor))) configError('制作图片');
        appendPromptAfterMode = true;
      };
      const configureChatSite = async (cfg, editor, verify) => {
        if (cfg.kind === 'image') await selectGeminiImageMode(verify, editor);
      };
    `,
  }),
}
