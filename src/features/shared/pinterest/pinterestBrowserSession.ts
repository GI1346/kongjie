import type { PinterestBoard, PinterestPin } from '../../../domain/inspiration/pinterest'
import type { AgentBrowserPort } from '../../../platform/agentBrowser'

export const PINTEREST_LOGIN_URL = 'https://www.pinterest.com/login/'
export const PINTEREST_SAVED_URL = 'https://www.pinterest.com/me/_saved/'
export const PINTEREST_BROWSER_ID = 'pinterest-saved'

const PINIMG_URL_RE = /^https:\/\/i\.pinimg\.com\/(?:\d+x|originals)\//i

export interface PinterestBrowserSavedOverview {
  loggedIn: boolean
  username: string
  boards: PinterestBoard[]
  pins: PinterestPin[]
}

/** 在受控 WebView 的当前已登录 Pinterest 页面同步提取用户名、收藏板与已保存图片。 */
export const PINTEREST_SAVED_EXTRACT_SCRIPT = `(() => {
  const path = location.pathname || '/';
  const loginWall = path.startsWith('/login')
    || Boolean(document.querySelector('input[type="password"], [data-test-id="simple-login-button"], [data-test-id="gated-pin-rep"]'));
  const pickUser = () => {
    const m1 = path.match(/^\\/([^/]+)\\/_(?:saved|created|profile)\\/?/i);
    if (m1 && m1[1] && m1[1].toLowerCase() !== 'me') return m1[1];
    const links = document.querySelectorAll('a[data-test-id="header-profile"], a[href$="/_saved/"], a[href*="/_saved/"]');
    for (const a of links) {
      const href = a.getAttribute('href') || '';
      const m = href.match(/^\\/([^/]+)\\/(?:_saved\\/?)?$/i);
      if (m && m[1] && !['me', 'search', 'ideas', 'today', 'settings', 'business', 'login'].includes(m[1].toLowerCase())) return m[1];
    }
    return '';
  };
  const bestSrc = (img) => {
    if (!img) return '';
    const ss = img.getAttribute('srcset') || '';
    if (ss) {
      let best = '';
      let bestScore = -1;
      for (const part of ss.split(',')) {
        const seg = part.trim().split(/\\s+/);
        const u = seg[0] || '';
        const w = seg[1] ? parseFloat(seg[1]) : 1;
        if (u && w >= bestScore) { best = u; bestScore = w; }
      }
      if (best) return best;
    }
    return img.currentSrc || img.getAttribute('src') || '';
  };
  const username = pickUser();
  const loggedIn = !loginWall && (Boolean(username) || /\\/_saved\\/?/i.test(path));
  const boards = [];
  const seenBoards = new Set();
  if (username) {
    const allId = '/' + username + '/_saved/';
    seenBoards.add(allId);
    boards.push({ id: allId, name: '全部已保存' });
  }
  const boardLinks = document.querySelectorAll('[data-test-id="board-card"] a[href], a[data-test-id="board-link"], main a[href]');
  for (const a of boardLinks) {
    const href = a.getAttribute('href') || '';
    const m = href.match(/^(\\/([^/]+)\\/([^/?#]+)\\/?)$/);
    if (!m) continue;
    const owner = m[2];
    const slug = m[3];
    if (!owner || !slug || slug.startsWith('_')) continue;
    if (['pin', 'search', 'ideas', 'today', 'settings', 'business', 'login', 'logout', 'oauth'].includes(owner.toLowerCase())) continue;
    if (username && owner.toLowerCase() !== username.toLowerCase()) continue;
    const id = '/' + owner + '/' + slug + '/';
    if (seenBoards.has(id)) continue;
    const titleEl = a.querySelector('h2, h3, [data-test-id="board-name"]') || a;
    const rawName = (titleEl.textContent || slug).replace(/\\s+/g, ' ').trim();
    const name = rawName && rawName.length <= 80 ? rawName : decodeURIComponent(slug).replace(/-/g, ' ');
    seenBoards.add(id);
    boards.push({ id, name });
  }
  const pins = [];
  const seenPins = new Set();
  const containers = document.querySelectorAll('[data-grid-item], [data-test-id="pin"]');
  const list = containers.length ? containers : document.querySelectorAll('a[href*="/pin/"]');
  for (const node of list) {
    const linkEl = node.matches && node.matches('a[href*="/pin/"]') ? node : node.querySelector('a[href*="/pin/"]');
    const href = linkEl ? (linkEl.getAttribute('href') || '') : '';
    const pm = href.match(/\\/pin\\/(\\d+)/);
    const img = node.querySelector ? node.querySelector('img') : null;
    const src = bestSrc(img);
    if (!src || !/^https:\\/\\/i\\.pinimg\\.com\\//i.test(src)) continue;
    const pid = pm ? pm[1] : src;
    if (seenPins.has(pid)) continue;
    seenPins.add(pid);
    const title = ((img && img.getAttribute('alt')) || (linkEl && linkEl.getAttribute('aria-label')) || '').trim() || ('Pin ' + pid);
    pins.push({ id: pid, title, imageUrl: src, link: href ? new URL(href, location.origin).href : '' });
  }
  return JSON.stringify({ url: location.href, loggedIn, username, boards, pins });
})()`

