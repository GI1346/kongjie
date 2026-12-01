import { buildChatProbe, buildChatSiteRuntime, type ChatSiteSpec } from './chatCommon'
import type { WebSiteDriver } from './types'
/**
 * DeepSeek（chat.deepseek.com）驱动：只做对话（快速 / 深度思考）。未在真实账号上实测。
 *
 * 选择器来源（2026-11 查阅的公开项目）：
 * - 输入框 `textarea#chat-input` / `textarea[name="search"]` / placeholder 含 DeepSeek 或「发送消息」：
 *   afumu/openteam `src/content/sites/deepseek.ts`、samucamg/chat-bridge-overdrive `docs/SELECTORS.en.md`；
 * - 发送按钮是 `div[role=button].ds-button--primary.ds-button--filled.ds-button--circle`（纯图标，无文字）：
 *   cv-superding/dsh-webin、afumu/openteam；旧版 `div.ds-icon-button._7436101`：LyubomirT/intense-rp-next；
 * - 回复 `.ds-message .ds-markdown`，排除思考区 `.ds-think-content`：afumu/openteam；
 * - 生成中标记 `.ds-message-loading`：Siamsnus/domlogger 的示例输出；
 * - 深度思考开关 `.ds-toggle-button`：sezhiyanhua/dsh-dual-mode、afumu/openteam。
 * 输入方式参考 xkzdwb/DSH-UseWebDeepseek-WhenEasyWork（CDP Input.insertText 真实输入 + 回车）。
 */
export const DEEPSEEK_SPEC: ChatSiteSpec = {
  name: 'DeepSeek',
  editor: ['textarea#chat-input', 'textarea[name="search"]', 'textarea[placeholder*="DeepSeek"]', 'textarea[placeholder*="发送消息"]', 'textarea'],
  send: ['[role="button"].ds-button--primary.ds-button--filled.ds-button--circle', 'button.ds-button--primary.ds-button--filled.ds-button--circle', 'div.ds-icon-button._7436101'],
  sendFallback: true,
  sendIgnore: '深度思考|DeepThink|联网搜索|智能搜索|Search|附件|上传|attach|upload',
  busy: ['.ds-message-loading'],
  stopText: '^(stop|停止|停止生成)$',
  assistant: ['.ds-message .ds-markdown:not(.ds-think-content .ds-markdown)', '.ds-markdown.ds-assistant-message-main-content', '.ds-markdown'],
  strip: '.ds-think-content',
  signInText: '^(登录|log in|sign in)$',
  errorText: '服务器繁忙|server is busy|rate limit',
  attachLabel: '附件|上传|attach|upload',
}

const DEEPSEEK_CONTROLS = String.raw`
  const configureChatSite = async (cfg, editor, verify) => {
    for (const [names, want] of [
      [['深度思考', 'DeepThink', 'DeepThink (R1)'], cfg.deepThinking ?? cfg.modelId === 'chat-thinking'],
      [['智能搜索', '联网搜索', '搜索', 'Search', 'Web search'], cfg.smartSearch ?? false],
    ]) {
      const control = () => labelledButton(controlRoot(chatEditor() || editor), names);
      const btn = await waitControl(control);
      if (!btn) configError(names[0]);
      const state = () => {
        const item = control();
        if (!item) return null;
        if (active(item)) return true;
        // DeepSeek 的非 ARIA 版同一个 ds-toggle-button，开启时额外带 --selected 类。
        if (item.matches('.ds-toggle-button,[aria-pressed],[aria-selected],[aria-checked],[data-state]')) return false;
        return null;
      };
      if (state() === want) continue;
      if (!verify && state() !== null) await pressControl(btn, names[0]);
      if (!await waitControl(() => state() === want)) configError(names[0]);
    }
  };
`

export const DEEPSEEK_DRIVER: WebSiteDriver = {
  id: 'deepseek',
  strictTrusted: false,
  probe: buildChatProbe(DEEPSEEK_SPEC),
  runtime: buildChatSiteRuntime(DEEPSEEK_SPEC, { controlsJs: DEEPSEEK_CONTROLS }),
}
