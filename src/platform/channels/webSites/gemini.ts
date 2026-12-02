import { buildChatProbe, buildChatSiteRuntime, formatChatImagePrompt, type ChatSiteSpec } from './chatCommon'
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
  newChatUrl: 'https://gemini.google.com/app',
  strictTrusted: true,
  probe: buildChatProbe(GEMINI_SPEC),
  runtime: buildChatSiteRuntime(GEMINI_SPEC, { upgradeImageUrlJs: GEMINI_UPGRADE_IMAGE_JS }),
  formatPrompt: (kind, prompt, opts) => (kind === 'image' ? formatChatImagePrompt(prompt, opts, '请生成一张图片：') : prompt),
}