/** 在指定收藏板页提取该收藏板中的 Pin 列表。 */
export const PINTEREST_BOARD_PINS_SCRIPT = `(() => {
  const path = location.pathname || '/';
  const loginWall = path.startsWith('/login')
    || Boolean(document.querySelector('input[type="password"], [data-test-id="simple-login-button"], [data-test-id="gated-pin-rep"]'));
  const bestSrc = (img) => {
    if (!img) return '';
    const ss = img.getAttribute('srcset') || '';
    if (ss) {
      let best = '';
      let bestScore = -1;
      for (const part of ss.split(',')) {
        const seg = part.trim().split(/\\s+/);
        const u = seg[0] || '';
        const w = seg[1] ? parseFloat(seg[1]) : 1;
        if (u && w >= bestScore) { best = u; bestScore = w; }
      }
      if (best) return best;
    }
    return img.currentSrc || img.getAttribute('src') || '';
  };
  const pins = [];
  const seenPins = new Set();
  const containers = document.querySelectorAll('[data-grid-item], [data-test-id="pin"]');
  const list = containers.length ? containers : document.querySelectorAll('a[href*="/pin/"]');
  for (const node of list) {
    const linkEl = node.matches && node.matches('a[href*="/pin/"]') ? node : node.querySelector('a[href*="/pin/"]');
    const href = linkEl ? (linkEl.getAttribute('href') || '') : '';
    const pm = href.match(/\\/pin\\/(\\d+)/);
    const img = node.querySelector ? node.querySelector('img') : null;
    const src = bestSrc(img);
    if (!src || !/^https:\\/\\/i\\.pinimg\\.com\\//i.test(src)) continue;
    const pid = pm ? pm[1] : src;
    if (seenPins.has(pid)) continue;
    seenPins.add(pid);
    const title = ((img && img.getAttribute('alt')) || (linkEl && linkEl.getAttribute('aria-label')) || '').trim() || ('Pin ' + pid);
    pins.push({ id: pid, title, imageUrl: src, link: href ? new URL(href, location.origin).href : '' });
  }
  return JSON.stringify({ url: location.href, loggedIn: !loginWall, pins });
})()`

function normalizePins(rawPins: unknown, boardId: string): PinterestPin[] {
  if (!Array.isArray(rawPins)) return []
  const seen = new Set<string>()
  const out: PinterestPin[] = []
  for (const item of rawPins) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const imageUrl = typeof rec.imageUrl === 'string' ? rec.imageUrl.trim() : ''
    if (!imageUrl || !PINIMG_URL_RE.test(imageUrl)) continue
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : imageUrl
    if (seen.has(id)) continue
    seen.add(id)
    const title = typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim() : `Pin ${id}`
    const link = typeof rec.link === 'string' && rec.link.trim() ? rec.link.trim() : undefined
    out.push({ id, boardId, title, imageUrl, ...(link ? { link } : {}) })
  }
  return out
}

