import type { PinterestBoard, PinterestPin } from '../../../domain/inspiration/pinterest'
import type { AgentBrowserPort } from '../../../platform/agentBrowser'

export const PINTEREST_LOGIN_URL = 'https://www.pinterest.com/login/'
export const PINTEREST_BOARDS_URL = 'https://www.pinterest.com/me/_boards/'
export const PINTEREST_PINS_URL = 'https://www.pinterest.com/me/_pins/'
export const PINTEREST_SAVED_URL = PINTEREST_BOARDS_URL
export const PINTEREST_BROWSER_ID = 'pinterest-saved'

const PINIMG_URL_RE = /^https:\/\/i\.pinimg\.com\/(?:\d+x|originals)\//i
const MAX_BOARD_DETAIL_SCAN = 20

export interface PinterestBrowserSavedOverview {
  loggedIn: boolean
  username: string
  boards: PinterestBoard[]
  pins: PinterestPin[]
}

const SHARED_DOM_HELPERS = `
  const path = location.pathname || '/';
  const reserved = ['me', 'search', 'ideas', 'today', 'settings', 'business', 'login', 'logout', 'oauth', 'pin', 'explore'];
  const loginWall = path.startsWith('/login')
    || Boolean(document.querySelector('input[type="password"], [data-test-id="simple-login-button"], [data-test-id="gated-pin-rep"]'));
  const pickUser = () => {
    const m1 = path.match(/^\\/([^/]+)\\/_(?:boards|pins|saved|created|profile)\\/?/i);
    if (m1 && m1[1] && m1[1].toLowerCase() !== 'me') return m1[1];
    const links = document.querySelectorAll('a[data-test-id="header-profile"], a[href$="/_saved/"], a[href$="/_boards/"], a[href$="/_pins/"]');
    for (const a of links) {
      const href = a.getAttribute('href') || '';
      const m = href.match(/^\\/([^/]+)\\/(?:_(?:saved|boards|pins)\\/?)?$/i);
      if (m && m[1] && !reserved.includes(m[1].toLowerCase())) return m[1];
    }
    const own = document.querySelector('main a[href^="/"]');
    if (own) {
      const m2 = (own.getAttribute('href') || '').match(/^\\/([^/]+)\\/[^/]+\\/?$/);
      if (m2 && m2[1] && !reserved.includes(m2[1].toLowerCase())) return m2[1];
    }
    return '';
  };
  const parseCount = (text) => {
    const m = (text || '').match(/(\\d+)\\s*(?:张\\s*Pin|Pins?)/i);
    return m ? Number(m[1]) : undefined;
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
  const collectPins = () => {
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
    return pins;
  };
`

/** 在 `/me/_boards/` 提取账号与所有图板（含 Pin 数量）。 */
export const PINTEREST_BOARDS_EXTRACT_SCRIPT = `(() => {
  ${SHARED_DOM_HELPERS}
  const username = pickUser();
  const loggedIn = !loginWall && (Boolean(username) || /\\/_(?:boards|saved|pins)\\/?/i.test(path));
  const boards = [];
  const seen = new Set();
  const anchors = document.querySelectorAll('[data-test-id="board-card"] a[href], a[data-test-id="board-link"], main a[href]');
  for (const a of anchors) {
    const href = a.getAttribute('href') || '';
    const m = href.match(/^\\/([^/]+)\\/([^/?#]+)\\/?$/);
    if (!m) continue;
    const owner = m[1];
    const slug = m[2];
    if (!owner || !slug || slug.startsWith('_')) continue;
    if (reserved.includes(owner.toLowerCase())) continue;
    if (username && owner.toLowerCase() !== username.toLowerCase()) continue;
    const id = '/' + owner + '/' + slug + '/';
    if (seen.has(id)) continue;
    seen.add(id);
    const card = a.closest('[data-test-id="board-card"], [role="listitem"], li, div') || a;
    const titleEl = card.querySelector('h2, h3, [data-test-id="board-name"]') || a;
    const rawName = (titleEl.textContent || slug).replace(/\\s+/g, ' ').trim();
    const name = rawName && rawName.length <= 60 ? rawName : decodeURIComponent(slug).replace(/-/g, ' ');
    const pinCount = parseCount(card.textContent || '');
    boards.push({ id, name, ...(pinCount !== undefined ? { pinCount } : {}) });
  }
  return JSON.stringify({ url: location.href, loggedIn, username, boards });
})()`

