import type { WebChannelId } from '../../../domain/shared/webChannels'
import { dailySessionQuota } from './dailyQuota'
import { DAILY_RENAME_RUNTIME } from './dailyRename'

const rowSelectors: Record<WebChannelId, string> = {
  flow: 'a[href*="/project/"],flow-project-card,[data-testid*="project-card"],[data-testid*="project"],[class*="project-card" i],[class*="project_card" i]',
  doubao: 'a[href*="/chat/"],[data-testid*="chat_list_item" i],[data-testid*="chat-item" i],[data-testid*="conversation_item" i],[class*="conversation-item" i],[class*="chat-item" i],[class*="chat_list_item" i],[class*="session-item" i],[class*="history-item" i]',
  deepseek: 'a[href*="/a/chat/s/"],a[href*="/chat/s/"]',
  chatgpt: 'a[href*="/c/"]',
  gemini: 'a[href*="/app/"],.conversation,[data-test-id="conversation"]',
  libtv: 'a[href*="/chat/"],a[href*="/LibTV"],[class*="session" i],[class*="history" i]',
  grok: 'a[href*="/c/"],a[href*="/chat/"],#app-sidebar button[aria-label$="的操作"],#app-sidebar button[aria-label$=" actions"]',
  yuanbao: '.yb-recent-conv-list__item,[data-conversation-id],a[href*="/chat/"],[class*="chat-list-item" i],[class*="history-item" i],[class*="session-item" i]',
}

