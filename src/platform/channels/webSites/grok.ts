import { buildChatProbe, buildChatSiteRuntime, formatChatImagePrompt, type ChatSiteSpec } from './chatCommon'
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
  send: ['button[data-testid="chat-submit"]', 'button[aria-label="Submit"]', 'button[aria-label="提交"]', 'form button[type="submit"]'],
  busy: ['button[aria-label*="Stop"]', 'button[aria-label*="停止"]'],
  stopText: '^(stop|停止|停止生成)$',
  assistant: ['[data-testid="assistant-message"]', 'div.message-bubble'],
  strip: '.sr-only, .thinking-container',
  turn: '[id^="response-"]',
  signedOut: ['[data-testid="anon-paywall-sign-up-card"]'],
  signInText: '^(sign in|log in|登录|注册)$',
  errorText: 'rate limit|limit reached|达到.{0,6}上限',
  attachLabel: '附加|attach|上传|upload',
}

export const GROK_DRIVER: WebSiteDriver = {
  id: 'grok',
  newChatUrl: 'https://grok.com/',
  strictTrusted: false,
  probe: buildChatProbe(GROK_SPEC),
  runtime: buildChatSiteRuntime(GROK_SPEC),
  formatPrompt: (kind, prompt, opts) => (kind === 'image' ? formatChatImagePrompt(prompt, opts, '生成图片：') : prompt),
}
