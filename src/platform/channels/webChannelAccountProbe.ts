/**
 * 账号池「检查状态」时顺手读一下页面上的账号名 / 邮箱（2026-11-30，尽力而为）。
 *
 * 独立于 `webChannelScripts.ts` 的登录探测脚本：那边只回答“登没登录”，这里只回答“是谁”。
 * 读不到就返回空，不影响登录态判断。选择器是通用写法（aria-label / title / alt 里的邮箱，
 * Google 账号按钮的 “Google 账号：名字 (邮箱)” 文案，常见 avatar 类名），没有在真机上逐站校验过。
 */
export const WEB_ACCOUNT_IDENTITY_SCRIPT = `(() => {
  const emailRe = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}/;
  const out = { email: '', name: '' };
  const nodes = Array.from(document.querySelectorAll('[aria-label],[title],img[alt]')).slice(0, 4000);
  for (const el of nodes) {
    const text = el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('alt') || '';
    const m = text.match(emailRe);
    if (!m) continue;
    out.email = m[0];
    const rest = text.replace(/^[^:：]*[:：]\\s*/, '').replace(emailRe, '').replace(/[()（）]/g, '').trim();
    if (rest && rest.length <= 40) out.name = rest;
    break;
  }
  if (!out.email && !out.name) {
    const img = document.querySelector('img[class*="avatar" i][alt], [class*="avatar" i] img[alt], [data-testid*="avatar" i] img[alt]');
    const alt = img ? (img.getAttribute('alt') || '').trim() : '';
    if (alt && alt.length <= 40 && !/avatar|头像|profile/i.test(alt)) out.name = alt;
  }
  return JSON.stringify(out);
})()`

/** 解析识别结果：优先邮箱（唯一、好认），其次昵称；什么都没有返回 undefined */
export function parseWebAccountIdentity(raw: string): string | undefined {
  try {
    const parsed = JSON.parse(raw) as { email?: unknown; name?: unknown }
    const email = typeof parsed.email === 'string' ? parsed.email.trim() : ''
    const name = typeof parsed.name === 'string' ? parsed.name.trim() : ''
    return email || name || undefined
  } catch {
    return undefined
  }
}