export function parsePinterestBrowserSaved(raw: string): PinterestBrowserSavedOverview {
  const data = JSON.parse(raw) as Record<string, unknown>
  const username = typeof data.username === 'string' ? data.username.trim() : ''
  const loggedIn = Boolean(data.loggedIn)
  const boards: PinterestBoard[] = []
  const seen = new Set<string>()
  if (Array.isArray(data.boards)) {
    for (const item of data.boards) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Record<string, unknown>
      const id = typeof rec.id === 'string' ? rec.id.trim() : ''
      const name = typeof rec.name === 'string' ? rec.name.trim() : ''
      if (!id || !name || seen.has(id)) continue
      seen.add(id)
      const count = typeof rec.pinCount === 'number' && Number.isFinite(rec.pinCount) ? rec.pinCount : undefined
      boards.push({ id, name, ...(count !== undefined ? { pinCount: count } : {}) })
    }
  }
  if (loggedIn && boards.length === 0) {
    boards.push({ id: username ? `/${username}/_saved/` : '/me/_saved/', name: '全部已保存' })
  }
  const primaryBoardId = boards[0]?.id ?? '/me/_saved/'
  return {
    loggedIn,
    username,
    boards,
    pins: loggedIn ? normalizePins(data.pins, primaryBoardId) : [],
  }
}

export function parsePinterestBrowserPins(raw: string, boardId: string): { loggedIn: boolean; pins: PinterestPin[] } {
  const data = JSON.parse(raw) as Record<string, unknown>
  const loggedIn = Boolean(data.loggedIn)
  return {
    loggedIn,
    pins: loggedIn ? normalizePins(data.pins, boardId) : [],
  }
}

export async function loadPinterestBrowserOverview(
  browser: AgentBrowserPort,
): Promise<PinterestBrowserSavedOverview> {
  const raw = await browser.load(
    PINTEREST_BROWSER_ID,
    PINTEREST_SAVED_URL,
    PINTEREST_SAVED_EXTRACT_SCRIPT,
    { timeoutMs: 25_000, settleMs: 1_200, scrollSteps: 2 },
  )
  return parsePinterestBrowserSaved(raw)
}

export async function loadPinterestBrowserBoardPins(
  browser: AgentBrowserPort,
  board: PinterestBoard,
): Promise<PinterestPin[]> {
  const targetUrl = board.id.startsWith('http')
    ? board.id
    : `https://www.pinterest.com${board.id.startsWith('/') ? board.id : `/${board.id}`}`
  const raw = await browser.load(
    PINTEREST_BROWSER_ID,
    targetUrl,
    PINTEREST_BOARD_PINS_SCRIPT,
    { timeoutMs: 25_000, settleMs: 1_200, scrollSteps: 3 },
  )
  const parsed = parsePinterestBrowserPins(raw, board.id)
  if (!parsed.loggedIn) throw new Error('项目浏览器中的 Pinterest 登录已失效，请重新登录')
  return parsed.pins
}

export async function loadSelectedPinterestBrowserPins(
  browser: AgentBrowserPort,
  boards: readonly PinterestBoard[],
  selectedIds: ReadonlySet<string>,
): Promise<PinterestPin[]> {
  const collected: PinterestPin[] = []
  const seen = new Set<string>()
  for (const board of boards) {
    if (!selectedIds.has(board.id)) continue
    for (const pin of await loadPinterestBrowserBoardPins(browser, board)) {
      if (seen.has(pin.id)) continue
      seen.add(pin.id)
      collected.push(pin)
    }
  }
  return collected
}
