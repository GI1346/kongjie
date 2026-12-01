import { buildChatProbe, buildChatSiteRuntime, type ChatSiteSpec } from './chatCommon'
import type { WebSiteDriver } from './types'

/**
 * Grok（grok.com）驱动：对话 + 生图。未在真实账号上实测。
 *
 * 选择器来源（2026-11 查阅的公开项目）：
 * - 输入框是 Tiptap / ProseMirror `contenteditable`（页面上的 textarea 是隐藏辅助元素）：ops120/grok-brain、
 *   jackwener/OpenCLI `clis/grok/utils.js`（`.tiptap.ProseMirror[contenteditable="true"]`）；
 * - 发送 `button[data-testid="chat-submit"]`、`aria-label="Submit"/"提交"`；助手消息 `[data-testid="assistant-message"]`，
 *   每轮外层 `id="response-<uuid>"`；去掉 `.sr-only` 与 `.thinking-container`：jackwener/OpenCLI；
 * - 停止按钮 `button[aria-label*="Stop"]`：YosefHayim/ai-browser-bridge `src/config/index.ts`；
 * - 未登录时的注册卡片 `[data-testid="anon-paywall-sign-up-card"]`：ops120/grok-brain；
 * - 结果图从消息气泡里的 `<img>` 读取：jackwener/OpenCLI PR #906（grok image）。
 */
export const GROK_SPEC: ChatSiteSpec = {
  name: 'Grok',
  editor: ['.tiptap.ProseMirror[contenteditable="true"]', '[data-testid="chat-input"] [contenteditable="true"]', '.ProseMirror[contenteditable="true"]', 'textarea[aria-label*="Grok"]:not([aria-hidden="true"])'],
  send: ['button[data-testid="chat-submit"]', 'button[aria-label="Submit"]', 'button[aria-label="提交"]', 'button[aria-label*="Send" i]', 'button[aria-label*="发送"]', 'button[aria-label*="Generate" i]', 'button[aria-label*="生成"]', 'form button[type="submit"]'],
  sendFallback: true,
  sendIgnore: 'attach|附加|upload|上传|model|模型|image|图片|ratio|比例|voice|语音|mic|麦克风|search|搜索|deepsearch|think|思考',
  busy: ['button[aria-label*="Stop"]', 'button[aria-label*="停止"]'],
  stopText: '^(stop|停止|停止生成)$',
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
    prepareUploadJs: `
      if (cfg.kind === 'image') {
        const modeNames = ['Image', '图片', '生成图片', 'Create images', 'Create Image'];
        const root = () => controlRoot(chatEditor() || editor);
        const fields = names => currentPicker(root(), names) || configGroup(root(), names);
        const imageMode = () => active(labelledButton(root(), modeNames)) ||
          Boolean(fields(['Aspect ratio', '画面比例', '宽高比', '比例']));
        await waitControl(() => labelledButton(root(), modeNames) || fields(['Aspect ratio', '画面比例', '宽高比', '比例']));
        if (labelledButton(root(), modeNames) && !imageMode()) {
          await selectImageMode(root, modeNames, imageMode, false);
        }
      }
    `,
    controlsJs: String.raw`
    const configureChatSite = async (cfg, editor, verify) => {
      const root = () => controlRoot(chatEditor() || editor);
      const ratio = ['Aspect ratio', '画面比例', '宽高比', '比例'];
      const modeNames = ['Image', '图片', '生成图片', 'Create images', 'Create Image'];
      const fields = names => currentPicker(root(), names) || configGroup(root(), names);
      const imageMode = () => active(labelledButton(root(), modeNames)) || Boolean(fields(ratio));
      if (cfg.kind !== 'image') {
        if (imageMode()) await selectImageMode(root, ['Chat', '对话'], () => !imageMode(), verify);
        return;
      }
      if (!verify) await waitControl(() => labelledButton(root(), modeNames) || fields(ratio));
      if (labelledButton(root(), modeNames) || imageMode()) {
        await selectImageMode(root, modeNames, imageMode, verify);
      }
      const hasRatio = Boolean(fields(ratio));
      if (hasRatio) {
        const wantAuto = !cfg.ratio || cfg.ratio === 'Auto';
        await pickerValue({
          root,
          names: ratio,
          values: wantAuto ? ['Auto', '自动'] : [cfg.ratio],
          group: () => configGroup(root(), ratio),
          verify,
          optional: wantAuto,
        });
      }
    };
  ` }),
}