/** 在单个图板页 `/<username>/<board>/` 提取该图板下的所有分层（Sections）及顶层 Pin。 */
export const PINTEREST_BOARD_DETAIL_EXTRACT_SCRIPT = `(() => {
  ${SHARED_DOM_HELPERS}
  const segs = path.replace(/^\\/|\\/$/g, '').split('/');
  const boardOwner = segs[0] || pickUser();
  const boardSlug = segs[1] || '';
  const sections = [];
  const seen = new Set();
  const anchors = document.querySelectorAll('[data-test-id="board-section-card"] a[href], [data-test-id="section-card"] a[href], main a[href]');
  for (const a of anchors) {
    const href = a.getAttribute('href') || '';
    const m = href.match(/^\\/([^/]+)\\/([^/]+)\\/([^/?#]+)\\/?$/);
    if (!m) continue;
    if (boardOwner && m[1].toLowerCase() !== boardOwner.toLowerCase()) continue;
    if (boardSlug && m[2].toLowerCase() !== boardSlug.toLowerCase()) continue;
    const secSlug = m[3];
    if (!secSlug || secSlug.startsWith('_')) continue;
    const id = '/' + m[1] + '/' + m[2] + '/' + secSlug + '/';
    if (seen.has(id)) continue;
    seen.add(id);
    const card = a.closest('[data-test-id="board-section-card"], [data-test-id="section-card"], [role="listitem"], li, div') || a;
    const titleEl = card.querySelector('h2, h3, [data-test-id="section-name"]') || a;
    const rawName = (titleEl.textContent || secSlug).replace(/\\s+/g, ' ').trim();
    const name = rawName && rawName.length <= 60 ? rawName : decodeURIComponent(secSlug).replace(/-/g, ' ');
    const pinCount = parseCount(card.textContent || '');
    sections.push({ id, name, ...(pinCount !== undefined ? { pinCount } : {}) });
  }
  return JSON.stringify({ url: location.href, loggedIn: !loginWall, sections, pins: collectPins() });
})()`

/** 通用单页（`/_pins/`、图板页、分层页）Pin 提取脚本。 */
export const PINTEREST_BOARD_PINS_SCRIPT = `(() => {
  ${SHARED_DOM_HELPERS}
  return JSON.stringify({ url: location.href, loggedIn: !loginWall, pins: collectPins() });
})()`

/** 兼容旧引用别名：同图板总览提取。 */
export const PINTEREST_SAVED_EXTRACT_SCRIPT = PINTEREST_BOARDS_EXTRACT_SCRIPT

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

export function parsePinterestBrowserBoards(raw: string): {
  loggedIn: boolean
  username: string
  boards: PinterestBoard[]
} {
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
      const pinCount = typeof rec.pinCount === 'number' && Number.isFinite(rec.pinCount) ? rec.pinCount : undefined
      boards.push({ id, name, kind: 'board', ...(pinCount !== undefined ? { pinCount } : {}) })
    }
  }
  return { loggedIn, username, boards }
}

export function parsePinterestBrowserBoardDetail(
  raw: string,
  board: PinterestBoard,
): { loggedIn: boolean; sections: PinterestBoard[]; pins: PinterestPin[] } {
  const data = JSON.parse(raw) as Record<string, unknown>
  const loggedIn = Boolean(data.loggedIn)
  const sections: PinterestBoard[] = []
  const seen = new Set<string>()
  if (loggedIn && Array.isArray(data.sections)) {
    for (const item of data.sections) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Record<string, unknown>
      const id = typeof rec.id === 'string' ? rec.id.trim() : ''
      const secName = typeof rec.name === 'string' ? rec.name.trim() : ''
      if (!id || !secName || seen.has(id)) continue
      seen.add(id)
      const pinCount = typeof rec.pinCount === 'number' && Number.isFinite(rec.pinCount) ? rec.pinCount : undefined
      sections.push({
        id,
        name: `↳ ${board.name} / ${secName}`,
        kind: 'section',
        parentBoardId: board.id,
        ...(pinCount !== undefined ? { pinCount } : {}),
      })
    }
  }
  return { loggedIn, sections, pins: loggedIn ? normalizePins(data.pins, board.id) : [] }
}

export function parsePinterestBrowserPins(raw: string, boardId: string): { loggedIn: boolean; pins: PinterestPin[] } {
  const data = JSON.parse(raw) as Record<string, unknown>
  const loggedIn = Boolean(data.loggedIn)
  return { loggedIn, pins: loggedIn ? normalizePins(data.pins, boardId) : [] }
}