/** Runs in the logged-in website. Reuses the active daily session without deadlocking on failed renames. */
export function buildDailySessionRuntime(siteId: WebChannelId): string {
  const strictSite = siteId === 'flow' || siteId === 'gemini'
  const coveredClickFallback = strictSite ? '' : 'add.click?.();'
  const openRowClickFallback = strictSite ? '' : 'if (!settled() && typeof target.click === "function") target.click();'
  const grokClickFallback = siteId === 'grok'
    ? `if (dailyPath(location.href) && typeof add.click === 'function') {
        await sleep(300);
        if (dailyPath(location.href)) add.click();
      }`
    : ''
  return String.raw`
  const dailyFlow = cfg.siteId === 'flow';
  const dailyKey = 'qinghua.daily.v1.' + cfg.dailyAccount + '.' + cfg.siteId;
  const dailyTurnKey = 'qinghua.daily.turns.v1.' + cfg.dailyAccount + '.' + cfg.siteId + '.' + cfg.dailyName;
  const DAILY_TURN_LIMIT = 20;
  ${dailySessionQuota}
  const dailyRootSelector = 'nav,aside,[role="navigation"],[data-testid*="sidebar" i],[data-testid*="chat_list" i],[class*="sidebar" i],[class*="side-bar" i],[class*="sider" i],side-navigation,side-nav,.yb-nav,[class*="recent-conv-list" i],.chat-history-list,[class*="history-list" i],[class*="conversation-list" i],[class*="chat-list" i]';
  const dailyRowsSelector = ${JSON.stringify(rowSelectors[siteId])};
  const dailyButtons = 'button,[role="button"],[role^="menuitem"],a,[aria-label],[tabindex="0"]';
  const dailyIsOptionsBtn = el => Boolean(el && el.matches?.('button[aria-label$="的操作"],button[aria-label$=" actions"]'));
  const dailyNewPattern = dailyFlow ? /^(?:add(?:_2)?\s*|新建\s*)?(?:新建项目|新项目|创建项目|new project|create project|start a project)$/i
    : /^(?:新建对话|新的对话|新对话|新建聊天|新聊天|开启新对话|创建新对话|发起新对话|new chat|start new chat|new conversation)(?:\s*(?:ctrl|cmd|alt|shift|⌘|⌥|⇧).*)?$/i;
  const dailyAll = (root, selector) => root ? [...root.querySelectorAll(selector)].filter(visible) : [];
  const dailyCompact = value => String(value || '').replace(/\s+/g, '').toLowerCase();
  const dailyText = el => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
  const dailyLabels = (el) => [el?.getAttribute('aria-label'), el?.getAttribute('title'), el?.getAttribute('data-tooltip'), el?.textContent].filter(Boolean).map(s => s.trim());
  const dailyControl = (root, pattern) => dailyAll(root, dailyButtons).find(el => dailyLabels(el).some(s => pattern.test(s)));
  const dailyWait = async (get, attempts = 32) => {
    for (let i = 0; i < attempts; i++) { const value = get(); if (value) return value; await sleep(250); }
    return null;
  };
  const dailyPath = (url) => {
    try {
      const u = new URL(url, location.href);
      if (u.origin !== location.origin) return '';
      const path = u.pathname.replace(/\/$/, '');
      const patterns = { flow: /\/project\/[^/]+$/, doubao: /\/chat\/(?!create$|new$|workbench$|cron-jobs$|drive$)[^/]+$/, deepseek: /\/chat\/s\/[^/]+$/,
        grok: /\/(?:c|chat)\/[^/]+$/, gemini: /\/app\/[^/]+$/, libtv: /\/chat\/[^/]+$/, chatgpt: /\/c\/[^/]+$/, yuanbao: /\/chat\/[^/]+\/[^/]+$/ };
      return patterns[cfg.siteId].test(path) ? path : '';
    } catch { return ''; }
  };
  const dailySameSessionPath = (actual, expected) => {
    if (!actual || !expected) return false;
    return actual === expected || actual.startsWith(expected + '/') || expected.startsWith(actual + '/');
  };
  const dailyRowUrl = el => el?.getAttribute('href')
    || el?.closest('a[href]')?.getAttribute('href')
    || el?.querySelector('a[href]')?.getAttribute('href')
    || (dailyIsOptionsBtn(el) ? el.closest('li,[role="listitem"],[class*="item" i]')?.querySelector('a[href]')?.getAttribute('href') : '');
  const dailyRowPath = el => { const url = dailyRowUrl(el); return url ? dailyPath(url) : ''; };
  const dailyRoot = () => {
    if (dailyFlow) return document.querySelector('main,[role="main"]') || document.body;
    const regions = dailyAll(document, dailyRootSelector);
    const explicit = regions.find(el => el.querySelector(dailyRowsSelector))
      || regions.find(el => dailyControl(el, dailyNewPattern));
    if (explicit) return explicit;
    const newChat = dailyControl(document, dailyNewPattern);
    for (let el = newChat?.parentElement; el && !el.matches('body,main,[role="main"]'); el = el.parentElement) {
      if (el.querySelector('textarea,[contenteditable="true"]')) break;
      if (el.querySelector(dailyRowsSelector)) return el;
    }
    return regions[0] || newChat?.parentElement;
  };
  const dailyRows = () => dailyAll(dailyRoot(), dailyRowsSelector).filter(el => dailyRowPath(el) || !el.matches('a'));
  const dailyLabelTitle = label => String(label || '').replace(/\s*(?:的操作|操作|actions?|options?)$/i, '').trim();
  const dailyRowTitle = row => dailyLabels(row).map(dailyLabelTitle).find(Boolean) || '';
  const dailyNamed = row => Boolean(row) && [row, ...dailyAll(row, 'span,div,p,h2,h3,[title],[aria-label]')]
    .some(el => dailyLabels(el).some(label => dailyCompact(dailyLabelTitle(label)) === dailyCompact(dailyName)));
  const dailyActive = row => Boolean(row && (
    row.matches('[aria-current="page"],[aria-selected="true"],[data-active="true"],[data-selected="true"],.selected,.active,.is-active,.mdc-list-item--activated,.conversation-selected')
    || (/(?:^|[\s_-])(?:active|selected|current)(?:$|[\s_-]|__)/i.test(String(row.className || ''))
      && !/(?:inactive|unselected|disabled)/i.test(String(row.className || '')))
    || row.querySelector('[aria-current="page"],[aria-selected="true"],[data-active="true"],[data-selected="true"],.is-active,.mdc-list-item--activated')
  ));
  const dailyPageTitle = () => String(document.title || '').replace(/\s*[-–|]\s*[^-–|]+$/, '').trim()
    || dailyAll(document, 'main h1,main [role="heading"],[data-testid*="conversation-title"]').map(dailyText).find(Boolean)
    || '';
  const dailyTitleMatches = value => {
    const title = dailyPageTitle();
    return Boolean(title && dailyCompact(value) === dailyCompact(title));
  };
  const dailyCurrentRow = () => {
    const curId = dailyPath(location.href).split('/').filter(Boolean).pop();
    return dailyRows().find(row => {
      const cid = row.getAttribute('data-conversation-id') || row.getAttribute('dt-cid') || '';
      return (dailyRowPath(row) && dailyRowPath(row) === dailyPath(location.href))
        || (curId && (cid === curId || cid === 'c_' + curId));
    })
      || dailyRows().find(dailyActive)
      || dailyRows().find(row => dailyTitleMatches(dailyRowTitle(row)));
  };
  const dailyPageNamed = () => dailyTitleMatches(dailyName)
    || dailyAll(document, 'main h1,main [role="heading"],[data-testid*="conversation-title"],header h1,header [role="heading"]').some(el => dailyText(el) === dailyName)
    || (dailyFlow && (
      dailyAll(document, 'input.editable-text-input').some(el => String(el.value || '').trim() === dailyName)
      || dailyAll(document, 'a,span,div,button,h1,h2').some(el =>
        !el.closest('[role="menu"],[role="dialog"],form') &&
        el.getBoundingClientRect().top <= 100 &&
        el.getBoundingClientRect().left <= 520 &&
        dailyText(el) === dailyName)
    ));
  const dailyExact = () => {
    const hits = dailyRows().filter(dailyNamed);
    return hits.find(r => !dailyIsOptionsBtn(r) && dailyRowPath(r))
      || hits.find(r => !dailyIsOptionsBtn(r))
      || hits[0]
      || null;
  };
  const dailyMarker = () => {
    try {
      const raw = localStorage.getItem(dailyKey);
      if (!raw) return null;
      const value = JSON.parse(raw);
      return value && value.name === dailyName ? value : null;
    } catch { return null; }
  };
  const dailyWrite = data => localStorage.setItem(dailyKey, JSON.stringify({ ...data, name: dailyName }));
  const dailyClear = () => localStorage.removeItem(dailyKey);
  const dailyReadHistory = async () => {
    const expand = dailyControl(document, /^(?:open (?:side ?bar|menu)|expand (?:side ?bar|menu)|show (?:side ?bar|menu)|(?:展开|打开|显示)侧(?:边)?栏|(?:展开|打开)菜单)$/i);
    if (!dailyRows().length && expand) await tClick(expand);
    const blankFallback = () => Boolean(dailyControl(document, dailyNewPattern))
      || (Boolean(pickEditor()) && !dailyPath(location.href) && dailyAll(document, dailyMessages).length === 0);
    const ready = () => {
      const root = dailyRoot();
      return root && (dailyRows().length || dailyControl(root, dailyNewPattern) || dailyControl(document, dailyNewPattern)) &&
        !dailyAll(root, '[aria-busy="true"],[role="progressbar"],[class*="skeleton" i]').length && root;
    };
    const root = await dailyWait(ready);
    if (!root) {
      if (blankFallback()) return { named: null, paths: new Set(), repairRow: null };
      throw new Error('未能读取网页历史列表，请在项目浏览器展开侧栏或打开项目列表');
    }
    if (!dailyRows().length) await dailyWait(() => dailyRows().length > 0, 16);
    const paths = new Set();
    const pending = dailyMarker();
    let repairRow = null;
    const start = dailyRows()[0] || root;
    let scroll = start;
    const metrics = (el) => {
      if (!el) return null;
      const height = Number(el.scrollHeight), client = Number(el.clientHeight), top = Number(el.scrollTop);
      return [height, client, top].every(Number.isFinite) ? { height, client, top } : null;
    };
    while (scroll) {
      const box = metrics(scroll);
      if (box && box.height > box.client + 2 && box.client > 0) break;
      scroll = scroll.parentElement;
    }
    if (scroll) scroll.scrollTop = 0;
    for (let page = 0; page < 80; page++) {
      await sleep(page === 0 ? 650 : 220);
      const named = dailyExact();
      if (named) return { named, paths };
      for (const row of dailyRows()) {
        const path = dailyRowPath(row);
        if (path) paths.add(path);
        if (path && path === pending?.path) repairRow = row;
      }
      const box = metrics(scroll);
      if (!scroll || !box || box.height <= box.top + box.client + 2) {
        if (scroll) scroll.scrollTop = 0;
        return { named: null, paths, repairRow };
      }
      scroll.scrollTop = box.top + Math.max(1, Math.floor(box.client * 0.85));
    }
    if (blankFallback()) return { named: null, paths, repairRow };
    throw new Error('网页历史列表尚未检索完毕，请在项目浏览器中找到当天会话后再试');
  };
  const dailyResolveContainer = row => {
    const explicit = row?.closest('li,[role="listitem"],[data-testid*="conversation"],[data-testid*="history"],[data-testid*="chat_list_item" i],[data-testid*="chat-item" i],[data-testid*="history-item" i],flow-project-card,gem-nav-list-item,.yb-recent-conv-list__item,[data-conversation-id],.sidebar-item,[class*="sidebar-item" i],[class*="conversation-item" i],[class*="chat-list-item" i],[class*="chat-item" i],[class*="chat_list_item" i],[class*="session-item" i],[class*="history-item" i]');
    if (explicit) return explicit;
    let cur = row;
    for (let i = 0; i < 6 && cur?.parentElement && !cur.parentElement.matches('nav,aside,main,body,[role="navigation"]'); i++) {
      const parent = cur.parentElement;
      const hits = [...parent.querySelectorAll(dailyRowsSelector)];
      if (hits.filter(el => !dailyIsOptionsBtn(el)).length > 1 || hits.filter(dailyIsOptionsBtn).length > 1) break;
      cur = parent;
      if (dailyIsOptionsBtn(row)) {
        if (dailyRowUrl(parent) || dailyAll(parent, 'a,[role="link"],button,[role="button"],span,div,p').some(el => !el.contains(row) && !row.contains(el) && !dailyIsOptionsBtn(el) && dailyText(el))) return parent;
      } else if (parent.querySelector('button,[role="button"]')) return parent;
    }
    return cur || row;
  };
  ${DAILY_RENAME_RUNTIME}
  const dailyMessages = '[data-message-author-role="user"],[data-testid="send_message"],user-query,.user-query,.ds-message,.message-bubble,.agent-chat__bubble--human,[data-role="user"],[id^="response-"]';
  const dailyHash = async text => {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text).replace(/\r\n?/g, '\n').trim()));
    return [...new Uint8Array(bytes)].map(n => n.toString(16).padStart(2,'0')).join('');
  };
  const dailyPromptMatches = async (text, pending) => {
    const normalized = String(text || '').replace(/\s+/g, ' ').trim();
    return normalized === String(pending.promptText || '').replace(/\s+/g, ' ').trim()
      || await dailyHash(text) === pending.promptHash;
  };
  const dailyOpen = url => ({ status: 'daily-navigation', action: 'open', url: new URL(url, location.href).href });
  const dailyOpenRow = async row => {
    const box = dailyResolveContainer(row);
    const url = dailyRowUrl(row) || (box ? dailyRowUrl(box) : '');
    const previous = dailyPath(location.href);
    const parsedUrl = url ? dailyPath(url) : '';
    if (parsedUrl) {
      if (previous && dailySameSessionPath(previous, parsedUrl)) return null;
      return dailyOpen(url);
    }
    if (previous && (dailyActive(row) || dailyActive(box) || dailyPageNamed())) return null;
    const pickInBox = (sel) => dailyAll(box, sel).find(el => !el.contains(row) && !row.contains(el) && !dailyIsOptionsBtn(el) && (sel.startsWith('a') || dailyText(el)));
    const target = dailyIsOptionsBtn(row)
      ? (pickInBox('a,[role="link"]') || pickInBox('button,[role="button"]') || pickInBox('span,div,p'))
      : row;
    if (!target || dailyIsOptionsBtn(target)) throw new Error('网页尚未切换到当天的会话，已停止提交');
    const settled = () => Boolean(dailyPath(location.href) && (dailyPath(location.href) !== previous || dailyActive(row) || dailyActive(box) || dailyActive(target) || dailyPageNamed()));
    await tClick(target);
    if (!(await dailyWait(settled, 12))) {
      ${openRowClickFallback}
      if (!(await dailyWait(settled, 20))) throw new Error('网页尚未切换到当天的会话，已停止提交');
    }
    return null;
  };
  let dailyDraft = null;
  let dailyExpectedPath = '';
  let dailyStartupNotice = '';
  const armDailySession = () => {
    const current = dailyPath(location.href);
    if (!dailyExpectedPath && current && (!dailyDraft || !dailyDraft.before.includes(current))) {
      dailyExpectedPath = current;
      if (dailyDraft) dailyDraft.path = current;
    } else if (dailyExpectedPath && current && !dailySameSessionPath(current, dailyExpectedPath)) {
      throw new Error('网页会话在准备时已切换，已停止发送');
    }
    if (dailyDraft) dailyWrite(dailyDraft);
  };
  const prepareDailySession = async () => {
    const current = dailyPath(location.href);
    if (cfg.dailyPage?.action === 'reuse') {
      const expected = dailyPath(cfg.dailyPage.url);
      if (current && (expected ? dailySameSessionPath(current, expected) : (dailyFlow || dailyPageNamed() || dailyNamed(dailyCurrentRow()))) && (dailyFlow || dailyPageNamed() || dailyNamed(dailyCurrentRow()) || !dailyRows().length)) {
        dailyExpectedPath = current;
        return null;
      }
      return { status: 'daily-navigation', action: 'index', url: cfg.indexUrl || location.origin };
    }
    if (cfg.dailyPage?.action === 'recover-project') {
      const pending = dailyMarker();
      const settled = current || await dailyWait(() => dailyPath(location.href), 16);
      if (!dailyFlow || !settled || (pending?.before && pending.before.includes(settled))) {
        dailyClear();
        throw new Error('网页整页跳转后未确认刚创建的 Flow 项目，请检查项目列表');
      }
      dailyDraft = { before: pending?.before || [], path: settled, newSession: true, promptText: cfg.prompt, promptHash: await dailyHash(cfg.prompt) };
      dailyExpectedPath = settled;
      dailyWrite(dailyDraft);
      return null;
    }
    if (cfg.dailyPage?.action === 'open') {
      const expected = dailyPath(cfg.dailyPage.url);
      const settled = current || await dailyWait(() => dailyPath(location.href), 16);
      if (!settled || (expected && !dailySameSessionPath(settled, expected))) {
        if (dailyMarker()) {
          dailyClear();
          return { status: 'daily-navigation', action: 'index', url: cfg.indexUrl || location.origin };
        }
        throw new Error('网页打开了不同的每日会话，已停止提交');
      }
      dailyExpectedPath = settled;
      const pending = dailyMarker();
      if (!pending) return null;
      const row = await dailyWait(dailyCurrentRow, 16);
      if (row && !pending.path) {
        const messages = dailyAll(document, dailyMessages);
        if (messages.length > 0) {
          let verified = false;
          for (const el of messages) {
            if (await dailyPromptMatches(el.innerText || el.textContent, pending)) { verified = true; break; }
          }
          if (!verified) {
            dailyClear();
            throw new Error('无法确认未命名会话的首条消息，已转为新建当天会话，请重试一次');
          }
        }
      }
      if (row || (dailyFlow && dailyPath(location.href))) {
        try {
          await dailyRename(row);
          if (await dailyWait(() => dailyPageNamed() || dailyNamed(dailyCurrentRow() || row), 12)) {
            dailyClear();
            return null;
          }
        } catch (err) {
          dailyStartupNotice = String(err && err.message ? err.message : err);
        }
      }
      // 不因历史条目尚未同步或改名失败而死锁发送：转为本轮完成后再尝试补命名
      dailyClear();
      dailyDraft = { before: pending.before || [], path: settled, newSession: true, promptText: cfg.prompt, promptHash: pending.promptHash };
      return null;
    }
    if (dailyFlow && current) return { status: 'daily-navigation', action: 'index' };
    const { named, paths, repairRow } = await dailyReadHistory();
    if (named) {
      dailyClear();
      const transition = await dailyOpenRow(named);
      dailyExpectedPath = dailyPath(location.href);
      return transition;
    }
    const pending = dailyMarker();
    if (pending) {
      const savedPath = pending.path && !dailyIsLocalPath(pending.path) ? pending.path : '';
      const candidate = savedPath || [...paths].filter(path => !pending.before.includes(path));
      const path = typeof candidate === 'string' ? candidate : (candidate.length === 1 ? candidate[0] : '');
      if (path) {
        const row = repairRow?.isConnected ? repairRow : dailyRows().find(el => dailyRowPath(el) === path);
        if (dailyFlow && row && pending.path) {
          try {
            await dailyRename(row);
            if (await dailyWait(dailyExact, 12)) dailyClear();
          } catch { dailyClear(); }
        }
        // Flow 新建项目可能已经跳转到 /project/<uuid> 而网格卡片尚未含 <a href>：直接打开该已知 path，严禁清空重创死循环
        return dailyOpen(path);
      }
      // 找不到待恢复会话时清理陈旧标记，避免永久阻断后续全部生成
      dailyClear();
    }
    const add = dailyControl(document, dailyNewPattern);
    const before = [...paths];
    const beforeNew = dailyPath(location.href);
    if (dailyFlow) {
      if (!add) throw new Error('未找到 Flow 的新建项目按钮');
      dailyWrite({ before, creating: true });
      await tClick(add);
      const path = await dailyWait(() => dailyPath(location.href), 60);
      if (!path || paths.has(path)) { dailyClear(); throw new Error('未能确认 Flow 刚创建的项目，请在网页检查新项目'); }
      // 已直接进入刚创建的 Flow /project/<uuid>：就地保留并开始生图，不再跳回项目列表触发死循环
      dailyDraft = { before, path, newSession: true, promptText: cfg.prompt, promptHash: await dailyHash(cfg.prompt) };
      dailyExpectedPath = path;
      dailyWrite(dailyDraft);
      return null;
    }
    if (add || beforeNew || dailyCurrentRow() || !pickEditor()) {
      if (!add) throw new Error('未找到网页的新建对话入口');
      const r = add.getBoundingClientRect?.();
      const hit = r && typeof document.elementFromPoint === 'function'
        ? document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2))
        : null;
      const addCovered = Boolean(hit && !add.contains(hit) && !hit.contains(add));
      if (!addCovered) {
        await tClick(add);
      } else if (beforeNew || dailyCurrentRow() || !pickEditor() || dailyAll(document, dailyMessages).length) {
        ${coveredClickFallback}
      }
      ${grokClickFallback}
    }
    const createdPath = dailyPath(location.href);
    if (createdPath && !paths.has(createdPath) && createdPath !== beforeNew && !dailyAll(document, dailyMessages).length) {
      dailyDraft = { before, path: createdPath, newSession: true, promptText: cfg.prompt, promptHash: await dailyHash(cfg.prompt) };
      dailyExpectedPath = createdPath;
      return null;
    }
    if (!(await dailyWait(() => pickEditor() && !dailyPath(location.href) && !dailyCurrentRow() && !dailyAll(document, dailyMessages).length))) {
      throw new Error('网页未进入空白新对话，为避免在其他历史会话中发送已停止');
    }
    dailyDraft = { before, newSession: true, promptText: cfg.prompt, promptHash: await dailyHash(cfg.prompt) };
    return null;
  };
  const dailyIsLocalPath = p => /^\/(?:chat\/local_|c\/local-)/i.test(String(p || ''));
  const recordDailySession = () => {
    if (!dailyDraft) return;
    const path = dailyPath(location.href);
    if (!path || dailyDraft.before.includes(path)) return;
    const replaceLocal = Boolean(dailyDraft.path && dailyIsLocalPath(dailyDraft.path) && !dailyIsLocalPath(path));
    if (dailyDraft.path && !replaceLocal) return;
    dailyDraft.path = path;
    if (replaceLocal) dailyExpectedPath = path;
    dailyWrite(dailyDraft);
  };
  const finishDailySession = async () => {
    if (!dailyDraft) return;
    recordDailySession();
    if (!dailyCurrentRow()) {
      const expand = dailyControl(document, /^(?:open (?:side ?bar|menu)|show (?:side ?bar|menu)|expand (?:side ?bar|menu)|展开侧边栏|打开侧边栏|显示侧边栏|展开菜单|打开菜单)$/i);
      if (expand) await tClick(expand);
    }
    let row = await dailyWait(() => {
      recordDailySession();
      return dailyDraft.path && dailyPath(location.href) === dailyDraft.path && dailyCurrentRow();
    });
    if (!row && dailyDraft.newSession && !dailyFlow) {
      row = dailyRows().find(r => {
        const p = dailyRowPath(r);
        return p && !dailyDraft.before.includes(p);
      }) || dailyCurrentRow() || dailyRows()[0];
    }
    if (!(dailyFlow && dailyPath(location.href)) && !row && !dailyControl(document, /^(?:conversation actions|chat actions|conversation options|对话操作|会话操作)$/i)) {
      if (!dailyDraft.path) dailyClear();
      throw new Error('网页还未显示本轮会话');
    }
    try {
      await dailyRename(row);
      if (!(await dailyWait(() => dailyPageNamed() || dailyNamed(dailyCurrentRow() || row)))) {
        throw new Error('网页尚未确认会话的新名称');
      }
      dailyClear();
    } catch (err) {
      // 只有明确知道会话 path 时才留给下一轮按 path 温和补命名；没有 path 的立刻清掉防死锁
      if (!dailyDraft.path) dailyClear();
      else dailyWrite(dailyDraft);
      throw err;
    }
  };
  const completeDailyResult = async out => {
    if (out.status === 'ok') {
      recordDailyTurn();
      const sessionPath = dailyPath(location.href);
      if (sessionPath) out.dailySessionUrl = location.href;
      try { await finishDailySession(); }
      catch (err) { out.dailyNotice = String(err.message || err); }
      if (!out.dailyNotice && dailyStartupNotice) out.dailyNotice = dailyStartupNotice;
    }
    complete(out);
  };
`
}
