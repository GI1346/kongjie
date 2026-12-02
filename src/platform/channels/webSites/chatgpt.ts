import { buildChatProbe, buildChatSiteRuntime, formatChatImagePrompt, type ChatSiteSpec } from './chatCommon'
import type { WebSiteDriver } from './types'

/**
 * ChatGPT（chatgpt.com）驱动：对话 + 生图。未在真实账号上实测。
 *
 * 选择器来源（2026-11 查阅的公开项目）：
 * - 输入框 `#prompt-textarea`（ProseMirror contenteditable）/ `[data-testid="prompt-textarea"]`：miuuyy/codex-chatgpt-web
 *   `src/chatgpt-session.ts`、Deng-Xian-Sheng/cmd-ai-dev `test_chatgpt.py`；
 * - 发送 `button[data-testid="send-button"]` / `#composer-submit-button`、停止 `button[data-testid="stop-button"]`、
 *   助手消息 `[data-message-author-role="assistant"] .markdown`：sdlab1/uwa、Dworrall21/chatgpt-bridge `dom-selectors.md`；
 * - 结果图 `img[src*="files.oaiusercontent.com"]` / `blob:` / alt 含 Generated：lunkerchen/chatgpt-web-gen `gen.py`；
 * - 等停止按钮消失再取结果：kev489/gpt-tool-use、Deng-Xian-Sheng/cmd-ai-dev。
 * 注意 halochamp/MCP-ChatBridge 记录 2026-10-31 ChatGPT 曾短暂去掉 data-message-author-role，所以保留了 article 兜底。
 */
export const CHATGPT_SPEC: ChatSiteSpec = {
  name: 'ChatGPT',
  editor: ['#prompt-textarea[contenteditable="true"]', '[data-testid="prompt-textarea"]', '#prompt-textarea', 'form [contenteditable="true"][role="textbox"]'],
  send: ['button[data-testid="send-button"]', '#composer-submit-button', 'button[aria-label="Send prompt"]', 'button[aria-label*="发送"]'],
  busy: ['button[data-testid="stop-button"]'],
  stopText: '^(stop streaming|stop generating|停止流式传输|停止生成)$',
  assistant: ['[data-message-author-role="assistant"]', 'article[data-testid^="conversation-turn"]'],
  markdown: '.markdown',
  turn: 'article',
  imageHost: 'oaiusercontent[.]com|chatgpt[.]com/backend-api|openai',
  signedOut: ['[data-testid="login-button"]'],
  signInText: '^(log in|登录|sign up for free|免费注册)$',
  errorText: "reached our limit|you've hit|limit for image|达到.{0,8}限制",
  attachLabel: 'attach|添加照片|add photos|附件|上传',
}

export const CHATGPT_DRIVER: WebSiteDriver = {
  id: 'chatgpt',
  newChatUrl: 'https://chatgpt.com/',
  strictTrusted: false,
  probe: buildChatProbe(CHATGPT_SPEC),
  runtime: buildChatSiteRuntime(CHATGPT_SPEC),
  formatPrompt: (kind, prompt, opts) => (kind === 'image' ? formatChatImagePrompt(prompt, opts, '请用图像生成功能画一张图：') : prompt),
}