/** 兼容单页同步快照解析（用于无分层直解析单测或旧调用）。 */
export function parsePinterestBrowserSaved(raw: string): PinterestBrowserSavedOverview {
  const parsed = parsePinterestBrowserBoards(raw)
  const data = JSON.parse(raw) as Record<string, unknown>
  const primaryBoardId = parsed.boards[0]?.id ?? '/me/_pins/'
  return {
    loggedIn: parsed.loggedIn,
    username: parsed.username,
    boards: parsed.boards,
    pins: parsed.loggedIn ? normalizePins(data.pins, primaryBoardId) : [],
  }
}

function pinterestUrlFor(pathOrUrl: string): string {
  if (pathOrUrl.startsWith('http')) return pathOrUrl
  return `https://www.pinterest.com${pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`}`
}

/**
 * 从项目浏览器拉取账号全部层级：Pin 图页 + 图板列表 + 各图板具体分层，并预拉 Pin 图页首屏。
 */
export async function loadPinterestBrowserOverview(
  browser: AgentBrowserPort,
): Promise<PinterestBrowserSavedOverview> {
  const rawBoards = await browser.load(PINTEREST_BROWSER_ID, PINTEREST_BOARDS_URL, PINTEREST_BOARDS_EXTRACT_SCRIPT, {
    timeoutMs: 25_000,
    settleMs: 1_200,
    scrollSteps: 3,
  })
  const overview = parsePinterestBrowserBoards(rawBoards)
  if (!overview.loggedIn) return { loggedIn: false, username: '', boards: [], pins: [] }

  const pinsBoardId = overview.username ? `/${overview.username}/_pins/` : '/me/_pins/'
  const allBoards: PinterestBoard[] = [{ id: pinsBoardId, name: '全部 Pin 图（Pin 图页）', kind: 'pins' }]
  for (const board of overview.boards.slice(0, MAX_BOARD_DETAIL_SCAN)) {
    allBoards.push(board)
    try {
      const detailRaw = await browser.load(
        PINTEREST_BROWSER_ID,
        pinterestUrlFor(board.id),
        PINTEREST_BOARD_DETAIL_EXTRACT_SCRIPT,
        { timeoutMs: 20_000, settleMs: 900, scrollSteps: 2 },
      )
      const detail = parsePinterestBrowserBoardDetail(detailRaw, board)
      allBoards.push(...detail.sections)
    } catch {
      // 单个图板拉取分层失败时仍保留图板本身继续其余图板
    }
  }

  let initialPins: PinterestPin[] = []
  try {
    const rawPins = await browser.load(PINTEREST_BROWSER_ID, PINTEREST_PINS_URL, PINTEREST_BOARD_PINS_SCRIPT, {
      timeoutMs: 25_000,
      settleMs: 1_200,
      scrollSteps: 4,
    })
    initialPins = parsePinterestBrowserPins(rawPins, pinsBoardId).pins
  } catch {
    initialPins = []
  }
  return { loggedIn: true, username: overview.username, boards: allBoards, pins: initialPins }
}

export async function loadPinterestBrowserBoardPins(
  browser: AgentBrowserPort,
  board: PinterestBoard,
): Promise<PinterestPin[]> {
  const raw = await browser.load(PINTEREST_BROWSER_ID, pinterestUrlFor(board.id), PINTEREST_BOARD_PINS_SCRIPT, {
    timeoutMs: 25_000,
    settleMs: 1_200,
    scrollSteps: 6,
  })
  const parsed = parsePinterestBrowserPins(raw, board.id)
  if (!parsed.loggedIn) throw new Error('项目浏览器中的 Pinterest 登录已失效，请重新登录')
  return parsed.pins
}

/** 拉取勾选的 Pin 图 / 图板（自动包含图板内全部子分层）/ 分层，合并并按 Pin ID 去重。 */
export async function loadSelectedPinterestBrowserPins(
  browser: AgentBrowserPort,
  boards: readonly PinterestBoard[],
  selectedIds: ReadonlySet<string>,
): Promise<PinterestPin[]> {
  const expanded = new Set<string>(selectedIds)
  for (const board of boards) {
    if (board.kind === 'section' && board.parentBoardId && selectedIds.has(board.parentBoardId)) {
      expanded.add(board.id)
    }
  }
  const collected: PinterestPin[] = []
  const seen = new Set<string>()
  for (const board of boards) {
    if (!expanded.has(board.id)) continue
    for (const pin of await loadPinterestBrowserBoardPins(browser, board)) {
      if (seen.has(pin.id)) continue
      seen.add(pin.id)
      collected.push(pin)
    }
  }
  return collected
}
