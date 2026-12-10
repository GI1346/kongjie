import type { WebChannelId } from '../../domain/shared/webChannels'

/** Only current-account controls are eligible. Result cards, conversations and shared content can carry other people's names. */
const GOOGLE_ACCOUNT = 'a[aria-label*="Google Account" i],button[aria-label*="Google Account" i],[aria-label*="Google 帐号"],[aria-label*="Google 账号"],a[href*="accounts.google.com/SignOutOptions"]'
const PROFILE_MENU = 'button[aria-label*="account menu" i],button[aria-label*="profile menu" i],button[aria-label*="个人资料"],button[aria-label*="账号菜单"]'
const ACCOUNT_ROOTS = {
  flow: GOOGLE_ACCOUNT + ',header [data-testid="user-menu-button"],header button:has(img[alt*="profile" i])',
  gemini: GOOGLE_ACCOUNT,
  doubao: 'button:has([data-testid="chat_header_avatar_button"]),[data-testid="sidebar_user_info"],[data-testid="user_profile_button"]',
  libtv: '[class*="user-info" i],[class*="avatar" i],header [class*="user" i]',
  deepseek: 'aside [data-testid="user-profile"],[data-testid="user-menu"],nav [class*="user-info"],[class*="sidebar" i] [class*="user-avatar" i]',
  grok: '[data-testid="user-menu-button"],[data-testid="profile-button"],[data-testid="SideNav_AccountSwitcher_Button"],nav button[aria-label*="profile" i]',
  chatgpt: '[data-testid="accounts-profile-button"],[data-testid="profile-button"],#sidebar [data-testid="user-menu"]',
  yuanbao: '.yb-common-nav__ft__avatar .nick-info-name',
} satisfies Record<WebChannelId, string>

export function webAccountIdentityExpression(siteId: WebChannelId): string {
  return `(() => {
    const candidates = [...document.querySelectorAll(${JSON.stringify(ACCOUNT_ROOTS[siteId] + ',' + PROFILE_MENU)})];
    const result = { name: '', email: '', phone: '' };
    const email = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}/i;
    const phone = /^(?:\\+?\\d{1,3}[- ]?)?(?:1[3-9][\\d*]{9}|\\(?\\d{3}\\)?[- ]?\\d{3}[- ]?\\d{4})$/;
    const maskedPhone = /^[+]?[\\d*() -]{7,}$/;
    const labels = /^(?:open (?:profile|account) menu|(?:user |google )?(?:avatar|account|profile)(?: menu| picture| photo)?|头像|个人资料|账号|账户|帐号|个人中心|会员中心|我的作品|算力|设置|免费|账号菜单|账号管理|打开个人资料菜单|未登录|登录|注册|登录\\/注册|log in|sign in|free|plus|pro|business|team|升级|套餐)$/i;
    const inspect = (v) => {
      for (let line of String(v || '').split(/[\\n\\r]+/)) {
        line = line.trim().replace(/^(?:(?:Google\\s*)?(?:Account|账号|帐号|账户)|用户名|昵称|用户名称|Username|Profile|Email|邮箱|手机号|Phone)\\s*[:：]\\s*/i, '');
        const mail = line.match(email);
        if (mail) { result.email ||= mail[0]; line = line.replace(email, '').replace(/[()（）]/g, '').trim(); }
        if (phone.test(line) || (maskedPhone.test(line) && (line.match(/\\d/g)?.length ?? 0) >= 3)) result.phone ||= line;
        else if (line && line.length <= 40 && !labels.test(line) && !/^(?:打开|管理|切换|Sign (?:out|up)|Log out)/i.test(line)) result.name ||= line;
      }
    };
    for (const root of candidates) {
      if (root.closest('[hidden],[aria-hidden="true"],article,[data-message-author-role],[data-testid="conversation-list-v2-item"]')) continue;
      const values = '[data-testid*="name" i],[class*="nickname" i],[class*="user-name" i],[class*="username" i],.nick-info-name';
      if (root.matches(values)) inspect(root.textContent);
      for (const field of root.querySelectorAll(values)) inspect(field.textContent);
      for (const field of [root, ...root.querySelectorAll('span,p,div')]) {
        if (!field.children.length && !field.closest('[aria-hidden="true"]') && !field.matches('[class*="avatar" i]')) inspect(field.textContent);
      }
      inspect(root.getAttribute('aria-label')); inspect(root.getAttribute('title'));
      for (const img of root.querySelectorAll('img[alt]')) inspect(img.alt);
    }
    return result;
  })()`
}

export function parseWebAccountIdentity(identity: unknown): string | undefined {
  if (!identity || typeof identity !== 'object') return undefined
  const { name, email, phone } = identity as Record<string, unknown>
  return [name, email, phone].find((value): value is string => typeof value === 'string' && Boolean(value.trim()))?.trim()
}
